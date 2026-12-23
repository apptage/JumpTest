import { supabase } from './supabaseClient.js';
import { normalizeWbsStatus, CLOSED_BUG_STATUSES, samePart } from './constants.js';
import { makeTimeLogApi, mapTimeLog as mapTimeLogRow, WITH_ITEMS, isMissingEmbed } from './api/timeLogs.js';

/* ------------------------------------------------------------------ */
/* Mappers (snake_case -> camelCase)                                  */
/* ------------------------------------------------------------------ */

/* Every row a query matches. Supabase returns at most 1000 rows per request and
   silently drops the rest, so this pages until a short page comes back. `build`
   returns a fresh query each time; it must have a stable order (end with a unique
   column like id) so no row is skipped or repeated between pages. */
const ALL_PAGE = 1000;
async function selectEvery(build) {
  const out = [];
  for (let from = 0; ; from += ALL_PAGE) {
    const { data, error } = await build().range(from, from + ALL_PAGE - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < ALL_PAGE) return out;
  }
}

export function mapProfile(p) {
  return {
    id: p.id,
    email: p.email,
    name: p.name,
    role: p.role,
    teamId: p.team_id ?? null,
    leftAt: p.left_at ?? null, // resigned: hidden from pickers and counts, history kept
    leftBy: p.left_by ?? null,
    formerTeamId: p.former_team_id ?? null,
    pendingApproval: !!p.pending_approval, // signed up, waiting for an Admin (audit stage 10)
  };
}

/* an Admin approves a new account, with the role and team it should have */
export async function approvePerson(id, { role, teamId }) {
  const patch = { pending_approval: false };
  if (role) patch.role = role;
  if (teamId !== undefined) patch.team_id = teamId || null;
  const { error } = await supabase.from('profiles').update(patch).eq('id', id);
  if (error) throw error;
}

export function mapProject(p) {
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    platform: p.platform,
    teamId: p.team_id ?? null,
    wbsEnabled: !!p.wbs_enabled,
    brandId: p.brand_id ?? null,
    // the plan's Ongoing support tab: the old per-project flag, or the Ongoing support status
    ongoingSupport: !!p.ongoing_support || p.status === 'support',
    // parts: any of web / mobile / cms (202612090001); older rows fall back to `type`
    components: Array.isArray(p.components) && p.components.length ? p.components : null,
    cmsTeamId: p.cms_team_id ?? null,
    cmsKind: p.type === 'cms' || (p.components || []).includes('cms') ? p.cms_kind || 'website' : null,
    createdAt: p.created_at,
    // 'YYYY-MM-DD' or null (202611120001_project_dates.sql)
    startDate: p.start_date ?? null,
    targetCompletionDate: p.target_completion_date ?? null,
    // workload stage 3 (202612240001): null = not set yet, counts as active
    status: p.status ?? null,
    statusChangedAt: p.status_changed_at ?? null,
    escalation: p.escalated_at ? {
      at: p.escalated_at, by: p.escalated_by ?? null, due: p.escalation_due ?? null, reason: p.escalation_reason || '',
    } : null,
  };
}

export function mapBrand(b) {
  return {
    id: b.id,
    name: b.name,
    logoUrl: b.logo_url,
    logoDarkUrl: b.logo_dark_url || null,
    markUrl: b.mark_url || null,
    isDefault: !!b.is_default,
    createdAt: b.created_at,
  };
}

export function mapTeam(t) {
  return {
    id: t.id,
    name: t.name,
    createdAt: t.created_at,
  };
}

export function mapRelease(r) {
  return {
    id: r.id,
    projectId: r.project_id,
    version: r.version,
    releaseType: r.release_type,
    platform: r.platform,
    environment: r.environment || 'Production',
    component: r.component || '',
    fileUrl: r.file_url,
    linkUrl: r.link_url,
    submittedBy: r.submitted_by,
    submittedByRole: r.submitted_by_role,
    submittedById: r.submitted_by_id,
    assignedQa: r.assigned_qa,
    date: r.date,
    releaseNotes: r.release_notes,
    status: r.status,
    qaNote: r.qa_note,
    qaCompletedAt: r.qa_completed_at,
    statusChangedAt: r.status_changed_at,
    qaAssignedAt: r.qa_assigned_at,
    supersedesReleaseId: r.supersedes_release_id || null,
    closedAt: r.closed_at || null,
    wbsPlatformType: r.wbs_platform_type || '',
    createdAt: r.created_at,
    parkedAt: r.parked_at || null, // parked with a reason: out of the counts (audit stage 11)
    parkedReason: r.parked_reason || '',
    parkedBy: r.parked_by || null,
  };
}

export function mapBug(b) {
  return {
    id: b.id,
    releaseId: b.release_id,
    title: b.title,
    description: b.description,
    severity: b.severity,
    screenshotUrl: b.screenshot_url,
    status: b.status,
    tags: Array.isArray(b.tags) ? b.tags : [],
    feature: b.feature || '',
    resolution: b.resolution || '',
    resolutionById: b.resolution_by_id || null,
    resolutionNote: b.resolution_note || '',
    resolutionAt: b.resolution_at || null,
    wbsTaskId: b.wbs_task_id || null,
    bugKey: b.bug_key || null,
    originReleaseId: b.origin_release_id || null,
    carriedFromReleaseId: b.carried_from_release_id || null,
    carriedForward: !!b.carried_forward,
    iteration: b.iteration || 1,
    verifiedAt: b.verified_at || null,
    verifiedById: b.verified_by_id || null,
    createdBy: b.created_by,
    createdById: b.created_by_id,
    createdAt: b.created_at,
    assignedTo: b.assigned_to || null, // who fixes it; null = whoever submitted the build (audit stage 6)
    parkedAt: b.parked_at || null, // parked with a reason: out of the counts (audit stage 11)
    parkedReason: b.parked_reason || '',
    parkedBy: b.parked_by || null,
  };
}

/* park / unpark a build or bug (audit stage 11); a build takes its open bugs with it */
export async function parkItem(kind, id, reason) {
  const { error } = await supabase.rpc('park_item', { p_kind: kind, p_id: id, p_reason: reason });
  if (error) throw error;
}
export async function unparkItem(kind, id) {
  const { error } = await supabase.rpc('unpark_item', { p_kind: kind, p_id: id });
  if (error) throw error;
}

/* the project's Team Lead / PM / Admin changes who fixes a bug (audit stage 6);
   recorded in the bug's history and the developer is told */
export async function setBugDeveloper(bug, release, userId, byUser) {
  const { error } = await supabase.from('bugs').update({ assigned_to: userId || null }).eq('id', bug.id);
  if (error) throw error;
  await logBugHistory({ bug_id: bug.id, release_id: release.id, action: 'assigned', previous_status: bug.status, new_status: bug.status, moved_by: byUser.id, notes: userId ? 'developer changed' : 'developer reset to the build\'s submitter' });
  const to = userId || release.submittedById;
  if (to && to !== byUser.id) await notify([to], { type: 'bug_assigned', title: 'Bug assigned to you', message: `${byUser.name} gave you the bug "${bug.title}" (v${release.version})`, releaseId: release.id, bugId: bug.id });
}

export function mapComment(c) {
  return {
    id: c.id,
    releaseId: c.release_id,
    parentId: c.parent_id,
    authorId: c.author_id,
    authorName: c.author_name,
    authorRole: c.author_role,
    body: c.body,
    createdAt: c.created_at,
  };
}

export function mapNotification(n) {
  return {
    id: n.id,
    userId: n.user_id,
    type: n.type,
    title: n.title || '',
    message: n.message,
    releaseId: n.release_id,
    bugId: n.bug_id || null,
    data: n.data || {},
    link: n.link || '',
    read: n.read,
    createdAt: n.created_at,
  };
}

export function mapUserDevice(d) {
  return {
    id: d.id,
    userId: d.user_id,
    token: d.fcm_token,
    platform: d.platform,
    userAgent: d.user_agent || '',
    enabled: d.enabled,
    lastSeenAt: d.last_seen_at,
    createdAt: d.created_at,
  };
}

export function mapChecklistItem(i) {
  return {
    id: i.id,
    projectId: i.project_id,
    label: i.label,
    position: i.position,
  };
}

export function mapProjectMember(m) {
  return {
    id: m.id,
    projectId: m.project_id,
    userId: m.user_id,
    projectRole: m.project_role,
    accessType: m.access_type, // 'home' | 'support'
    expiresAt: m.expires_at || null,
    grantedBy: m.granted_by || null,
    createdAt: m.created_at,
  };
}

/* ------------------------------------------------------------------ */
/* Project membership (visibility + submit + QA eligibility unit)      */
/* ------------------------------------------------------------------ */

// A membership grants access while it has no expiry or hasn't expired yet.
export function membershipActive(m) {
  return !m.expiresAt || new Date(m.expiresAt).getTime() > Date.now();
}

export async function fetchProjectMembers() {
  const data = await selectEvery(() => supabase.from('project_members').select('*').order('id'));
  return data.map(mapProjectMember);
}

// people added to one project (active memberships only)
export async function fetchProjectMemberIds(projectId) {
  if (!projectId) return [];
  const { data, error } = await supabase.from('project_members').select('user_id, expires_at').eq('project_id', projectId);
  if (error) throw error;
  return (data || []).filter((m) => membershipActive({ expiresAt: m.expires_at })).map((m) => m.user_id);
}

export async function addProjectMember(payload) {
  const { error } = await supabase.from('project_members').insert(payload);
  if (error) throw error;
}

export async function updateProjectMember(id, patch) {
  const { error } = await supabase.from('project_members').update(patch).eq('id', id);
  if (error) throw error;
}

export async function removeProjectMember(id) {
  const { error } = await supabase.from('project_members').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Profiles                                                           */
/* ------------------------------------------------------------------ */

export async function fetchProfileById(userId) {
  for (let i = 0; i < 4; i++) {
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
    if (data) return mapProfile(data);
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

// Fetch the caller's profile, self-healing if the signup trigger missed it.
export async function ensureProfile(session) {
  const existing = await fetchProfileById(session.user.id);
  if (existing) return existing;
  const metaRole = session.user.user_metadata?.role;
  const role = metaRole === 'QA' ? 'QA' : 'Developer'; // never Admin/Team Lead
  try {
    await supabase.from('profiles').insert({
      id: session.user.id,
      email: session.user.email,
      name:
        session.user.user_metadata?.name ||
        (session.user.email || '').split('@')[0] ||
        'User',
      role,
      pending_approval: true, // the database decides (the very first account isn't held)
    });
  } catch (_) {
    // ignore — may race with the trigger; we re-fetch below
  }
  return fetchProfileById(session.user.id);
}

/* Mark someone as left (resigned) or restore them: blocks / unblocks sign-in and
   takes them off their team and projects, keeping all their history
   (admin-user-status Edge Function). */
export async function setPersonLeft(id, left) {
  const { data, error } = await supabase.functions.invoke('admin-user-status', { body: { id, left } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context?.json())?.error || msg; } catch { /* keep the generic message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
}

// No adminDeleteUser: accounts can't be deleted from the app (migration
// 202612300001). Mark people as left with setPersonLeft instead.

// Admin creates a fully-provisioned account for any role via Edge Function.
// (No confirmation email is sent, so this also avoids the email rate limit.)
export async function adminCreateUser(payload) {
  const { data, error } = await supabase.functions.invoke('admin-create-user', {
    body: payload,
  });
  if (error) {
    // surface the function's JSON error body when present
    let msg = error.message;
    try {
      const body = await error.context?.json?.();
      if (body?.error) msg = body.error;
    } catch (_) {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function fetchProfiles() {
  const data = await selectEvery(() => supabase
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: true })
    .order('id'));
  return data.map(mapProfile);
}

/* Edit a user's name and email. A name-only change is a plain profile update
   (checked by enforce_profile_details); a new email also has to change the login
   in auth.users, which only the admin-update-user Edge Function can do. */
export async function updateUserDetails(id, { name, email }, currentEmail = '') {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail === (currentEmail || '').trim().toLowerCase()) {
    return updateProfile(id, { name: name.trim() });
  }
  const { data, error } = await supabase.functions.invoke('admin-update-user', {
    body: { id, name: name.trim(), email: cleanEmail },
  });
  if (error) {
    let msg = error.message;
    try {
      const body = await error.context?.json?.();
      if (body?.error) msg = body.error;
    } catch (_) {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function updateProfile(id, patch) {
  const { error } = await supabase.from('profiles').update(patch).eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Teams                                                              */
/* ------------------------------------------------------------------ */

export async function fetchTeams() {
  const { data, error } = await supabase
    .from('teams')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(mapTeam);
}


/* ------------------------------------------------------------------ */
/* Client share links + public read-only status                       */
/* ------------------------------------------------------------------ */

export async function fetchClientLink(projectId) {
  const { data, error } = await supabase
    .from('client_links')
    .select('*')
    .eq('project_id', projectId)
    .maybeSingle();
  if (error) throw error;
  return data; // { id, project_id, token, show_open_bugs } | null
}

export async function createClientLink(projectId) {
  const { data, error } = await supabase
    .from('client_links')
    .insert({ project_id: projectId })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateClientLink(id, patch) {
  const { error } = await supabase.from('client_links').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteClientLink(id) {
  const { error } = await supabase.from('client_links').delete().eq('id', id);
  if (error) throw error;
}

// Brand shown on a client's portal: the project's own brand, else the default.
// null when the brands migration isn't deployed yet — the portal then shows the
// Miaro Verify wordmark.
export async function fetchPublicProjectBrand(token) {
  const { data, error } = await supabase.rpc('public_project_brand', { p_token: token });
  if (error) {
    if (isMissingBrands(error)) return null;
    throw error;
  }
  return data;
}
// Default brand for the signed-out sign-in page.
export async function fetchPublicDefaultBrand() {
  const { data, error } = await supabase.rpc('public_default_brand');
  if (error) {
    if (isMissingBrands(error)) return null;
    throw error;
  }
  return data;
}

// Client portal work items with their track + bug counts. null when the
// migration isn't deployed — the portal falls back to public_project_status.
export async function fetchPublicWork(token) {
  const { data, error } = await supabase.rpc('public_project_work', { p_token: token });
  if (error) {
    if (error.code === 'PGRST202' || /public_project_work|function .* does not exist|schema cache/i.test(error.message || '')) return null;
    throw error;
  }
  return data;
}

export async function fetchPublicStatus(token) {
  const { data, error } = await supabase.rpc('public_project_status', { p_token: token });
  if (error) throw error;
  return data; // null if token invalid
}

// Public QA bug report (fixes22.sql). Returns null when the token is invalid,
// the report is not enabled for that link, OR the RPC isn't deployed yet — so the
// portal simply omits the section until the migration is run.
export async function fetchPublicBugReport(token) {
  const { data, error } = await supabase.rpc('public_project_bug_report', { p_token: token });
  if (error) {
    if (/public_project_bug_report|function .* does not exist|schema cache/i.test(error.message || '')) return null;
    throw error;
  }
  return data;
}

// Public full release list — every build across all statuses (fixes22.sql).
// Returns [] when the token is invalid or the RPC isn't deployed yet.
export async function fetchPublicReleases(token) {
  const { data, error } = await supabase.rpc('public_project_releases', { p_token: token });
  if (error) {
    if (/public_project_releases|function .* does not exist|schema cache/i.test(error.message || '')) return [];
    throw error;
  }
  return data || [];
}

/* ------------------------------------------------------------------ */
/* WBS (work breakdown structure)                                     */
/* ------------------------------------------------------------------ */

// Flat WBS item (fixes16). platform_type + module are free-text grouping tags.
export function mapWbsItem(t) {
  return {
    id: t.id,
    updatedAt: t.updated_at || null, // last change to the task (Home: "not updated recently")
    projectId: t.project_id,
    importKey: t.import_key,
    platformType: t.platform_type || '',
    module: t.module || '',
    type: t.type,
    track: t.track || 'scope',
    title: t.title,
    description: t.description || '',
    status: t.status || 'not_started',
    devComments: t.dev_comments || '',
    estimatedCompletionDate: t.estimated_completion_date || '',
    actualCompletionDate: t.actual_completion_date || null,
    qaApprovedBy: t.qa_approved_by || null,
    qaApprovedAt: t.qa_approved_at || null,
    assignedTo: t.assigned_to || null, // Frontend owner
    backendAssignedTo: t.backend_assigned_to || null,
    priority: t.priority || '',
    position: t.position,
  };
}

export async function fetchWbsItems(projectId) {
  const { data, error } = await supabase
    .from('wbs_items')
    .select('*')
    .eq('project_id', projectId)
    .order('position', { ascending: true });
  if (error) throw error;
  return data.map(mapWbsItem);
}

// items for a specific platform_type (release task-picker source)
export async function fetchWbsItemsForPlatform(projectId, platformType) {
  let q = supabase.from('wbs_items').select('*').eq('project_id', projectId);
  if (platformType) q = q.eq('platform_type', platformType);
  const { data, error } = await q.order('position', { ascending: true });
  if (error) throw error;
  return data.map(mapWbsItem);
}

/* ---- WBS item CRUD + reorder + status ---- */
export async function createWbsItem(projectId, item) {
  const {
    platformType = '',
    module = '',
    title,
    description = '',
    status = 'not_started',
    estimatedCompletionDate = '',
    priority = null,
    assignedTo = null,
    backendAssignedTo = null,
    type = 'task',
    position = 0,
    track = 'scope',
  } = item;
  const { data, error } = await supabase
    .from('wbs_items')
    .insert({
      project_id: projectId,
      import_key: 'portal:' + crypto.randomUUID(), // never matched by sheet re-import
      platform_type: platformType,
      module,
      type,
      title,
      description,
      status,
      dev_comments: '',
      estimated_completion_date: estimatedCompletionDate,
      priority,
      assigned_to: assignedTo,
      ...(backendAssignedTo ? { backend_assigned_to: backendAssignedTo } : {}),
      position,
      ...(track !== 'scope' ? { track } : {}), // column default covers 'scope'
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}
export async function updateWbsItem(id, patch) {
  const row = { ...patch, updated_at: new Date().toISOString() };
  // stamp/clear the actual completion time when status crosses completed
  if (patch.status === 'completed') row.actual_completion_date = new Date().toISOString();
  else if (patch.status) row.actual_completion_date = null;
  const { error } = await supabase.from('wbs_items').update(row).eq('id', id);
  if (error) throw error;
}
export async function deleteWbsItem(id) {
  // release_tasks.task_id / bugs.wbs_task_id → SET NULL keep their snapshots
  const { error } = await supabase.from('wbs_items').delete().eq('id', id);
  if (error) throw error;
}
// a whole module at once; links keep their snapshots the same way (SET NULL)
export async function deleteWbsItems(ids) {
  if (!ids?.length) return 0;
  const { data, error } = await supabase.from('wbs_items').delete().in('id', ids).select('id');
  if (error) throw error;
  if ((data || []).length !== ids.length) throw new Error(`Only ${(data || []).length} of ${ids.length} tasks could be deleted. You may not manage this project.`);
  return data.length;
}
/* ---- WBS platform milestones (completion / deployment dates) ---- */
function mapWbsPlatformTarget(t) {
  return {
    id: t.id,
    projectId: t.project_id,
    platformType: t.platform_type,
    completionDate: t.completion_date || '',
    deploymentDate: t.deployment_date || '',
  };
}
export async function fetchWbsPlatformTargets(projectId) {
  const { data, error } = await supabase
    .from('wbs_platform_targets')
    .select('*')
    .eq('project_id', projectId);
  if (error) throw error;
  return data.map(mapWbsPlatformTarget);
}

/* Fetch EVERY matching row, paging past Supabase's 1000-row response cap.
   Without this, a single .select() silently truncates — and ordering by a
   non-unique column (position) drops the high-position (usually incomplete)
   items, which over-reports completion % in the Command Center. Paging by the
   unique `id` keeps page boundaries stable. */
// `narrow` optionally adds filters, e.g. (q) => q.in('status', [...])
async function selectAllByProjects(table, projectIds, narrow = (q) => q, columns = '*') {
  const PAGE = 1000;
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await narrow(supabase
      .from(table)
      .select(columns)
      .in('project_id', projectIds))
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}

/* Batch reads for the Manager Command Center — all WBS items / platform targets
   across a set of projects (items carry projectId). Paginated: never truncates. */
export async function fetchWbsItemsForProjects(projectIds) {
  if (!projectIds || !projectIds.length) return [];
  return (await selectAllByProjects('wbs_items', projectIds)).map(mapWbsItem);
}
export async function fetchWbsPlatformTargetsForProjects(projectIds) {
  if (!projectIds || !projectIds.length) return [];
  return (await selectAllByProjects('wbs_platform_targets', projectIds)).map(mapWbsPlatformTarget);
}

/* ------------------------------------------------------------------ */
/* Time logs — SHARED with the Chrome extension (src/api/timeLogs.js). */
/* Bound here to the web app's client; the extension binds its own.   */
/* Requires fixes23.sql. Reads degrade to [] until it's deployed.      */
/* ------------------------------------------------------------------ */
const timeLogApi = makeTimeLogApi(supabase);
export const {
  fetchTimeLogsForProject, fetchTimeLogsForUsers, fetchMyTimeLogsForProject, fetchMyOpenTimeLog, fetchMyOpenTimeLogs,
  createTimeLog, deleteTimeLog,
  startTimeLog, pauseTimeLog, resumeTimeLog, stopTimeLog, stopTimeLogAt, fetchServerNow, discardTimeLog,
  startWork, switchWork, fetchItemHours, stillWorking,
  fetchUnassignedTime, moveTimeToWbs, moveTimeBack,
  fetchTimeReport, fetchTimeReportMonths, fetchTimeReportPeople, fetchTimeLogsForDay,
} = timeLogApi;
export { mapTimeLog, elapsedMs } from './api/timeLogs.js';
// upsert one platform's milestones (keyed on project_id + platform_type)
export async function upsertWbsPlatformTarget(projectId, platformType, { completionDate = '', deploymentDate = '' }) {
  const { data, error } = await supabase
    .from('wbs_platform_targets')
    .upsert(
      {
        project_id: projectId,
        platform_type: platformType,
        completion_date: completionDate || null,
        deployment_date: deploymentDate || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'project_id,platform_type' }
    )
    .select()
    .single();
  if (error) throw error;
  return mapWbsPlatformTarget(data);
}

// bulk metadata patch across a set of items (module-level fields: platform_type,
// module, estimated_completion_date, assigned_to, backend_assigned_to). Does NOT touch status.
export async function updateWbsItems(ids, patch) {
  if (!ids || !ids.length) return;
  const row = { ...patch, updated_at: new Date().toISOString() };
  // ids travel in the URL: chunk big lists so a request never gets too long
  const CHUNK = 150;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { error } = await supabase.from('wbs_items').update(row).in('id', ids.slice(i, i + CHUNK));
    if (error) throw error;
  }
}
export async function reorderWbsItems(orderedIds) {
  await reorderRows('wbs_items', orderedIds);
}
// set a single status on a set of items (release/bug reconciliation)
/* Complete a module's open tasks together (audit stage 3): needs a reason and
   is recorded (who, when, which, why). Only the project's managers. */
export async function completeModuleTasks(projectId, taskIds, reason) {
  const { data, error } = await supabase.rpc('complete_module_tasks', { p_project: projectId, p_task_ids: taskIds, p_reason: reason });
  if (error) throw error;
  return data;
}
/* the record of modules completed together; [] when the table isn't there yet */
export async function fetchBulkCompletions(projectIds, sinceDay = null) {
  const ids = Array.isArray(projectIds) ? projectIds : [projectIds];
  if (!ids.length) return [];
  let q = supabase.from('wbs_bulk_completions').select('*').in('project_id', ids).order('at', { ascending: false });
  if (sinceDay) q = q.gte('at', `${sinceDay}T00:00:00`);
  const { data, error } = await q;
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return [];
    throw error;
  }
  return data.map((r) => ({
    id: r.id, projectId: r.project_id, track: r.track || 'scope', platformType: r.platform_type || '', module: r.module || '',
    taskIds: r.task_ids || [], count: r.task_count, reason: r.reason, byId: r.by_id, at: r.at,
  }));
}

export async function setWbsItemStatus(itemIds, status) {
  if (!itemIds || !itemIds.length) return;
  const row = { status, updated_at: new Date().toISOString() };
  if (status === 'completed') row.actual_completion_date = new Date().toISOString();
  else row.actual_completion_date = null;
  const { error } = await supabase.from('wbs_items').update(row).in('id', itemIds);
  if (error) throw error;
}

// generic reorder: rewrite position = index for a sibling set
async function reorderRows(table, orderedIds) {
  if (!orderedIds || !orderedIds.length) return;
  const results = await Promise.all(
    orderedIds.map((id, i) => supabase.from(table).update({ position: i }).eq('id', id))
  );
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
}

// Additive import (bulk migration only — the Builder is the primary path).
// `rows` are already field-mapped by the import wizard:
//   { import_key?, platform_type, module, title, description, est, priority, status, type }
// Only new items (by import_key) are inserted; existing ones are never touched.
export async function importWbs(projectId, rows) {
  const existing = await fetchWbsItems(projectId);
  const keys = new Set(existing.map((i) => i.importKey));
  let pos = existing.length;
  const newRows = [];
  for (const r of rows || []) {
    if (!r || !r.title || !r.title.trim()) continue;
    const key = r.import_key || 'portal:' + crypto.randomUUID();
    if (keys.has(key)) continue;
    keys.add(key);
    newRows.push({
      project_id: projectId,
      import_key: key,
      platform_type: r.platform_type || '',
      module: r.module || '',
      type: r.type || 'task',
      title: r.title.trim(),
      description: r.description || '',
      status: normalizeWbsStatus(r.status), // 'Completed'/'In Progress'/… → enum key
      dev_comments: '',
      estimated_completion_date: r.est || r.estimated_completion_date || '',
      priority: r.priority || null,
      position: pos++,
      ...(r.track && r.track !== 'scope' ? { track: r.track } : {}),
    });
  }
  let added = 0;
  if (newRows.length) {
    const { error } = await supabase.from('wbs_items').insert(newRows);
    if (error) throw error;
    added = newRows.length;
  }
  await supabase.from('projects').update({ wbs_enabled: true }).eq('id', projectId);
  return { added };
}

// Delete a project's entire WBS. Release/bug snapshots survive via ON DELETE SET NULL.
export async function deleteWbs(projectId) {
  const { error } = await supabase.from('wbs_items').delete().eq('project_id', projectId);
  if (error) throw error;
  await supabase.from('projects').update({ wbs_enabled: false }).eq('id', projectId);
}

// Delete one platform group on one track (+ its milestone target, on the scope
// track). Release/bug snapshots survive via ON DELETE SET NULL.
export async function deleteWbsPlatform(projectId, platformType, track = 'scope') {
  const pt = platformType || '';
  // one tab only: the same platform can have items on other tracks
  const { error } = await supabase
    .from('wbs_items')
    .delete()
    .eq('project_id', projectId)
    .eq('platform_type', pt)
    .eq('track', track);
  if (error) throw error;
  if (track !== 'scope') return; // milestone dates belong to the original scope
  await supabase
    .from('wbs_platform_targets')
    .delete()
    .eq('project_id', projectId)
    .eq('platform_type', pt);
}

/* ------------------------------------------------------------------ */
/* Release ↔ WBS task links                                           */
/* ------------------------------------------------------------------ */

export async function createReleaseTasks(releaseId, items) {
  if (!items.length) return;
  const rows = items.map((it) => ({
    release_id: releaseId,
    task_id: it.taskId,
    task_name: it.taskName,
  }));
  const { error } = await supabase.from('release_tasks').insert(rows);
  if (error) throw error;
}

// which of these release ids are closed (superseded)?  bugs now has several
// FKs to releases, so we resolve this with a plain second query rather than an
// (ambiguous) embed.
async function closedReleaseIdSet(releaseIds) {
  const ids = [...new Set((releaseIds || []).filter(Boolean))];
  if (!ids.length) return new Set();
  const { data, error } = await supabase.from('releases').select('id, status').in('id', ids);
  if (error) throw error;
  return new Set(data.filter((r) => r.status === 'closed').map((r) => r.id));
}

// open (non-verified) bug counts per WBS task, across active (non-closed) releases
export async function fetchOpenBugCountsByTask(taskIds) {
  if (!taskIds || taskIds.length === 0) return {};
  const { data, error } = await supabase
    .from('bugs')
    .select('wbs_task_id, status, release_id')
    .in('wbs_task_id', taskIds)
    .neq('status', 'verified');
  if (error) throw error;
  const closed = await closedReleaseIdSet(data.map((b) => b.release_id));
  const m = {};
  data.forEach((b) => {
    if (b.wbs_task_id && !closed.has(b.release_id)) m[b.wbs_task_id] = (m[b.wbs_task_id] || 0) + 1;
  });
  return m;
}

// open (non-verified) bugs linked to a set of WBS tasks, for task detail views
export async function fetchBugsByTaskIds(taskIds) {
  if (!taskIds || taskIds.length === 0) return [];
  const { data, error } = await supabase
    .from('bugs')
    .select('id, title, severity, status, wbs_task_id, release_id')
    .in('wbs_task_id', taskIds)
    .neq('status', 'verified')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const closed = await closedReleaseIdSet(data.map((b) => b.release_id));
  return data
    .filter((b) => !closed.has(b.release_id))
    .map((b) => ({
      id: b.id,
      title: b.title,
      severity: b.severity,
      status: b.status,
      wbsTaskId: b.wbs_task_id,
    }));
}

// Every release each of a project's WBS items went out on: { taskId: [release…] }.
// Paged by project, not by id list: a large WBS would overflow the request URL.
export async function fetchWbsQaLinks(projectId) {
  const PAGE = 1000;
  const out = {};
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('release_tasks')
      .select('id, task_id, releases!inner(version, status, created_at, qa_completed_at, project_id)')
      .eq('releases.project_id', projectId)
      .not('task_id', 'is', null)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    data.forEach((l) => {
      (out[l.task_id] = out[l.task_id] || []).push({
        version: l.releases.version,
        status: l.releases.status,
        createdAt: l.releases.created_at,
        qaCompletedAt: l.releases.qa_completed_at,
      });
    });
    if (data.length < PAGE) return out;
  }
}
// SQA signs off items already Completed. The database stamps who and when.
export async function approveWbsItemsQa(itemIds) {
  if (!itemIds || !itemIds.length) return;
  const { error } = await supabase
    .from('wbs_items')
    .update({ qa_approved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .in('id', itemIds);
  if (error) throw error;
}

// Of these WBS items, the ones on a release QA has ruled on (Approved / Sent Back).
export async function fetchQaDecidedTaskIds(taskIds) {
  if (!taskIds || taskIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from('release_tasks')
    .select('task_id, releases!inner(status)')
    .in('task_id', taskIds)
    .in('releases.status', ['approved', 'sent_back']);
  if (error) throw error;
  return new Set(data.map((r) => r.task_id));
}

// one build's current status (e.g. after a send-back the database may have closed it)
export async function fetchReleaseStatus(id) {
  const { data, error } = await supabase.from('releases').select('status').eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.status || null;
}

export async function fetchReleaseTasks(releaseId) {
  const { data, error } = await supabase
    .from('release_tasks')
    .select('*')
    .eq('release_id', releaseId);
  if (error) throw error;
  return data.map((r) => ({
    id: r.id,
    releaseId: r.release_id,
    taskId: r.task_id,
    taskName: r.task_name,
  }));
}

export async function createTeam(name) {
  const { error } = await supabase.rpc('admin_create_team', { p_name: name });
  if (error) throw error;
}

export async function deleteTeam(id) {
  const { error } = await supabase.rpc('admin_delete_team', { p_id: id });
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Projects                                                           */
/* ------------------------------------------------------------------ */

export async function fetchProjects() {
  const data = await selectEvery(() => supabase
    .from('projects')
    .select('*')
    .order('created_at', { ascending: true })
    .order('id'));
  return data.map(mapProject);
}

export async function createProject(p) {
  const { data, error } = await supabase
    .from('projects')
    .insert({
      name: p.name,
      type: p.type,
      platform: p.platform,
      team_id: p.team_id ?? null,
      ...(p.brand_id ? { brand_id: p.brand_id } : {}),
      ...(p.components ? { components: p.components } : {}),
      ...(p.cms_team_id ? { cms_team_id: p.cms_team_id } : {}),
      ...(p.type === 'cms' || (p.components || []).includes('cms') ? { cms_kind: p.cms_kind || 'website' } : {}),
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

/* project status and escalation go through guarded functions (202612240001):
   the project's Team Lead, a PM, a Manager or an Admin */
export async function setProjectStatus(projectId, status) {
  const { error } = await supabase.rpc('set_project_status', { p_project: projectId, p_status: status });
  if (error) throw error;
}
export async function setProjectEscalation(projectId, { on, due = null, reason = null }) {
  const { error } = await supabase.rpc('set_project_escalation', { p_project: projectId, p_on: on, p_due: due, p_reason: reason });
  if (error) throw error;
}
export async function fetchProjectEscalations(projectId) {
  const { data, error } = await supabase.from('project_escalations').select('*').eq('project_id', projectId).order('at', { ascending: false });
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return []; // not applied yet
    throw error;
  }
  return data.map((e) => ({ id: e.id, action: e.action, due: e.due, reason: e.reason || '', byId: e.by_id, at: e.at }));
}

export async function updateProject(id, patch) {
  const { error } = await supabase.from('projects').update(patch).eq('id', id);
  if (error) throw error;
}
// Turn WBS on for a project via a SECURITY DEFINER RPC (fixes20) — lets a
// non-manager team member enable WBS during release submit without holding
// broad project-write. Falls back to a direct update if the RPC isn't deployed.
export async function setWbsEnabled(projectId) {
  const { error } = await supabase.rpc('set_wbs_enabled', { p_project: projectId });
  if (error) {
    // pre-fixes20 DBs have no RPC — fall back to the plain update (permissive RLS)
    if (/function .*set_wbs_enabled/i.test(error.message || '')) {
      await supabase.from('projects').update({ wbs_enabled: true }).eq('id', projectId);
      return;
    }
    throw error;
  }
}

/* ---- merging a duplicate CMS project into the app project (admins) ---- */
export async function previewProjectMerge(fromId, intoId) {
  const { data, error } = await supabase.rpc('project_merge_preview', { p_from: fromId, p_into: intoId });
  if (error) throw error;
  return data;
}
export async function mergeProjects(fromId, intoId) {
  const { data, error } = await supabase.rpc('merge_projects', { p_from: fromId, p_into: intoId });
  if (error) throw error;
  return data;
}

export async function deleteProject(id) {
  // a delete the rules refuse removes nothing without an error: say so
  const { data, error } = await supabase.from('projects').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error("You can't delete this project. Only Admins, Project Managers and the project's Team Lead can.");
}

/* ------------------------------------------------------------------ */
/* Releases                                                           */
/* ------------------------------------------------------------------ */

export async function fetchReleases() {
  const data = await selectEvery(() => supabase
    .from('releases')
    .select('*')
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id'));
  return data.map(mapRelease);
}

export async function createRelease(payload) {
  const { data, error } = await supabase.from('releases').insert(payload).select('id').single();
  if (error) throw error;
  return data.id;
}

export async function updateRelease(id, patch) {
  const { error } = await supabase.from('releases').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteRelease(id) {
  const { error } = await supabase.from('releases').delete().eq('id', id);
  if (error) throw error;
}

// Archive a release as terminal/read-only.
export async function closeRelease(id) {
  const { error } = await supabase
    .from('releases')
    .update({ status: 'closed', closed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

// Atomically close the prior (sent-back) releases and MOVE their unresolved
// bugs onto the new release, logging a carried_forward history event for each.
// One bug = one row: a bug is moved (UPDATE), never copied — so duplicate
// carry-forward is impossible and the call is idempotent (re-running moves
// nothing because the priors are already closed/emptied). Runs in a single
// transaction inside the move_bugs_to_release RPC (see fixes15.sql).
//  - fixed (not yet verified) → stays 'fixed' (pending verification)
//  - pending_tl (close waiting for the Team Lead) → stays 'pending_tl', reason kept
//    (202612180001_three_timers_keep_close_requests.sql)
//  - open / in_progress / disputed → becomes 'open' (unresolved)
export async function moveBugsToRelease(toReleaseId, priorIds, movedBy) {
  if (!toReleaseId || !priorIds || !priorIds.length) {
    return { moved: 0, pendingVerify: 0, unresolved: 0 };
  }
  const { data, error } = await supabase.rpc('move_bugs_to_release', {
    p_to_release: toReleaseId,
    p_prior_ids: priorIds,
    p_moved_by: movedBy || null,
  });
  if (error) throw error;
  return {
    moved: data?.moved || 0,
    pendingVerify: data?.pendingVerify || 0,
    unresolved: data?.unresolved || 0,
    awaitingLead: data?.awaitingLead || 0,
  };
}

/* ---- bug history (audit trail; see fixes15.sql) ---- */
export function mapBugHistory(h) {
  return {
    id: h.id,
    bugId: h.bug_id,
    releaseId: h.release_id,
    action: h.action,
    previousStatus: h.previous_status || null,
    newStatus: h.new_status || null,
    movedBy: h.moved_by || null,
    notes: h.notes || '',
    createdAt: h.created_at,
  };
}

// best-effort audit log — never block the action that produced it
export async function logBugHistory(payload) {
  if (!payload?.bug_id || !payload?.action) return;
  const { error } = await supabase.from('bug_history').insert(payload);
  if (error) console.warn('[bug_history] insert failed', error.message);
}

export async function fetchBugHistory(bugId) {
  if (!bugId) return [];
  const { data, error } = await supabase
    .from('bug_history')
    .select('*')
    .eq('bug_id', bugId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(mapBugHistory);
}

// Historically-accurate per-release bug counts from bug_history — NOT live bugs
// (those move off superseded builds). reported = bugs first found on the build;
// carried = bugs that moved onto it. These never change as bugs move on.
// Returns { [releaseId]: { reported, carried, total } }.
export async function fetchReleaseBugStats() {
  const { data, error } = await supabase
    .from('bug_history')
    .select('release_id, action')
    .in('action', ['created', 'carried_forward'])
    .not('release_id', 'is', null);
  if (error) throw error;
  const m = {};
  (data || []).forEach((h) => {
    const r = (m[h.release_id] ||= { reported: 0, carried: 0, total: 0 });
    if (h.action === 'created') r.reported += 1;
    else r.carried += 1;
    r.total += 1;
  });
  return m;
}

// Most recent still-open "sent back" release for a project (optionally a dev),
// i.e. the release a follow-up submission would supersede.
export async function fetchSentBackRelease(projectId, submitterId) {
  let q = supabase
    .from('releases')
    .select('*')
    .eq('project_id', projectId)
    .eq('status', 'sent_back')
    .order('created_at', { ascending: false })
    .limit(1);
  if (submitterId) q = q.eq('submitted_by_id', submitterId);
  const { data, error } = await q;
  if (error) throw error;
  return data && data.length ? mapRelease(data[0]) : null;
}

// ALL open sent-back releases for a project on the same PLATFORM (and, for Web,
// the same component), whoever submitted them.
// Platform is 'Mobile' (covers both APK/Android and TestFlight/iOS) or 'Web',
// so a new mobile build supersedes every open mobile cycle and carries all of
// their bugs forward. Ordered newest-first (first item is the primary lineage).
export async function fetchSentBackReleases(projectId, submitterId, platform, component) {
  let q = supabase
    .from('releases')
    .select('*')
    .eq('project_id', projectId)
    .eq('status', 'sent_back')
    .order('created_at', { ascending: false });
  // Any developer's sent-back build in the same stream counts, not only the
  // submitter's own: otherwise a build sent back for one developer keeps its
  // bugs when a teammate submits the next build (submitterId is ignored).
  if (platform) q = q.eq('platform', platform);
  // Web projects run an independent release stream per component (Web App,
  // Admin Dashboard, Landing Page, Other), so a web follow-up only supersedes
  // priors of the SAME component. Mobile has no component axis (a mobile
  // follow-up intentionally spans both APK and TestFlight), so it's never
  // scoped by component.
  const { data, error } = await q;
  if (error) throw error;
  // same part by samePart(), not exact text: "Web App" and "Web Application" are one stream
  return (data || []).filter((r) => platform !== 'Web' || samePart(r.component, component)).map(mapRelease);
}

/* ------------------------------------------------------------------ */
/* Bugs                                                               */
/* ------------------------------------------------------------------ */

export async function fetchBugs() {
  const data = await selectEvery(() => supabase
    .from('bugs')
    .select('*')
    .order('created_at', { ascending: false })
    .order('id'));
  return data.map(mapBug);
}

/** Extra releases + bugs for Settings → Resource Performance (by profile id). */
export async function fetchResourcePerformanceSupplement(personId) {
  if (!personId) return { releases: [], bugs: [] };
  const [subRes, qaRes, bugRes] = await Promise.all([
    supabase.from('releases').select('*').eq('submitted_by_id', personId),
    supabase.from('releases').select('*').eq('assigned_qa', personId),
    supabase.from('bugs').select('*').eq('created_by_id', personId),
  ]);
  if (subRes.error) throw subRes.error;
  if (qaRes.error) throw qaRes.error;
  if (bugRes.error) throw bugRes.error;
  const relMap = new Map();
  [...(subRes.data || []), ...(qaRes.data || [])].forEach((r) => relMap.set(r.id, mapRelease(r)));
  return {
    releases: [...relMap.values()],
    bugs: (bugRes.data || []).map(mapBug),
  };
}

export async function createBug(payload) {
  const { data, error } = await supabase
    .from('bugs')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return mapBug(data);
}

export async function updateBugStatus(id, status) {
  const { error } = await supabase.from('bugs').update({ status }).eq('id', id);
  if (error) throw error;
}

export async function updateBug(id, patch) {
  const { error } = await supabase.from('bugs').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteBug(id) {
  const { error } = await supabase.from('bugs').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Bug comments (thread per bug)                                       */
/* ------------------------------------------------------------------ */

export function mapBugComment(c) {
  return {
    id: c.id,
    bugId: c.bug_id,
    authorId: c.author_id,
    authorName: c.author_name,
    authorRole: c.author_role,
    body: c.body,
    createdAt: c.created_at,
  };
}

export async function fetchBugComments(bugId) {
  const { data, error } = await supabase
    .from('bug_comments')
    .select('*')
    .eq('bug_id', bugId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(mapBugComment);
}

export async function createBugComment(payload) {
  const { error } = await supabase.from('bug_comments').insert(payload);
  if (error) throw error;
}

// Comment count per bug (for the badge on each bug's "Comments" toggle).
export async function fetchBugCommentCounts(bugIds) {
  if (!bugIds || bugIds.length === 0) return {};
  const { data, error } = await supabase
    .from('bug_comments')
    .select('bug_id')
    .in('bug_id', bugIds);
  if (error) throw error;
  const m = {};
  data.forEach((r) => (m[r.bug_id] = (m[r.bug_id] || 0) + 1));
  return m;
}

export async function deleteBugComment(id) {
  const { error } = await supabase.from('bug_comments').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Comments                                                           */
/* ------------------------------------------------------------------ */

export async function fetchComments(releaseId) {
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .eq('release_id', releaseId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(mapComment);
}

export async function createComment(payload) {
  const { error } = await supabase.from('comments').insert(payload);
  if (error) throw error;
}

export async function deleteComment(id) {
  const { error } = await supabase.from('comments').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Notifications                                                      */
/* ------------------------------------------------------------------ */

export async function fetchNotifications(userId) {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return data.map(mapNotification);
}

/* ---- FCM devices (see fixes13.sql + src/push/*) ---- */
export async function upsertUserDevice({ token, platform = 'web', userAgent = '' }) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !token) return;
  const now = new Date().toISOString();
  const { error } = await supabase.from('user_devices').upsert(
    {
      user_id: user.id,
      fcm_token: token,
      platform,
      user_agent: userAgent,
      enabled: true,
      updated_at: now,
      last_seen_at: now,
    },
    { onConflict: 'fcm_token' }
  );
  if (error) console.warn('[push] upsertUserDevice failed', error.message);
}

export async function disableUserDevice(token) {
  if (!token) return;
  await supabase
    .from('user_devices')
    .update({ enabled: false, updated_at: new Date().toISOString() })
    .eq('fcm_token', token);
}

export async function fetchUserDevices(userId) {
  const { data, error } = await supabase
    .from('user_devices')
    .select('*')
    .eq('user_id', userId)
    .order('last_seen_at', { ascending: false });
  if (error) throw error;
  return data.map(mapUserDevice);
}

/* Map a notifications row → the FCM message the Edge Function will deliver.
   FCM data values MUST be strings. */
function toPushMessage(row) {
  return {
    user_id: row.user_id,
    title: row.title || 'Miaro Verify',
    body: row.message,
    data: {
      type: row.type || '',
      releaseId: row.release_id || '',
      bugId: row.bug_id || '',
      link: row.link || '',
      notificationId: row.id || '',
    },
  };
}

/* Hand a batch of messages to the send-push Edge Function. Best-effort: a push
   failure must never break the action that produced it. */
export async function sendPush(messages) {
  if (!messages || !messages.length) return;
  try {
    const { error } = await supabase.functions.invoke('send-push', {
      body: { messages },
    });
    if (error) console.warn('[push] send-push invoke error', error.message);
  } catch (e) {
    console.warn('[push] send-push threw', e?.message || e);
  }
}

/* The one notification entry point: writes history row(s) AND fires push.
   `recipients` is an array of user ids (deduped; falsy dropped). */
export async function notify(recipients, base) {
  const ids = [...new Set((recipients || []).filter(Boolean))];
  if (!ids.length) return;
  // the id is made here so the rows never have to be read back: people may only
  // read their own notifications, so insert().select() failed for every sender
  // but Admins (Aug–Dec 2026, audit stage 1)
  const rows = ids.map((uid) => ({
    id: newId(),
    user_id: uid,
    type: base.type,
    title: base.title || null,
    message: base.message,
    release_id: base.releaseId || null,
    bug_id: base.bugId || null,
    data: base.data || {},
    link: base.link || null,
  }));
  const { error } = await supabase.from('notifications').insert(rows);
  if (error) {
    console.warn('[notify] insert failed', error.message);
    // the action itself succeeded; tell the person their alert didn't go out
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('miaro:notify-failed', { detail: { count: rows.length, message: error.message } }));
    }
    return;
  }
  // fire-and-forget push
  sendPush(rows.map(toPushMessage));
}

const newId = () => (globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

/* Back-compat single-recipient helper — every existing caller now also pushes.
   Accepts the old { user_id, type, message, release_id } shape plus optional
   title / bug_id / data / link. */
export async function createNotification(payload) {
  if (!payload.user_id) return;
  return notify([payload.user_id], {
    type: payload.type,
    title: payload.title,
    message: payload.message,
    releaseId: payload.release_id,
    bugId: payload.bug_id,
    data: payload.data,
    link: payload.link,
  });
}

export async function markNotificationRead(id) {
  await supabase.from('notifications').update({ read: true }).eq('id', id);
}

export async function markAllNotificationsRead(userId) {
  await supabase
    .from('notifications')
    .update({ read: true })
    .eq('user_id', userId)
    .eq('read', false);
}

/* ------------------------------------------------------------------ */
/* Checklist templates + per-release state                            */
/* ------------------------------------------------------------------ */

export async function fetchChecklistItems() {
  const data = await selectEvery(() => supabase
    .from('checklist_items')
    .select('*')
    .order('position', { ascending: true })
    .order('id'));
  return data.map(mapChecklistItem);
}

export async function createChecklistItem(projectId, label, position) {
  const { error } = await supabase
    .from('checklist_items')
    .insert({ project_id: projectId, label, position });
  if (error) throw error;
}

export async function deleteChecklistItem(id) {
  const { error } = await supabase
    .from('checklist_items')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

export async function fetchReleaseChecklist(releaseId) {
  const { data, error } = await supabase
    .from('release_checklist')
    .select('*')
    .eq('release_id', releaseId);
  if (error) throw error;
  return data; // { id, release_id, item_id, checked }
}

export async function setReleaseCheck(releaseId, itemId, checked) {
  const { error } = await supabase
    .from('release_checklist')
    .upsert(
      { release_id: releaseId, item_id: itemId, checked },
      { onConflict: 'release_id,item_id' }
    );
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Brands (Admin → Brands; assigned per project)                      */
/* ------------------------------------------------------------------ */

// true when the failure is "the brands migration isn't deployed yet"
function isMissingBrands(e) {
  return (
    e?.code === '42P01' || // undefined_table
    e?.code === 'PGRST205' || // PostgREST: table not in schema cache
    e?.code === 'PGRST202' || // PostgREST: function not found
    /bucket not found/i.test(e?.message || '')
  );
}
const friendlyBrandError = (e) =>
  isMissingBrands(e) ? new Error('Brands aren’t enabled yet — run the brands migration on the database.') : e;

export async function fetchBrands() {
  const { data, error } = await supabase.from('brands').select('*').order('created_at', { ascending: true });
  if (error) {
    if (isMissingBrands(error)) return [];
    throw error;
  }
  return data.map(mapBrand);
}
export async function createBrand(row) {
  const { error } = await supabase.from('brands').insert(row);
  if (error) throw friendlyBrandError(error);
}
export async function updateBrand(id, patch) {
  const { error } = await supabase.from('brands').update(patch).eq('id', id);
  if (error) throw friendlyBrandError(error);
}
export async function deleteBrand(id) {
  const { error } = await supabase.from('brands').delete().eq('id', id);
  if (error) throw friendlyBrandError(error);
}
export async function setDefaultBrand(id) {
  const { error } = await supabase.rpc('set_default_brand', { p_id: id });
  if (error) throw friendlyBrandError(error);
}
export async function uploadBrandAsset(file) {
  try {
    return await uploadFile('brand-assets', file);
  } catch (e) {
    throw friendlyBrandError(e);
  }
}

/* ------------------------------------------------------------------ */
/* Project information (Project Hub → Project info)                   */
/* ------------------------------------------------------------------ */

// true when the failure is "the project info migration isn't deployed yet"
const isMissingProjectInfo = (e) => e?.code === '42P01' || e?.code === 'PGRST205' || e?.code === 'PGRST202';

function mapProjectResource(r) {
  return {
    id: r.id,
    projectId: r.project_id,
    category: r.category,
    title: r.title,
    url: r.url,
    notes: r.notes || '',
    filePath: r.file_path,
    fileName: r.file_name,
    createdBy: r.created_by || null,
    createdAt: r.created_at || null,
    updatedAt: r.updated_at || null,
  };
}
// null = not deployed yet
export async function fetchProjectResources(projectId) {
  const { data, error } = await supabase
    .from('project_resources')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: true });
  if (error) {
    if (isMissingProjectInfo(error)) return null;
    throw error;
  }
  return data.map(mapProjectResource);
}
export async function createProjectResource(row) {
  const { error } = await supabase.from('project_resources').insert(row);
  if (error) throw error;
}
export async function updateProjectResource(id, patch) {
  const { error } = await supabase
    .from('project_resources')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}
export async function deleteProjectResource(resource) {
  const { error } = await supabase.from('project_resources').delete().eq('id', resource.id);
  if (error) throw error;
  if (resource.filePath) await removeProjectFile(resource.filePath).catch(() => {});
}

// Private bucket: the first folder is the project, which storage policies check.
export async function uploadProjectFile(projectId, file) {
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${projectId}/${Date.now()}-${safe}`;
  const { error } = await supabase.storage.from('project-files').upload(path, file, { upsert: false });
  if (error) throw error;
  return path;
}
export async function removeProjectFile(path) {
  const { error } = await supabase.storage.from('project-files').remove([path]);
  if (error) throw error;
}
export async function getProjectFileUrl(path) {
  const { data, error } = await supabase.storage.from('project-files').createSignedUrl(path, 60);
  if (error) throw error;
  return data.signedUrl;
}

// Credentials only ever go through these RPCs. The list carries no secrets; the
// database checks access on each call and logs every reveal.
export async function fetchProjectCredentials(projectId) {
  const { data, error } = await supabase.rpc('list_project_credentials', { p_project: projectId });
  if (error) {
    if (isMissingProjectInfo(error)) return null;
    throw error;
  }
  return data || [];
}
export async function revealProjectCredential(id) {
  const { data, error } = await supabase.rpc('reveal_project_credential', { p_id: id });
  if (error) throw error;
  return data; // { username, password }
}
export async function saveProjectCredential({ id, projectId, category, label, url, accessLevel, username, password }) {
  const { error } = await supabase.rpc('save_project_credential', {
    p_id: id,
    p_project: projectId,
    p_category: category,
    p_label: label,
    p_url: url,
    p_access_level: accessLevel,
    p_username: username,
    p_password: password,
  });
  if (error) throw error;
}
export async function deleteProjectCredential(id) {
  const { error } = await supabase.rpc('delete_project_credential', { p_id: id });
  if (error) throw error;
}
export async function fetchProjectCredentialLog(projectId) {
  const { data, error } = await supabase.rpc('list_project_credential_log', { p_project: projectId });
  if (error) throw error;
  return data || [];
}

/* ------------------------------------------------------------------ */
/* Storage (public buckets)                                           */
/* ------------------------------------------------------------------ */

export async function uploadFile(bucket, file) {
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${Date.now()}-${Math.round(performance.now())}-${safe}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl: '3600',
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

/* ------------------------------------------------------------------ */
/* CMS projects: tasks + development journey                          */
/* ------------------------------------------------------------------ */
// null = the CMS migration isn't deployed yet (same codes as project info)
export function mapCmsTask(t) {
  return {
    id: t.id,
    projectId: t.project_id,
    category: t.category,
    title: t.title,
    details: t.details || '',
    requestedBy: t.requested_by,
    channel: t.channel || null,
    referenceUrl: t.reference_url || null,
    assignedTo: t.assigned_to || null,
    priority: t.priority || null,
    status: t.status,
    dueDate: t.due_date || null,
    completedAt: t.completed_at || null,
    createdBy: t.created_by || null,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}
export async function fetchCmsTasks(projectId) {
  const { data, error } = await supabase
    .from('cms_tasks')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingProjectInfo(error)) return null;
    throw error;
  }
  return data.map(mapCmsTask);
}
// every CMS project's tasks at once (dashboard); [] until the CMS migration is deployed
export async function fetchCmsTasksForProjects(projectIds) {
  if (!projectIds || !projectIds.length) return [];
  try {
    return (await selectAllByProjects('cms_tasks', projectIds)).map(mapCmsTask);
  } catch (error) {
    if (isMissingProjectInfo(error)) return [];
    throw error;
  }
}
export async function createCmsTask(row) {
  const { error } = await supabase.from('cms_tasks').insert(row);
  if (error) throw error;
}
export async function updateCmsTask(id, patch) {
  const { error } = await supabase.from('cms_tasks').update(patch).eq('id', id);
  if (error) throw error;
}
export async function deleteCmsTask(id) {
  const { error } = await supabase.from('cms_tasks').delete().eq('id', id);
  if (error) throw error;
}

export function mapCmsStage(s) {
  return {
    id: s.id,
    projectId: s.project_id,
    stage: s.stage,
    status: s.status,
    ownerId: s.owner_id || null,
    dueDate: s.due_date || null,
    startedAt: s.started_at || null,
    completedAt: s.completed_at || null,
    notes: s.notes || '',
    updatedAt: s.updated_at,
  };
}
export async function fetchCmsStages(projectId) {
  const { data, error } = await supabase.from('cms_stages').select('*').eq('project_id', projectId);
  if (error) {
    if (isMissingProjectInfo(error)) return null;
    throw error;
  }
  return data.map(mapCmsStage);
}
// creates any stage rows the project doesn't have yet
export async function startCmsJourney(projectId, stageKeys) {
  const { error } = await supabase
    .from('cms_stages')
    .upsert(stageKeys.map((stage) => ({ project_id: projectId, stage })), { onConflict: 'project_id,stage', ignoreDuplicates: true });
  if (error) throw error;
}
export async function updateCmsStage(id, patch) {
  const { error } = await supabase.from('cms_stages').update(patch).eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Paged lists (stage 1): the Releases and Bugs pages load one page    */
/* at a time, filtered and counted by the database.                    */
/* ------------------------------------------------------------------ */
const isMissingFunction = (e) => e?.code === 'PGRST202' || e?.code === '42883';
// PostgREST's or() syntax breaks on these, and * / % are wildcards
const cleanTerm = (s) => String(s || '').replace(/[,()"'*%\\:]/g, ' ').trim();

// releases in the caller's scope + the page's project / platform / type filters
function releasesQuery(select, opts, { projectIds, project, platform, type }) {
  let q = supabase.from('releases').select(select, opts);
  if (projectIds) q = q.in('project_id', projectIds.length ? projectIds : ['00000000-0000-0000-0000-000000000000']);
  if (project && project !== 'all') q = q.eq('project_id', project);
  if (platform && platform !== 'all') q = q.eq('platform', platform);
  if (type && type !== 'all') q = q.eq('release_type', type);
  return q;
}

/* One page of releases, newest first. status 'all' hides closed ones, as the
   Releases page always has. searchProjectIds = projects whose name matches the
   search, worked out by the caller from the project list it already has. */
// mine: { submittedBy } (a developer's builds) or { tester } (a QA tester's builds), audit stage 4
const onlyMine = (q, mine) => (mine?.submittedBy ? q.eq('submitted_by_id', mine.submittedBy) : mine?.tester ? q.eq('assigned_qa', mine.tester) : q);
export async function fetchReleasesPage({ projectIds = null, project, platform, type, status = 'all', search = '', searchProjectIds = [], offset = 0, limit = 20, mine = null }) {
  let q = onlyMine(releasesQuery('*', { count: 'exact' }, { projectIds, project, platform, type }), mine);
  q = status === 'all' ? q.neq('status', 'closed') : q.eq('status', status);
  const term = cleanTerm(search).replace(/^v+\s*/i, '');
  if (term) {
    const parts = [`version.ilike.*${term}*`, `release_notes.ilike.*${term}*`];
    if (searchProjectIds.length) parts.push(`project_id.in.(${searchProjectIds.join(',')})`);
    q = q.or(parts.join(','));
  }
  const { data, error, count } = await q
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return { rows: data.map(mapRelease), total: count ?? data.length };
}

// count per release status for the chips, plus every release in scope (closed included)
export async function fetchReleaseStatusCounts({ projectIds = null, project, platform, type, statuses, mine = null }) {
  const head = { count: 'exact', head: true };
  const [all, ...each] = await Promise.all([
    onlyMine(releasesQuery('id', head, { projectIds }), mine),
    ...statuses.map((s) => onlyMine(releasesQuery('id', head, { projectIds, project, platform, type }), mine).eq('status', s)),
  ]);
  const failed = [all, ...each].find((r) => r.error);
  if (failed) throw failed.error;
  return { scopeTotal: all.count ?? 0, byStatus: Object.fromEntries(statuses.map((s, i) => [s, each[i].count ?? 0])) };
}

// bugs not yet verified on each of these releases (a page's worth): the same
// meaning of "open" as the open-bug total in the Builds header
export async function fetchOpenBugCountsByRelease(releaseIds) {
  if (!releaseIds.length) return {};
  const data = await selectEvery(() => supabase
    .from('bugs')
    .select('id, release_id')
    .in('release_id', releaseIds)
    .not('status', 'in', `(${CLOSED_BUG_STATUSES.join(',')})`)
    .order('id'));
  const out = {};
  data.forEach((b) => { out[b.release_id] = (out[b.release_id] || 0) + 1; });
  return out;
}

/* One page of the live bug board (see list_bugs in 202611100001_paged_lists.sql).
   Returns null when that migration isn't applied yet, so the page can fall back. */
export async function fetchBugsPage({ filters = {}, projectIds = null, quick = 'all', sort = 'newest', offset = 0, limit = 20 }) {
  const { data, error } = await supabase.rpc('list_bugs', {
    p_filters: filters,
    p_project_ids: projectIds,
    p_quick: quick,
    p_sort: sort,
    p_offset: offset,
    p_limit: limit,
  });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return {
    total: data.total,
    counts: data.counts,
    listed: data.listed,
    scopeActive: data.scopeActive,
    rows: (data.rows || []).map(mapBug),
    aging: (data.aging || []).map(mapBug),
    agingTotal: data.agingTotal,
    releases: (data.releases || []).map(mapRelease),
  };
}

/* ---- stage 2: Project Hub loads one project's data ---- */
// every release of one project, newest first (same order as fetchReleases)
export async function fetchProjectReleases(projectId) {
  const data = await selectEvery(() => supabase
    .from('releases')
    .select('*')
    .eq('project_id', projectId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id'));
  return data.map(mapRelease);
}
// every bug on one project's releases, newest first
export async function fetchProjectBugs(projectId) {
  const data = await selectEvery(() => supabase
    .from('bugs')
    // bugs link to releases three ways (current / carried-from / origin): name
    // the one we mean, or PostgREST rejects the join as ambiguous (PGRST201)
    .select('*, releases!bugs_release_id_fkey!inner(project_id)')
    .eq('releases.project_id', projectId)
    .order('created_at', { ascending: false })
    .order('id'));
  return data.map(mapBug);
}
/* Builds, open bugs, latest build date and active build per project, for the
   Project Hub cards (project_summaries in 202611100002_project_summaries.sql).
   Returns null when that migration isn't applied yet, so the cards can fall back. */
export async function fetchProjectSummaries(projectIds) {
  const { data, error } = await supabase.rpc('project_summaries', { p_project_ids: projectIds });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return data || {};
}

/* The facts behind each project's health (project_health_facts in
   202612130001_project_health.sql); the rule is src/shared/projectHealth.js.
   projectIds null = every project the caller can read. Returns null when the
   migration isn't applied yet. */
export async function fetchProjectHealthFacts(projectIds = null) {
  const { data, error } = await supabase.rpc('project_health_facts', { p_project_ids: projectIds });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return data || {};
}

/* ---- stage 3: the releases and bugs a dashboard or report needs ----
   See metrics_dataset in 202611100003_metrics_dataset.sql for what's included.
   since: 'YYYY-MM-DD' (or an ISO time); null = all time. slim drops bug
   descriptions, screenshots and resolution notes. Returns null when the
   migration isn't applied yet, so the page can fall back. */
export async function fetchMetricsData({ projectIds = null, since = null, liveOnly = false, slim = true } = {}) {
  const { data, error } = await supabase.rpc('metrics_dataset', {
    p_project_ids: projectIds,
    p_since: since,
    p_live_only: liveOnly,
    p_slim: slim,
  });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return { releases: (data?.releases || []).map(mapRelease), bugs: (data?.bugs || []).map(mapBug) };
}

/* ---- stage 4: no lists at sign-in; each view asks for what it shows ---- */

/* True once every paged-lists migration is applied (user_summaries is the last
   one). Until then the app keeps loading every release and bug at sign-in, so
   nothing breaks before `npm run db:push`. */
export async function pagedListsReady() {
  const { error } = await supabase.rpc('user_summaries', { p_project_ids: [] });
  if (!error) return true;
  if (isMissingFunction(error)) return false;
  throw error;
}

// per person: builds, openBugsOnBuilds, passRate, reviewed, pendingReviews, bugsFiled
export async function fetchUserSummaries(projectIds) {
  const { data, error } = await supabase.rpc('user_summaries', { p_project_ids: projectIds });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return data || {};
}

// one release with its bugs and the builds it replaced / was replaced by
export async function fetchReleaseDetail(id) {
  const one = async (q) => {
    const { data, error } = await q;
    if (error) throw error;
    return data;
  };
  const [rel, bugs, after] = await Promise.all([
    one(supabase.from('releases').select('*').eq('id', id).maybeSingle()),
    selectEvery(() => supabase.from('bugs').select('*').eq('release_id', id).order('created_at', { ascending: false }).order('id')),
    one(supabase.from('releases').select('*').eq('supersedes_release_id', id).order('created_at', { ascending: false }).limit(1)),
  ]);
  if (!rel) return null;
  const before = rel.supersedes_release_id
    ? await one(supabase.from('releases').select('*').eq('id', rel.supersedes_release_id).maybeSingle())
    : null;
  return {
    release: mapRelease(rel),
    bugs: bugs.map(mapBug),
    supersedes: before ? mapRelease(before) : null,
    supersededBy: after?.[0] ? mapRelease(after[0]) : null,
  };
}

// one bug with its release (the bug page, /bugs/<id>); null if gone or not visible
export async function fetchBugDetail(id) {
  const { data: b, error } = await supabase.from('bugs').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!b) return null;
  const { data: r, error: e2 } = await supabase.from('releases').select('*').eq('id', b.release_id).maybeSingle();
  if (e2) throw e2;
  return { bug: mapBug(b), release: r ? mapRelease(r) : null };
}

// my builds that QA sent back, and the bugs on them (the Submit window shows these)
export async function fetchMySentBack(userId) {
  const releases = await selectEvery(() => supabase
    .from('releases')
    .select('*')
    .eq('status', 'sent_back')
    .eq('submitted_by_id', userId)
    .order('created_at', { ascending: false })
    .order('id'));
  const ids = releases.map((r) => r.id);
  const bugs = ids.length
    ? await selectEvery(() => supabase.from('bugs').select('*').in('release_id', ids).order('id'))
    : [];
  return { releases: releases.map(mapRelease), bugs: bugs.map(mapBug) };
}

// bugs a developer has fixed on one release stream that QA hasn't verified yet:
// a build with no new tasks can still go to QA to re-test them (owner's request, 17 Dec 2026)
export async function fetchFixedBugsForStream(projectId, platform, component) {
  const rels = await selectEvery(() => supabase.from('releases').select('id, version, component').eq('project_id', projectId).eq('platform', platform).order('id'));
  const stream = rels.filter((r) => platform !== 'Web' || samePart(r.component, component));
  if (!stream.length) return [];
  const versionOf = Object.fromEntries(stream.map((r) => [r.id, r.version]));
  const ids = stream.map((r) => r.id);
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('bugs').select('id, title, release_id')
      .in('release_id', ids.slice(i, i + 200)).eq('status', 'fixed').is('parked_at', null);
    if (error) throw error;
    out.push(...(data || []).map((b) => ({ id: b.id, title: b.title, version: versionOf[b.release_id] })));
  }
  return out;
}

// the versions already used in one release stream (duplicate-version check)
export async function fetchStreamVersions(projectId, platform, component) {
  const data = await selectEvery(() => {
    let q = supabase.from('releases').select('id, version, component').eq('project_id', projectId).eq('platform', platform);
    return q.order('id');
  });
  return data
    .filter((r) => platform !== 'Web' || samePart(r.component, component))
    .map((r) => r.version);
}

// bugs on releases that aren't closed, in these projects (null = all).
// status: a bug status, or 'active' = every bug not yet Verified (isActiveBug)
export async function countLiveBugs({ projectIds = null, status }) {
  let q = supabase
    .from('bugs')
    .select('id, releases!bugs_release_id_fkey!inner(status, project_id)', { count: 'exact', head: true })
    .neq('releases.status', 'closed');
  q = status === 'active' ? q.not('status', 'in', `(${CLOSED_BUG_STATUSES.join(',')})`) : q.eq('status', status);
  if (projectIds) q = q.in('releases.project_id', projectIds.length ? projectIds : ['00000000-0000-0000-0000-000000000000']);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/* Top-bar search: up to 5 releases (version, or a matching project's name) and 5
   bugs (title). projectNameIds = projects whose name matches, worked out by the
   caller. projectIds = the caller's scope, null = all. */
export async function searchReleasesAndBugs({ term, projectIds = null, projectNameIds = [] }) {
  const tt = cleanTerm(term).replace(/^v+\s*/i, '');
  if (!tt && !projectNameIds.length) return { releases: [], bugs: [] };
  const scope = (q, col) => (projectIds ? q.in(col, projectIds.length ? projectIds : ['00000000-0000-0000-0000-000000000000']) : q);
  const relOr = [tt && `version.ilike.*${tt}*`, projectNameIds.length && `project_id.in.(${projectNameIds.join(',')})`].filter(Boolean).join(',');
  const [rel, bug] = await Promise.all([
    scope(supabase.from('releases').select('*'), 'project_id').or(relOr).order('created_at', { ascending: false }).limit(5),
    tt
      ? scope(supabase.from('bugs').select('*, releases!bugs_release_id_fkey!inner(project_id)'), 'releases.project_id').ilike('title', `%${tt}%`).order('created_at', { ascending: false }).limit(5)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (rel.error) throw rel.error;
  if (bug.error) throw bug.error;
  return { releases: rel.data.map(mapRelease), bugs: bug.data.map(mapBug) };
}

/* Open / done / total CMS tasks per project, for the cards on screen
   (cms_task_counts in 202611100005_cms_task_counts.sql). Until that migration
   is applied it counts the tasks of just these projects in the browser. */
export async function fetchCmsTaskCounts(projectIds) {
  if (!projectIds?.length) return {};
  const { data, error } = await supabase.rpc('cms_task_counts', { p_project_ids: projectIds });
  if (!error) return data || {};
  if (!isMissingFunction(error)) throw error;
  const out = {};
  for (const t of await fetchCmsTasksForProjects(projectIds)) {
    const c = (out[t.projectId] = out[t.projectId] || { open: 0, done: 0, total: 0 });
    c.total += 1;
    if (t.status === 'done') c.done += 1; else c.open += 1;
  }
  return out;
}

/* ---- totals instead of downloads ---- */
const WBS_OPEN = ['not_started', 'in_progress', 'in_qa', 'blocked'];
const CMS_OPEN = ['todo', 'in_progress', 'in_review', 'on_hold'];
// unfinished WBS items / CMS tasks only (the Dashboard's task lists)
export async function fetchOpenWbsItemsForProjects(projectIds) {
  if (!projectIds?.length) return [];
  return (await selectAllByProjects('wbs_items', projectIds, (q) => q.in('status', WBS_OPEN))).map(mapWbsItem);
}
export async function fetchOpenCmsTasksForProjects(projectIds) {
  if (!projectIds?.length) return [];
  try {
    return (await selectAllByProjects('cms_tasks', projectIds, (q) => q.in('status', CMS_OPEN))).map(mapCmsTask);
  } catch (error) {
    if (isMissingProjectInfo(error)) return [];
    throw error;
  }
}

/* plan tasks whose title matches (global search, audit stage 9); visibility follows RLS */
export async function searchTasks(term, projectIds = null) {
  const t = cleanTerm(term);
  if (!t || t.length < 2) return [];
  let q = supabase.from('wbs_items').select('id, title, module, project_id, status').ilike('title', `%${t}%`).neq('type', 'milestone').order('status').limit(6);
  if (projectIds) q = q.in('project_id', projectIds.length ? projectIds : ['00000000-0000-0000-0000-000000000000']);
  const { data, error } = await q;
  if (error) return [];
  return data.map((r) => ({ id: r.id, title: r.title, module: r.module || '', projectId: r.project_id, status: r.status }));
}

/* { "<user id>": { hours, hoursWeek, projectIds } }, or null when
   202611100006_time_and_wbs_totals.sql isn't applied (the caller falls back). */
export async function fetchUserTimeTotals(userIds) {
  if (!userIds?.length) return {};
  const { data, error } = await supabase.rpc('user_time_totals', { p_user_ids: userIds });
  if (error) {
    if (isMissingFunction(error) || error.code === '42P01') return null;
    throw error;
  }
  return data || {};
}
// { total, entries, byUser } for one project's completed time, or null (not applied)
export async function fetchProjectTimeTotals(projectId) {
  const { data, error } = await supabase.rpc('project_time_totals', { p_project: projectId });
  if (error) {
    if (isMissingFunction(error) || error.code === '42P01') return null;
    throw error;
  }
  return data;
}
// one page of a project's time entries, newest first, with the total count
export async function fetchTimeLogsPage(projectId, { offset = 0, limit = 20 } = {}) {
  // with the WBS tasks each log covers (falls back if time_log_items isn't there)
  const q = (cols) => supabase
    .from('time_logs')
    .select(cols, { count: 'exact' })
    .eq('project_id', projectId)
    .order('log_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(offset, offset + limit - 1);
  let { data, error, count } = await q(WITH_ITEMS);
  if (error && isMissingEmbed(error)) ({ data, error, count } = await q('*, time_log_items(wbs_item_id)'));
  if (error && isMissingEmbed(error)) ({ data, error, count } = await q('*'));
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return { rows: [], total: 0 };
    throw error;
  }
  return { rows: data.map(mapTimeLogRow), total: count ?? data.length };
}
// [{ projectId, status, n }], or null when the function isn't applied
export async function fetchWbsStatusCounts(projectIds) {
  if (!projectIds?.length) return [];
  const { data, error } = await supabase.rpc('wbs_status_counts', { p_project_ids: projectIds });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return data || [];
}
// how many releases these projects have (head count, no rows)
export async function countReleases(projectIds) {
  if (!projectIds?.length) return 0;
  const { count, error } = await supabase.from('releases').select('id', { count: 'exact', head: true }).in('project_id', projectIds);
  if (error) throw error;
  return count ?? 0;
}

/* Everything about one WBS task in one call, for the task page (level 4 of the
   drill-down): the task, the time logged on it and on its bugs, the builds that
   carried it and its bugs. A log that covers several tasks or bugs counts here
   for its share only (hours ÷ items), the same as the WBS screen.
   → { item, logs, bugLogs, releases, bugs } or null when the task is not found. */
export async function fetchTaskDetail(itemId) {
  const { data: row, error } = await supabase.from('wbs_items').select('*').eq('id', itemId).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const item = mapWbsItem(row);

  const logsWhere = async (col, ids) => {
    if (!ids.length) return [];
    let { data, error: e } = await supabase.from('time_logs').select(WITH_ITEMS).in(col, ids);
    if (e && isMissingEmbed(e)) ({ data, error: e } = await supabase.from('time_logs').select('*').in(col, ids));
    if (e) { if (e.code === '42P01' || e.code === 'PGRST205') return []; throw e; }
    return data.map(mapTimeLogRow);
  };
  const linkIds = async (table, col, ids) => {
    if (!ids.length) return [];
    const { data, error: e } = await supabase.from(table).select('time_log_id').in(col, ids);
    if (e) return []; // the link table isn't there yet
    return [...new Set(data.map((x) => x.time_log_id))];
  };
  const uniq = (list) => Object.values(Object.fromEntries(list.map((l) => [l.id, l])));

  const [relRows, bugRows, directLogs, viaItems] = await Promise.all([
    supabase.from('release_tasks').select('release_id, releases(*)').eq('task_id', itemId),
    supabase.from('bugs').select('*').eq('wbs_task_id', itemId).order('created_at', { ascending: false }),
    logsWhere('wbs_item_id', [itemId]),
    linkIds('time_log_items', 'wbs_item_id', [itemId]),
  ]);
  if (relRows.error) throw relRows.error;
  if (bugRows.error) throw bugRows.error;
  const releases = uniq(relRows.data.filter((x) => x.releases).map((x) => mapRelease(x.releases)))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const bugs = bugRows.data.map(mapBug);
  const bugIds = bugs.map((b) => b.id);
  const [linkedLogs, directBugLogs, viaBugs] = await Promise.all([
    logsWhere('id', viaItems),
    logsWhere('bug_id', bugIds),
    linkIds('time_log_bugs', 'bug_id', bugIds),
  ]);
  const logs = uniq([...directLogs, ...linkedLogs]).filter((l) => l.workType === 'wbs' || l.itemIds.includes(itemId));
  const bugLogs = uniq([...directBugLogs, ...(await logsWhere('id', viaBugs))]).filter((l) => l.workType === 'bug');
  return { item, logs, bugLogs, releases, bugs };
}

/* Daily work (workload stage 2): what these people logged and finished since a
   day. Time logs (running timers too), bug fixes and QA approvals from
   bug_history, and plan tasks completed. Reads only; each list is what the
   reader is allowed to see (time_logs / bug_history / wbs_items policies). */
export async function fetchDailyWork(userIds, fromDay) {
  if (!userIds?.length) return { logs: [], moves: [], tasks: [] };
  const ids = [...new Set(userIds)];
  const page = async (build) => {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build().range(from, from + 999);
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return out; // table not there
        throw error;
      }
      out.push(...data);
      if (data.length < 1000) return out;
    }
  };
  const [logs, moves, tasks] = await Promise.all([
    page(() => supabase.from('time_logs').select('*').in('user_id', ids)
      .or(`log_date.gte.${fromDay},status.eq.running,status.eq.paused`).order('id')),
    page(() => supabase.from('bug_history').select('id, bug_id, release_id, action, moved_by, created_at')
      .in('moved_by', ids).in('action', ['fixed', 'approved']).gte('created_at', `${fromDay}T00:00:00`).order('id')),
    page(() => supabase.from('wbs_items').select('id, project_id, title, module, platform_type, assigned_to, backend_assigned_to, actual_completion_date')
      .eq('status', 'completed').gte('actual_completion_date', `${fromDay}T00:00:00`)
      .or(`assigned_to.in.(${ids.join(',')}),backend_assigned_to.in.(${ids.join(',')})`).order('id')),
  ]);
  return {
    logs: logs.map(mapTimeLogRow),
    moves: moves.map((m) => ({ id: m.id, bugId: m.bug_id, releaseId: m.release_id, action: m.action, by: m.moved_by, at: m.created_at })),
    // tasks completed together with a reason aren't anyone's daily work (audit stage 3)
    tasks: await (async () => {
      const pids = [...new Set(tasks.map((t) => t.project_id))];
      const bulk = new Set((await fetchBulkCompletions(pids, fromDay).catch(() => [])).flatMap((r) => r.taskIds));
      return tasks.filter((t) => !bulk.has(t.id)).map((t) => ({ id: t.id, projectId: t.project_id, title: t.title, module: t.module, platformType: t.platform_type, assignedTo: t.assigned_to, backendAssignedTo: t.backend_assigned_to, doneAt: t.actual_completion_date }));
    })(),
  };
}

/* Home period (read-only): plan tasks finished since fromDay, with their owners,
   so "done in the period" can be counted per project and per person.
   Tasks completed together with a reason are left out, as everywhere else. */
export async function fetchTasksCompleted(projectIds, fromDay) {
  if (!projectIds?.length) return [];
  const done = await selectAllByProjects('wbs_items', projectIds, (q) => q.eq('status', 'completed').gte('actual_completion_date', `${fromDay}T00:00:00`), 'id, project_id, assigned_to, backend_assigned_to, actual_completion_date');
  const bulk = new Set((await fetchBulkCompletions(projectIds, fromDay).catch(() => [])).flatMap((r) => r.taskIds));
  return done.filter((t) => !bulk.has(t.id)).map((t) => ({ id: t.id, projectId: t.project_id, assignedTo: t.assigned_to, backendAssignedTo: t.backend_assigned_to, doneAt: t.actual_completion_date }));
}

/* Home (read-only): bug history events in a range, with the bug's own report date and
   severity and the build's project: [{ bugId, releaseId, projectId, action, at, by,
   bugCreatedAt, severity }]. Used for reopened counts and average fix time. */
export async function fetchBugEvents(projectIds, actions, fromDay, toDay) {
  if (!projectIds?.length) return [];
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('bug_history')
      .select('id, bug_id, release_id, action, created_at, moved_by, bugs!inner(created_at, severity), releases!inner(project_id)')
      .in('action', actions).in('releases.project_id', projectIds)
      .gte('created_at', `${fromDay}T00:00:00`).order('id').range(from, from + 999);
    if (toDay) q = q.lte('created_at', `${toDay}T23:59:59.999`);
    const { data, error } = await q;
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST200') return [];
      throw error;
    }
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out.map((e) => ({ bugId: e.bug_id, releaseId: e.release_id, projectId: e.releases?.project_id, action: e.action, at: e.created_at, by: e.moved_by, bugCreatedAt: e.bugs?.created_at, severity: e.bugs?.severity }));
}

/* Home period (read-only): finished time logs of these people between two days
   (both included): [{ userId, day, hours }]. A running timer isn't counted yet. */
export async function fetchHoursLogged(userIds, fromDay, toDay) {
  const ids = [...new Set(userIds || [])];
  if (!ids.length) return [];
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('time_logs').select('id, user_id, log_date, hours, worked_ms, status')
      .in('user_id', ids).gte('log_date', fromDay).lte('log_date', toDay).order('id').range(from, from + 999);
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') return []; // table not there
      throw error;
    }
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out.filter((l) => l.status !== 'running' && l.status !== 'paused')
    .map((l) => ({ userId: l.user_id, day: String(l.log_date).slice(0, 10), hours: l.hours != null ? Number(l.hours) : (l.worked_ms || 0) / 3_600_000 }));
}

/* Completion risk (stage 5): plan tasks finished and hours logged per project
   since fromDay ('YYYY-MM-DD'). Finished logs only; a running timer isn't progress yet. */
export async function fetchProjectProgress(projectIds, fromDay) {
  if (!projectIds?.length) return { done: [], logs: [] };
  const [done, logs] = await Promise.all([
    selectAllByProjects('wbs_items', projectIds, (q) => q.eq('status', 'completed').gte('actual_completion_date', `${fromDay}T00:00:00`), 'id, project_id, actual_completion_date'),
    selectAllByProjects('time_logs', projectIds, (q) => q.gte('log_date', fromDay), 'id, project_id, hours, worked_ms, status').catch((e) => {
      if (e?.code === '42P01' || e?.code === 'PGRST205') return [];
      throw e;
    }),
  ]);
  // tasks completed together with a reason don't count as pace (audit stage 3)
  const bulk = new Set((await fetchBulkCompletions(projectIds, fromDay).catch(() => [])).flatMap((r) => r.taskIds));
  return {
    done: done.filter((t) => !bulk.has(t.id)).map((t) => ({ projectId: t.project_id, doneAt: t.actual_completion_date })),
    logs: logs.filter((l) => l.status !== 'running' && l.status !== 'paused')
      .map((l) => ({ projectId: l.project_id, hours: l.hours != null ? Number(l.hours) : (l.worked_ms || 0) / 3_600_000 })),
  };
}
