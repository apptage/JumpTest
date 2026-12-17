/* Project status "Support" (owner's request, 17 Dec 2026): the project is
   launched and the team is giving support (client requests, changes, fixes).
   Like Active it counts in workload, health, Home and daily reminders.
   Changes no data: the allowed values grow by one; two functions accept it. */

alter table public.projects drop constraint if exists projects_status_check;
alter table public.projects add constraint projects_status_check
  check (status is null or status in ('active', 'support', 'on_hold', 'done', 'cancelled'));

CREATE OR REPLACE FUNCTION public.set_project_status(p_project uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cur public.projects%rowtype;
begin
  if not public.can_escalate(p_project) then
    raise exception 'Only the project''s Team Lead, a Project Manager, a Manager or an Admin can change its status';
  end if;
  if p_status is null or p_status not in ('active', 'support', 'on_hold', 'done', 'cancelled') then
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
$function$;

CREATE OR REPLACE FUNCTION public.daily_reminders_preview(p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(user_id uuid, kind text, step integer, item_id uuid, project_id uuid, waiting_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with
ap as (select id, team_id, escalation_due from projects where status is null or status in ('active', 'support')), -- support projects still get reminders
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
