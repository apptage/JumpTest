/* Audit stage 11: park old work with a reason (owner's decision, 17 Dec 2026).
   A Team Lead, Project Manager or Admin parks a build or bug that nobody will
   act on (months-old sent-back builds, fixes never re-tested). It stays in the
   app, marked Parked with the reason, but leaves the red counts, the overdue
   list, reminders and workload. Unpark any time; any status change unparks it.
   Parking a build parks its unresolved bugs with it (and unparking brings them back).
   Nothing about the work itself changes: status, history and dates stay. */

alter table public.releases
  add column if not exists parked_at timestamptz,
  add column if not exists parked_reason text,
  add column if not exists parked_by uuid references public.profiles(id) on delete set null;
alter table public.bugs
  add column if not exists parked_at timestamptz,
  add column if not exists parked_reason text,
  add column if not exists parked_by uuid references public.profiles(id) on delete set null,
  add column if not exists parked_with_release uuid; -- parked because its build was

/* the parked columns change only through park_item / unpark_item; acting on the
   work (a status change) brings it back */
create or replace function public.parked_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.parking', true) is distinct from 'on' then
    if new.status is distinct from old.status and old.parked_at is not null then
      new.parked_at := null; new.parked_reason := null; new.parked_by := null;
      if tg_table_name = 'bugs' then new.parked_with_release := null; end if;
      if tg_table_name = 'releases' then
        perform set_config('app.parking', 'on', true);
        update public.bugs set parked_at = null, parked_reason = null, parked_by = null, parked_with_release = null
         where parked_with_release = new.id;
        perform set_config('app.parking', 'off', true);
      end if;
    elsif new.parked_at is distinct from old.parked_at or new.parked_reason is distinct from old.parked_reason
       or new.parked_by is distinct from old.parked_by then
      raise exception 'Use Park or Unpark to change this' using errcode = '42501';
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.parked_guard() from public, anon, authenticated;
drop trigger if exists releases_parked_guard on public.releases;
create trigger releases_parked_guard before update on public.releases for each row execute function public.parked_guard();
drop trigger if exists bugs_parked_guard on public.bugs;
create trigger bugs_parked_guard before update on public.bugs for each row execute function public.parked_guard();

create or replace function public.park_item(p_kind text, p_id uuid, p_reason text) returns void
  language plpgsql security definer set search_path = public as $$
declare v_project uuid; v_status text; v_parked timestamptz; v_rel uuid;
begin
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Say why it''s parked (at least 10 characters)';
  end if;
  if p_kind = 'build' then
    select project_id, status, parked_at into v_project, v_status, v_parked from releases where id = p_id;
  elsif p_kind = 'bug' then
    select r.project_id, b.status, b.parked_at, b.release_id into v_project, v_status, v_parked, v_rel
      from bugs b join releases r on r.id = b.release_id where b.id = p_id;
  else
    raise exception 'Unknown item';
  end if;
  if v_status is null then raise exception 'Not found'; end if;
  if not public.manages_project(v_project) then
    raise exception 'Only the project''s Team Lead, Project Manager or an Admin can park work' using errcode = '42501';
  end if;
  if v_parked is not null then return; end if;
  if (p_kind = 'build' and v_status in ('approved', 'closed')) or (p_kind = 'bug' and v_status = 'verified') then
    raise exception 'This is already finished: nothing to park';
  end if;
  perform set_config('app.parking', 'on', true);
  if p_kind = 'build' then
    update releases set parked_at = now(), parked_reason = trim(p_reason), parked_by = auth.uid() where id = p_id;
    insert into bug_history (bug_id, release_id, action, previous_status, new_status, moved_by, notes)
      select b.id, b.release_id, 'parked', b.status, b.status, auth.uid(), 'with its build: ' || trim(p_reason)
        from bugs b where b.release_id = p_id and b.status <> 'verified' and b.parked_at is null;
    update bugs set parked_at = now(), parked_reason = trim(p_reason), parked_by = auth.uid(), parked_with_release = p_id
     where release_id = p_id and status <> 'verified' and parked_at is null;
  else
    update bugs set parked_at = now(), parked_reason = trim(p_reason), parked_by = auth.uid() where id = p_id;
    insert into bug_history (bug_id, release_id, action, previous_status, new_status, moved_by, notes)
      values (p_id, v_rel, 'parked', v_status, v_status, auth.uid(), trim(p_reason));
  end if;
  perform set_config('app.parking', 'off', true);
end; $$;

create or replace function public.unpark_item(p_kind text, p_id uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare v_project uuid; v_status text; v_rel uuid;
begin
  if p_kind = 'build' then
    select project_id, status into v_project, v_status from releases where id = p_id;
  elsif p_kind = 'bug' then
    select r.project_id, b.status, b.release_id into v_project, v_status, v_rel
      from bugs b join releases r on r.id = b.release_id where b.id = p_id;
  else
    raise exception 'Unknown item';
  end if;
  if v_status is null then raise exception 'Not found'; end if;
  if not public.manages_project(v_project) then
    raise exception 'Only the project''s Team Lead, Project Manager or an Admin can unpark work' using errcode = '42501';
  end if;
  perform set_config('app.parking', 'on', true);
  if p_kind = 'build' then
    update releases set parked_at = null, parked_reason = null, parked_by = null where id = p_id;
    insert into bug_history (bug_id, release_id, action, previous_status, new_status, moved_by, notes)
      select b.id, b.release_id, 'unparked', b.status, b.status, auth.uid(), 'with its build'
        from bugs b where b.parked_with_release = p_id;
    update bugs set parked_at = null, parked_reason = null, parked_by = null, parked_with_release = null
     where parked_with_release = p_id;
  else
    update bugs set parked_at = null, parked_reason = null, parked_by = null, parked_with_release = null where id = p_id;
    insert into bug_history (bug_id, release_id, action, previous_status, new_status, moved_by, notes)
      values (p_id, v_rel, 'unparked', v_status, v_status, auth.uid(), null);
  end if;
  perform set_config('app.parking', 'off', true);
end; $$;
revoke all on function public.park_item(text, uuid, text) from public, anon;
revoke all on function public.unpark_item(text, uuid) from public, anon;
grant execute on function public.park_item(text, uuid, text) to authenticated;
grant execute on function public.unpark_item(text, uuid) to authenticated;

/* the counts, lists and reminders leave parked work out */

CREATE OR REPLACE FUNCTION public.daily_reminders_preview(p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(user_id uuid, kind text, step integer, item_id uuid, project_id uuid, waiting_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with
ap as (select id, team_id, escalation_due from projects where status is null or status = 'active'),
people as (select id, role, team_id from profiles where left_at is null),
leads as (select id, team_id from people where role = 'Team Lead'),
-- the second step goes to Managers; while the company has none (true on 16 Dec 2026), to Admins
managers as (select id from people where role = 'Manager'
             union all
             select id from people where role = 'Admin' and not exists (select 1 from people where role = 'Manager')),
rel as (select r.id, r.project_id, r.status, r.assigned_qa, r.submitted_by_id,
               coalesce(r.status_changed_at, r.created_at) as since, ap.team_id
        from releases r join ap on ap.id = r.project_id
        where r.parked_at is null), -- parked work sends no reminders (audit stage 11)
last_move as (select bug_id, action, max(created_at) as at from bug_history
              where action in ('fixed', 'proposed_close') group by 1, 2),
bug as (select b.id, b.status, b.created_at, r.project_id, r.team_id, r.assigned_qa
        from bugs b join rel r on r.id = b.release_id
        where b.parked_at is null),
-- kind, item, project, team, first person (or null = the team's lead), who comes second, when the limit was reached
items as (
  select 'qa_limit'::text kind, r.id item, r.project_id, r.team_id, r.assigned_qa first_user, 'lead'::text second_to,
         r.since + case when r.status = 'qa_pending' then interval '24 hours' else interval '72 hours' end due
  from rel r where r.status in ('qa_pending', 'qa_in_progress') and r.assigned_qa is not null
  union all
  select 'no_tester', r.id, r.project_id, r.team_id, null, 'manager', r.since + interval '24 hours'
  from rel r where r.status = 'qa_pending' and r.assigned_qa is null
  union all
  select 'decision', b.id, b.project_id, b.team_id, null, 'manager',
         public.add_working_days(coalesce(m.at, b.created_at), 2)
  from bug b left join last_move m on m.bug_id = b.id and m.action = 'proposed_close'
  where b.status = 'pending_tl'
  union all
  select 'retest', b.id, b.project_id, b.team_id, b.assigned_qa, 'lead', coalesce(m.at, b.created_at) + interval '5 days'
  from bug b left join last_move m on m.bug_id = b.id and m.action = 'fixed'
  where b.status = 'fixed' and b.assigned_qa is not null
  union all
  select 'sent_back', r.id, r.project_id, r.team_id, r.submitted_by_id, 'lead', r.since + interval '5 days'
  from rel r where r.status = 'sent_back'
    and not exists (select 1 from releases n where n.project_id = r.project_id
                    and n.submitted_by_id = r.submitted_by_id and n.created_at > r.since)
  union all
  select 'escalation', ap.id, ap.id, ap.team_id, null, 'manager', (ap.escalation_due::timestamp + interval '1 day') at time zone 'Asia/Karachi'
  from ap join projects p on p.id = ap.id where p.escalated_at is not null and ap.escalation_due is not null
),
past as (select * from items where due <= p_now),
step1 as (
  select coalesce(d.first_user, l.id) uid, d.kind, 1 step, d.item, d.project_id,
         greatest(0, extract(day from p_now - d.due))::int waiting
  from past d left join leads l on d.first_user is null and l.team_id = d.team_id
),
step2 as (
  select coalesce(l.id, m.id) uid, d.kind, 2 step, d.item, d.project_id,
         greatest(0, extract(day from p_now - d.due))::int waiting
  from past d
  left join leads l on d.second_to = 'lead' and l.team_id = d.team_id
  left join managers m on d.second_to = 'manager'
  where public.working_days_between(d.due, p_now) >= 2
),
-- QA testers carrying more than twice the usual queue (and at least 10)
qa_queue as (
  select q.id, q.team_id,
         (select count(*) from rel r where r.assigned_qa = q.id and r.status in ('qa_pending', 'qa_in_progress'))
       + (select count(*) from bug b where b.assigned_qa = q.id and b.status = 'fixed') as n
  from people q where q.role = 'QA'
),
qa_over as (
  select l.id uid, 'qa_overload'::text kind, 1 step, q.id item, null::uuid project_id, q.n::int waiting
  from qa_queue q join leads l on l.team_id = q.team_id
  where q.n >= 10 and q.n > 2 * (select percentile_cont(0.5) within group (order by n) from qa_queue)
)
select s.uid, s.kind, s.step, s.item, s.project_id, s.waiting
from (select * from step1 union all select * from step2 union all select * from qa_over) s
join people p on p.id = s.uid
where s.uid is not null;
$function$;

CREATE OR REPLACE FUNCTION public.project_health_facts(p_project_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with p as (
    select id, target_completion_date from public.projects
    where p_project_ids is null or id = any(p_project_ids)
  ),
  rel as (
    select r.project_id,
           count(*) as builds,
           count(*) filter (where r.status in ('qa_pending', 'qa_in_progress', 'qa_done') and r.parked_at is null) as in_qa,
           max(greatest(r.created_at, r.status_changed_at)) as last_at
    from public.releases r join p on p.id = r.project_id
    group by r.project_id
  ),
  bug as (
    select r.project_id,
           count(*) filter (where b.severity = 'critical' and b.status in ('open', 'in_progress', 'disputed', 'pending_tl') and r.status <> 'closed' and b.parked_at is null) as critical_open,
           count(*) filter (where b.severity = 'major' and b.status in ('open', 'in_progress', 'disputed', 'pending_tl') and r.status <> 'closed' and b.parked_at is null) as major_open,
           max(greatest(b.created_at, b.resolution_at, b.verified_at)) as last_at
    from public.bugs b
    join public.releases r on r.id = b.release_id
    join p on p.id = r.project_id
    group by r.project_id
  ),
  -- story points (milestones aren't work)
  w as (
    select wi.project_id, lower(trim(coalesce(wi.platform_type, ''))) as plat, wi.track, wi.status, wi.updated_at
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
  -- a platform's dates live in its header on the WBS Scope tab, so they are
  -- judged against that platform's Scope work only
  plat as (
    select project_id, plat, count(*) as total, count(*) filter (where status = 'completed') as done
    from w where track = 'scope' and plat <> '' group by project_id, plat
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
    select t.project_id, trim(t.platform_type) || ' ' || k.kind, k.due,
           coalesce(pl.total, 0), coalesce(pl.done, 0)
    from public.wbs_platform_targets t
    join p on p.id = t.project_id
    cross join lateral (values ('completion', t.completion_date), ('deployment', t.deployment_date)) as k(kind, due)
    left join plat pl on pl.project_id = t.project_id and pl.plat = lower(trim(coalesce(t.platform_type, '')))
    where k.due is not null
      and nullif(trim(t.platform_type), '') is not null   -- a date the WBS can show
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
$function$;

CREATE OR REPLACE FUNCTION public.project_summaries(p_project_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with p as (
    select id from public.projects
    where p_project_ids is null or id = any(p_project_ids)
  ),
  rel as (
    select r.project_id, count(*) as builds, max(r.date) as latest_date,
           count(*) filter (where r.status in ('qa_pending', 'qa_in_progress', 'qa_done') and r.parked_at is null) as in_qa
    from public.releases r join p on p.id = r.project_id
    group by r.project_id
  ),
  bug as (
    select r.project_id,
           count(*) filter (where b.status <> 'verified' and b.parked_at is null) as open_bugs,
           count(*) filter (where b.status = 'verified') as resolved_bugs,
           count(*) filter (where b.status <> 'verified' and b.parked_at is null and b.severity in ('critical', 'major')) as blocking_bugs
    from public.bugs b
    join public.releases r on r.id = b.release_id
    join p on p.id = r.project_id
    group by r.project_id
  ),
  act as (
    select distinct on (r.project_id) r.project_id, r.version, r.platform
    from public.releases r join p on p.id = r.project_id
    where r.status <> 'closed'
    order by r.project_id, r.date desc, r.created_at desc, r.id
  ),
  lat as (
    select distinct on (r.project_id) r.project_id, r.version, r.status
    from public.releases r join p on p.id = r.project_id
    order by r.project_id, (r.status = 'closed'), coalesce(r.created_at, r.date::timestamptz) desc, r.id
  )
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object(
    'builds', coalesce(rel.builds, 0),
    'openBugs', coalesce(bug.open_bugs, 0),
    'resolvedBugs', coalesce(bug.resolved_bugs, 0),
    'blockingBugs', coalesce(bug.blocking_bugs, 0),
    'inQa', coalesce(rel.in_qa, 0),
    'latest', rel.latest_date,
    'latestBuild', case when lat.project_id is null then null
                        else jsonb_build_object('version', lat.version, 'status', lat.status) end,
    'active', case when act.project_id is null then null
                   else jsonb_build_object('version', act.version, 'platform', act.platform) end
  )), '{}'::jsonb)
  from p
  left join rel on rel.project_id = p.id
  left join bug on bug.project_id = p.id
  left join act on act.project_id = p.id
  left join lat on lat.project_id = p.id;
$function$;

CREATE OR REPLACE FUNCTION public.user_summaries(p_project_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with rel as (
    select r.* from public.releases r
    where p_project_ids is null or r.project_id = any(p_project_ids)
  ),
  bug as (
    select b.* from public.bugs b where b.release_id in (select id from rel)
  ),
  flags as (
    select r.id, r.submitted_by_id, r.assigned_qa, r.status,
           exists (select 1 from bug b where b.release_id = r.id and b.status <> 'verified'
                   and b.severity in ('critical', 'major')) as blocked
    from rel r
  ),
  dev as (
    select f.submitted_by_id as uid,
           count(*) as builds,
           count(*) filter (where f.status = 'approved' and not f.blocked) as approved,
           count(*) filter (where f.status = 'sent_back' or (f.status = 'approved' and f.blocked)) as rejected
    from flags f where f.submitted_by_id is not null
    group by f.submitted_by_id
  ),
  dev_bugs as (
    select r.submitted_by_id as uid, count(*) as open_bugs
    from bug b join rel r on r.id = b.release_id
    where r.submitted_by_id is not null and b.status <> 'verified' and b.parked_at is null
    group by r.submitted_by_id
  ),
  qa as (
    select r.assigned_qa as uid,
           count(*) filter (where r.status in ('qa_done', 'approved', 'sent_back', 'closed')) as reviewed,
           count(*) filter (where r.status in ('qa_pending', 'qa_in_progress') and r.parked_at is null) as pending
    from rel r where r.assigned_qa is not null
    group by r.assigned_qa
  ),
  filed as (
    select b.created_by_id as uid, count(*) as n
    from bug b where b.created_by_id is not null
    group by b.created_by_id
  ),
  people as (
    select uid from dev union select uid from qa union select uid from filed
  )
  select coalesce(jsonb_object_agg(pp.uid, jsonb_build_object(
    'builds', coalesce(dev.builds, 0),
    'openBugsOnBuilds', coalesce(dev_bugs.open_bugs, 0),
    'passRate', case when coalesce(dev.approved, 0) + coalesce(dev.rejected, 0) = 0 then null
                     else round(dev.approved * 100.0 / (dev.approved + dev.rejected))::int end,
    'reviewed', coalesce(qa.reviewed, 0),
    'pendingReviews', coalesce(qa.pending, 0),
    'bugsFiled', coalesce(filed.n, 0)
  )), '{}'::jsonb)
  from people pp
  left join dev on dev.uid = pp.uid
  left join dev_bugs on dev_bugs.uid = pp.uid
  left join qa on qa.uid = pp.uid
  left join filed on filed.uid = pp.uid;
$function$;

CREATE OR REPLACE FUNCTION public.list_bugs(p_filters jsonb DEFAULT '{}'::jsonb, p_project_ids uuid[] DEFAULT NULL::uuid[], p_quick text DEFAULT 'all'::text, p_sort text DEFAULT 'newest'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with f as (
    select
      nullif(nullif(trim(p_filters->>'search'), ''), 'all') as search,
      nullif(nullif(p_filters->>'status', ''), 'all') as status,
      nullif(nullif(p_filters->>'severity', ''), 'all') as severity,
      nullif(nullif(p_filters->>'platform', ''), 'all') as platform,
      nullif(nullif(p_filters->>'tag', ''), 'all') as tag,
      nullif(nullif(p_filters->>'feature', ''), 'all') as feature,
      nullif(nullif(p_filters->>'project', ''), 'all') as project,
      nullif(nullif(p_filters->>'team', ''), 'all') as team,
      nullif(nullif(p_filters->>'environment', ''), 'all') as environment,
      nullif(nullif(p_filters->>'developer', ''), 'all') as developer,
      nullif(nullif(p_filters->>'qa', ''), 'all') as qa,
      nullif(p_filters->>'from', '') as date_from,
      nullif(p_filters->>'to', '') as date_to
  ),
  -- the live board: bugs on releases that aren't closed, in the caller's projects
  scope as (
    select b.*, p.name as project_name, r.platform as r_platform, r.project_id as r_project_id,
           coalesce(r.environment, 'Production') as r_environment, coalesce(b.assigned_to, r.submitted_by_id) as r_developer,
           r.assigned_qa as r_qa, coalesce(p.team_id::text, '') as r_team
    from public.bugs b
    join public.releases r on r.id = b.release_id
    left join public.projects p on p.id = r.project_id
    where r.status <> 'closed'
      and (p_project_ids is null or r.project_id = any(p_project_ids))
  ),
  filtered as (
    select s.*,
           -- overdue = still with the developer past the 5-day limit (same rule as bugSlaLevel);
           -- a fixed bug waiting for QA, or a decision waiting for the lead, is not the developer's overdue work
           (s.status in ('open', 'in_progress', 'disputed') and s.created_at <= now() - interval '5 days' and s.parked_at is null) as is_aging
    from scope s, f
    where (f.status is null or s.status = f.status)
      and (f.severity is null or s.severity = f.severity)
      and (f.platform is null or s.r_platform = f.platform)
      and (f.tag is null or s.tags ? f.tag)
      and (f.feature is null or coalesce(nullif(s.feature, ''), 'Unassigned') = f.feature)
      and (f.project is null or s.r_project_id::text = f.project)
      and (f.team is null or s.r_team = f.team)
      and (f.environment is null or s.r_environment = f.environment)
      and (f.developer is null or s.r_developer::text = f.developer)
      and (f.qa is null or s.r_qa::text = f.qa)
      and (f.date_from is null or (s.created_at at time zone 'utc')::date >= f.date_from::date)
      and (f.date_to is null or (s.created_at at time zone 'utc')::date <= f.date_to::date)
      and (f.search is null
           or s.title ilike '%' || replace(replace(replace(f.search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
           or coalesce(s.project_name, '') ilike '%' || replace(replace(replace(f.search, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  ),
  listed as (
    select * from filtered
    where case coalesce(p_quick, 'all')
      when 'needsDev' then status in ('open', 'in_progress', 'disputed') and parked_at is null
      when 'awaitingQa' then status in ('fixed', 'pending_tl') and parked_at is null
      when 'parked' then parked_at is not null
      when 'verified' then status = 'verified'
      when 'carried' then carried_forward
      when 'aging' then is_aging
      else true end
  ),
  page as (
    select * from listed
    order by
      -- 'urgent' (audit stage 9): with the developer first, then waiting for a decision,
      -- clarification, fixed waiting for QA, verified; most severe, then oldest first
      case when p_sort = 'urgent' then case when parked_at is not null then 9 else 0 end end asc,
      case when p_sort = 'urgent' then case status when 'open' then 0 when 'in_progress' then 0 when 'disputed' then 2 when 'pending_tl' then 1 when 'fixed' then 3 else 4 end end asc,
      case when p_sort = 'urgent' then case severity when 'critical' then 0 when 'major' then 1 else 2 end end asc,
      case when p_sort = 'urgent' then created_at end asc,
      case when p_sort = 'oldest' then created_at end asc,
      case when p_sort in ('oldest', 'urgent') then null else created_at end desc,
      id
    offset greatest(p_offset, 0)
    limit least(greatest(p_limit, 1), 200)
  ),
  aging as (
    select * from filtered where is_aging order by created_at asc, id limit 50
  ),
  -- the releases the returned bugs sit on, so each card can show its build
  rels as (
    select r.* from public.releases r
    where r.id in (select release_id from page union select release_id from aging)
  ),
  strip as (
    -- the columns list_bugs adds for filtering, removed from the returned rows
    select array['project_name', 'r_platform', 'r_project_id', 'r_environment', 'r_developer', 'r_qa', 'r_team', 'is_aging'] as cols
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', (select jsonb_build_object(
        'needsDev', count(*) filter (where status in ('open', 'in_progress', 'disputed') and parked_at is null),
        'awaitingQa', count(*) filter (where status in ('fixed', 'pending_tl') and parked_at is null),
        'parked', count(*) filter (where parked_at is not null),
        'verified', count(*) filter (where status = 'verified'),
        'carried', count(*) filter (where carried_forward),
        'aging', count(*) filter (where is_aging)
      ) from filtered),
    'listed', (select count(*) from listed),
    'scopeActive', (select count(*) from scope where status <> 'verified' and parked_at is null),
    'rows', coalesce((select jsonb_agg(to_jsonb(pg) - (select cols from strip)
        order by case when p_sort = 'urgent' then case when pg.parked_at is not null then 9 else 0 end end asc,
                 case when p_sort = 'urgent' then case pg.status when 'open' then 0 when 'in_progress' then 0 when 'disputed' then 2 when 'pending_tl' then 1 when 'fixed' then 3 else 4 end end asc,
                 case when p_sort = 'urgent' then case pg.severity when 'critical' then 0 when 'major' then 1 else 2 end end asc,
                 case when p_sort = 'urgent' then pg.created_at end asc,
                 case when p_sort = 'oldest' then pg.created_at end asc,
                 case when p_sort in ('oldest', 'urgent') then null else pg.created_at end desc, pg.id)
      from page pg), '[]'::jsonb),
    'aging', coalesce((select jsonb_agg(to_jsonb(a) - (select cols from strip) order by a.created_at, a.id) from aging a), '[]'::jsonb),
    'agingTotal', (select count(*) from filtered where is_aging),
    'releases', coalesce((select jsonb_agg(to_jsonb(r)) from rels r), '[]'::jsonb)
  );
$function$;
