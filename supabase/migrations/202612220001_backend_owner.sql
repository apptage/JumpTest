-- Two owners per task: assigned_to is the Frontend owner (whoever builds the
-- part: mobile, web or admin), backend_assigned_to is the Backend owner (its
-- API). One person can be both. Existing data is not changed: today's owner
-- simply is the Frontend owner and Backend starts empty.
-- Rollback: design-plans/backend-owner-rollback.sql

alter table public.wbs_items
  add column if not exists backend_assigned_to uuid references public.profiles(id) on delete set null;

-- the home page and timer picker look tasks up by owner
create index if not exists wbs_items_assigned_to_idx on public.wbs_items (assigned_to) where assigned_to is not null;
create index if not exists wbs_items_backend_assigned_to_idx on public.wbs_items (backend_assigned_to) where backend_assigned_to is not null;

-- timers: the Backend owner can time the task too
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
  if w.assigned_to = auth.uid() or w.backend_assigned_to = auth.uid() then return true; end if;
  if w.assigned_to is not null then return false; end if;          -- someone else's task
  if coalesce(trim(w.platform_type), '') = '' then return true; end if;
  mine := public.my_build_platforms(w.project_id);
  return cardinality(mine) = 0 or public.part_key(w.platform_type) = any(mine);
end; $function$;

-- timing or shipping an unowned task fills only the Frontend slot, and not
-- for the person who already owns its Backend
create or replace function public.wbs_claim_owner(p_items uuid[], p_user uuid)
returns void language sql security definer set search_path = public as $function$
  update public.wbs_items w
     set assigned_to = p_user, updated_at = now()
   where w.id = any(p_items)
     and w.assigned_to is null
     and w.backend_assigned_to is distinct from p_user
     and w.status <> 'completed'
     and exists (select 1 from public.profiles p where p.id = p_user and p.role = 'Developer');
$function$;
revoke execute on function public.wbs_claim_owner(uuid[], uuid) from public, anon, authenticated;
