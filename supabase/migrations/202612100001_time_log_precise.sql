-- ============================================================
-- Time logs keep their real length.
--
-- Before: hours were rounded to 2 decimals (0.01h = 36 seconds), and a timer
-- stopped before 36 seconds was deleted, so a short fix logged nothing and a
-- one-minute timer showed "0.01h".
--
-- Now:
--   * hours keep 4 decimals (about a third of a second), from worked_ms;
--   * a timer is kept if it ran at least 1 second (a stray click-click is
--     still dropped);
--   * existing timer logs get their hours recomputed from worked_ms;
--   * hours per item keep 4 decimals too.
-- The app shows durations as 45s / 12m / 2h 05m.
-- ============================================================

alter table public.time_logs alter column hours type numeric(9,4);

-- a completed timer needs some time on it (was >= 0.01)
alter table public.time_logs drop constraint if exists time_logs_state_chk;
alter table public.time_logs add  constraint time_logs_state_chk check (
     (source = 'timer'  and status in ('running','paused')
        and started_at is not null and ended_at is null and hours is null)
  or (source = 'timer'  and status = 'completed'
        and started_at is not null and ended_at is not null and ended_at >= started_at
        and hours is not null and hours > 0)
  or (source = 'manual' and status = 'completed'
        and started_at is null and ended_at is null and paused_ms = 0
        and hours is not null and hours > 0 and hours <= 24)
) not valid;

-- existing timer logs: exact hours from the worked time
update public.time_logs
   set hours = round(worked_ms / 3600000.0, 4)
 where source = 'timer' and status = 'completed' and coalesce(worked_ms, 0) > 0;

create or replace function public.time_log_stop_at(p_id uuid, p_ended_at timestamptz, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.time_logs;
  v_open_start timestamptz;
  v_end timestamptz;
  w bigint;
begin
  select * into v from public.time_logs where id = p_id and user_id = auth.uid() for update;
  if v is null then
    -- already discarded (under a second) or not yours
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
    v_end := greatest(v_end, v.started_at);
  end if;

  update public.time_log_segments set ended_at = v_end where time_log_id = p_id and ended_at is null;
  select coalesce(sum(round(extract(epoch from (s.ended_at - s.started_at)) * 1000)), 0)::bigint into w
    from public.time_log_segments s where s.time_log_id = p_id;

  if w < 1000 then
    delete from public.time_logs where id = p_id;           -- segments cascade
    return jsonb_build_object('discarded', true, 'log', null);
  end if;

  update public.time_logs
     set status = 'completed', ended_at = v_end, resumed_at = null, worked_ms = w,
         hours = round(w / 3600000.0, 4),
         paused_ms = greatest(0, round(extract(epoch from (v_end - started_at)) * 1000) - w),
         note = coalesce(nullif(p_note, ''), note)
   where id = p_id returning * into v;
  return jsonb_build_object('discarded', false, 'log', to_jsonb(v));
end; $$;

-- the older Stop (no client timestamp), used by older clients
create or replace function public.time_log_stop(p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.time_logs; w bigint;
begin
  select * into v from public.time_logs where id = p_id and user_id = auth.uid() and status in ('running','paused') for update;
  if v is null then raise exception 'No open timer to stop'; end if;
  update public.time_log_segments set ended_at = now() where time_log_id = p_id and ended_at is null;
  w := public.time_log_worked_ms(p_id);
  if w < 1000 then
    delete from public.time_logs where id = p_id;
    return jsonb_build_object('discarded', true, 'log', null);
  end if;
  update public.time_logs
     set status = 'completed', ended_at = now(), resumed_at = null, worked_ms = w,
         hours = round(w / 3600000.0, 4),
         paused_ms = greatest(0, round(extract(epoch from (now() - started_at)) * 1000) - w),
         note = coalesce(nullif(p_note, ''), note)
   where id = p_id returning * into v;
  return jsonb_build_object('discarded', false, 'log', to_jsonb(v));
end; $$;

-- hours per item, 4 decimals
create or replace function public.time_log_item_hours(p_project uuid) returns jsonb
  language sql stable security invoker set search_path = public as $$
  with done as (
    select l.* from public.time_logs l
     where l.project_id = p_project and l.status = 'completed' and l.hours is not null
  ),
  per_item as (
    select i.wbs_item_id as k, d.hours / count(*) over (partition by d.id) as h
      from done d join public.time_log_items i on i.time_log_id = d.id
    union all
    select d.wbs_item_id, d.hours from done d
     where d.work_type = 'wbs' and d.wbs_item_id is not null
       and not exists (select 1 from public.time_log_items i where i.time_log_id = d.id)
    union all
    select coalesce(d.cms_task_id, d.bug_id, d.release_id), d.hours from done d
     where d.work_type in ('cms', 'bug', 'qa') and coalesce(d.cms_task_id, d.bug_id, d.release_id) is not null
  )
  select coalesce(jsonb_object_agg(k::text, h), '{}'::jsonb)
    from (select k, round(sum(h), 4) as h from per_item where k is not null group by k) t;
$$;

revoke all on function public.time_log_stop_at(uuid, timestamptz, text) from public, anon;
revoke all on function public.time_log_stop(uuid, text) from public, anon;
grant execute on function public.time_log_stop_at(uuid, timestamptz, text) to authenticated;
grant execute on function public.time_log_stop(uuid, text) to authenticated;
grant execute on function public.time_log_item_hours(uuid) to authenticated;
