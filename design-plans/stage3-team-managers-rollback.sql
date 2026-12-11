-- UNDO for supabase/migrations/202612170001_team_managers.sql
-- Puts back the stage 2 state: Managers see every project read-only and have
-- no rights. Run in the SQL editor of the project where the migration was applied.
-- NOTE: dropping team_managers deletes the Manager -> team links made since.

begin;

drop trigger if exists wbs_items_manager_guard on public.wbs_items;
drop trigger if exists bugs_manager_guard on public.bugs;
drop trigger if exists releases_manager_guard on public.releases;
drop policy if exists "wbs_items_update_team_manager" on public.wbs_items;
drop policy if exists "bug_history_insert_team_manager" on public.bug_history;
drop policy if exists "bugs_update_team_manager" on public.bugs;
drop policy if exists "releases_update_team_manager" on public.releases;
drop policy if exists "profiles_update_team_manager" on public.profiles;
drop function if exists public.wbs_items_manager_guard();
drop function if exists public.bugs_manager_guard();
drop function if exists public.releases_manager_guard();

create or replace function public.sees_all_projects() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(), '') in ('Admin', 'Project Manager', 'Manager');
$$;

create or replace function public.my_project_ids() returns uuid[]
  language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}'::uuid[]) from (
    select m.project_id as id
      from public.project_members m
     where m.user_id = auth.uid()
       and (m.expires_at is null or m.expires_at > now())
    union
    select p.id from public.projects p
     where public.my_team() is not null
       and (p.team_id = public.my_team()
            or (p.cms_team_id = public.my_team() and 'cms' = any(coalesce(p.components, '{}'))))
  ) x;
$$;

create or replace function public.can_see_time_log(p_user uuid, p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or public.manages_project(p_project)
      or public.is_project_member(p_project)
      or (select team_id from public.projects where id = p_project) = public.my_team()
      or public.in_cms_team(p_project);
$$;

create or replace function public.enforce_role_change() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  caller_role text;
  caller_team uuid;
begin
  if new.role is distinct from old.role and auth.uid() is not null then
    select role, team_id into caller_role, caller_team
      from public.profiles where id = auth.uid();
    if caller_role = 'Admin' then
      return new;
    end if;
    if caller_role = 'Team Lead'
       and old.role in ('Developer','QA')
       and new.role in ('Developer','QA')
       and old.team_id is not distinct from caller_team then
      return new;
    end if;
    raise exception 'Only admins may grant the Admin, Team Lead or Project Manager roles';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_profile_details() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  caller_role text;
  caller_team uuid;
begin
  if auth.uid() is null or auth.uid() = old.id then
    return new;
  end if;
  select role, team_id into caller_role, caller_team
    from public.profiles where id = auth.uid();
  if caller_role = 'Admin' then
    return new;
  end if;
  if new.team_id is distinct from old.team_id then
    raise exception 'Only admins can move people between teams';
  end if;
  if new.name is distinct from old.name or new.email is distinct from old.email then
    if caller_role = 'Project Manager' and old.role <> 'Admin' then
      return new;
    end if;
    if caller_role = 'Team Lead'
       and old.role in ('Developer', 'QA')
       and caller_team is not null
       and old.team_id = caller_team then
      return new;
    end if;
    raise exception 'You can''t edit this person''s details';
  end if;
  return new;
end;
$$;

drop function if exists public.manages_team_project(uuid);
drop function if exists public.manages_team(uuid);
drop function if exists public.my_managed_teams();
drop table if exists public.team_managers;
drop function if exists public.team_managers_check();

commit;
