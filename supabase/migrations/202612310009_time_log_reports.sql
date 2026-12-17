-- ============================================================
-- Time log reports and unassigned time (design-plans/time-log-reports-plan.md, stage 1)
--
-- 1) Unassigned time: a finished log under Alpha development, Backend
--    development or Beta integration that isn't on a WBS task yet. The person
--    who logged it can move it to WBS task(s) on the same project once the task
--    exists, and move it back. The original category is kept
--    (time_logs.original_label) and every move is recorded (time_log_moves).
--    Hours, dates and times never change.
-- 2) Reports: totals are grouped in the database. Each role sees only logs it
--    can already see (can_see_time_log), narrowed to its report scope.
--
-- No existing record is changed: original_label starts empty on every log.
-- Rollback: design-plans/time-log-reports-rollback.sql
-- ============================================================

alter table public.time_logs add column if not exists original_label text;

create table if not exists public.time_log_moves (
  id uuid primary key default gen_random_uuid(),
  time_log_id uuid not null references public.time_logs(id) on delete cascade,
  action text not null check (action in ('move', 'move_back')),
  from_label text not null,
  wbs_item_ids uuid[] not null default '{}',
  moved_by uuid not null references public.profiles(id),
  moved_at timestamptz not null default now()
);
create index if not exists time_log_moves_log_idx on public.time_log_moves (time_log_id, moved_at desc);

alter table public.time_log_moves enable row level security;
grant select on public.time_log_moves to authenticated;
-- history follows the log's visibility; written only by the move RPCs
drop policy if exists "time_log_moves_select" on public.time_log_moves;
create policy "time_log_moves_select" on public.time_log_moves for select to authenticated
  using (exists (select 1 from public.time_logs l
                 where l.id = time_log_id and public.can_see_time_log(l.user_id, l.project_id)));

-- the three categories used while the WBS task doesn't exist yet
create or replace function public.is_unassigned_label(p_label text) returns boolean
  language sql immutable set search_path = public as $$
  select coalesce(p_label in ('alpha_development', 'backend_development', 'beta_integration'), false);
$$;

-- ---------- move to WBS task(s) ----------
create or replace function public.time_log_move_to_wbs(p_log uuid, p_items uuid[]) returns void
  language plpgsql security definer set search_path = public as $$
declare
  l public.time_logs;
  v_items uuid[];
  v_item uuid;
begin
  select * into l from public.time_logs where id = p_log for update;
  if l.id is null or l.user_id is distinct from auth.uid() then
    raise exception 'Only the person who logged this time can move it';
  end if;
  if l.status <> 'completed' or l.hours is null then
    raise exception 'Only finished time can be moved. Stop the timer first.';
  end if;
  if l.work_type <> 'other' or not public.is_unassigned_label(l.work_label) then
    raise exception 'Only Alpha development, Backend development or Beta integration time can be moved';
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_items from unnest(p_items) x where x is not null;
  if cardinality(v_items) = 0 then raise exception 'Choose at least one WBS task'; end if;
  foreach v_item in array v_items loop
    if not exists (select 1 from public.wbs_items w
                    where w.id = v_item and w.project_id = l.project_id and w.type <> 'milestone') then
      raise exception 'Choose WBS tasks on this project';
    end if;
    if not coalesce(public.can_time_wbs(v_item), false) then
      raise exception 'That task is on another platform or assigned to someone else. Move time to your own tasks.';
    end if;
  end loop;

  -- keep the category, then point the log at the first task (the work trigger sets the title)
  update public.time_logs
     set original_label = l.work_label, work_type = 'wbs', wbs_item_id = v_items[1]
   where id = p_log;
  -- every task in the list; the hours split evenly, the same as the timer
  insert into public.time_log_items (time_log_id, wbs_item_id)
  select p_log, x from unnest(v_items) x
  on conflict do nothing;

  insert into public.time_log_moves (time_log_id, action, from_label, wbs_item_ids, moved_by)
  values (p_log, 'move', l.work_label, v_items, auth.uid());
end; $$;

-- ---------- move back to the original category ----------
create or replace function public.time_log_move_back(p_log uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  l public.time_logs;
  v_items uuid[];
begin
  select * into l from public.time_logs where id = p_log for update;
  if l.id is null or l.user_id is distinct from auth.uid() then
    raise exception 'Only the person who logged this time can move it back';
  end if;
  if l.original_label is null or l.work_type <> 'wbs' then
    raise exception 'This time was not moved from another category';
  end if;

  select coalesce(array_agg(wbs_item_id), '{}') into v_items from public.time_log_items where time_log_id = p_log;
  delete from public.time_log_items where time_log_id = p_log;
  -- the work trigger clears the task link and sets the category's title
  update public.time_logs
     set work_type = 'other', work_label = l.original_label, original_label = null
   where id = p_log;

  insert into public.time_log_moves (time_log_id, action, from_label, wbs_item_ids, moved_by)
  values (p_log, 'move_back', l.original_label, v_items, auth.uid());
end; $$;

-- ---------- report scope ----------
-- On top of can_see_time_log (never wider than today):
--   Admin, Manager, PM   everything they can see (PMs aren't added to projects;
--                        they see every project today)
--   Team Lead            logs by their team's members, or on their team's projects
--   everyone else        their own logs
create or replace function public.in_time_report_scope(p_user uuid, p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.can_see_time_log(p_user, p_project) and (
    case coalesce(public.my_role(), '')
      when 'Admin' then true
      when 'Manager' then true
      when 'Project Manager' then true
      when 'Team Lead' then (select team_id from public.profiles where id = p_user) = public.my_team()
                         or (select team_id from public.projects where id = p_project) = public.my_team()
      else p_user = auth.uid()
    end);
$$;

-- ---------- report rows ----------
-- Finished logs in [p_from, p_to] by log_date, grouped by person, day, project and
-- what was worked on. A log on several WBS tasks splits its hours evenly.
-- kind: wbs | cms | bug | qa | other; label: the category for 'other' work.
create or replace function public.time_log_report(
  p_from date, p_to date,
  p_team uuid default null, p_user uuid default null, p_project uuid default null
) returns table (
  user_id uuid, team_id uuid, project_id uuid, log_date date,
  kind text, label text, module text, wbs_item_id uuid,
  unassigned boolean, moved boolean, hours numeric, logs bigint
)
  language sql stable security definer set search_path = public as $$
  with base as (
    select l.*, pr.team_id as person_team
      from public.time_logs l
      join public.profiles pr on pr.id = l.user_id
     where l.status = 'completed' and l.hours is not null
       and l.log_date between p_from and p_to
       and (p_user is null or l.user_id = p_user)
       and (p_project is null or l.project_id = p_project)
       and (p_team is null or pr.team_id = p_team)
       and public.in_time_report_scope(l.user_id, l.project_id)
  ),
  split as (
    select b.id, b.user_id, b.person_team, b.project_id, b.log_date, b.work_type, b.work_label, b.original_label,
           case when b.work_type = 'wbs' then coalesce(i.wbs_item_id, b.wbs_item_id) end as item,
           b.hours / greatest(count(i.wbs_item_id) over (partition by b.id), 1) as h
      from base b
      left join public.time_log_items i on i.time_log_id = b.id
  )
  select s.user_id, s.person_team, s.project_id, s.log_date,
         s.work_type, case when s.work_type = 'other' then s.work_label end,
         w.module, s.item,
         s.work_type = 'other' and public.is_unassigned_label(s.work_label),
         s.original_label is not null,
         sum(s.h), count(distinct s.id)
    from split s
    left join public.wbs_items w on w.id = s.item
   group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10;
$$;

-- hours and people per month, for the trend (p_months months ending with p_to's month)
create or replace function public.time_log_report_months(
  p_to date, p_months int default 6,
  p_team uuid default null, p_user uuid default null, p_project uuid default null
) returns table (month date, hours numeric, people bigint)
  language sql stable security definer set search_path = public as $$
  with m as (
    select (date_trunc('month', p_to) - make_interval(months => g))::date as month
      from generate_series(0, greatest(least(p_months, 24), 1) - 1) g
  ),
  l as (
    select date_trunc('month', t.log_date)::date as month, t.hours, t.user_id
      from public.time_logs t
      join public.profiles pr on pr.id = t.user_id
     where t.status = 'completed' and t.hours is not null
       and t.log_date >= (date_trunc('month', p_to) - make_interval(months => greatest(least(p_months, 24), 1) - 1))::date
       and t.log_date < (date_trunc('month', p_to) + interval '1 month')::date
       and (p_user is null or t.user_id = p_user)
       and (p_project is null or t.project_id = p_project)
       and (p_team is null or pr.team_id = p_team)
       and public.in_time_report_scope(t.user_id, t.project_id)
  )
  select m.month, coalesce(sum(l.hours), 0), count(distinct l.user_id)
    from m left join l on l.month = m.month
   group by m.month order by m.month;
$$;

-- Developers and QA in the report's scope (for "members with no time logs").
-- People who have left or are waiting for approval are not counted.
create or replace function public.time_report_people(
  p_team uuid default null, p_user uuid default null, p_project uuid default null
) returns table (id uuid, name text, role text, team_id uuid)
  language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.role, p.team_id
    from public.profiles p
   where p.role in ('Developer', 'QA')
     and p.left_at is null and not coalesce(p.pending_approval, false)
     and (p_team is null or p.team_id = p_team)
     and (p_user is null or p.id = p_user)
     and (p_project is null or exists (select 1 from public.project_members m where m.project_id = p_project and m.user_id = p.id))
     and case coalesce(public.my_role(), '')
           when 'Admin' then true
           when 'Manager' then true
           when 'Project Manager' then true
           when 'Team Lead' then p.team_id = public.my_team()
           else p.id = auth.uid()
         end;
$$;

-- Unassigned logs in scope, all dates (Home). p_include_moved also returns
-- the caller's own moved logs, so they can move them back.
create or replace function public.time_log_unassigned(p_include_moved boolean default false)
returns table (
  id uuid, user_id uuid, project_id uuid, log_date date, label text,
  hours numeric, note text, started_at timestamptz, ended_at timestamptz,
  moved boolean, work_title text
)
  language sql stable security definer set search_path = public as $$
  select l.id, l.user_id, l.project_id, l.log_date,
         coalesce(l.original_label, l.work_label), l.hours, l.note, l.started_at, l.ended_at,
         l.original_label is not null, l.work_title
    from public.time_logs l
   where l.status = 'completed' and l.hours is not null
     and ((l.work_type = 'other' and public.is_unassigned_label(l.work_label))
          or (p_include_moved and l.original_label is not null and l.user_id = auth.uid()))
     and public.in_time_report_scope(l.user_id, l.project_id)
   order by l.log_date desc, l.started_at desc nulls last;
$$;

revoke all on function public.time_log_move_to_wbs(uuid, uuid[]) from public, anon;
revoke all on function public.time_log_move_back(uuid) from public, anon;
revoke all on function public.in_time_report_scope(uuid, uuid) from public, anon;
revoke all on function public.time_log_report(date, date, uuid, uuid, uuid) from public, anon;
revoke all on function public.time_log_report_months(date, int, uuid, uuid, uuid) from public, anon;
revoke all on function public.time_report_people(uuid, uuid, uuid) from public, anon;
revoke all on function public.time_log_unassigned(boolean) from public, anon;
grant execute on function public.is_unassigned_label(text) to authenticated;
grant execute on function public.time_log_move_to_wbs(uuid, uuid[]) to authenticated;
grant execute on function public.time_log_move_back(uuid) to authenticated;
grant execute on function public.in_time_report_scope(uuid, uuid) to authenticated;
grant execute on function public.time_log_report(date, date, uuid, uuid, uuid) to authenticated;
grant execute on function public.time_log_report_months(date, int, uuid, uuid, uuid) to authenticated;
grant execute on function public.time_report_people(uuid, uuid, uuid) to authenticated;
grant execute on function public.time_log_unassigned(boolean) to authenticated;
