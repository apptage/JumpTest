-- Audit stage 10: accounts and permissions (the owner's decisions, 17 Dec 2026).
--
-- 1. New sign-ups wait for an Admin's approval. profiles.pending_approval is
--    set for a self sign-up (not for the first account, and admin-create-user
--    clears it for accounts Admins make). While it's set my_role() is empty,
--    so the person is refused everywhere a role is checked, and the app shows
--    "waiting for approval". Only an Admin can clear it. Existing people are
--    not affected (the column starts false).
-- 2. Deleting a project (which also deletes its plan and logged time) is
--    Admin-only; Team Leads and PMs mark projects Done or Cancelled instead.
-- (Role changes by Project Managers were already refused by
--  enforce_role_change; sign-in email and blocking are narrowed to Admins in
--  the admin-update-user and admin-user-status functions.)
-- Rollback: design-plans/accounts-rollback.sql

alter table public.profiles add column if not exists pending_approval boolean not null default false;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  existing int;
  assigned_role text;
  meta_role text;
begin
  if lower(split_part(new.email, '@', 2)) <> 'jumppace.com' then
    raise exception 'Only @jumppace.com email addresses are allowed';
  end if;

  select count(*) into existing from public.profiles;
  meta_role := new.raw_user_meta_data->>'role';

  if existing = 0 then
    assigned_role := 'Admin';                 -- first user bootstrap
  elsif meta_role in ('Developer', 'QA') then
    assigned_role := meta_role;               -- self-selected at signup
  else
    assigned_role := 'Developer';             -- safe default
  end if;

  -- a self sign-up waits for an Admin's approval (audit stage 10); the very first
  -- account doesn't, and admin-create-user clears it for accounts Admins make
  insert into public.profiles (id, email, name, role, pending_approval)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)),
          assigned_role, existing > 0);
  return new;
end;
$function$;

-- the sign-up trigger, where it's missing (staging had none on 17 Dec 2026; production has it)
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass) then
    create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
  end if;
end $$;

create or replace function public.my_role()
 returns text language sql stable security definer set search_path to 'public'
as $function$
  -- no role while waiting for approval (audit stage 10)
  select case when pending_approval then null else role end from public.profiles where id = auth.uid();
$function$;

/* only an Admin (or the service role) can change pending_approval */
create or replace function public.profiles_guard_approval() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.pending_approval is distinct from old.pending_approval
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an Admin can approve a new account' using errcode = '42501';
  end if;
  return new;
end; $$;
revoke all on function public.profiles_guard_approval() from public, anon, authenticated;
drop trigger if exists profiles_guard_approval on public.profiles;
create trigger profiles_guard_approval before update of pending_approval on public.profiles
  for each row execute function public.profiles_guard_approval();

/* a profile a person creates for themselves (the app's fallback when no sign-up
   trigger ran) also waits for approval, unless it's the very first account */
create or replace function public.profiles_pending_on_insert() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.pending_approval := exists (select 1 from public.profiles);
  end if;
  return new;
end; $$;
revoke all on function public.profiles_pending_on_insert() from public, anon, authenticated;
drop trigger if exists profiles_pending_on_insert on public.profiles;
create trigger profiles_pending_on_insert before insert on public.profiles
  for each row execute function public.profiles_pending_on_insert();

drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated using (public.is_admin());
