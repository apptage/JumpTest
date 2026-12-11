-- UNDO for supabase/migrations/202612160001_read_scope.sql
-- Puts every read rule back exactly as it was before stage 2. Changes no data.
-- Run in the Supabase SQL editor of the project where the migration was applied.

drop policy if exists "projects_select" on public.projects;
create policy "projects_select" on public.projects for select to authenticated using (true);
drop policy if exists "project_members_select" on public.project_members;
create policy "project_members_select" on public.project_members for select to authenticated using (true);
drop policy if exists "checklist_items_select" on public.checklist_items;
create policy "checklist_items_select" on public.checklist_items for select to authenticated using (true);
drop policy if exists "wbs_items_select" on public.wbs_items;
create policy "wbs_items_select" on public.wbs_items for select to authenticated using (true);
drop policy if exists "wbs_platform_targets_select" on public.wbs_platform_targets;
create policy "wbs_platform_targets_select" on public.wbs_platform_targets for select to authenticated using (true);
drop policy if exists "cms_tasks_select" on public.cms_tasks;
create policy "cms_tasks_select" on public.cms_tasks for select to authenticated using (public.can_view_project_info(project_id));
drop policy if exists "cms_stages_select" on public.cms_stages;
create policy "cms_stages_select" on public.cms_stages for select to authenticated using (public.can_view_project_info(project_id));
drop policy if exists "project_resources_select" on public.project_resources;
create policy "project_resources_select" on public.project_resources for select to authenticated using (public.can_view_project_info(project_id));
drop policy if exists "releases_select" on public.releases;
create policy "releases_select" on public.releases for select to authenticated using (true);
drop policy if exists "release_tasks_select" on public.release_tasks;
create policy "release_tasks_select" on public.release_tasks for select to authenticated using (true);
drop policy if exists "release_checklist_select" on public.release_checklist;
create policy "release_checklist_select" on public.release_checklist for select to authenticated using (true);
drop policy if exists "comments_select" on public.comments;
create policy "comments_select" on public.comments for select to authenticated using (true);
drop policy if exists "bugs_select" on public.bugs;
create policy "bugs_select" on public.bugs for select to authenticated using (true);
drop policy if exists "bug_history_select" on public.bug_history;
create policy "bug_history_select" on public.bug_history for select to authenticated using (true);
drop policy if exists "bug_comments_select" on public.bug_comments;
create policy "bug_comments_select" on public.bug_comments for select to authenticated using (true);

-- the helper functions and indexes can stay (unused, harmless); to remove them too:
-- drop function if exists public.can_see_project(uuid);
-- drop function if exists public.my_project_ids();
-- drop function if exists public.sees_all_projects();
