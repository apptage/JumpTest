-- Stage 3 (design-plans/dashboard-audit.md §7.3 and §7.6): Managers are linked
-- to the teams they manage.
--
--   * New table team_managers. Only Admins add or remove links.
--   * A Manager sees only the projects of the teams they manage (a project
--     counts for a team through team_id, or cms_team_id when that team runs its
--     CMS part). A Manager with no team sees no projects until an Admin links them.
--   * On those teams a Manager may, and may only:
--       1. make someone the Team Lead, or change who it is
--       2. move Developers and QA between the teams they manage
--       3. assign or change the QA tester on a build
--       4. decide bug closes waiting for a Team Lead (pending_tl): approve or
--          reject. Approving can also move the linked WBS task's status, as
--          it does when a Team Lead approves.
--     Nothing else: no creating, deleting or moving projects and no plan editing.
--
-- Changes no existing data: one new, empty table; everything else is functions,
-- read/write rules and guards. Undo: design-plans/stage3-team-managers-rollback.sql

-- ---------- the links ----------
create table if not exists public.team_managers (
  team_id     uuid not null references public.teams(id) on delete cascade,
  manager_id  uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (team_id, manager_id)
);
create index if not exists team_managers_manager_idx on public.team_managers (manager_id);

alter table public.team_managers enable row level security;
drop policy if exists "team_managers_select" on public.team_managers;
create policy "team_managers_select" on public.team_managers for select to authenticated using (true);
drop policy if exists "team_managers_admin_write" on public.team_managers;
create policy "team_managers_admin_write" on public.team_managers for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- only people whose role is Manager can be linked
create or replace function public.team_managers_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if (select role from public.profiles where id = new.manager_id) is distinct from 'Manager' then
    raise exception 'Only people with the Manager role can manage a team';
  end if;
  new.assigned_by := coalesce(new.assigned_by, auth.uid());
  return new;
end; $$;
drop trigger if exists team_managers_check on public.team_managers;
create trigger team_managers_check before insert or update on public.team_managers
  for each row execute function public.team_managers_check();
revoke all on function public.team_managers_check() from public, anon;

-- ---------- helpers ----------
-- the teams the signed-in Manager manages (empty for every other role)
create or replace function public.my_managed_teams() returns uuid[]
  language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(tm.team_id), '{}'::uuid[])
    from public.team_managers tm
   where tm.manager_id = auth.uid() and public.my_role() = 'Manager';
$$;

create or replace function public.manages_team(p_team uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select p_team is not null and p_team = any(public.my_managed_teams());
$$;

-- a project of a team the signed-in Manager manages
create or replace function public.manages_team_project(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects p
     where p.id = p_project
       and (public.manages_team(p.team_id)
            or (public.manages_team(p.cms_team_id) and 'cms' = any(coalesce(p.components, '{}'))))
  );
$$;

revoke all on function public.my_managed_teams() from public, anon;
revoke all on function public.manages_team(uuid) from public, anon;
revoke all on function public.manages_team_project(uuid) from public, anon;
grant execute on function public.my_managed_teams() to authenticated;
grant execute on function public.manages_team(uuid) to authenticated;
grant execute on function public.manages_team_project(uuid) to authenticated;

-- ---------- who sees what (replaces the stage 2 versions) ----------
-- Managers no longer see every project
create or replace function public.sees_all_projects() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(), '') in ('Admin', 'Project Manager');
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
    union
    -- a Manager: the projects of the teams they manage
    select p.id from public.projects p, unnest(public.my_managed_teams()) t(team_id)
     where p.team_id = t.team_id
        or (p.cms_team_id = t.team_id and 'cms' = any(coalesce(p.components, '{}')))
  ) x;
$$;

-- time logged on their teams' projects
create or replace function public.can_see_time_log(p_user uuid, p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or public.manages_project(p_project)
      or public.is_project_member(p_project)
      or (select team_id from public.projects where id = p_project) = public.my_team()
      or public.in_cms_team(p_project)
      or public.manages_team_project(p_project);
$$;

-- ---------- right 1 and 2: Team Lead and moving people ----------
drop policy if exists "profiles_update_team_manager" on public.profiles;
create policy "profiles_update_team_manager" on public.profiles for update to authenticated
  using (public.my_role() = 'Manager' and public.manages_team(team_id))
  with check (public.my_role() = 'Manager' and public.manages_team(team_id));

-- role changes (same as before, plus the Manager rule)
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
      return new; -- admins may grant any role
    end if;
    if caller_role = 'Team Lead'
       and old.role in ('Developer','QA')
       and new.role in ('Developer','QA')
       and old.team_id is not distinct from caller_team then
      return new;
    end if;
    -- a Manager: Developer, QA and Team Lead roles, on the teams they manage
    if caller_role = 'Manager'
       and old.role in ('Developer','QA','Team Lead')
       and new.role in ('Developer','QA','Team Lead')
       and public.manages_team(old.team_id)
       and public.manages_team(new.team_id) then
      return new;
    end if;
    raise exception 'Only admins may grant the Admin, Team Lead or Project Manager roles';
  end if;
  return new;
end;
$$;

-- details and team moves (same as before, plus the Manager rule)
create or replace function public.enforce_profile_details() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  caller_role text;
  caller_team uuid;
begin
  -- service role (Edge Functions, SQL editor) and your own profile: no extra check
  if auth.uid() is null or auth.uid() = old.id then
    return new;
  end if;

  select role, team_id into caller_role, caller_team
    from public.profiles where id = auth.uid();
  if caller_role = 'Admin' then
    return new;
  end if;

  -- a Manager changes only someone's role and team, on the teams they manage
  if caller_role = 'Manager' then
    if (to_jsonb(new) - 'role' - 'team_id' - 'updated_at')
       is distinct from (to_jsonb(old) - 'role' - 'team_id' - 'updated_at') then
      raise exception 'A Manager can only change someone''s role or team';
    end if;
    if new.team_id is distinct from old.team_id and not (
         old.role in ('Developer', 'QA') and new.role in ('Developer', 'QA', 'Team Lead')
         and public.manages_team(old.team_id) and public.manages_team(new.team_id)) then
      raise exception 'A Manager can only move Developers and QA between the teams they manage';
    end if;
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

-- ---------- right 3: assign a tester ----------
drop policy if exists "releases_update_team_manager" on public.releases;
create policy "releases_update_team_manager" on public.releases for update to authenticated
  using (public.my_role() = 'Manager' and public.manages_team_project(project_id))
  with check (public.my_role() = 'Manager' and public.manages_team_project(project_id));

create or replace function public.releases_manager_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.my_role() = 'Manager'
     and (to_jsonb(new) - 'assigned_qa' - 'qa_assigned_at')
         is distinct from (to_jsonb(old) - 'assigned_qa' - 'qa_assigned_at') then
    raise exception 'A Manager can only assign the tester on a build';
  end if;
  return new;
end; $$;
drop trigger if exists releases_manager_guard on public.releases;
create trigger releases_manager_guard before update on public.releases
  for each row execute function public.releases_manager_guard();
revoke all on function public.releases_manager_guard() from public, anon;

-- ---------- right 4: decide bug closes waiting for a Team Lead ----------
drop policy if exists "bugs_update_team_manager" on public.bugs;
create policy "bugs_update_team_manager" on public.bugs for update to authenticated
  using (public.my_role() = 'Manager' and status = 'pending_tl'
         and public.manages_team_project(public.release_project(release_id)))
  with check (public.my_role() = 'Manager' and status in ('verified', 'in_progress')
              and public.manages_team_project(public.release_project(release_id)));

create or replace function public.bugs_manager_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.my_role() = 'Manager' then
    if old.status <> 'pending_tl' or new.status not in ('verified', 'in_progress')
       or (to_jsonb(new) - 'status' - 'verified_at' - 'verified_by_id' - 'resolution' - 'resolution_by_id' - 'updated_at')
          is distinct from
          (to_jsonb(old) - 'status' - 'verified_at' - 'verified_by_id' - 'resolution' - 'resolution_by_id' - 'updated_at') then
      raise exception 'A Manager can only approve or reject a proposed bug close';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists bugs_manager_guard on public.bugs;
create trigger bugs_manager_guard before update on public.bugs
  for each row execute function public.bugs_manager_guard();
revoke all on function public.bugs_manager_guard() from public, anon;

-- the decision is recorded in the bug's history
drop policy if exists "bug_history_insert_team_manager" on public.bug_history;
create policy "bug_history_insert_team_manager" on public.bug_history for insert to authenticated
  with check (public.my_role() = 'Manager' and moved_by = auth.uid()
              and action in ('approved', 'rejected')
              and exists (select 1 from public.bugs b
                           where b.id = bug_history.bug_id
                             and public.manages_team_project(public.release_project(b.release_id))));

-- approving a close re-checks the linked WBS task (its status only)
drop policy if exists "wbs_items_update_team_manager" on public.wbs_items;
create policy "wbs_items_update_team_manager" on public.wbs_items for update to authenticated
  using (public.my_role() = 'Manager' and public.manages_team_project(project_id))
  with check (public.my_role() = 'Manager' and public.manages_team_project(project_id));

create or replace function public.wbs_items_manager_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.my_role() = 'Manager'
     and (to_jsonb(new) - 'status' - 'actual_completion_date' - 'updated_at' - 'qa_approved_by' - 'qa_approved_at')
         is distinct from
         (to_jsonb(old) - 'status' - 'actual_completion_date' - 'updated_at' - 'qa_approved_by' - 'qa_approved_at') then
    raise exception 'A Manager can''t edit plans';
  end if;
  return new;
end; $$;
drop trigger if exists wbs_items_manager_guard on public.wbs_items;
create trigger wbs_items_manager_guard before update on public.wbs_items
  for each row execute function public.wbs_items_manager_guard();
revoke all on function public.wbs_items_manager_guard() from public, anon;
