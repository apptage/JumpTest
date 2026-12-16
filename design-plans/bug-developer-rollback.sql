-- Rollback for supabase/migrations/202612310003_bug_developer.sql
-- Puts list_bugs back as it was (saved from staging, identical on production
-- on 16 Dec 2026) and removes the guard. The assigned_to column is kept if any
-- bug uses it (dropping it would lose who fixes those bugs); drop it by hand
-- only when it's empty.
begin;
drop trigger if exists bugs_guard_assignee on public.bugs;
drop function if exists public.bugs_guard_assignee();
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
           coalesce(r.environment, 'Production') as r_environment, r.submitted_by_id as r_developer,
           r.assigned_qa as r_qa, coalesce(p.team_id::text, '') as r_team
    from public.bugs b
    join public.releases r on r.id = b.release_id
    left join public.projects p on p.id = r.project_id
    where r.status <> 'closed'
      and (p_project_ids is null or r.project_id = any(p_project_ids))
  ),
  filtered as (
    select s.*,
           -- same rule as bugSlaLevel: not verified and open for 75% of the 5-day SLA
           (s.status <> 'verified' and s.created_at <= now() - interval '90 hours') as is_aging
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
      when 'needsDev' then status in ('open', 'in_progress', 'disputed')
      when 'awaitingQa' then status in ('fixed', 'pending_tl')
      when 'verified' then status = 'verified'
      when 'carried' then carried_forward
      when 'aging' then is_aging
      else true end
  ),
  page as (
    select * from listed
    order by
      case when p_sort = 'oldest' then created_at end asc,
      case when p_sort = 'oldest' then null else created_at end desc,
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
        'needsDev', count(*) filter (where status in ('open', 'in_progress', 'disputed')),
        'awaitingQa', count(*) filter (where status in ('fixed', 'pending_tl')),
        'verified', count(*) filter (where status = 'verified'),
        'carried', count(*) filter (where carried_forward),
        'aging', count(*) filter (where is_aging)
      ) from filtered),
    'listed', (select count(*) from listed),
    'scopeActive', (select count(*) from scope where status <> 'verified'),
    'rows', coalesce((select jsonb_agg(to_jsonb(pg) - (select cols from strip)
        order by case when p_sort = 'oldest' then pg.created_at end asc,
                 case when p_sort = 'oldest' then null else pg.created_at end desc, pg.id)
      from page pg), '[]'::jsonb),
    'aging', coalesce((select jsonb_agg(to_jsonb(a) - (select cols from strip) order by a.created_at, a.id) from aging a), '[]'::jsonb),
    'agingTotal', (select count(*) from filtered where is_aging),
    'releases', coalesce((select jsonb_agg(to_jsonb(r)) from rels r), '[]'::jsonb)
  );
$function$;
do $$ begin
  if not exists (select 1 from public.bugs where assigned_to is not null) then
    alter table public.bugs drop column if exists assigned_to;
  end if;
end $$;
commit;
