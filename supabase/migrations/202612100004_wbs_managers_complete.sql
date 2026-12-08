-- ============================================================
-- The project's managers can complete any WBS task.
--
-- Before: only SQA (or a release QA ruled on) could mark a story point
-- Completed. Now the project's managers — Admin, the team's Team Lead and
-- Project Managers (manages_project) — can complete any task too, on every
-- track. SQA's sign-off stamp (qa_approved_by / qa_approved_at) is still only
-- written when QA does it, so the WBS keeps showing who really tested what.
-- ============================================================

create or replace function public.wbs_items_guard_completion() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  asked_sign_off boolean := new.qa_approved_at is not null
    and (tg_op = 'INSERT' or old.qa_approved_at is null);
  is_qa boolean := public.my_role() = 'QA';
begin
  if tg_op = 'UPDATE' then
    new.qa_approved_by := old.qa_approved_by;
    new.qa_approved_at := old.qa_approved_at;
  else
    new.qa_approved_by := null;
    new.qa_approved_at := null;
  end if;

  if new.status <> 'completed' then
    new.qa_approved_by := null;
    new.qa_approved_at := null;
    return new;
  end if;

  if new.track in ('design', 'marketing') then
    return new; -- not SQA-tested
  end if;

  if tg_op = 'UPDATE' and old.status = 'completed' and old.track = new.track then
    if is_qa and asked_sign_off then
      new.qa_approved_by := auth.uid();
      new.qa_approved_at := now();
    end if;
    return new;
  end if;

  if is_qa then
    new.qa_approved_by := auth.uid();
    new.qa_approved_at := now();
    return new;
  end if;

  if auth.uid() is null then
    return new; -- migrations / service role
  end if;

  -- Admin, the project's Team Lead, or a Project Manager
  if public.manages_project(new.project_id) then
    return new;
  end if;

  if tg_op = 'UPDATE' and exists (
    select 1 from public.release_tasks rt
    join public.releases r on r.id = rt.release_id
    where rt.task_id = new.id and r.status in ('approved', 'sent_back')
  ) then
    return new;
  end if;

  raise exception 'Only SQA or the project''s managers can mark a task as Completed.';
end;
$$;
