-- CHECK for supabase/migrations/202612170001_team_managers.sql (run on STAGING).
-- Saves nothing: the block always ends with an error, so Postgres undoes
-- every change it made. The results are in that error's message.
--
-- It makes a temporary Manager (a Developer, for the length of the check only),
-- links them to two teams (A = a team with a bug close waiting for a Team Lead,
-- B = another team), then tries each allowed and forbidden action as them.

do $$
declare
  mgr uuid; team_a uuid; team_b uuid; team_c uuid;
  out text := '';
  n int; e int;
  rel_a uuid; rel_c uuid; qa_a uuid; bug_pending uuid; bug_open uuid;
  dev_a uuid; wbs_a uuid; proj_a uuid; admin_id uuid;
  ok text;

  procedure_note text;
begin
  -- pick the teams and people (as the database owner)
  select p.team_id into team_a
    from public.bugs b join public.releases r on r.id = b.release_id join public.projects p on p.id = r.project_id
   where b.status = 'pending_tl' and p.team_id is not null
   group by p.team_id order by count(*) desc limit 1;
  select id into team_b from public.teams where id <> team_a order by name limit 1;
  select id into team_c from public.teams where id not in (team_a, team_b) order by name limit 1;
  select id into mgr from public.profiles where role = 'Developer' and left_at is null and team_id = team_b order by created_at limit 1;
  select id into dev_a from public.profiles where role = 'Developer' and left_at is null and team_id = team_a and id <> mgr order by created_at limit 1;
  select id into qa_a from public.profiles where role = 'QA' and left_at is null order by created_at limit 1;
  select id into admin_id from public.profiles where role = 'Admin' order by created_at limit 1;
  select r.id into rel_a from public.releases r join public.projects p on p.id = r.project_id where p.team_id = team_a order by r.created_at desc limit 1;
  select r.id into rel_c from public.releases r join public.projects p on p.id = r.project_id where p.team_id = team_c order by r.created_at desc limit 1;
  select b.id into bug_pending from public.bugs b join public.releases r on r.id = b.release_id join public.projects p on p.id = r.project_id where p.team_id = team_a and b.status = 'pending_tl' limit 1;
  select b.id into bug_open from public.bugs b join public.releases r on r.id = b.release_id join public.projects p on p.id = r.project_id where p.team_id = team_a and b.status = 'open' limit 1;
  select w.id, w.project_id into wbs_a, proj_a from public.wbs_items w join public.projects p on p.id = w.project_id where p.team_id = team_a limit 1;

  -- the temporary Manager
  update public.profiles set role = 'Manager' where id = mgr;
  insert into public.team_managers (team_id, manager_id, assigned_by) values (team_a, mgr, admin_id), (team_b, mgr, admin_id);

  select count(*) into e from public.projects p
   where p.team_id in (team_a, team_b) or (p.cms_team_id in (team_a, team_b) and 'cms' = any(coalesce(p.components, '{}')));

  -- act as the Manager
  perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into n from public.projects;
  out := out || format(E'\n[%s] sees only their 2 teams'' projects: %s of %s expected', case when n = e then 'PASS' else 'FAIL' end, n, e);
  select count(*) into n from public.projects where team_id = team_c;
  out := out || format(E'\n[%s] projects of a team they don''t manage: %s readable', case when n = 0 then 'PASS' else 'FAIL' end, n);

  -- right 3: assign a tester
  begin
    update public.releases set assigned_qa = qa_a, qa_assigned_at = coalesce(qa_assigned_at, now()) where id = rel_a;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] assign a tester on their team''s build (%s row)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[FAIL] assign a tester: ' || sqlerrm; end;
  begin
    update public.releases set release_notes = coalesce(release_notes, '') || ' x' where id = rel_a;
    out := out || E'\n[FAIL] edit build notes was allowed';
  exception when others then out := out || E'\n[PASS] edit build notes blocked: ' || sqlerrm; end;
  begin
    update public.releases set assigned_qa = qa_a where id = rel_c;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] assign a tester on another team''s build: %s rows changed', case when n = 0 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[PASS] other team''s build blocked: ' || sqlerrm; end;

  -- right 4: decide a proposed bug close
  begin
    update public.bugs set status = 'verified', verified_at = now(), verified_by_id = mgr where id = bug_pending;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] approve a proposed bug close (%s row)', case when n = 1 then 'PASS' else 'FAIL' end, n);
    insert into public.bug_history (bug_id, release_id, action, previous_status, new_status, moved_by)
      select id, release_id, 'approved', 'pending_tl', 'verified', mgr from public.bugs where id = bug_pending;
    out := out || E'\n[PASS] record the decision in bug history';
  exception when others then out := out || E'\n[FAIL] approve a bug close: ' || sqlerrm; end;
  begin
    update public.bugs set status = 'verified' where id = bug_open;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] close an open bug directly: %s rows changed', case when n = 0 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[PASS] close an open bug blocked: ' || sqlerrm; end;

  -- plans: status only
  begin
    update public.wbs_items set title = title || ' x' where id = wbs_a;
    out := out || E'\n[FAIL] rename a WBS task was allowed';
  exception when others then out := out || E'\n[PASS] rename a WBS task blocked: ' || sqlerrm; end;

  -- projects: no changes
  begin
    update public.projects set name = name || ' x' where id = proj_a;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] rename a project: %s rows changed', case when n = 0 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[PASS] rename a project blocked: ' || sqlerrm; end;

  -- rights 1 and 2: people
  begin
    update public.profiles set team_id = team_b where id = dev_a;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] move a Developer from team A to team B (%s row)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[FAIL] move a Developer: ' || sqlerrm; end;
  begin
    update public.profiles set role = 'Team Lead' where id = dev_a;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] make someone Team Lead (%s row)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[FAIL] make Team Lead: ' || sqlerrm; end;
  begin
    update public.profiles set team_id = team_c where id = dev_a;
    get diagnostics n = row_count;
    out := out || format(E'\n[%s] move someone to a team they don''t manage: %s rows changed', case when n = 0 then 'PASS' else 'FAIL' end, n);
  exception when others then out := out || E'\n[PASS] move to another team blocked: ' || sqlerrm; end;
  begin
    update public.profiles set role = 'Admin' where id = dev_a;
    out := out || E'\n[FAIL] make someone Admin was allowed';
  exception when others then out := out || E'\n[PASS] make someone Admin blocked: ' || sqlerrm; end;
  begin
    update public.profiles set name = name || ' x' where id = dev_a;
    out := out || E'\n[FAIL] rename a person was allowed';
  exception when others then out := out || E'\n[PASS] rename a person blocked: ' || sqlerrm; end;
  begin
    insert into public.team_managers (team_id, manager_id) values (team_c, mgr);
    out := out || E'\n[FAIL] Manager linked themselves to a team';
  exception when others then out := out || E'\n[PASS] Manager can''t link themselves to a team: ' || sqlerrm; end;

  execute 'reset role';
  -- end with an error on purpose: everything above is undone
  raise exception 'CHECK RESULTS (nothing saved):%', out;
end $$;
