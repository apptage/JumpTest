-- A task with no owner gets one from the work itself:
--  * a developer starts a timer on it, or
--  * a developer ships it in a build.
-- Only tasks with nobody set and not yet completed; an owner a lead chose is
-- never replaced. Existing tasks are not touched by this migration.
-- Rollback: design-plans/task-owner-auto-rollback.sql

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

-- timer on one or more tasks (time_log_start_work writes time_log_items)
create or replace function public.time_log_items_claim_owner() returns trigger
language plpgsql security definer set search_path = public as $function$
begin
  if new.wbs_item_id is not null then
    perform public.wbs_claim_owner(array[new.wbs_item_id], (select l.user_id from public.time_logs l where l.id = new.time_log_id));
  end if;
  return null;
end; $function$;
drop trigger if exists time_log_items_claim_owner on public.time_log_items;
create trigger time_log_items_claim_owner after insert on public.time_log_items
  for each row execute function public.time_log_items_claim_owner();

-- older single-task timers keep the task on time_logs itself
create or replace function public.time_logs_claim_owner() returns trigger
language plpgsql security definer set search_path = public as $function$
begin
  if new.wbs_item_id is not null then
    perform public.wbs_claim_owner(array[new.wbs_item_id], new.user_id);
  end if;
  return null;
end; $function$;
drop trigger if exists time_logs_claim_owner on public.time_logs;
create trigger time_logs_claim_owner after insert on public.time_logs
  for each row execute function public.time_logs_claim_owner();

-- shipped in a build: the developer who submitted it
create or replace function public.release_tasks_claim_owner() returns trigger
language plpgsql security definer set search_path = public as $function$
begin
  if new.task_id is not null then
    perform public.wbs_claim_owner(array[new.task_id], (select r.submitted_by_id from public.releases r where r.id = new.release_id));
  end if;
  return null;
end; $function$;
drop trigger if exists release_tasks_claim_owner on public.release_tasks;
create trigger release_tasks_claim_owner after insert on public.release_tasks
  for each row execute function public.release_tasks_claim_owner();
