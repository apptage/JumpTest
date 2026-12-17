-- Rollback for supabase/migrations/202612310009_time_log_reports.sql
-- First moves every moved log back to its original category (no hours or dates
-- change), then removes the functions, the history table and the column.
begin;

delete from public.time_log_items i
 using public.time_logs l
 where l.id = i.time_log_id and l.original_label is not null;
update public.time_logs
   set work_type = 'other', work_label = original_label, original_label = null
 where original_label is not null;

drop function if exists public.time_log_unassigned(boolean);
drop function if exists public.time_report_people(uuid, uuid, uuid);
drop function if exists public.time_log_report_months(date, int, uuid, uuid, uuid);
drop function if exists public.time_log_report(date, date, uuid, uuid, uuid);
drop function if exists public.in_time_report_scope(uuid, uuid);
drop function if exists public.time_log_move_back(uuid);
drop function if exists public.time_log_move_to_wbs(uuid, uuid[]);
drop function if exists public.is_unassigned_label(text);
drop table if exists public.time_log_moves;
alter table public.time_logs drop column if exists original_label;

delete from supabase_migrations.schema_migrations where version = '202612310009';
commit;
