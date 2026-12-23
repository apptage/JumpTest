-- Miaro Accounts (company sign-in), from its Portal integration guide.
-- Additive: two columns on profiles, one small table, new functions. No existing
-- row, role, team or access rule is changed.
--   passport_user_id  the person's id in Miaro Accounts
--   sso_revoked       Miaro Accounts removed their access
--   passport_tokens   used login tokens (a link works once) and one-time codes
-- The passport Edge Function is the only caller of the passport_* functions.

alter table public.profiles
  add column if not exists passport_user_id text,
  add column if not exists sso_revoked boolean not null default false;

create unique index if not exists profiles_passport_user_id_key
  on public.profiles (passport_user_id) where passport_user_id is not null;

create table if not exists public.passport_tokens (
  jti text primary key check (length(jti) between 1 and 64),
  expires_at timestamptz not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  code_hash text unique,           -- sha-256 of the one-time code; null once used
  code_expires_at timestamptz not null
);
create index if not exists passport_tokens_expires_idx on public.passport_tokens (expires_at);
alter table public.passport_tokens enable row level security; -- no policies: the service role only
revoke all on public.passport_tokens from anon, authenticated;

-- the audit list learns the three new events
alter table public.account_audit drop constraint if exists account_audit_action_check;
alter table public.account_audit add constraint account_audit_action_check
  check (action in ('deleted', 'role_changed', 'email_changed', 'marked_left', 'restored',
                    'sso_linked', 'sso_revoked', 'sso_restored'));

-- people can edit their own profile row, so these two columns are guarded
create or replace function public.profiles_guard_sso()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.passport_user_id := null;
    new.sso_revoked := false;
  elsif new.passport_user_id is distinct from old.passport_user_id
     or new.sso_revoked is distinct from old.sso_revoked then
    raise exception 'Only Miaro Accounts can change this' using errcode = '42501';
  end if;
  return new;
end; $$;
revoke all on function public.profiles_guard_sso() from public, anon, authenticated;
drop trigger if exists profiles_guard_sso on public.profiles;
create trigger profiles_guard_sso before insert or update on public.profiles
  for each row execute function public.profiles_guard_sso();

-- Blocked = access removed in Miaro Accounts, or marked as left here
create or replace function public.i_am_blocked()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and (sso_revoked or left_at is not null));
$$;
revoke all on function public.i_am_blocked() from public;
grant execute on function public.i_am_blocked() to anon, authenticated, service_role;

-- Runs before every API request, so a page that is already open stops at once
-- instead of working until its session expires.
create or replace function public.refuse_blocked_people()
returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and public.i_am_blocked() then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'ACCESS_REMOVED', 'message', 'Your access to this tool has been removed.',
                                  'details', null, 'hint', null)::text,
      detail = json_build_object('status', 403, 'headers', json_build_object())::text;
  end if;
end; $$;
revoke all on function public.refuse_blocked_people() from public;
grant execute on function public.refuse_blocked_people() to anon, authenticated, service_role;

-- files don't go through that check
drop policy if exists project_files_not_blocked on storage.objects;
create policy project_files_not_blocked on storage.objects as restrictive
  for all to authenticated
  using (bucket_id <> 'project-files' or not (select public.i_am_blocked()))
  with check (bucket_id <> 'project-files' or not (select public.i_am_blocked()));

-- everyone who matches this Miaro Accounts id or this email (0, 1 or 2 people)
create or replace function public.passport_find(p_passport text, p_email text)
returns table (id uuid, email text, name text, passport_user_id text, sso_revoked boolean,
               is_left boolean, pending boolean)
language sql stable security definer set search_path to 'public' as $$
  select p.id, p.email, p.name, p.passport_user_id, p.sso_revoked, p.left_at is not null, coalesce(p.pending_approval, false)
    from public.profiles p
   where p.passport_user_id = p_passport or lower(p.email) = lower(p_email);
$$;

-- link and update one person. Role, team and "left" are never touched.
create or replace function public.passport_save(p_user uuid, p_passport text, p_email text, p_name text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare o public.profiles;
begin
  select * into o from public.profiles where id = p_user for update;
  if not found then raise exception 'Person not found'; end if;
  if o.passport_user_id is distinct from p_passport and o.passport_user_id is not null and not o.sso_revoked then
    raise exception 'Linked to another Miaro account' using errcode = '23505';
  end if;
  update public.profiles
     set passport_user_id = p_passport, email = lower(p_email), name = p_name,
         sso_revoked = false, pending_approval = false
   where id = p_user
     and (passport_user_id, email, name, sso_revoked, pending_approval)
         is distinct from (p_passport, lower(p_email), p_name, false, false);
  if o.passport_user_id is distinct from p_passport then
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, detail)
    values ('sso_linked', o.id, lower(p_email), p_name, o.role, jsonb_build_object('source', 'miaro-accounts'));
  elsif o.sso_revoked then
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, detail)
    values ('sso_restored', o.id, lower(p_email), p_name, o.role, jsonb_build_object('source', 'miaro-accounts'));
  end if;
  if lower(o.email) is distinct from lower(p_email) then
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, detail)
    values ('email_changed', o.id, lower(p_email), p_name, o.role,
            jsonb_build_object('from', o.email, 'to', lower(p_email), 'source', 'miaro-accounts'));
  end if;
end; $$;

-- block someone and end their sessions. Returns their id, or null if unknown.
create or replace function public.passport_revoke(p_passport text, p_reason text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare o public.profiles;
begin
  select * into o from public.profiles where passport_user_id = p_passport for update;
  if not found then return null; end if;
  if not o.sso_revoked then
    update public.profiles set sso_revoked = true where id = o.id;
    insert into public.account_audit (action, target_id, target_email, target_name, target_role, detail)
    values ('sso_revoked', o.id, o.email, o.name, o.role,
            jsonb_build_object('source', 'miaro-accounts', 'reason', p_reason));
  end if;
  update public.passport_tokens set code_hash = null where user_id = o.id;
  delete from auth.sessions where user_id = o.id;
  return o.id;
end; $$;

-- a login token works once: false when this jti was already used
create or replace function public.passport_use_token(p_jti text, p_expires timestamptz, p_user uuid, p_code_hash text)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  delete from public.passport_tokens where expires_at < now();
  insert into public.passport_tokens (jti, expires_at, user_id, code_hash, code_expires_at)
  values (p_jti, p_expires, p_user, p_code_hash, now() + interval '60 seconds')
  on conflict (jti) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end; $$;

-- swap a one-time code for the person's email. Null when used, late or blocked.
create or replace function public.passport_take_code(p_code_hash text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid; v_email text;
begin
  update public.passport_tokens set code_hash = null
   where code_hash = p_code_hash and code_expires_at > now()
  returning user_id into v_user;
  if v_user is null then return null; end if;
  select email into v_email from public.profiles
   where id = v_user and not sso_revoked and left_at is null and passport_user_id is not null;
  return v_email;
end; $$;

revoke all on function public.passport_find(text, text), public.passport_save(uuid, text, text, text),
  public.passport_revoke(text, text), public.passport_use_token(text, timestamptz, uuid, text),
  public.passport_take_code(text) from public, anon, authenticated;
grant execute on function public.passport_find(text, text), public.passport_save(uuid, text, text, text),
  public.passport_revoke(text, text), public.passport_use_token(text, timestamptz, uuid, text),
  public.passport_take_code(text) to service_role;

-- switch the check on last, once everything it needs exists
alter role authenticator set pgrst.db_pre_request = 'public.refuse_blocked_people';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
