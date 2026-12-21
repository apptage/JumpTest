-- A project with WBS tasks counts as having a WBS.
-- Tasks added on the WBS page did not switch projects.wbs_enabled on (only a
-- sheet import or new tasks from the build form did), so the build form never
-- offered that project's tasks (ACTIVE SOS, Dec 2026). Now any added task turns
-- it on, whoever adds it and from wherever. Deleting the whole WBS still turns
-- it off (deleteWbs), since no task is added then.

create or replace function public.wbs_items_enable_project()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.projects set wbs_enabled = true
   where id = new.project_id and not wbs_enabled;
  return new;
end;
$$;

revoke all on function public.wbs_items_enable_project() from public;

drop trigger if exists wbs_items_enable_project on public.wbs_items;
create trigger wbs_items_enable_project
  after insert on public.wbs_items
  for each row execute function public.wbs_items_enable_project();

-- projects that already have tasks but were left switched off
update public.projects p set wbs_enabled = true
 where not p.wbs_enabled
   and exists (select 1 from public.wbs_items w where w.project_id = p.id);
