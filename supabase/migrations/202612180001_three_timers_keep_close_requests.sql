-- Two fixes (staging first).
--
-- 1. Timers: someone may run timers on up to 3 projects at once, one per
--    project. Before, the database allowed one open (running or paused) timer
--    per person. Starting a 4th, or a 2nd on the same project, is refused with
--    a plain message; switching task on a project stops that project's timer
--    and starts the new task at the same moment, as before.
--
-- 2. New builds: a bug whose close is waiting for the Team Lead (pending_tl,
--    e.g. marked "Not a bug") keeps that status, and its reason, when it moves
--    to the new build. Before, it was reset to Open and the reason was cleared.
--
-- Changes no existing data. Functions and one index only.
-- Undo: design-plans/three-timers-rollback.sql

-- ---------- timers ----------
drop index if exists public.time_logs_one_open_per_user;
create unique index if not exists time_logs_one_open_per_project
  on public.time_logs (user_id, project_id) where status in ('running','paused');

CREATE OR REPLACE FUNCTION public.time_log_start_work(p_project uuid, p_work_type text, p_item uuid, p_label text, p_log_date date, p_note text, p_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_items uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v public.time_logs;
  v_start timestamptz := least(now(), coalesce(p_started_at, now()));
  v_items uuid[];
begin
  if not public.can_write() then raise exception 'Your role can''t log time'; end if;
  -- up to 3 open timers, one per project (the lock makes two quick starts wait for each other)
  perform pg_advisory_xact_lock(hashtextextended('time_log_open:' || auth.uid()::text, 0));
  if exists (select 1 from public.time_logs where user_id = auth.uid() and status in ('running','paused') and project_id = p_project) then
    raise exception 'You already have a timer on this project. Switch it to the new task, or stop it first';
  end if;
  if (select count(*) from public.time_logs where user_id = auth.uid() and status in ('running','paused')) >= 3 then
    raise exception 'You can run timers on up to 3 projects at once. Stop one first';
  end if;
  if not public.can_log_time_on(p_project) then
    raise exception 'Not a member of this project';
  end if;
  if p_work_type not in ('wbs', 'cms', 'bug', 'qa', 'other') then
    raise exception 'Choose what you are working on';
  end if;
  if p_work_type = 'other' and coalesce(nullif(trim(p_note), ''), '') = '' then
    raise exception 'Add a short note on what you are working on';
  end if;

  if p_work_type in ('wbs', 'bug') then
    select array_agg(distinct x) into v_items from unnest(coalesce(p_items, '{}'::uuid[]) || p_item) x where x is not null;
    if v_items is null then
      raise exception '%', case when p_work_type = 'wbs' then 'Choose a WBS task on this project' else 'Choose a bug on this project' end;
    end if;
    if p_work_type = 'wbs' and (select count(*) from public.wbs_items w
         where w.id = any(v_items) and w.project_id = p_project and w.type <> 'milestone') <> cardinality(v_items) then
      raise exception 'Choose WBS tasks on this project';
    end if;
    if p_work_type = 'bug' and (select count(*) from public.bugs b join public.releases r on r.id = b.release_id
         where b.id = any(v_items) and r.project_id = p_project) <> cardinality(v_items) then
      raise exception 'Choose bugs on this project';
    end if;
  end if;

  insert into public.time_logs (user_id, project_id, work_type, work_label, wbs_item_id, cms_task_id, bug_id, release_id,
                                source, status, started_at, resumed_at, log_date, note)
  values (auth.uid(), p_project, p_work_type,
          case when p_work_type = 'other' then coalesce(p_label, 'general') end,
          case when p_work_type = 'wbs' then coalesce(p_item, v_items[1]) end,
          case when p_work_type = 'cms' then p_item end,
          case when p_work_type = 'bug' then coalesce(p_item, v_items[1]) end,
          case when p_work_type = 'qa'  then p_item end,
          'timer', 'running', v_start, v_start, coalesce(p_log_date, current_date), nullif(trim(p_note), ''))
  returning id into v.id;
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v_start);

  if p_work_type = 'wbs' then
    insert into public.time_log_items (time_log_id, wbs_item_id) select v.id, unnest(v_items);
    update public.wbs_items set status = 'in_progress' where id = any(v_items) and status = 'not_started';
  elsif p_work_type = 'bug' then
    insert into public.time_log_bugs (time_log_id, bug_id) select v.id, unnest(v_items);
  elsif p_work_type = 'cms' then
    update public.cms_tasks set status = 'in_progress' where id = p_item and status = 'todo';
  end if;

  select * into v from public.time_logs where id = v.id;
  return to_jsonb(v) || jsonb_build_object('item_ids', to_jsonb(coalesce(v_items, '{}'::uuid[])));
end; $function$;

CREATE OR REPLACE FUNCTION public.time_log_start(p_project uuid, p_wbs uuid, p_log_date date, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v public.time_logs;
begin
  if not public.can_write() then raise exception 'Your role can''t log time'; end if;
  -- up to 3 open timers, one per project (the lock makes two quick starts wait for each other)
  perform pg_advisory_xact_lock(hashtextextended('time_log_open:' || auth.uid()::text, 0));
  if exists (select 1 from public.time_logs where user_id = auth.uid() and status in ('running','paused') and project_id = p_project) then
    raise exception 'You already have a timer on this project. Switch it to the new task, or stop it first';
  end if;
  if (select count(*) from public.time_logs where user_id = auth.uid() and status in ('running','paused')) >= 3 then
    raise exception 'You can run timers on up to 3 projects at once. Stop one first';
  end if;
  if not public.can_log_time_on(p_project) then
    raise exception 'Not a member of this project';
  end if;
  insert into public.time_logs (user_id, project_id, wbs_item_id, source, status, started_at, resumed_at, log_date, note)
  values (auth.uid(), p_project, p_wbs, 'timer', 'running', now(), now(), coalesce(p_log_date, current_date), nullif(p_note, ''))
  returning * into v;
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v.started_at);
  return to_jsonb(v);
end; $function$;

-- ---------- bugs moved to a new build ----------
CREATE OR REPLACE FUNCTION public.move_bugs_to_release(p_to_release uuid, p_prior_ids uuid[], p_moved_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_moved int := 0;
  v_pending int := 0;
  v_unresolved int := 0;
begin
  -- authz: caller must own / QA / manage the TARGET release (never trust p_moved_by)
  if not (
    public.is_admin()
    or exists (
      select 1 from public.releases r
      left join public.projects pr on pr.id = r.project_id
      where r.id = p_to_release
        and ( r.submitted_by_id = auth.uid()
           or r.assigned_qa = auth.uid()
           or public.manages_project(r.project_id) )
    )
  ) then
    raise exception 'Not authorized to move bugs onto this release';
  end if;

  if p_to_release is null or p_prior_ids is null or array_length(p_prior_ids, 1) is null then
    return jsonb_build_object('moved', 0, 'pendingVerify', 0, 'unresolved', 0);
  end if;

  -- integrity: every prior must belong to the SAME stream (project + platform +
  -- component) as the target. Without this, an authorized submitter of release B
  -- could pass arbitrary prior UUIDs and close + raid the bugs of unrelated
  -- releases in other projects. This mirrors the app's own "priors" selection.
  if exists (
    select 1 from public.releases r, public.releases t
    where t.id = p_to_release and r.id = any(p_prior_ids)
      and ( r.project_id is distinct from t.project_id
         or r.platform   is distinct from t.platform
         or coalesce(r.component,'') is distinct from coalesce(t.component,'') )
  ) then
    raise exception 'Prior releases must be in the same project/platform stream as the target';
  end if;

  update releases set status = 'closed', closed_at = now()
    where id = any(p_prior_ids) and status <> 'closed';

  with moved as (
    update bugs b
      set release_id = p_to_release,
          carried_forward = true,
          iteration = coalesce(b.iteration, 1) + 1,
          carried_from_release_id = b.release_id,
          -- fixed stays fixed (QA re-checks it); a close waiting for the Team Lead
          -- stays waiting, with its reason; everything else is open again
          status = case when b.status in ('fixed', 'pending_tl') then b.status else 'open' end,
          resolution = case when b.status = 'pending_tl' then b.resolution end,
          resolution_by_id = case when b.status = 'pending_tl' then b.resolution_by_id end,
          resolution_note = case when b.status = 'pending_tl' then b.resolution_note end,
          resolution_at = case when b.status = 'pending_tl' then b.resolution_at end
      where b.release_id = any(p_prior_ids)
        and b.status <> 'verified'
        and b.release_id <> p_to_release
      returning b.id, b.status
  ),
  hist as (
    insert into bug_history (bug_id, release_id, action, new_status, moved_by, notes)
    -- attribute to the authenticated caller, not the client-supplied p_moved_by
    -- (which could be spoofed); fall back to p_moved_by only for service-role calls
    -- where auth.uid() is null.
    select m.id, p_to_release, 'carried_forward', m.status, coalesce(auth.uid(), p_moved_by), 'Moved from a superseded build'
    from moved m
    returning 1
  )
  select count(*),
         count(*) filter (where status = 'fixed'),
         count(*) filter (where status = 'open')
    into v_moved, v_pending, v_unresolved
    from moved;

  return jsonb_build_object('moved', v_moved, 'pendingVerify', v_pending, 'unresolved', v_unresolved,
                            'awaitingLead', v_moved - v_pending - v_unresolved);
end;
$function$;
