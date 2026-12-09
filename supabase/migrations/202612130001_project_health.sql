-- ============================================================
-- One project health rule for the whole platform.
--
-- project_health_facts() returns, per project, the facts the rule needs. The
-- rule itself is src/shared/projectHealth.js, used by every screen (project
-- cards, Home dashboard, project Overview, Reports, Analytics, Manager
-- dashboard), so a project shows the same health everywhere:
--
--   At risk          3+ open Critical bugs, or a deadline has passed with the work unfinished
--   Needs attention  1–2 open Critical bugs, 3+ open Major bugs, or a deadline within 7 days
--   Not active       nothing in QA, no task in progress, no activity for 30 days
--   On track         everything else
--
-- "Open" bug: open, in progress, needs clarification or close requested. A bug
-- marked Fixed (waiting for QA to re-test) or Verified doesn't count, nor one on
-- a superseded build (its carried-forward copy on the new build counts instead).
-- Deadlines: the project's target completion date and each platform's
-- completion / deployment date; only dates actually set, and only while that
-- work is unfinished. CMS: a task past its due date counts as a missed deadline.
-- Runs as the caller, so row-level security applies.
-- ============================================================

create or replace function public.project_health_facts(p_project_ids uuid[] default null)
  returns jsonb
  language sql stable security invoker set search_path = public as $$
  with p as (
    select id, target_completion_date from public.projects
    where p_project_ids is null or id = any(p_project_ids)
  ),
  rel as (
    select r.project_id,
           count(*) as builds,
           count(*) filter (where r.status in ('qa_pending', 'qa_in_progress', 'qa_done')) as in_qa,
           max(greatest(r.created_at, r.status_changed_at)) as last_at
    from public.releases r join p on p.id = r.project_id
    group by r.project_id
  ),
  bug as (
    select r.project_id,
           count(*) filter (where b.severity = 'critical' and b.status in ('open', 'in_progress', 'disputed', 'pending_tl') and r.status <> 'closed') as critical_open,
           count(*) filter (where b.severity = 'major' and b.status in ('open', 'in_progress', 'disputed', 'pending_tl') and r.status <> 'closed') as major_open,
           max(greatest(b.created_at, b.resolution_at, b.verified_at)) as last_at
    from public.bugs b
    join public.releases r on r.id = b.release_id
    join p on p.id = r.project_id
    group by r.project_id
  ),
  -- story points (milestones aren't work)
  w as (
    select wi.project_id, lower(trim(coalesce(wi.platform_type, ''))) as plat, wi.status, wi.updated_at
    from public.wbs_items wi join p on p.id = wi.project_id
    where wi.type is distinct from 'milestone'
  ),
  wbs as (
    select project_id,
           count(*) as total,
           count(*) filter (where status = 'completed') as done,
           count(*) filter (where status in ('in_progress', 'in_qa')) as doing,
           max(updated_at) as last_at
    from w group by project_id
  ),
  plat as (
    select project_id, plat, count(*) as total, count(*) filter (where status = 'completed') as done
    from w group by project_id, plat
  ),
  cms as (
    select t.project_id,
           count(*) as total,
           count(*) filter (where t.status <> 'done') as open,
           count(*) filter (where t.status in ('in_progress', 'in_review')) as doing,
           count(*) filter (where t.status <> 'done' and t.due_date < current_date) as overdue,
           min(t.due_date) filter (where t.status <> 'done' and t.due_date < current_date) as oldest_due,
           max(t.updated_at) as last_at
    from public.cms_tasks t join p on p.id = t.project_id
    group by t.project_id
  ),
  logs as (
    select l.project_id, max(coalesce(l.started_at, l.created_at)) as last_at
    from public.time_logs l join p on p.id = l.project_id
    group by l.project_id
  ),
  -- every date that is set, with how far its work is
  dl as (
    select p.id as project_id, 'Project completion' as label, p.target_completion_date as due,
           coalesce(wbs.total, 0) + coalesce(cms.total, 0) as total,
           coalesce(wbs.done, 0) + coalesce(cms.total - cms.open, 0) as done
    from p
    left join wbs on wbs.project_id = p.id
    left join cms on cms.project_id = p.id
    where p.target_completion_date is not null
    union all
    select t.project_id, coalesce(nullif(trim(t.platform_type), ''), 'Platform') || ' ' || k.kind, k.due,
           coalesce(pl.total, 0), coalesce(pl.done, 0)
    from public.wbs_platform_targets t
    join p on p.id = t.project_id
    cross join lateral (values ('completion', t.completion_date), ('deployment', t.deployment_date)) as k(kind, due)
    left join plat pl on pl.project_id = t.project_id and pl.plat = lower(trim(coalesce(t.platform_type, '')))
    where k.due is not null
  ),
  -- unfinished work only (no tracked work = nothing to judge)
  dl_open as (
    select project_id, label, due, total, done,
           case when done >= total then 100 else least(99, round(done * 100.0 / total))::int end as pct
    from dl where total > 0 and done < total
  ),
  dl_agg as (
    select project_id,
           jsonb_agg(jsonb_build_object('label', label, 'date', due, 'pct', pct) order by due)
             filter (where due < current_date) as overdue,
           jsonb_agg(jsonb_build_object('label', label, 'date', due, 'pct', pct, 'days', due - current_date) order by due)
             filter (where due >= current_date and due <= current_date + 7) as due_soon
    from dl_open group by project_id
  )
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object(
    'builds', coalesce(rel.builds, 0),
    'inQa', coalesce(rel.in_qa, 0),
    'criticalOpen', coalesce(bug.critical_open, 0),
    'majorOpen', coalesce(bug.major_open, 0),
    'tasksInProgress', coalesce(wbs.doing, 0) + coalesce(cms.doing, 0),
    'cmsOverdue', coalesce(cms.overdue, 0),
    'cmsOldestDue', cms.oldest_due,
    'overdue', coalesce(dl_agg.overdue, '[]'::jsonb),
    'dueSoon', coalesce(dl_agg.due_soon, '[]'::jsonb),
    'lastActivity', nullif(greatest(
      coalesce(rel.last_at, '-infinity'), coalesce(bug.last_at, '-infinity'), coalesce(wbs.last_at, '-infinity'),
      coalesce(cms.last_at, '-infinity'), coalesce(logs.last_at, '-infinity')
    ), '-infinity'::timestamptz)
  )), '{}'::jsonb)
  from p
  left join rel on rel.project_id = p.id
  left join bug on bug.project_id = p.id
  left join wbs on wbs.project_id = p.id
  left join cms on cms.project_id = p.id
  left join logs on logs.project_id = p.id
  left join dl_agg on dl_agg.project_id = p.id;
$$;

grant execute on function public.project_health_facts(uuid[]) to authenticated;
