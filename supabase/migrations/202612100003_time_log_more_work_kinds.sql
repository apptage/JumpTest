-- ============================================================
-- More kinds of "Other work" for projects without a WBS (or work outside it):
-- Alpha development, Backend development, Beta integration.
-- ============================================================

alter table public.time_logs drop constraint if exists time_logs_work_label_chk;
alter table public.time_logs add constraint time_logs_work_label_chk
  check (work_label is null or work_label in (
    'general', 'meeting', 'code_review', 'research', 'planning', 'deployment', 'support', 'documentation',
    'alpha_development', 'backend_development', 'beta_integration'
  ));

create or replace function public.time_log_work_label_text(p_label text) returns text
  language sql immutable as $$
  select case p_label
    when 'alpha_development' then 'Alpha development'
    when 'backend_development' then 'Backend development'
    when 'beta_integration' then 'Beta integration'
    when 'meeting' then 'Meeting'
    when 'code_review' then 'Code review'
    when 'research' then 'Research / R&D'
    when 'planning' then 'Planning'
    when 'deployment' then 'Deployment'
    when 'support' then 'Support'
    when 'documentation' then 'Documentation'
    else 'General'
  end;
$$;
grant execute on function public.time_log_work_label_text(text) to authenticated;
