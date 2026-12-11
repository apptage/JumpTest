/* Who manages what. Mirrors public.manages_project() and the project rules in
   the database (202611110001_project_manager_role.sql), which are the real guard:
     Admin            every project, plus users, teams and brands
     Project Manager  every project (never on a team, never a project member)
     Team Lead        their own team's projects */
export const PM_ROLE = 'Project Manager';

export function isPm(user) {
  return user?.role === PM_ROLE;
}

/* Roles that manage projects at all (who sees Manage, Analytics, …). */
export function isManagerRole(role) {
  return role === 'Admin' || role === 'Team Lead' || role === PM_ROLE;
}

export function managesProject(user, project) {
  if (!user || !project) return false;
  if (user.role === 'Admin' || user.role === PM_ROLE) return true;
  if (user.role === 'Team Lead') return !!project.teamId && project.teamId === (user.teamId ?? null);
  return false;
}

export function canCreateProjects(user) {
  return user?.role === 'Admin' || user?.role === 'Team Lead' || user?.role === PM_ROLE;
}

/* Delete projects: the project's managers — Admin, Project Managers, and the
   Team Lead of the project's team. Mirrors projects_delete
   (202612120001_managers_delete_projects.sql). */
export function canDeleteProjects(user) {
  return isManagerRole(user?.role);
}
export function canDeleteProject(user, project) {
  return managesProject(user, project);
}

/* Move a project to another team. */
export function canMoveProjectTeam(user) {
  return user?.role === 'Admin' || user?.role === PM_ROLE;
}

/* A Manager manages one or more teams (team_managers, set by Admins). On those
   teams they may set the Team Lead, move Developers and QA between their teams,
   assign testers and decide bug closes waiting for a Team Lead — nothing else.
   Mirrors 202612170001_team_managers.sql, which is the real guard. */
export function isTeamManager(user) {
  return user?.role === 'Manager';
}
export function managesTeam(user, teamId) {
  return isTeamManager(user) && !!teamId && (user.managedTeamIds || []).includes(teamId);
}
export function managesTeamProject(user, project) {
  if (!project) return false;
  return managesTeam(user, project.teamId) || managesTeam(user, project.cmsTeamId);
}
/* assign the QA tester on a build */
export function canAssignTester(user, project) {
  return managesProject(user, project) || managesTeamProject(user, project);
}
/* approve or reject a developer's proposed bug close (pending_tl) */
export function canDecideBugClose(user, project) {
  return managesProject(user, project) || managesTeamProject(user, project);
}
/* the Insights pages (numbers are limited to what the person can see) */
export function canSeeInsights(user) {
  return isManagerRole(user?.role) || isTeamManager(user);
}

/* Sees the organisation view (Company home, team filter). A Manager's company
   is the teams they manage: the database only returns those teams' projects. */
export function hasOrgScope(user) {
  return user?.role === 'Admin' || user?.role === 'Manager' || user?.role === PM_ROLE;
}

/* Edit someone's name and email. Mirrors enforce_profile_details() in
   202611130001_edit_user_details.sql and the admin-update-user function:
     Admin            anyone
     Project Manager  anyone except an Admin
     Team Lead        Developers and QA on their own team
   Everyone can edit their own details. */
export function canEditUserDetails(user, target) {
  if (!user || !target) return false;
  if (user.id === target.id) return true;
  if (user.role === 'Admin') return true;
  if (user.role === PM_ROLE) return target.role !== 'Admin';
  if (user.role === 'Team Lead') {
    return (target.role === 'Developer' || target.role === 'QA') && !!user.teamId && target.teamId === user.teamId;
  }
  return false;
}
