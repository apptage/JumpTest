-- ============================================================
-- The project's managers can delete it: Admin, Project Managers, and the
-- Team Lead of the project's team (manages_project). Before, only Admins.
-- Deleting a project removes its WBS, time logs, checklist, links, CMS and
-- members (on delete cascade); its builds stay but lose the project link.
-- ============================================================
drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects
  for delete to authenticated
  using (public.manages_project(id));
