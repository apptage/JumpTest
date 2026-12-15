-- Rollback for supabase/migrations/202612240001_project_status_escalation.sql
-- Removes project status and escalation (their values and history are lost).
begin;
drop function if exists public.set_project_escalation(uuid, boolean, date, text);
drop function if exists public.set_project_status(uuid, text);
drop function if exists public.can_escalate(uuid);
drop table if exists public.project_escalations;
alter table public.projects drop constraint if exists projects_status_check;
alter table public.projects
  drop column if exists escalation_reason,
  drop column if exists escalation_due,
  drop column if exists escalated_by,
  drop column if exists escalated_at,
  drop column if exists status_changed_by,
  drop column if exists status_changed_at,
  drop column if exists status;
commit;
