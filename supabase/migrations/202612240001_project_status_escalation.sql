-- Workload stage 3: project status and escalation.
--
-- projects.status: active | on_hold | done | cancelled. NULL = not set yet,
--   which counts as active everywhere until a Team Lead confirms it.
-- Escalation lives on the project (one current escalation) with a history
--   table; both are changed only through the two functions below, which allow
--   the project's managers (Admin, its Team Lead, its PM) and Managers and
--   Project Managers, as agreed. No existing row is changed.
-- Rollback: design-plans/project-status-escalation-rollback.sql

alter table public.projects
  add column if not exists status text,
  add column if not exists status_changed_at timestamptz,
  add column if not exists status_changed_by uuid references public.profiles(id) on delete set null,
  add column if not exists escalated_at timestamptz,
  add column if not exists escalated_by uuid references public.profiles(id) on delete set null,
  add column if not exists escalation_due date,
  add column if not exists escalation_reason text;

do $$ begin
  alter table public.projects add constraint projects_status_check
    check (status is null or status in ('active', 'on_hold', 'done', 'cancelled'));
exception when duplicate_object then null; end $$;

create table if not exists public.project_escalations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  action text not null check (action in ('escalated', 'changed', 'removed')),
  due date,
  reason text,
  by_id uuid references public.profiles(id) on delete set null,
  at timestamptz not null default now()
);
create index if not exists project_escalations_project_idx on public.project_escalations (project_id, at desc);

alter table public.project_escalations enable row level security;
drop policy if exists project_escalations_select on public.project_escalations;
-- whoever can see the project can see its escalation history (projects' own policy applies)
create policy project_escalations_select on public.project_escalations
  for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id));
-- no insert / update / delete policies: only the functions below write

-- who may set status and escalate
create or replace function public.can_escalate(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.manages_project(p_project)
      or coalesce(public.my_role(), '') in ('Manager', 'Project Manager');
$$;

create or replace function public.set_project_status(p_project uuid, p_status text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  cur public.projects%rowtype;
begin
  if not public.can_escalate(p_project) then
    raise exception 'Only the project''s Team Lead, a Project Manager, a Manager or an Admin can change its status';
  end if;
  if p_status is null or p_status not in ('active', 'on_hold', 'done', 'cancelled') then
    raise exception 'Unknown project status: %', p_status;
  end if;
  select * into cur from public.projects where id = p_project for update;
  if not found then raise exception 'Project not found'; end if;
  if cur.status is not distinct from p_status then return; end if;

  update public.projects
     set status = p_status, status_changed_at = now(), status_changed_by = auth.uid()
   where id = p_project;

  -- a finished or cancelled project can't stay escalated
  if p_status in ('done', 'cancelled') and cur.escalated_at is not null then
    update public.projects
       set escalated_at = null, escalated_by = null, escalation_due = null, escalation_reason = null
     where id = p_project;
    insert into public.project_escalations (project_id, action, due, reason, by_id)
    values (p_project, 'removed', cur.escalation_due,
            'Project marked ' || case p_status when 'done' then 'done' else 'cancelled' end, auth.uid());
  end if;
end;
$$;

create or replace function public.set_project_escalation(p_project uuid, p_on boolean, p_due date default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  cur public.projects%rowtype;
  why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.can_escalate(p_project) then
    raise exception 'Only the project''s Team Lead, a Project Manager, a Manager or an Admin can escalate it';
  end if;
  select * into cur from public.projects where id = p_project for update;
  if not found then raise exception 'Project not found'; end if;

  if p_on then
    if p_due is null then raise exception 'An escalation needs a delivery date'; end if;
    if why is null then raise exception 'An escalation needs a reason'; end if;
    if cur.status in ('done', 'cancelled') then
      raise exception 'This project is marked %; make it active before escalating it', replace(cur.status, '_', ' ');
    end if;
    if cur.escalated_at is not null and cur.escalation_due = p_due and cur.escalation_reason = why then
      return; -- nothing changed
    end if;
    update public.projects
       set escalated_at = coalesce(cur.escalated_at, now()),
           escalated_by = coalesce(cur.escalated_by, auth.uid()),
           escalation_due = p_due,
           escalation_reason = why,
           status = case when cur.status is null or cur.status = 'on_hold' then 'active' else cur.status end,
           status_changed_at = case when cur.status is null or cur.status = 'on_hold' then now() else cur.status_changed_at end,
           status_changed_by = case when cur.status is null or cur.status = 'on_hold' then auth.uid() else cur.status_changed_by end
     where id = p_project;
    insert into public.project_escalations (project_id, action, due, reason, by_id)
    values (p_project, case when cur.escalated_at is null then 'escalated' else 'changed' end, p_due, why, auth.uid());
  else
    if cur.escalated_at is null then return; end if;
    update public.projects
       set escalated_at = null, escalated_by = null, escalation_due = null, escalation_reason = null
     where id = p_project;
    insert into public.project_escalations (project_id, action, due, reason, by_id)
    values (p_project, 'removed', cur.escalation_due, why, auth.uid());
  end if;
end;
$$;

revoke execute on function public.can_escalate(uuid) from public, anon;
revoke execute on function public.set_project_status(uuid, text) from public, anon;
revoke execute on function public.set_project_escalation(uuid, boolean, date, text) from public, anon;
grant execute on function public.can_escalate(uuid) to authenticated;
grant execute on function public.set_project_status(uuid, text) to authenticated;
grant execute on function public.set_project_escalation(uuid, boolean, date, text) to authenticated;
grant select on public.project_escalations to authenticated;
