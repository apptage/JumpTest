-- ============================================================
-- One timer on several bugs ("fixing these 3 bugs").
--
-- time_log_bugs lists every bug a 'bug' time log covers, like time_log_items
-- does for WBS tasks. time_logs.bug_id stays set to the first bug, so older
-- readers keep working; work_title reads "Crash on login + 2 more".
-- Hours per bug: a log's hours are split evenly across its bugs.
-- time_log_start_work's p_items now also takes bug ids when the work is 'bug'.
-- ============================================================

create table if not exists public.time_log_bugs (
  time_log_id uuid not null references public.time_logs(id) on delete cascade,
  bug_id      uuid not null references public.bugs(id) on delete cascade,
  primary key (time_log_id, bug_id)
);
create index if not exists time_log_bugs_bug_idx on public.time_log_bugs (bug_id);

alter table public.time_log_bugs enable row level security;
grant select, insert, delete on public.time_log_bugs to authenticated;

drop policy if exists "time_log_bugs_select" on public.time_log_bugs;
create policy "time_log_bugs_select" on public.time_log_bugs for select to authenticated
  using (exists (select 1 from public.time_logs l
                 where l.id = time_log_id and public.can_see_time_log(l.user_id, l.project_id)));
drop policy if exists "time_log_bugs_insert" on public.time_log_bugs;
create policy "time_log_bugs_insert" on public.time_log_bugs for insert to authenticated
  with check (exists (select 1 from public.time_logs l where l.id = time_log_id and l.user_id = auth.uid()));
drop policy if exists "time_log_bugs_delete" on public.time_log_bugs;
create policy "time_log_bugs_delete" on public.time_log_bugs for delete to authenticated
  using (exists (select 1 from public.time_logs l where l.id = time_log_id and l.user_id = auth.uid()));

-- every bug must be on the log's project, and the log must be bug work
create or replace function public.time_log_bugs_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.time_logs l
      join public.releases r on r.project_id = l.project_id
      join public.bugs b on b.release_id = r.id
     where l.id = new.time_log_id and b.id = new.bug_id and l.work_type = 'bug'
  ) then
    raise exception 'Choose bugs on this project';
  end if;
  return new;
end; $$;
drop trigger if exists time_log_bugs_guard on public.time_log_bugs;
create trigger time_log_bugs_guard before insert on public.time_log_bugs
  for each row execute function public.time_log_bugs_check();

-- the title follows the bug list ("Crash on login + 2 more")
create or replace function public.time_log_refresh_bug_title(p_log uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare n int; v_first text;
begin
  select count(*), min(b.title) into n, v_first
    from public.time_log_bugs x join public.bugs b on b.id = x.bug_id
   where x.time_log_id = p_log;
  if n is null or n < 2 then return; end if;
  update public.time_logs set work_title = v_first || ' + ' || (n - 1) || ' more' where id = p_log;
end; $$;

create or replace function public.time_log_bugs_after() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  perform public.time_log_refresh_bug_title(coalesce(new.time_log_id, old.time_log_id));
  return null;
end; $$;
drop trigger if exists time_log_bugs_title on public.time_log_bugs;
create trigger time_log_bugs_title after insert or delete on public.time_log_bugs
  for each row execute function public.time_log_bugs_after();

-- existing bug logs get their one bug listed
insert into public.time_log_bugs (time_log_id, bug_id)
select l.id, l.bug_id from public.time_logs l
 where l.work_type = 'bug' and l.bug_id is not null
on conflict do nothing;

-- ---------- start with a list of tasks OR bugs ----------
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
end; $$;

-- ---------- hours per item: WBS logs and bug logs split evenly ----------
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
    select x.bug_id, d.hours / count(*) over (partition by d.id)
      from done d join public.time_log_bugs x on x.time_log_id = d.id
    union all
    select d.bug_id, d.hours from done d
     where d.work_type = 'bug' and d.bug_id is not null
       and not exists (select 1 from public.time_log_bugs x where x.time_log_id = d.id)
    union all
    select coalesce(d.cms_task_id, d.release_id), d.hours from done d
     where d.work_type in ('cms', 'qa') and coalesce(d.cms_task_id, d.release_id) is not null
  )
  select coalesce(jsonb_object_agg(k::text, h), '{}'::jsonb)
    from (select k, round(sum(h), 4) as h from per_item where k is not null group by k) t;
$$;

revoke all on function public.time_log_bugs_check() from public, anon;
revoke all on function public.time_log_bugs_after() from public, anon;
revoke all on function public.time_log_refresh_bug_title(uuid) from public, anon;
revoke all on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) from public, anon;
grant execute on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) to authenticated;
grant execute on function public.time_log_item_hours(uuid) to authenticated;
