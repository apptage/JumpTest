-- ============================================================
-- Time logs record WHAT the time was spent on, not just the project.
--
-- Every log now has a work type and the item it was spent on:
--   wbs    a WBS task (any tab)             → wbs_item_id
--   cms    a CMS task                       → cms_task_id
--   bug    fixing / retesting a bug         → bug_id
--   qa     testing a build                  → release_id
--   other  meeting, code review, research…  → work_label (+ note)
-- work_title keeps a snapshot of the item's name ("Login screen", "v1.0.4"), so
-- reports still read right after the item is renamed or deleted.
--
-- The item must belong to the log's project; a database trigger checks it on
-- every new log. Links use ON DELETE SET NULL so deleting a task never deletes
-- the hours worked on it (the snapshot title stays).
--
-- Older writers keep working unchanged: time_log_start (Chrome extension) and
-- plain manual inserts become 'wbs' when they carry a WBS task, else
-- 'other' / 'general'.
--
-- New RPCs:
--   time_log_start_work  start a timer on a piece of work
--   time_log_switch      stop the running timer and start on other work at the
--                        same instant (no gap, no overlap)
--   time_log_item_hours  hours logged per item on a project (WBS / CMS rows)
-- Starting a timer on a "Not started" WBS task or a "To do" CMS task moves it to
-- In progress. Nothing ever moves to Completed from the timer.
-- ============================================================

alter table public.time_logs add column if not exists work_type   text;
alter table public.time_logs add column if not exists work_label  text;
alter table public.time_logs add column if not exists work_title  text;
alter table public.time_logs add column if not exists cms_task_id uuid references public.cms_tasks(id) on delete set null;
alter table public.time_logs add column if not exists bug_id      uuid references public.bugs(id) on delete set null;
alter table public.time_logs add column if not exists release_id  uuid references public.releases(id) on delete set null;

-- backfill existing logs
update public.time_logs l
   set work_type = 'wbs', work_title = coalesce(l.work_title, w.title)
  from public.wbs_items w
 where l.work_type is null and l.wbs_item_id = w.id;
update public.time_logs set work_type = 'other', work_label = coalesce(work_label, 'general')
 where work_type is null;

alter table public.time_logs alter column work_type set default 'other';
alter table public.time_logs alter column work_type set not null;
alter table public.time_logs drop constraint if exists time_logs_work_type_chk;
alter table public.time_logs add constraint time_logs_work_type_chk
  check (work_type in ('wbs', 'cms', 'bug', 'qa', 'other'));
alter table public.time_logs drop constraint if exists time_logs_work_label_chk;
alter table public.time_logs add constraint time_logs_work_label_chk
  check (work_label is null or work_label in ('general', 'meeting', 'code_review', 'research', 'planning', 'deployment', 'support', 'documentation'));

create index if not exists time_logs_wbs_item_idx on public.time_logs (wbs_item_id) where wbs_item_id is not null;
create index if not exists time_logs_cms_task_idx on public.time_logs (cms_task_id) where cms_task_id is not null;
create index if not exists time_logs_bug_idx      on public.time_logs (bug_id)      where bug_id is not null;
create index if not exists time_logs_release_idx  on public.time_logs (release_id)  where release_id is not null;

-- label shown for each 'other' kind (also used for the snapshot title)
create or replace function public.time_log_work_label_text(p_label text) returns text
  language sql immutable as $$
  select case p_label
    when 'meeting' then 'Meeting'
    when 'code_review' then 'Code review'
    when 'research' then 'Research / R&D'
    when 'planning' then 'Planning'
    when 'deployment' then 'Deployment'
    when 'support' then 'Support'
    when 'documentation' then 'Documentation'
    else 'General'
  end;
$$;

-- ---------- the work check: right link for the type, on the same project ----------
create or replace function public.time_logs_check_work() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  v_title text;
begin
  -- older writers: a WBS task means WBS work
  if tg_op = 'INSERT' and new.work_type = 'other' and new.wbs_item_id is not null then
    new.work_type := 'wbs';
  end if;

  -- links of other types are cleared so each log points at one thing
  if new.work_type <> 'wbs' then new.wbs_item_id := null; end if;
  if new.work_type <> 'cms' then new.cms_task_id := null; end if;
  if new.work_type <> 'bug' then new.bug_id := null; end if;
  if new.work_type <> 'qa'  then new.release_id := null; end if;
  if new.work_type <> 'other' then new.work_label := null; end if;

  -- a deleted item (ON DELETE SET NULL) leaves the log as it was; only a new log
  -- or a change of work has to name a valid item
  if tg_op = 'UPDATE'
     and new.work_type is not distinct from old.work_type
     and new.project_id is not distinct from old.project_id
     and (new.wbs_item_id is null or new.wbs_item_id is not distinct from old.wbs_item_id)
     and (new.cms_task_id is null or new.cms_task_id is not distinct from old.cms_task_id)
     and (new.bug_id is null or new.bug_id is not distinct from old.bug_id)
     and (new.release_id is null or new.release_id is not distinct from old.release_id)
     and new.work_label is not distinct from old.work_label then
    return new;
  end if;

  if new.work_type = 'wbs' then
    select w.title into v_title from public.wbs_items w
     where w.id = new.wbs_item_id and w.project_id = new.project_id and w.type <> 'milestone';
    if not found then raise exception 'Choose a WBS task on this project'; end if;
  elsif new.work_type = 'cms' then
    select t.title into v_title from public.cms_tasks t
     where t.id = new.cms_task_id and t.project_id = new.project_id;
    if not found then raise exception 'Choose a CMS task on this project'; end if;
  elsif new.work_type = 'bug' then
    select b.title into v_title from public.bugs b join public.releases r on r.id = b.release_id
     where b.id = new.bug_id and r.project_id = new.project_id;
    if not found then raise exception 'Choose a bug on this project'; end if;
  elsif new.work_type = 'qa' then
    select 'Testing ' || coalesce(nullif(r.component, '') || ' ', '') || 'v' || regexp_replace(coalesce(r.version, ''), '^[vV]', '')
      into v_title from public.releases r
     where r.id = new.release_id and r.project_id = new.project_id;
    if not found then raise exception 'Choose a build on this project'; end if;
  else
    new.work_label := coalesce(new.work_label, 'general');
    v_title := public.time_log_work_label_text(new.work_label);
  end if;

  new.work_title := v_title;
  return new;
end;
$$;

drop trigger if exists time_logs_work_guard on public.time_logs;
create trigger time_logs_work_guard
  before insert or update of work_type, work_label, wbs_item_id, cms_task_id, bug_id, release_id, project_id
  on public.time_logs
  for each row execute function public.time_logs_check_work();

-- the work-type trigger now owns the WBS check too (same rule, kept in one place)
drop trigger if exists time_logs_wbs_guard on public.time_logs;

-- ---------- start a timer on a piece of work ----------
-- p_item: the WBS task / CMS task / bug / build id (null for 'other')
create or replace function public.time_log_start_work(
  p_project uuid, p_work_type text, p_item uuid, p_label text, p_log_date date, p_note text,
  p_started_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.time_logs;
  v_start timestamptz := least(now(), coalesce(p_started_at, now()));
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

  insert into public.time_logs (user_id, project_id, work_type, work_label, wbs_item_id, cms_task_id, bug_id, release_id,
                                source, status, started_at, resumed_at, log_date, note)
  values (auth.uid(), p_project, p_work_type,
          case when p_work_type = 'other' then coalesce(p_label, 'general') end,
          case when p_work_type = 'wbs' then p_item end,
          case when p_work_type = 'cms' then p_item end,
          case when p_work_type = 'bug' then p_item end,
          case when p_work_type = 'qa'  then p_item end,
          'timer', 'running', v_start, v_start, coalesce(p_log_date, current_date), nullif(trim(p_note), ''))
  returning * into v;                                  -- the work trigger validates the item
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v_start);

  -- picking up a task that hasn't started moves it to In progress
  if p_work_type = 'wbs' then
    update public.wbs_items set status = 'in_progress' where id = p_item and status = 'not_started';
  elsif p_work_type = 'cms' then
    update public.cms_tasks set status = 'in_progress' where id = p_item and status = 'todo';
  end if;

  return to_jsonb(v);
end; $$;

-- ---------- switch: stop now, start on other work at the same instant ----------
create or replace function public.time_log_switch(
  p_id uuid, p_ended_at timestamptz, p_stop_note text,
  p_project uuid, p_work_type text, p_item uuid, p_label text, p_log_date date, p_note text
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
  -- the new stretch starts where the old one ended (a paused timer: now)
  v_at := case when v_old.status = 'running'
               then coalesce((v_stop -> 'log' ->> 'ended_at')::timestamptz, least(now(), coalesce(p_ended_at, now())))
               else now() end;
  v_new := public.time_log_start_work(p_project, p_work_type, p_item, p_label, p_log_date, p_note, v_at);
  return jsonb_build_object('stopped', v_stop, 'log', v_new);
end; $$;

-- ---------- hours per item on a project (completed logs, caller's RLS) ----------
create or replace function public.time_log_item_hours(p_project uuid) returns jsonb
  language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_object_agg(k, h), '{}'::jsonb) from (
    select coalesce(wbs_item_id, cms_task_id, bug_id, release_id)::text as k, round(sum(hours), 2) as h
      from public.time_logs
     where project_id = p_project and status = 'completed' and hours is not null
       and coalesce(wbs_item_id, cms_task_id, bug_id, release_id) is not null
     group by 1
  ) t;
$$;

revoke all on function public.time_logs_check_work() from public, anon;
revoke all on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz) from public, anon;
revoke all on function public.time_log_switch(uuid, timestamptz, text, uuid, text, uuid, text, date, text) from public, anon;
revoke all on function public.time_log_item_hours(uuid) from public, anon;
grant execute on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz) to authenticated;
grant execute on function public.time_log_switch(uuid, timestamptz, text, uuid, text, uuid, text, date, text) to authenticated;
grant execute on function public.time_log_item_hours(uuid) to authenticated;
grant execute on function public.time_log_work_label_text(text) to authenticated;
