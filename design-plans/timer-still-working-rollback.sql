-- Rollback for supabase/migrations/202612310004_timer_still_working.sql
-- Stops the nightly job and removes the two functions. Timers already stopped
-- stay stopped; the two columns are kept (they record which timers were
-- stopped automatically). Drop them by hand only if nothing needs that record:
--   alter table public.time_logs drop column still_working_at, drop column auto_stopped;
begin;
select cron.unschedule('timer-auto-stop') where exists (select 1 from cron.job where jobname = 'timer-auto-stop');
drop function if exists public.time_log_auto_stop(timestamptz);
drop function if exists public.time_log_still_working(uuid);
commit;
