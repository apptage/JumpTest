-- ============================================================
-- People who left: mark them as left instead of deleting them.
--
-- Deleting a person also deletes their logged time and project memberships, so
-- a resignation is recorded instead. Marking someone as left (the
-- admin-user-status function, which also blocks their sign-in):
--   • stamps left_at / left_by, and remembers their team in former_team_id
--   • takes them off their team (team_id) and ends their project memberships
--   • keeps everything they did: builds, bugs, time logs, QA decisions, names
-- Restore undoes it (back on their old team; project memberships are re-added
-- by hand). Who: Admins for anyone but themselves; Project Managers for anyone
-- except an Admin.
-- ============================================================

alter table public.profiles add column if not exists left_at timestamptz;
alter table public.profiles add column if not exists left_by uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists former_team_id uuid references public.teams(id) on delete set null;

-- only the admin-user-status function (service role) changes these
create or replace function public.profiles_guard_left() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (
       new.left_at is distinct from old.left_at
    or new.left_by is distinct from old.left_by
    or new.former_team_id is distinct from old.former_team_id
  ) then
    raise exception 'Use Mark as left / Restore to change whether someone has left.';
  end if;
  -- someone who left isn't put back on a team without being restored
  if auth.uid() is not null and old.left_at is not null and new.team_id is not null and old.team_id is distinct from new.team_id then
    raise exception 'Restore this person before adding them to a team.';
  end if;
  return new;
end; $$;
drop trigger if exists profiles_guard_left on public.profiles;
create trigger profiles_guard_left
  before update of left_at, left_by, former_team_id, team_id on public.profiles
  for each row execute function public.profiles_guard_left();
revoke all on function public.profiles_guard_left() from public, anon;

-- run by the admin-user-status function (service role) after its permission check
create or replace function public.set_person_left(p_target uuid, p_by uuid, p_left boolean) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if p_left then
    update public.profiles
       set left_at = coalesce(left_at, now()), left_by = p_by,
           former_team_id = coalesce(team_id, former_team_id), team_id = null
     where id = p_target;
    update public.project_members set expires_at = now()
     where user_id = p_target and (expires_at is null or expires_at > now());
  else
    update public.profiles
       set left_at = null, left_by = null,
           team_id = coalesce(team_id, (select t.id from public.teams t where t.id = former_team_id)),
           former_team_id = null
     where id = p_target;
  end if;
end; $$;
revoke all on function public.set_person_left(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_person_left(uuid, uuid, boolean) to service_role;
