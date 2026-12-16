-- Rollback for 202612310006_accounts_permissions.sql: the earlier rules (saved
-- from staging and production, identical on 17 Dec 2026). Anyone still waiting
-- for approval gets their self-chosen role back once my_role ignores the flag.
begin;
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

  insert into public.profiles (id, email, name, role)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)),
          assigned_role);
  return new;
end;
$function$;
create or replace function public.my_role()
 returns text language sql stable security definer set search_path to 'public'
as $function$
  select role from public.profiles where id = auth.uid();
$function$;
drop trigger if exists profiles_guard_approval on public.profiles;
drop function if exists public.profiles_guard_approval();
drop trigger if exists profiles_pending_on_insert on public.profiles;
drop function if exists public.profiles_pending_on_insert();
drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated using (public.manages_project(id));
-- the pending_approval column is kept (drop it by hand once nobody is waiting)
commit;
