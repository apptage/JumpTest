-- Undo 202612190001_part_names.sql: back to exact-text matching.
CREATE OR REPLACE FUNCTION public.my_build_platforms(p_project uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(distinct x), '{}'::text[]) from (
    select lower(trim(r.wbs_platform_type)) as x from public.releases r
     where r.project_id = p_project and r.submitted_by_id = auth.uid() and coalesce(trim(r.wbs_platform_type), '') <> ''
    union
    select lower(trim(w.platform_type)) from public.wbs_items w
     where w.project_id = p_project and w.assigned_to = auth.uid() and coalesce(trim(w.platform_type), '') <> ''
  ) t;
$function$;

CREATE OR REPLACE FUNCTION public.can_time_wbs(p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end; $function$;

CREATE OR REPLACE FUNCTION public.move_bugs_to_release(p_to_release uuid, p_prior_ids uuid[], p_moved_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_moved int := 0;
  v_pending int := 0;
  v_unresolved int := 0;
begin
  -- authz: caller must own / QA / manage the TARGET release (never trust p_moved_by)
  if not (
    public.is_admin()
    or exists (
      select 1 from public.releases r
      left join public.projects pr on pr.id = r.project_id
      where r.id = p_to_release
        and ( r.submitted_by_id = auth.uid()
           or r.assigned_qa = auth.uid()
           or public.manages_project(r.project_id) )
    )
  ) then
    raise exception 'Not authorized to move bugs onto this release';
  end if;

  if p_to_release is null or p_prior_ids is null or array_length(p_prior_ids, 1) is null then
    return jsonb_build_object('moved', 0, 'pendingVerify', 0, 'unresolved', 0);
  end if;

  -- integrity: every prior must belong to the SAME stream (project + platform +
  -- component) as the target. Without this, an authorized submitter of release B
  -- could pass arbitrary prior UUIDs and close + raid the bugs of unrelated
  -- releases in other projects. This mirrors the app's own "priors" selection.
  if exists (
    select 1 from public.releases r, public.releases t
    where t.id = p_to_release and r.id = any(p_prior_ids)
      and ( r.project_id is distinct from t.project_id
         or r.platform   is distinct from t.platform
         or coalesce(r.component,'') is distinct from coalesce(t.component,'') )
  ) then
    raise exception 'Prior releases must be in the same project/platform stream as the target';
  end if;

  update releases set status = 'closed', closed_at = now()
    where id = any(p_prior_ids) and status <> 'closed';

  with moved as (
    update bugs b
      set release_id = p_to_release,
          carried_forward = true,
          iteration = coalesce(b.iteration, 1) + 1,
          carried_from_release_id = b.release_id,
          -- fixed stays fixed (QA re-checks it); a close waiting for the Team Lead
          -- stays waiting, with its reason; everything else is open again
          status = case when b.status in ('fixed', 'pending_tl') then b.status else 'open' end,
          resolution = case when b.status = 'pending_tl' then b.resolution end,
          resolution_by_id = case when b.status = 'pending_tl' then b.resolution_by_id end,
          resolution_note = case when b.status = 'pending_tl' then b.resolution_note end,
          resolution_at = case when b.status = 'pending_tl' then b.resolution_at end
      where b.release_id = any(p_prior_ids)
        and b.status <> 'verified'
        and b.release_id <> p_to_release
      returning b.id, b.status
  ),
  hist as (
    insert into bug_history (bug_id, release_id, action, new_status, moved_by, notes)
    -- attribute to the authenticated caller, not the client-supplied p_moved_by
    -- (which could be spoofed); fall back to p_moved_by only for service-role calls
    -- where auth.uid() is null.
    select m.id, p_to_release, 'carried_forward', m.status, coalesce(auth.uid(), p_moved_by), 'Moved from a superseded build'
    from moved m
    returning 1
  )
  select count(*),
         count(*) filter (where status = 'fixed'),
         count(*) filter (where status = 'open')
    into v_moved, v_pending, v_unresolved
    from moved;

  return jsonb_build_object('moved', v_moved, 'pendingVerify', v_pending, 'unresolved', v_unresolved,
                            'awaitingLead', v_moved - v_pending - v_unresolved);
end;
$function$;

drop function if exists public.part_key(text);
