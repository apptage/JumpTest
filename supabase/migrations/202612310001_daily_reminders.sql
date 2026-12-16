-- Audit stage 2: stuck work reminds people.
--
-- Every working-day morning (08:00 Pakistan time) each person gets ONE bell
-- notification summing up the work waiting on them, using the limits that
-- already exist in the app. If an item is still waiting 2 working days after
-- its limit, the next person up is told as well:
--
--   build past the QA limit (24h to start, 72h in QA)  QA tester   → Team Lead
--   build with no tester for 24h                       Team Lead   → Managers (Admins if none)
--   "Not a bug" decision waiting 2 working days        Team Lead   → Managers
--   fixed bug not re-tested in 5 days                  QA tester   → Team Lead
--   sent-back build not resubmitted in 5 days          Developer   → Team Lead
--   escalated project past its escalation date         Team Lead   → Managers
--   QA tester with more than twice the usual queue     Team Lead
--
-- Only active projects (status not set, or Active) and people who haven't left.
-- Items waiting 30+ days are counted as "stale" in the same message.
-- No existing row is changed; the job only adds notifications.
-- Rollback: design-plans/daily-reminders-rollback.sql

create extension if not exists pg_cron;

-- working days (Mon–Fri) from a to b, not counting a's own day
create or replace function public.working_days_between(a timestamptz, b timestamptz)
returns int language sql immutable set search_path = public as $$
  select case when b <= a then 0 else (
    select count(*)::int from generate_series((a at time zone 'Asia/Karachi')::date + 1,
                                              (b at time zone 'Asia/Karachi')::date, interval '1 day') d
    where extract(isodow from d) < 6) end;
$$;

-- a + n working days (same time of day)
create or replace function public.add_working_days(a timestamptz, n int)
returns timestamptz language plpgsql immutable set search_path = public as $$
declare t timestamptz := a; left_ int := n;
begin
  while left_ > 0 loop
    t := t + interval '1 day';
    if extract(isodow from (t at time zone 'Asia/Karachi')) < 6 then left_ := left_ - 1; end if;
  end loop;
  return t;
end $$;

/* who should be reminded of what, right now (no writes) */
create or replace function public.daily_reminders_preview(p_now timestamptz default now())
returns table (user_id uuid, kind text, step int, item_id uuid, project_id uuid, waiting_days int)
language sql stable security definer set search_path = public as $$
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
        from releases r join ap on ap.id = r.project_id),
last_move as (select bug_id, action, max(created_at) as at from bug_history
              where action in ('fixed', 'proposed_close') group by 1, 2),
bug as (select b.id, b.status, b.created_at, r.project_id, r.team_id, r.assigned_qa
        from bugs b join rel r on r.id = b.release_id),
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
$$;

/* send one summary per person (skips anyone already reminded today) */
create or replace function public.send_daily_reminders(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public as $$
declare sent int;
begin
  with r as (select distinct * from public.daily_reminders_preview(p_now)),
  labels(kind, step, label, ord) as (values
    ('qa_limit', 1, 'Builds past the QA limit', 1),
    ('qa_limit', 2, 'Team builds past the QA limit for 2+ working days', 2),
    ('no_tester', 1, 'Builds waiting with no tester', 3),
    ('no_tester', 2, 'Builds with no tester for 2+ working days', 4),
    ('decision', 1, '"Not a bug" decisions waiting for you', 5),
    ('decision', 2, 'Decisions waiting 4+ working days', 6),
    ('retest', 1, 'Fixed bugs waiting 5+ days for your re-test', 7),
    ('retest', 2, 'Team re-tests waiting 7+ days', 8),
    ('sent_back', 1, 'Your sent-back builds not resubmitted', 9),
    ('sent_back', 2, 'Team sent-back builds not resubmitted', 10),
    ('escalation', 1, 'Escalated projects past their date', 11),
    ('escalation', 2, 'Escalated projects past their date (team)', 12),
    ('qa_overload', 1, 'QA testers with more than twice the usual queue', 13)),
  per_kind as (
    select r.user_id, l.label, l.ord, count(distinct r.item_id) n,
           count(distinct r.item_id) filter (where r.waiting_days >= 30) stale
    from r join labels l on l.kind = r.kind and l.step = r.step
    group by 1, 2, 3),
  per_user as (
    select user_id, string_agg(label || ': ' || n, ' · ' order by ord) msg, sum(n) total, sum(stale) stale,
           jsonb_object_agg(label, n) counts
    from per_kind group by 1),
  ins as (
    insert into public.notifications (user_id, type, title, message, link, data)
    select u.user_id, 'daily_reminder',
           'Waiting on you today (' || u.total || ')',
           u.msg || case when u.stale > 0 then ' — ' || u.stale || ' of these waiting 30+ days' else '' end,
           '/', jsonb_build_object('counts', u.counts, 'stale', u.stale)
    from per_user u
    where not exists (select 1 from public.notifications n
                      where n.user_id = u.user_id and n.type = 'daily_reminder'
                        and (n.created_at at time zone 'Asia/Karachi')::date = (p_now at time zone 'Asia/Karachi')::date)
    returning 1)
  select count(*) into sent from ins;
  return sent;
end $$;

revoke all on function public.daily_reminders_preview(timestamptz) from public, anon, authenticated;
revoke all on function public.send_daily_reminders(timestamptz) from public, anon, authenticated;

-- 08:00 Pakistan time (03:00 UTC), Monday to Friday
select cron.schedule('daily-reminders', '0 3 * * 1-5', $$select public.send_daily_reminders()$$);
