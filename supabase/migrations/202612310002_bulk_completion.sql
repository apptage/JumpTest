-- Audit stage 3: progress can't be faked in one click.
--
-- "Complete all" on a module used to mark every open task Completed after a
-- yes/no question, with no record (435 tasks in one day on production).
-- Now it goes through complete_module_tasks(), which:
--   · only the project's managers can use (Admin, its Team Lead, its PM:
--     manages_project), as before;
--   · needs a reason (at least 10 characters);
--   · records who, when, which tasks, how many and why in wbs_bulk_completions.
-- Pace (completion risk) and daily work leave these tasks out.
-- Completing tasks one by one is unchanged. QA's "Approve all" is unchanged.
-- No existing row is changed.
-- Rollback: design-plans/bulk-completion-rollback.sql

create table if not exists public.wbs_bulk_completions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  track text,
  platform_type text,
  module text,
  task_ids uuid[] not null,
  task_count int not null,
  reason text not null,
  by_id uuid references public.profiles(id) on delete set null,
  at timestamptz not null default now()
);
create index if not exists wbs_bulk_completions_project_idx on public.wbs_bulk_completions (project_id, at desc);

alter table public.wbs_bulk_completions enable row level security;
drop policy if exists wbs_bulk_completions_select on public.wbs_bulk_completions;
-- whoever can see the project can see how its tasks were completed
create policy wbs_bulk_completions_select on public.wbs_bulk_completions
  for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id));
-- no insert / update / delete policies: only the function below writes
grant select on public.wbs_bulk_completions to authenticated;

create or replace function public.complete_module_tasks(p_project uuid, p_task_ids uuid[], p_reason text)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  why text := btrim(coalesce(p_reason, ''));
  ids uuid[];
  first_task public.wbs_items%rowtype;
  n int;
begin
  if not public.manages_project(p_project) then
    raise exception 'Only the project''s Team Lead, Project Manager or an Admin can complete a whole module';
  end if;
  if length(why) < 10 then
    raise exception 'Say why these tasks are being completed together (at least 10 characters)';
  end if;
  -- only this project's tasks that are still open
  select array_agg(id) into ids from public.wbs_items
   where project_id = p_project and id = any(p_task_ids) and status <> 'completed';
  if ids is null then return 0; end if;
  select * into first_task from public.wbs_items where id = ids[1];

  update public.wbs_items
     set status = 'completed', actual_completion_date = now(), updated_at = now()
   where id = any(ids);
  get diagnostics n = row_count;

  insert into public.wbs_bulk_completions (project_id, track, platform_type, module, task_ids, task_count, reason, by_id)
  values (p_project, first_task.track, first_task.platform_type, first_task.module, ids, n, why, auth.uid());
  return n;
end;
$$;

revoke execute on function public.complete_module_tasks(uuid, uuid[], text) from public, anon;
grant execute on function public.complete_module_tasks(uuid, uuid[], text) to authenticated;
