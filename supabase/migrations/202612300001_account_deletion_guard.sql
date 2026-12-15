-- ============================================================
-- Account protection: no account can be deleted by accident or from the app.
--
-- Incident (2026-12-15): two production accounts (an Admin and a Project
-- Manager) disappeared while their owners were using the portal. Their session
-- ended at the next token refresh and sign-in then said "Invalid credentials".
-- The only code that deletes accounts was public.admin_delete_user(), which any
-- signed-in Admin could call (the Users page "Remove" button, or straight from
-- the browser console), on any account including another Admin, with no record
-- of who did it. The dashboard / secret key could also delete with no record.
--
-- What this changes:
--  1. public.account_audit: an append-only record of every account deletion,
--     role change, email change and "left" / "restored" change, with who did it.
--  2. A guard on auth.users: an account can't be deleted (hard or soft delete),
--     from ANY path (app, Edge Function, dashboard, SQL editor, secret key),
--     unless the same transaction first says so on purpose:
--         begin;
--         set local app.allow_account_delete = 'yes';
--         set local app.delete_reason = 'why, and who asked';
--         delete from auth.users where id = '<uuid>';
--         commit;
--     Each such delete is written to account_audit.
--  3. Profiles can't be deleted on their own (that wiped someone's time logs and
--     memberships while their login stayed): only together with the account.
--  4. admin_delete_user() no longer deletes anything and nobody can call it.
--     People who leave are marked as left (sign-in blocked, history kept).
-- ============================================================

-- ---------- 1. the audit trail ----------
create table if not exists public.account_audit (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  action      text not null check (action in ('deleted', 'role_changed', 'email_changed', 'marked_left', 'restored')),
  target_id   uuid not null,
  target_email text,
  target_name text,
  target_role text,
  actor_id    uuid,                                  -- the signed-in person, when known
  actor_db_role text not null default current_user,  -- authenticated / service_role / postgres / supabase_auth_admin
  detail      jsonb not null default '{}'::jsonb
);
create index if not exists account_audit_target_idx on public.account_audit (target_id, at desc);
create index if not exists account_audit_at_idx on public.account_audit (at desc);

alter table public.account_audit enable row level security;
drop policy if exists "account_audit_admin_read" on public.account_audit;
create policy "account_audit_admin_read" on public.account_audit for select to authenticated using (public.is_admin());
revoke all on public.account_audit from anon, authenticated;
grant select on public.account_audit to authenticated;   -- rows still limited to Admins by the policy
grant insert, select on public.account_audit to service_role;  -- Edge Functions add email changes

-- nothing in it can be changed or removed, not even with the secret key
create or replace function public.account_audit_append_only() returns trigger
  language plpgsql as $$
begin
  raise exception 'The account audit trail can''t be changed or deleted' using errcode = '42501';
end;
$$;
drop trigger if exists account_audit_append_only on public.account_audit;
create trigger account_audit_append_only before update or delete on public.account_audit
  for each row execute function public.account_audit_append_only();

-- ---------- 2. the guard on auth.users ----------
create or replace function public.guard_account_delete() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  p record;
  soft boolean := tg_op = 'UPDATE';
begin
  -- an UPDATE only matters when it is a soft delete (deleted_at being set)
  if soft and not (old.deleted_at is null and new.deleted_at is not null) then
    return new;
  end if;
  if coalesce(current_setting('app.allow_account_delete', true), '') <> 'yes' then
    raise exception 'Accounts can''t be deleted. Mark the person as left instead: it blocks sign-in and keeps their history. (A deliberate delete needs app.allow_account_delete; see migration 202612300001.)'
      using errcode = '42501';
  end if;
  select name, email, role into p from public.profiles where id = old.id;
  insert into public.account_audit (action, target_id, target_email, target_name, target_role, actor_id, detail)
  values ('deleted', old.id, old.email, p.name, p.role, auth.uid(),
          jsonb_build_object('reason', current_setting('app.delete_reason', true), 'soft', soft));
  return case when soft then new else old end;
end;
$$;
revoke all on function public.guard_account_delete() from public, anon, authenticated;

drop trigger if exists auth_users_guard_delete on auth.users;
create trigger auth_users_guard_delete before delete on auth.users
  for each row execute function public.guard_account_delete();
drop trigger if exists auth_users_guard_soft_delete on auth.users;
create trigger auth_users_guard_soft_delete before update of deleted_at on auth.users
  for each row execute function public.guard_account_delete();

-- ---------- 3. profiles go only with their account ----------
drop policy if exists "profiles_delete_admin" on public.profiles;

create or replace function public.guard_profile_delete() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  -- allowed only inside a deliberate account delete (the cascade from auth.users)
  if coalesce(current_setting('app.allow_account_delete', true), '') <> 'yes' then
    raise exception 'Profiles can''t be deleted on their own. Mark the person as left instead.'
      using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.guard_profile_delete() from public, anon, authenticated;
drop trigger if exists profiles_guard_delete on public.profiles;
create trigger profiles_guard_delete before delete on public.profiles
  for each row execute function public.guard_profile_delete();

-- role changes and left / restored, with who did it
create or replace function public.audit_profile_change() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role then
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, actor_id, detail)
    values ('role_changed', new.id, new.email, new.name, new.role, auth.uid(),
            jsonb_build_object('from', old.role, 'to', new.role));
  end if;
  if new.left_at is distinct from old.left_at then
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, actor_id, detail)
    values (case when new.left_at is null then 'restored' else 'marked_left' end,
            new.id, new.email, new.name, new.role, coalesce(auth.uid(), new.left_by), '{}'::jsonb);
  end if;
  return new;
end;
$$;
revoke all on function public.audit_profile_change() from public, anon, authenticated;
drop trigger if exists profiles_audit_change on public.profiles;
create trigger profiles_audit_change after update of role, left_at on public.profiles
  for each row execute function public.audit_profile_change();

-- login email changes, whichever path makes them (dashboard, Edge Function, SQL).
-- The auth service makes the change, so who asked isn't known here; the
-- admin-update-user function writes a second row naming the person.
create or replace function public.audit_email_change() returns trigger
  language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if new.email is distinct from old.email then
    select name, role into p from public.profiles where id = new.id;
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, actor_id, detail)
    values ('email_changed', new.id, new.email, p.name, p.role, auth.uid(),
            jsonb_build_object('from', old.email, 'to', new.email, 'source', 'auth.users'));
  end if;
  return new;
end;
$$;
revoke all on function public.audit_email_change() from public, anon, authenticated;
drop trigger if exists auth_users_audit_email on auth.users;
create trigger auth_users_audit_email after update of email on auth.users
  for each row execute function public.audit_email_change();

-- ---------- 4. no deleting from the app ----------
create or replace function public.admin_delete_user(target uuid) returns void
  language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Removing accounts from the app is turned off. Mark the person as left instead: it blocks sign-in and keeps their history.'
    using errcode = '42501';
end;
$$;
revoke all on function public.admin_delete_user(uuid) from public, anon, authenticated;
