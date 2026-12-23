-- Undo 202612310011_miaro_accounts.sql. Take the passport Edge Function down first.
-- The check comes off FIRST: if its function were missing, every request would fail.
-- Accounts Miaro Accounts created stay. Anyone it had blocked stays blocked at
-- sign-in (banned) until an Admin restores them.
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
select pg_sleep(3); -- let the API pick that up before the function goes

begin;
drop policy if exists project_files_not_blocked on storage.objects;
drop function if exists public.refuse_blocked_people();
drop function if exists public.i_am_blocked();
drop function if exists public.passport_find(text, text);
drop function if exists public.passport_save(uuid, text, text, text);
drop function if exists public.passport_revoke(text, text);
drop function if exists public.passport_use_token(text, timestamptz, uuid, text);
drop function if exists public.passport_take_code(text);
drop trigger if exists profiles_guard_sso on public.profiles;
drop function if exists public.profiles_guard_sso();
drop table if exists public.passport_tokens;
drop index if exists public.profiles_passport_user_id_key;
alter table public.profiles drop column if exists passport_user_id, drop column if exists sso_revoked;
-- the audit list keeps its wider rule, so the history isn't lost
delete from supabase_migrations.schema_migrations where version = '202612310011';
commit;
notify pgrst, 'reload schema';
