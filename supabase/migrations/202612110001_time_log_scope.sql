-- ============================================================
-- Log time only on your own work.
--
-- Several developers share a project (one on Mobile, one on Web, …). Time can
-- now only be logged on:
--   WBS task  — a developer: a task assigned to them, or an unassigned task on a
--               platform they build for (the platforms of builds they submitted
--               on this project, or of tasks assigned to them), or one with no
--               platform. A developer with no builds/tasks yet isn't limited.
--               Tasks assigned to someone else are out.
--   bug       — a developer: bugs on builds they submitted.
--               QA: bugs on builds assigned to them (or not yet assigned).
--   build     — QA: builds assigned to them, or not yet assigned.
-- The project's managers (Admin, Team Lead, Project Manager) can log on anything.
-- Checked on every new log or change of work (timer, Switch, manual entry) and
-- on the task / bug lists of a log; existing logs are left as they are.
-- ============================================================

-- platforms (normalized) the current user builds for on a project
create or replace function public.my_build_platforms(p_project uuid) returns text[]
  language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x), '{}'::text[]) from (
    select lower(trim(r.wbs_platform_type)) as x from public.releases r
     where r.project_id = p_project and r.submitted_by_id = auth.uid() and coalesce(trim(r.wbs_platform_type), '') <> ''
    union
    select lower(trim(w.platform_type)) from public.wbs_items w
     where w.project_id = p_project and w.assigned_to = auth.uid() and coalesce(trim(w.platform_type), '') <> ''
  ) t;
$$;

create or replace function public.can_time_wbs(p_item uuid) returns boolean
  language plpgsql stable security definer set search_path = public as $$
declare w public.wbs_items; mine text[];
begin
  select * into w from public.wbs_items where id = p_item;
  if w is null then return false; end if;
  if auth.uid() is null or public.manages_project(w.project_id) or public.my_role() <> 'Developer' then return true; end if;
  if w.assigned_to = auth.uid() then return true; end if;
  if w.assigned_to is not null then return false; end if;          -- someone else's task
  if coalesce(trim(w.platform_type), '') = '' then return true; end if;
  mine := public.my_build_platforms(w.project_id);
  return cardinality(mine) = 0 or lower(trim(w.platform_type)) = any(mine);
end; $$;

create or replace function public.can_time_bug(p_bug uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select auth.uid() is null
      or public.manages_project(r.project_id)
      or (public.my_role() = 'QA' and (r.assigned_qa = auth.uid() or r.assigned_qa is null))
      or (public.my_role() <> 'QA' and r.submitted_by_id = auth.uid())
    from public.bugs b join public.releases r on r.id = b.release_id
   where b.id = p_bug;
$$;

create or replace function public.can_time_build(p_release uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select auth.uid() is null
      or public.manages_project(r.project_id)
      or r.assigned_qa = auth.uid()
      or (r.assigned_qa is null and public.my_role() = 'QA')
    from public.releases r where r.id = p_release;
$$;

-- runs after time_logs_work_guard (trigger names fire in alphabetical order)
create or replace function public.time_logs_scope_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE'
     and new.work_type is not distinct from old.work_type
     and new.wbs_item_id is not distinct from old.wbs_item_id
     and new.bug_id is not distinct from old.bug_id
     and new.release_id is not distinct from old.release_id then
    return new;
  end if;
  if new.work_type = 'wbs' and new.wbs_item_id is not null and not coalesce(public.can_time_wbs(new.wbs_item_id), false) then
    raise exception 'That task is on another platform or assigned to someone else. Log time on your own tasks.';
  elsif new.work_type = 'bug' and new.bug_id is not null and not coalesce(public.can_time_bug(new.bug_id), false) then
    raise exception 'You can only log time on bugs from builds you submitted.';
  elsif new.work_type = 'qa' and new.release_id is not null and not coalesce(public.can_time_build(new.release_id), false) then
    raise exception 'You can only log testing time on builds assigned to you.';
  end if;
  return new;
end; $$;
drop trigger if exists time_logs_work_scope_guard on public.time_logs;
create trigger time_logs_work_scope_guard
  before insert or update of work_type, wbs_item_id, bug_id, release_id on public.time_logs
  for each row execute function public.time_logs_scope_check();

-- the task / bug lists of a log follow the same rules
create or replace function public.time_log_items_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.time_logs l join public.wbs_items w on w.project_id = l.project_id
     where l.id = new.time_log_id and w.id = new.wbs_item_id and w.type <> 'milestone' and l.work_type = 'wbs'
  ) then
    raise exception 'Choose WBS tasks on this project';
  end if;
  if not coalesce(public.can_time_wbs(new.wbs_item_id), false) then
    raise exception 'One of those tasks is on another platform or assigned to someone else.';
  end if;
  return new;
end; $$;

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
  if not coalesce(public.can_time_bug(new.bug_id), false) then
    raise exception 'You can only log time on bugs from builds you submitted.';
  end if;
  return new;
end; $$;

revoke all on function public.time_logs_scope_check() from public, anon;
grant execute on function public.my_build_platforms(uuid) to authenticated;
grant execute on function public.can_time_wbs(uuid) to authenticated;
grant execute on function public.can_time_bug(uuid) to authenticated;
grant execute on function public.can_time_build(uuid) to authenticated;
