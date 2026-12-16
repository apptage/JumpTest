-- Rollback for supabase/migrations/202612310002_bulk_completion.sql
-- Removes the guarded "complete a module" function and its record. Tasks that
-- were completed stay completed; only the record of why is lost.
begin;
drop function if exists public.complete_module_tasks(uuid, uuid[], text);
drop table if exists public.wbs_bulk_completions;
commit;
