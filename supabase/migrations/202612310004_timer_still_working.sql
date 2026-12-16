-- Audit stage 7: a forgotten timer can't add a 23-hour day.
--
-- After 10 hours of one running stretch the app asks "Still working?".
--   · Yes → time_log_still_working() notes when they said so.
--   · No answer → at 23:30 Pakistan time time_log_auto_stop() stops the timer.
--     Its end is the 10-hour mark of the stretch, or the last "yes" if later,
--     never after now. It's marked stopped automatically (and why, in the
--     note), so the person and their lead can see it.
-- Timers someone confirmed in the last 2 hours keep running. Paused timers
-- are not touched. Only new columns; no existing row is changed.
-- Rollback: design-plans/timer-still-working-rollback.sql

alter table public.time_logs add column if not exists still_working_at timestamptz;
alter table public.time_logs add column if not exists auto_stopped boolean not null default false;

/* the owner says they're still working on a running timer */
create or replace function public.time_log_still_working(p_id uuid) returns void
  language plpgsql security definer set search_path = public as $$
begin
  update public.time_logs set still_working_at = now(), updated_at = now()
   where id = p_id and user_id = auth.uid() and status = 'running';
end; $$;
revoke all on function public.time_log_still_working(uuid) from public, anon;
grant execute on function public.time_log_still_working(uuid) to authenticated;

/* stop timers running 10+ hours in one stretch with no "yes" in the last 2 hours */
create or replace function public.time_log_auto_stop(p_now timestamptz default now()) returns int
  language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_end timestamptz;
  w bigint;
  n int := 0;
begin
  for r in
    select l.id, l.started_at, l.still_working_at, s.started_at as open_start
      from public.time_logs l
      join public.time_log_segments s on s.time_log_id = l.id and s.ended_at is null
     where l.status = 'running'
       and s.started_at <= p_now - interval '10 hours'
       and (l.still_working_at is null or l.still_working_at < p_now - interval '2 hours')
     for update of l
  loop
    v_end := least(p_now, greatest(r.open_start + interval '10 hours', coalesce(r.still_working_at, r.open_start)));
    update public.time_log_segments set ended_at = v_end where time_log_id = r.id and ended_at is null;
    select coalesce(sum(round(extract(epoch from (s.ended_at - s.started_at)) * 1000)), 0)::bigint into w
      from public.time_log_segments s where s.time_log_id = r.id;
    update public.time_logs
       set status = 'completed', ended_at = v_end, resumed_at = null, worked_ms = w,
           hours = round(w / 3600000.0, 4),
           paused_ms = greatest(0, round(extract(epoch from (v_end - started_at)) * 1000) - w),
           auto_stopped = true,
           note = concat_ws(' · ', nullif(note, ''), 'Stopped automatically: no answer to "Still working?" after 10 hours'),
           updated_at = p_now
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.time_log_auto_stop(timestamptz) from public, anon, authenticated;

create extension if not exists pg_cron;
-- 23:30 Pakistan time = 18:30 UTC, every day
select cron.schedule('timer-auto-stop', '30 18 * * *', $$select public.time_log_auto_stop()$$);
