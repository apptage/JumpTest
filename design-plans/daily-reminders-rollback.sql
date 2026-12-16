-- Rollback for supabase/migrations/202612310001_daily_reminders.sql
-- Stops the daily job and removes its functions. Reminders already sent stay
-- in people's bells (they are ordinary notifications, type 'daily_reminder').
-- pg_cron itself is left installed (other jobs may use it).
begin;
select cron.unschedule('daily-reminders') where exists (select 1 from cron.job where jobname = 'daily-reminders');
drop function if exists public.send_daily_reminders(timestamptz);
drop function if exists public.daily_reminders_preview(timestamptz);
drop function if exists public.add_working_days(timestamptz, int);
drop function if exists public.working_days_between(timestamptz, timestamptz);
commit;
