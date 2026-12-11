-- Stage 2 (design-plans/dashboard-audit.md §7.4): the database decides who may
-- READ a project's data, with the same rule the app already uses
-- (scopedProjects in src/ReleaseTracker.jsx):
--   Admin, Project Manager, Manager   every project (Managers are narrowed
--                                     to their teams in stage 3)
--   Team Lead, Developer, QA          projects they are an active member of
--                                     (guest access until expires_at), plus
--                                     their team's projects, plus projects
--                                     whose CMS part their team runs
-- Until now these read rules were USING (true): any signed-in user could read
-- every project, build, bug and plan; only the app filtered them.
--
-- Changes no data. Only read (SELECT) rules change; write rules are untouched.
-- Summary functions (project_summaries, metrics_dataset, project_health_facts,
-- user_summaries, list_bugs, wbs_status_counts, cms_task_counts, …) run as the
-- caller, so they follow these rules without changes. The client portal uses
-- its own token-based functions and is not affected.
-- Undo: design-plans/stage2-read-scope-rollback.sql

-- ---------- who sees what ----------
-- roles that see every project
create or replace function public.sees_all_projects() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(), '') in ('Admin', 'Project Manager', 'Manager');
$$;

-- the projects someone without an organisation-wide role may see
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

-- one project (for use in other rules and checks)
create or replace function public.can_see_project(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.sees_all_projects() or p_project = any(public.my_project_ids());
$$;

revoke all on function public.sees_all_projects() from public, anon;
revoke all on function public.my_project_ids() from public, anon;
revoke all on function public.can_see_project(uuid) from public, anon;
grant execute on function public.sees_all_projects() to authenticated;
grant execute on function public.my_project_ids() to authenticated;
grant execute on function public.can_see_project(uuid) to authenticated;

-- In the rules below, "(select …)" makes Postgres work the answer out once per
-- query instead of once per row.

-- ---------- projects ----------
drop policy if exists "projects_select" on public.projects;
create policy "projects_select" on public.projects for select to authenticated
  using ((select public.sees_all_projects()) or id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "project_members_select" on public.project_members;
create policy "project_members_select" on public.project_members for select to authenticated
  using ((select public.sees_all_projects()) or user_id = auth.uid() or project_id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "checklist_items_select" on public.checklist_items;
create policy "checklist_items_select" on public.checklist_items for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

-- ---------- plan ----------
drop policy if exists "wbs_items_select" on public.wbs_items;
create policy "wbs_items_select" on public.wbs_items for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "wbs_platform_targets_select" on public.wbs_platform_targets;
create policy "wbs_platform_targets_select" on public.wbs_platform_targets for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

-- CMS tasks, CMS stages and project resources used can_view_project_info,
-- which left out Managers; they now follow the same rule as everything else
drop policy if exists "cms_tasks_select" on public.cms_tasks;
create policy "cms_tasks_select" on public.cms_tasks for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "cms_stages_select" on public.cms_stages;
create policy "cms_stages_select" on public.cms_stages for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "project_resources_select" on public.project_resources;
create policy "project_resources_select" on public.project_resources for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

-- ---------- builds ----------
-- a build with no project is visible only to the organisation-wide roles
drop policy if exists "releases_select" on public.releases;
create policy "releases_select" on public.releases for select to authenticated
  using ((select public.sees_all_projects()) or project_id = any((select public.my_project_ids())::uuid[]));

drop policy if exists "release_tasks_select" on public.release_tasks;
create policy "release_tasks_select" on public.release_tasks for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.releases r
     where r.id = release_tasks.release_id and r.project_id = any((select public.my_project_ids())::uuid[])));

drop policy if exists "release_checklist_select" on public.release_checklist;
create policy "release_checklist_select" on public.release_checklist for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.releases r
     where r.id = release_checklist.release_id and r.project_id = any((select public.my_project_ids())::uuid[])));

drop policy if exists "comments_select" on public.comments;
create policy "comments_select" on public.comments for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.releases r
     where r.id = comments.release_id and r.project_id = any((select public.my_project_ids())::uuid[])));

-- ---------- bugs ----------
drop policy if exists "bugs_select" on public.bugs;
create policy "bugs_select" on public.bugs for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.releases r
     where r.id = bugs.release_id and r.project_id = any((select public.my_project_ids())::uuid[])));

drop policy if exists "bug_history_select" on public.bug_history;
create policy "bug_history_select" on public.bug_history for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.bugs b join public.releases r on r.id = b.release_id
     where b.id = bug_history.bug_id and r.project_id = any((select public.my_project_ids())::uuid[])));

drop policy if exists "bug_comments_select" on public.bug_comments;
create policy "bug_comments_select" on public.bug_comments for select to authenticated
  using ((select public.sees_all_projects()) or exists (
    select 1 from public.bugs b join public.releases r on r.id = b.release_id
     where b.id = bug_comments.bug_id and r.project_id = any((select public.my_project_ids())::uuid[])));

-- ---------- indexes the rules above look up by (no data change) ----------
create index if not exists projects_team_idx on public.projects (team_id);
create index if not exists comments_release_idx on public.comments (release_id);
create index if not exists bug_comments_bug_idx on public.bug_comments (bug_id);
create index if not exists release_tasks_release_idx on public.release_tasks (release_id);
create index if not exists checklist_items_project_idx on public.checklist_items (project_id);

-- Unchanged on purpose:
--   profiles, teams, brands       readable by everyone signed in (names, avatars, assignment)
--   notifications, user_devices   already the person's own
--   time_logs (+ items, segments, bugs)   already scoped by can_see_time_log
--   client_links, project_credentials, project_merges, storage   already scoped
