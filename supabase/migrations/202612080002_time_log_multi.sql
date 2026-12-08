-- ============================================================
-- One timer on several WBS tasks (a whole module, or tasks picked together:
-- "Login, Sign up, Forgot password, Log out, Delete account").
--
-- time_log_items lists every WBS task a time log covers. A log on one task
-- has one row (or, for logs made before this, only time_logs.wbs_item_id).
-- time_logs.wbs_item_id stays set to the first task, so older readers keep
-- working, and work_title reads "Authentication · 5 tasks" (same module) or
-- "Login + 4 more".
--
-- Hours per task: a log's hours are split evenly across the tasks it covers,
-- so the per-task totals add up to the hours actually logged (2h on 4 tasks →
-- 0.5h each).
--
-- time_log_start_work and time_log_switch gain p_items (uuid[]): the tasks to
-- cover when the work type is 'wbs'. The old signatures are replaced.
-- ============================================================

create table if not exists public.time_log_items (
  time_log_id uuid not null references public.time_logs(id) on delete cascade,
  wbs_item_id uuid not null references public.wbs_items(id) on delete cascade,
  primary key (time_log_id, wbs_item_id)
);
create index if not exists time_log_items_item_idx on public.time_log_items (wbs_item_id);

alter table public.time_log_items enable row level security;
grant select, insert, delete on public.time_log_items to authenticated;

-- visible with the log
drop policy if exists "time_log_items_select" on public.time_log_items;
create policy "time_log_items_select" on public.time_log_items for select to authenticated
  using (exists (select 1 from public.time_logs l
                 where l.id = time_log_id and public.can_see_time_log(l.user_id, l.project_id)));
-- only the log's author adds or removes its tasks (manual entries; timers go through the RPCs)
drop policy if exists "time_log_items_insert" on public.time_log_items;
create policy "time_log_items_insert" on public.time_log_items for insert to authenticated
  with check (exists (select 1 from public.time_logs l where l.id = time_log_id and l.user_id = auth.uid()));
drop policy if exists "time_log_items_delete" on public.time_log_items;
create policy "time_log_items_delete" on public.time_log_items for delete to authenticated
  using (exists (select 1 from public.time_logs l where l.id = time_log_id and l.user_id = auth.uid()));

-- every task must be a WBS task (not a milestone) on the log's project, and the log must be WBS work
create or replace function public.time_log_items_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.time_logs l join public.wbs_items w on w.project_id = l.project_id
     where l.id = new.time_log_id and w.id = new.wbs_item_id and w.type <> 'milestone' and l.work_type = 'wbs'
  ) then
    raise exception 'Choose WBS tasks on this project';
  end if;
  return new;
end; $$;
drop trigger if exists time_log_items_guard on public.time_log_items;
create trigger time_log_items_guard before insert on public.time_log_items
  for each row execute function public.time_log_items_check();

-- the log's title follows its task list
create or replace function public.time_log_refresh_title(p_log uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  n int; v_first text; v_mods int; v_mod text;
begin
  select count(*), min(w.title), count(distinct coalesce(w.module, '')), min(coalesce(w.module, ''))
    into n, v_first, v_mods, v_mod
    from public.time_log_items i join public.wbs_items w on w.id = i.wbs_item_id
   where i.time_log_id = p_log;
  if n is null or n < 2 then return; end if;     -- one task: the work trigger's title stands
  update public.time_logs
     set work_title = case when v_mods = 1 and v_mod <> '' then v_mod || ' · ' || n || ' tasks'
                           else v_first || ' + ' || (n - 1) || ' more' end
   where id = p_log;
end; $$;

create or replace function public.time_log_items_after() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  perform public.time_log_refresh_title(coalesce(new.time_log_id, old.time_log_id));
  return null;
end; $$;
drop trigger if exists time_log_items_title on public.time_log_items;
create trigger time_log_items_title after insert or delete on public.time_log_items
  for each row execute function public.time_log_items_after();

-- existing WBS logs get their one task listed
insert into public.time_log_items (time_log_id, wbs_item_id)
select l.id, l.wbs_item_id from public.time_logs l
 where l.work_type = 'wbs' and l.wbs_item_id is not null
on conflict do nothing;

-- ---------- start / switch with a task list ----------
drop function if exists public.time_log_switch(uuid, timestamptz, text, uuid, text, uuid, text, date, text);
drop function if exists public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz);

create or replace function public.time_log_start_work(
  p_project uuid, p_work_type text, p_item uuid, p_label text, p_log_date date, p_note text,
  p_started_at timestamptz default null, p_items uuid[] default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.time_logs;
  v_start timestamptz := least(now(), coalesce(p_started_at, now()));
  v_items uuid[];
begin
  if not public.can_write() then raise exception 'Your role can''t log time'; end if;
  if exists (select 1 from public.time_logs where user_id = auth.uid() and status in ('running','paused')) then
    raise exception 'You already have a running or paused timer';
  end if;
  if not (public.manages_project(p_project) or public.is_project_member(p_project)
          or (select team_id from public.projects where id = p_project) = public.my_team()) then
    raise exception 'Not a member of this project';
  end if;
  if p_work_type not in ('wbs', 'cms', 'bug', 'qa', 'other') then
    raise exception 'Choose what you are working on';
  end if;
  if p_work_type = 'other' and coalesce(nullif(trim(p_note), ''), '') = '' then
    raise exception 'Add a short note on what you are working on';
  end if;

  -- WBS: the task list (p_items), or the single task
  if p_work_type = 'wbs' then
    select array_agg(distinct x) into v_items from unnest(coalesce(p_items, '{}'::uuid[]) || p_item) x where x is not null;
    if v_items is null then raise exception 'Choose a WBS task on this project'; end if;
    if (select count(*) from public.wbs_items w
         where w.id = any(v_items) and w.project_id = p_project and w.type <> 'milestone') <> cardinality(v_items) then
      raise exception 'Choose WBS tasks on this project';
    end if;
  end if;

  insert into public.time_logs (user_id, project_id, work_type, work_label, wbs_item_id, cms_task_id, bug_id, release_id,
                                source, status, started_at, resumed_at, log_date, note)
  values (auth.uid(), p_project, p_work_type,
          case when p_work_type = 'other' then coalesce(p_label, 'general') end,
          case when p_work_type = 'wbs' then coalesce(p_item, v_items[1]) end,
          case when p_work_type = 'cms' then p_item end,
          case when p_work_type = 'bug' then p_item end,
          case when p_work_type = 'qa'  then p_item end,
          'timer', 'running', v_start, v_start, coalesce(p_log_date, current_date), nullif(trim(p_note), ''))
  returning id into v.id;                              -- the work trigger validates the item
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v_start);

  if p_work_type = 'wbs' then
    insert into public.time_log_items (time_log_id, wbs_item_id) select v.id, unnest(v_items);
    -- picking up tasks that haven't started moves them to In progress
    update public.wbs_items set status = 'in_progress' where id = any(v_items) and status = 'not_started';
  elsif p_work_type = 'cms' then
    update public.cms_tasks set status = 'in_progress' where id = p_item and status = 'todo';
  end if;

  select * into v from public.time_logs where id = v.id;   -- with the final title
  return to_jsonb(v) || jsonb_build_object('item_ids', to_jsonb(coalesce(v_items, '{}'::uuid[])));
end; $$;

create or replace function public.time_log_switch(
  p_id uuid, p_ended_at timestamptz, p_stop_note text,
  p_project uuid, p_work_type text, p_item uuid, p_label text, p_log_date date, p_note text,
  p_items uuid[] default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old public.time_logs;
  v_stop jsonb;
  v_at timestamptz;
  v_new jsonb;
begin
  select * into v_old from public.time_logs where id = p_id and user_id = auth.uid() and status in ('running','paused');
  if v_old is null then raise exception 'No open timer to switch from'; end if;

  v_stop := public.time_log_stop_at(p_id, p_ended_at, p_stop_note);
  v_at := case when v_old.status = 'running'
               then coalesce((v_stop -> 'log' ->> 'ended_at')::timestamptz, least(now(), coalesce(p_ended_at, now())))
               else now() end;
  v_new := public.time_log_start_work(p_project, p_work_type, p_item, p_label, p_log_date, p_note, v_at, p_items);
  return jsonb_build_object('stopped', v_stop, 'log', v_new);
end; $$;

-- ---------- hours per item, with multi-task logs split evenly ----------
create or replace function public.time_log_item_hours(p_project uuid) returns jsonb
  language sql stable security invoker set search_path = public as $$
  with done as (
    select l.* from public.time_logs l
     where l.project_id = p_project and l.status = 'completed' and l.hours is not null
  ),
  per_item as (
    -- WBS logs: split across their tasks
    select i.wbs_item_id as k, d.hours / count(*) over (partition by d.id) as h
      from done d join public.time_log_items i on i.time_log_id = d.id
    union all
    -- WBS logs with no task list (should not happen after the backfill)
    select d.wbs_item_id, d.hours from done d
     where d.work_type = 'wbs' and d.wbs_item_id is not null
       and not exists (select 1 from public.time_log_items i where i.time_log_id = d.id)
    union all
    select coalesce(d.cms_task_id, d.bug_id, d.release_id), d.hours from done d
     where d.work_type in ('cms', 'bug', 'qa') and coalesce(d.cms_task_id, d.bug_id, d.release_id) is not null
  )
  select coalesce(jsonb_object_agg(k::text, h), '{}'::jsonb)
    from (select k, round(sum(h), 2) as h from per_item where k is not null group by k) t;
$$;

revoke all on function public.time_log_items_check() from public, anon;
revoke all on function public.time_log_items_after() from public, anon;
revoke all on function public.time_log_refresh_title(uuid) from public, anon;
revoke all on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) from public, anon;
revoke all on function public.time_log_switch(uuid, timestamptz, text, uuid, text, uuid, text, date, text, uuid[]) from public, anon;
grant execute on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) to authenticated;
grant execute on function public.time_log_switch(uuid, timestamptz, text, uuid, text, uuid, text, date, text, uuid[]) to authenticated;
grant execute on function public.time_log_item_hours(uuid) to authenticated;
