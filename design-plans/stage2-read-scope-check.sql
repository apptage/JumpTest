-- CHECK for supabase/migrations/202612160001_read_scope.sql: run in the STAGING
-- SQL editor after the migration. Read-only: it changes no data.
--
-- For one active person per role it pretends to be that person (exactly as a
-- signed-in request would) and counts what the new rules let them read. Next
-- to each count it shows what the app's own rule says they should see,
-- worked out separately from the person's memberships and team. Every
-- "matches" column should be true.

create temp table if not exists read_scope_check (
  role text, person text, sees_all boolean,
  projects int, projects_expected int,
  builds int, builds_expected int,
  bugs int, bugs_expected int,
  wbs_items int, wbs_items_expected int,
  other_team_projects_readable int
) on commit preserve rows;
truncate read_scope_check;

do $$
declare
  u record;
  v_projects int; v_builds int; v_bugs int; v_wbs int; v_other int;
  e_projects int; e_builds int; e_bugs int; e_wbs int;
  allp boolean;
  expected uuid[];
begin
  for u in
    select distinct on (role) id, name, role, team_id
      from public.profiles
     where left_at is null
       and role in ('Admin', 'Manager', 'Project Manager', 'Team Lead', 'Developer', 'QA')
     order by role, created_at
  loop
    allp := u.role in ('Admin', 'Project Manager');  -- Managers: their teams (stage 3)
    -- the app's rule, worked out here without the new functions
    select coalesce(array_agg(distinct id), '{}') into expected from (
      select m.project_id as id from public.project_members m
       where m.user_id = u.id and (m.expires_at is null or m.expires_at > now())
      union
      select p.id from public.projects p
       where u.team_id is not null
         and (p.team_id = u.team_id or (p.cms_team_id = u.team_id and 'cms' = any(coalesce(p.components, '{}'))))
      union
      select p.id from public.projects p join public.team_managers tm
        on tm.manager_id = u.id and u.role = 'Manager'
       and (p.team_id = tm.team_id or (p.cms_team_id = tm.team_id and 'cms' = any(coalesce(p.components, '{}'))))
    ) x;
    select count(*) into e_projects from public.projects where allp or id = any(expected);
    select count(*) into e_builds from public.releases where allp or project_id = any(expected);
    select count(*) into e_bugs from public.bugs b join public.releases r on r.id = b.release_id where allp or r.project_id = any(expected);
    select count(*) into e_wbs from public.wbs_items where allp or project_id = any(expected);

    -- now read as that person
    perform set_config('request.jwt.claims', json_build_object('sub', u.id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_projects from public.projects;
    select count(*) into v_builds from public.releases;
    select count(*) into v_bugs from public.bugs;
    select count(*) into v_wbs from public.wbs_items;
    -- projects outside the person's scope that they can still read (should be 0)
    select count(*) into v_other from public.projects where not allp and not (id = any(expected));
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);

    insert into read_scope_check values (u.role, u.name, allp,
      v_projects, e_projects, v_builds, e_builds, v_bugs, e_bugs, v_wbs, e_wbs, v_other);
  end loop;
end $$;

select role, person, sees_all,
       projects, projects_expected, projects = projects_expected as projects_match,
       builds, builds_expected, builds = builds_expected as builds_match,
       bugs, bugs_expected, bugs = bugs_expected as bugs_match,
       wbs_items, wbs_items_expected, wbs_items = wbs_items_expected as wbs_match,
       other_team_projects_readable
  from read_scope_check
 order by array_position(array['Admin','Manager','Project Manager','Team Lead','Developer','QA'], role);
