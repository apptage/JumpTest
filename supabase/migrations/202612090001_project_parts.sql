-- ============================================================
-- One project, several parts: Web, Mobile and/or CMS.
--
-- Until now projects.type was one of web / mobile / both / cms, and 'cms'
-- excluded the others, so a product with an app AND a landing page had to be
-- created twice ("VEVR" + "VEVR - Landing Page"), each owned by a different team.
--
--   projects.components   the parts this project has: any of web, mobile, cms
--   projects.cms_team_id  the team doing the CMS part (the CMS team). The Web and
--                         Mobile parts are done by the project's own team (team_id).
--
-- A project with Web/Mobile has a WBS and builds; a project with CMS has CMS
-- tasks and the CMS journey; a project with both has both. Only a CMS-only
-- project has no WBS.
--
-- projects.type and projects.platform are kept and filled in from components,
-- so older readers (Chrome extension, client links, reports) keep working:
--   web+mobile(+cms) → 'both', web(+cms) → 'web', mobile(+cms) → 'mobile',
--   cms only → 'cms'. A writer that still sets only `type` sets the parts from it.
--
-- The CMS team can work on the CMS part of a project it doesn't own (CMS tasks,
-- CMS journey, logging time), the same way the owning team works on the rest.
--
-- merge_projects(from, into) folds a duplicate CMS project into the app project:
-- its CMS tasks, CMS journey, time logs, members, resources, credentials and
-- client links move across, the app project gains the CMS part, and the emptied
-- duplicate is removed. Each merge is recorded in project_merges.
--
-- Existing data: every project gets the parts its current type means, with the
-- same team. Nothing moves; access stays as it is.
-- ============================================================

alter table public.projects add column if not exists components text[];
alter table public.projects add column if not exists cms_team_id uuid references public.teams(id) on delete set null;

create or replace function public.project_parts_from_type(p_type text) returns text[]
  language sql immutable as $$
  select case p_type
    when 'both' then array['mobile', 'web']
    when 'web' then array['web']
    when 'cms' then array['cms']
    else array['mobile']
  end;
$$;

create or replace function public.project_type_from_parts(p_parts text[]) returns text
  language sql immutable as $$
  select case
    when 'web' = any(p_parts) and 'mobile' = any(p_parts) then 'both'
    when 'web' = any(p_parts) then 'web'
    when 'mobile' = any(p_parts) then 'mobile'
    else 'cms'
  end;
$$;

create or replace function public.project_parts_label(p_parts text[]) returns text
  language sql immutable as $$
  select coalesce(nullif(array_to_string(array_remove(array[
    case when 'web' = any(p_parts) then 'Web' end,
    case when 'mobile' = any(p_parts) then 'Mobile' end,
    case when 'cms' = any(p_parts) then 'CMS' end], null), ' & '), ''), 'Mobile');
$$;

-- backfill: the parts the current type means; the CMS team of a CMS project is its own team
update public.projects
   set components = public.project_parts_from_type(type)
 where components is null or cardinality(components) = 0;
update public.projects set cms_team_id = team_id where type = 'cms' and cms_team_id is null;

alter table public.projects alter column components drop default;   -- the sync trigger fills it in
alter table public.projects alter column components set not null;
alter table public.projects drop constraint if exists projects_components_chk;
alter table public.projects add constraint projects_components_chk
  check (cardinality(components) > 0 and components <@ array['web', 'mobile', 'cms']);
create index if not exists projects_cms_team_idx on public.projects (cms_team_id) where cms_team_id is not null;

-- ---------- keep type / platform / WBS / CMS fields in step with the parts ----------
create or replace function public.projects_sync_parts() returns trigger
  language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.components is null or cardinality(new.components) = 0 then
      new.components := public.project_parts_from_type(new.type);   -- writer set only `type`
    end if;
  elsif new.components is not distinct from old.components and new.type is distinct from old.type then
    new.components := public.project_parts_from_type(new.type);     -- older writer changed `type`
  end if;

  new.components := array(select distinct c from unnest(new.components) c order by c);
  new.type := public.project_type_from_parts(new.components);
  new.platform := public.project_parts_label(new.components);

  if new.components = array['cms'] then
    new.wbs_enabled := false;                    -- only a CMS-only project has no WBS
    new.cms_team_id := new.team_id;              -- its own team does the CMS work
  end if;
  if 'cms' = any(new.components) then
    new.cms_kind := coalesce(new.cms_kind, 'website');
  else
    new.cms_kind := null;
    new.cms_team_id := null;
  end if;
  return new;
end;
$$;

drop trigger if exists projects_cms_no_wbs on public.projects;
drop trigger if exists projects_sync_parts on public.projects;
create trigger projects_sync_parts
  before insert or update of type, components, wbs_enabled, cms_kind, cms_team_id, team_id on public.projects
  for each row execute function public.projects_sync_parts();

-- the old free-text platform label now follows the parts (13 projects said "Both" for Mobile)
update public.projects set platform = public.project_parts_label(components)
 where platform is distinct from public.project_parts_label(components);

-- ---------- the CMS team works on the CMS part ----------
create or replace function public.in_cms_team(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects p
     where p.id = p_project and 'cms' = any(p.components)
       and p.cms_team_id is not null and p.cms_team_id = public.my_team()
  );
$$;

-- managing the CMS part: project managers, plus the CMS team's lead
create or replace function public.manages_cms(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.manages_project(p_project)
      or (public.my_role() = 'Team Lead' and public.in_cms_team(p_project));
$$;

create or replace function public.can_work_cms_project(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.can_write() and (
    public.manages_project(p_project)
    or public.is_project_member(p_project)
    or (select team_id from public.projects where id = p_project) = public.my_team()
    or public.in_cms_team(p_project)
  );
$$;

create or replace function public.can_view_project_info(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.manages_project(p_project)
      or public.is_project_member(p_project)
      or (select team_id from public.projects where id = p_project) = public.my_team()
      or public.in_cms_team(p_project);
$$;

create or replace function public.can_see_time_log(p_user uuid, p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or public.manages_project(p_project)
      or public.is_project_member(p_project)
      or (select team_id from public.projects where id = p_project) = public.my_team()
      or public.in_cms_team(p_project);
$$;

-- who may log time on a project (timers and manual entries)
create or replace function public.can_log_time_on(p_project uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.manages_project(p_project)
      or public.is_project_member(p_project)
      or (select team_id from public.projects where id = p_project) = public.my_team()
      or public.in_cms_team(p_project);
$$;

drop policy if exists "cms_tasks_delete" on public.cms_tasks;
create policy "cms_tasks_delete" on public.cms_tasks for delete to authenticated
  using (public.manages_cms(project_id) or (created_by = auth.uid() and public.can_work_cms_project(project_id)));
drop policy if exists "cms_stages_delete" on public.cms_stages;
create policy "cms_stages_delete" on public.cms_stages for delete to authenticated
  using (public.manages_cms(project_id));

drop policy if exists "time_logs_insert" on public.time_logs;
create policy "time_logs_insert" on public.time_logs for insert to authenticated
  with check (user_id = auth.uid() and public.can_write() and source = 'manual' and status = 'completed'
              and public.can_log_time_on(project_id));

-- timers: same rules as before, with the CMS team allowed on the CMS part
create or replace function public.time_log_start(p_project uuid, p_wbs uuid, p_log_date date, p_note text)
  returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.time_logs;
begin
  if not public.can_write() then raise exception 'Your role can''t log time'; end if;
  if exists (select 1 from public.time_logs where user_id = auth.uid() and status in ('running','paused')) then
    raise exception 'You already have a running or paused timer';
  end if;
  if not public.can_log_time_on(p_project) then
    raise exception 'Not a member of this project';
  end if;
  insert into public.time_logs (user_id, project_id, wbs_item_id, source, status, started_at, resumed_at, log_date, note)
  values (auth.uid(), p_project, p_wbs, 'timer', 'running', now(), now(), coalesce(p_log_date, current_date), nullif(p_note, ''))
  returning * into v;
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v.started_at);
  return to_jsonb(v);
end; $$;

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
  returning id into v.id;
  insert into public.time_log_segments (time_log_id, started_at) values (v.id, v_start);

  if p_work_type = 'wbs' then
    insert into public.time_log_items (time_log_id, wbs_item_id) select v.id, unnest(v_items);
    update public.wbs_items set status = 'in_progress' where id = any(v_items) and status = 'not_started';
  elsif p_work_type = 'cms' then
    update public.cms_tasks set status = 'in_progress' where id = p_item and status = 'todo';
  end if;

  select * into v from public.time_logs where id = v.id;
  return to_jsonb(v) || jsonb_build_object('item_ids', to_jsonb(coalesce(v_items, '{}'::uuid[])));
end; $$;

-- ---------- merge a duplicate CMS project into the app project ----------
create table if not exists public.project_merges (
  id uuid primary key default gen_random_uuid(),
  from_project_id uuid not null,
  from_name text not null,
  into_project_id uuid references public.projects(id) on delete set null,
  into_name text not null,
  moved jsonb not null default '{}'::jsonb,
  merged_by uuid references public.profiles(id) on delete set null,
  merged_at timestamptz not null default now()
);
alter table public.project_merges enable row level security;
grant select on public.project_merges to authenticated;
drop policy if exists "project_merges_select" on public.project_merges;
create policy "project_merges_select" on public.project_merges for select to authenticated using (public.is_admin());

-- what a merge would move (for the confirmation screen)
create or replace function public.project_merge_preview(p_from uuid, p_into uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare f public.projects; t public.projects;
begin
  if not public.is_admin() then raise exception 'Only admins can merge projects'; end if;
  select * into f from public.projects where id = p_from;
  select * into t from public.projects where id = p_into;
  if f.id is null or t.id is null then raise exception 'Project not found'; end if;
  return jsonb_build_object(
    'cms_tasks',   (select count(*) from public.cms_tasks where project_id = p_from),
    'cms_stages',  (select count(*) from public.cms_stages where project_id = p_from),
    'stage_clash', (select count(*) from public.cms_stages s where s.project_id = p_from
                      and exists (select 1 from public.cms_stages x where x.project_id = p_into and x.stage = s.stage)),
    'time_logs',   (select count(*) from public.time_logs where project_id = p_from),
    'members',     (select count(*) from public.project_members where project_id = p_from),
    'new_members', (select count(*) from public.project_members m where m.project_id = p_from
                      and not exists (select 1 from public.project_members x where x.project_id = p_into and x.user_id = m.user_id)),
    'resources',   (select count(*) from public.project_resources where project_id = p_from),
    'credentials', (select count(*) from public.project_credentials where project_id = p_from),
    'client_links',(select count(*) from public.client_links where project_id = p_from),
    'checklist',   (select count(*) from public.checklist_items where project_id = p_from),
    'wbs_items',   (select count(*) from public.wbs_items where project_id = p_from),
    'releases',    (select count(*) from public.releases where project_id = p_from),
    'from_parts',  to_jsonb(f.components),
    'into_parts',  to_jsonb(t.components)
  );
end; $$;

create or replace function public.merge_projects(p_from uuid, p_into uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  f public.projects; t public.projects;
  v_moved jsonb;
begin
  if not public.is_admin() then raise exception 'Only admins can merge projects'; end if;
  if p_from = p_into then raise exception 'Choose two different projects'; end if;
  select * into f from public.projects where id = p_from for update;
  select * into t from public.projects where id = p_into for update;
  if f.id is null or t.id is null then raise exception 'Project not found'; end if;
  if f.components <> array['cms'] then
    raise exception 'Only a CMS project can be merged into another project';
  end if;
  if exists (select 1 from public.wbs_items where project_id = p_from)
     or exists (select 1 from public.releases where project_id = p_from) then
    raise exception '% has WBS tasks or builds — it can''t be merged', f.name;
  end if;
  if exists (select 1 from public.cms_stages s where s.project_id = p_from
               and exists (select 1 from public.cms_stages x where x.project_id = p_into and x.stage = s.stage)) then
    raise exception 'Both projects have CMS journey steps — finish or clear one journey first';
  end if;

  v_moved := public.project_merge_preview(p_from, p_into) - 'stage_clash' - 'wbs_items' - 'releases' - 'from_parts' - 'into_parts';

  -- the app project gains the CMS part, done by the duplicate's team
  update public.projects
     set components = array(select distinct c from unnest(t.components || array['cms']) c),
         cms_team_id = coalesce(case when 'cms' = any(t.components) then t.cms_team_id end, f.team_id),
         cms_kind = coalesce(case when 'cms' = any(t.components) then t.cms_kind end, f.cms_kind, 'website')
   where id = p_into;

  -- CMS work first: time logs on CMS tasks are checked against the new project
  update public.cms_tasks  set project_id = p_into where project_id = p_from;
  update public.cms_stages set project_id = p_into where project_id = p_from;
  update public.time_logs  set project_id = p_into where project_id = p_from;

  -- members: anyone not already on the app project moves across
  update public.project_members m set project_id = p_into
   where m.project_id = p_from
     and not exists (select 1 from public.project_members x where x.project_id = p_into and x.user_id = m.user_id);
  delete from public.project_members where project_id = p_from;

  update public.project_resources      set project_id = p_into where project_id = p_from;
  update public.project_credentials    set project_id = p_into where project_id = p_from;
  update public.project_credential_log set project_id = p_into where project_id = p_from;
  update public.client_links           set project_id = p_into where project_id = p_from;
  update public.checklist_items        set project_id = p_into where project_id = p_from;
  update public.wbs_platform_targets   set project_id = p_into where project_id = p_from
     and not exists (select 1 from public.wbs_platform_targets x
                      where x.project_id = p_into and x.platform_type = wbs_platform_targets.platform_type);

  insert into public.project_merges (from_project_id, from_name, into_project_id, into_name, moved, merged_by)
  values (f.id, f.name, t.id, t.name, v_moved, auth.uid());

  -- the duplicate is empty now; removing it cascades to nothing that was kept
  delete from public.projects where id = p_from;
  return v_moved;
end; $$;

revoke all on function public.projects_sync_parts() from public, anon;
revoke all on function public.in_cms_team(uuid) from public, anon;
revoke all on function public.manages_cms(uuid) from public, anon;
revoke all on function public.can_log_time_on(uuid) from public, anon;
revoke all on function public.project_merge_preview(uuid, uuid) from public, anon;
revoke all on function public.merge_projects(uuid, uuid) from public, anon;
revoke all on function public.time_log_start(uuid, uuid, date, text) from public, anon;
revoke all on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) from public, anon;
grant execute on function public.in_cms_team(uuid) to authenticated;
grant execute on function public.manages_cms(uuid) to authenticated;
grant execute on function public.can_log_time_on(uuid) to authenticated;
grant execute on function public.project_merge_preview(uuid, uuid) to authenticated;
grant execute on function public.merge_projects(uuid, uuid) to authenticated;
grant execute on function public.time_log_start(uuid, uuid, date, text) to authenticated;
grant execute on function public.time_log_start_work(uuid, text, uuid, text, date, text, timestamptz, uuid[]) to authenticated;
grant execute on function public.project_parts_from_type(text) to authenticated;
grant execute on function public.project_type_from_parts(text[]) to authenticated;
grant execute on function public.project_parts_label(text[]) to authenticated;
