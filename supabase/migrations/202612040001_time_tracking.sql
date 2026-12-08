-- ============================================================
-- Time tracking in the portal (header timer).
--
-- The timer model is unchanged (202609090001_time_logs.sql): one time_logs row
-- per session, server timestamps, one open (running/paused) timer per user
-- (unique index time_logs_one_open_per_user), hours worked out by the database.
-- This adds two things the portal timer needs:
--
--  1) time_log_server_now() — the database clock. The app compares it with the
--     browser clock so the running time it shows matches what will be saved,
--     even when the computer's clock is wrong.
--
--  2) time_log_stop_at(id, ended_at, note) — Stop at the moment the person
--     pressed it, not when the request happened to reach the server. If they
--     press Stop while offline, the app keeps that moment and sends it when the
--     connection is back, so a dropped connection never adds time.
--     The moment is clamped: never in the future, never before the current
--     stretch of work started. Calling it again for a timer that is already
--     stopped is a no-op that returns that log (a retry never fails or doubles).
-- ============================================================

create or replace function public.time_log_server_now() returns timestamptz
  language sql stable as $$ select now(); $$;

create or replace function public.time_log_stop_at(p_id uuid, p_ended_at timestamptz, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.time_logs;
  v_open_start timestamptz;
  v_end timestamptz;
  w bigint;
  h numeric(6,2);
begin
  select * into v from public.time_logs where id = p_id and user_id = auth.uid() for update;
  if v is null then
    -- already discarded (under 36 seconds) or not yours
    return jsonb_build_object('discarded', true, 'log', null);
  end if;
  if v.status = 'completed' then
    return jsonb_build_object('discarded', false, 'log', to_jsonb(v), 'alreadyStopped', true);
  end if;

  select max(started_at) into v_open_start
    from public.time_log_segments where time_log_id = p_id and ended_at is null;

  -- when they pressed Stop, clamped to [start of the open stretch, now]
  v_end := least(now(), coalesce(p_ended_at, now()));
  if v_open_start is not null then
    v_end := greatest(v_end, v_open_start);
  else
    -- paused: no open stretch; the session ends when it was paused
    v_end := greatest(v_end, v.started_at);
  end if;

  update public.time_log_segments set ended_at = v_end where time_log_id = p_id and ended_at is null;
  select coalesce(sum(round(extract(epoch from (s.ended_at - s.started_at)) * 1000)), 0)::bigint into w
    from public.time_log_segments s where s.time_log_id = p_id;
  h := round(w / 3600000.0, 2);

  if h < 0.01 then
    delete from public.time_logs where id = p_id;           -- segments cascade
    return jsonb_build_object('discarded', true, 'log', null);
  end if;

  update public.time_logs
     set status = 'completed', ended_at = v_end, resumed_at = null, worked_ms = w, hours = h,
         paused_ms = greatest(0, round(extract(epoch from (v_end - started_at)) * 1000) - w),
         note = coalesce(nullif(p_note, ''), note)
   where id = p_id returning * into v;
  return jsonb_build_object('discarded', false, 'log', to_jsonb(v));
end; $$;

revoke all on function public.time_log_stop_at(uuid, timestamptz, text) from public, anon;
grant execute on function public.time_log_stop_at(uuid, timestamptz, text) to authenticated;
grant execute on function public.time_log_server_now() to authenticated;
