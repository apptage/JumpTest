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

/* The Manager: one for the whole department (each team has its Team Lead).
   On every team they may set the Team Lead, move Developers and QA between
   teams, assign testers and decide bug closes waiting for a Team Lead —
   nothing else. Mirrors 202612170001_department_manager.sql, the real guard. */
export function isTeamManager(user) {
  return user?.role === 'Manager';
}
export function managesTeam(user, teamId) {
  return isTeamManager(user) && !!teamId;
}
export function managesTeamProject(user, project) {
  return isTeamManager(user) && !!project;
}
/* assign the QA tester on a build */
export function canAssignTester(user, project) {
  return managesProject(user, project) || managesTeamProject(user, project);
}
/* approve or reject a developer's proposed bug close (pending_tl) */
export function canDecideBugClose(user, project) {
  return managesProject(user, project) || managesTeamProject(user, project);
}
/* the Insights page, for every role: Manager, Admin and Project Manager see the
   department, a Team Lead their team, a Developer or QA their own builds and bugs */
export function canSeeInsights(user) {
  return !!user?.role;
}

/* Sees the organisation view (Company home, team filter). */
export function hasOrgScope(user) {
  return user?.role === 'Admin' || user?.role === 'Manager' || user?.role === PM_ROLE;
}

/* Edit someone's name and email. Mirrors enforce_profile_details() in
   202611130001_edit_user_details.sql and the admin-update-user function:
     Admin            anyone
     Project Manager  anyone except an Admin
     Team Lead        Developers and QA on their own team
   Everyone can edit their own details. */
/* Who may move someone's LOGIN email (stricter than editing details: a new email
   plus a password reset hands over the account). Mirrors mayChangeEmail() in
   the admin-update-user function. */
const PRIVILEGED_ROLES = ['Admin', PM_ROLE, 'Manager'];
export function canChangeLoginEmail(user, target) {
  if (!user || !target) return false;
  if (user.id === target.id) return true;
  if (target.role === 'Admin') return false;
  if (user.role === 'Admin') return true;
  if (PRIVILEGED_ROLES.includes(target.role)) return false;
  return canEditUserDetails(user, target);
}

/* Who may mark someone as left (blocks sign-in) or restore them. Mirrors
   mayChange() in the admin-user-status function: no one can lock out an Admin,
   and a Project Manager can't lock out another org-wide account. */
export function canMarkPersonLeft(user, target) {
  if (!user || !target || user.id === target.id) return false;
  if (target.role === 'Admin') return false;
  if (user.role === 'Admin') return true;
  if (user.role === PM_ROLE) return !PRIVILEGED_ROLES.includes(target.role);
  return false;
}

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
