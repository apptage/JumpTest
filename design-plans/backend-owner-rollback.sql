-- Undo 202612220001_backend_owner.sql. Dropping the column loses Backend owners set since.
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
  return cardinality(mine) = 0 or public.part_key(w.platform_type) = any(mine);
end; $function$;
create or replace function public.wbs_claim_owner(p_items uuid[], p_user uuid)
returns void language sql security definer set search_path = public as $function$
  update public.wbs_items w
     set assigned_to = p_user, updated_at = now()
   where w.id = any(p_items)
     and w.assigned_to is null
     and w.status <> 'completed'
     and exists (select 1 from public.profiles p where p.id = p_user and p.role = 'Developer');
$function$;
revoke execute on function public.wbs_claim_owner(uuid[], uuid) from public, anon, authenticated;
drop index if exists public.wbs_items_backend_assigned_to_idx;
drop index if exists public.wbs_items_assigned_to_idx;
alter table public.wbs_items drop column if exists backend_assigned_to;
