-- Undo 202612210001_task_owner_auto.sql (owners already set stay as they are)
drop trigger if exists time_log_items_claim_owner on public.time_log_items;
drop trigger if exists time_logs_claim_owner on public.time_logs;
drop trigger if exists release_tasks_claim_owner on public.release_tasks;
drop function if exists public.time_log_items_claim_owner();
drop function if exists public.time_logs_claim_owner();
drop function if exists public.release_tasks_claim_owner();
drop function if exists public.wbs_claim_owner(uuid[], uuid);
