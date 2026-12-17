/* Project status and escalation (workload stage 3, 202612240001).
   status null = not set yet, which counts as active until someone confirms it. */
import { daysUntil, fmtModuleDate } from './moduleDates.js';

export const PROJECT_STATUSES = {
  active: { label: 'Active', tone: 'success', hint: 'Work is planned or going on. Counts in workload.' },
  // launched; the team handles the client's requests, changes and fixes (owner's request, 17 Dec 2026)
  support: { label: 'Ongoing support', tone: 'info', hint: 'Launched; the team is giving support (client requests, changes, fixes). Counts in workload.' },
  on_hold: { label: 'On hold', tone: 'warning', hint: 'Paused for now. Its work doesn’t count in workload.' },
  done: { label: 'Done', tone: 'neutral', hint: 'Delivered. Its work doesn’t count in workload.' },
  cancelled: { label: 'Cancelled', tone: 'neutral', hint: 'Stopped for good. Its work doesn’t count in workload.' },
};
export const PROJECT_STATUS_ORDER = ['active', 'support', 'on_hold', 'done', 'cancelled'];

// Support counts like Active: the team is still working on it
export const isActiveProject = (p) => !p?.status || p.status === 'active' || p.status === 'support';
export const isEscalated = (p) => !!p?.escalation && isActiveProject(p);

/* who may set status / escalate: the project's managers (Admin, its Team Lead,
   its PM), plus Managers and Project Managers — same rule as can_escalate() */
export const canSetProjectStatus = (user, managesThis) =>
  !!managesThis || ['Admin', 'Manager', 'Project Manager'].includes(user?.role);

/* "Escalated · due 19 Dec · in 4 days" / "… · 2 days late" */
export function escalationLine(esc, now = Date.now()) {
  if (!esc) return '';
  if (!esc.due) return 'Escalated';
  const n = daysUntil(esc.due, now);
  const when = n === 0 ? 'due today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} late`;
  return `Escalated · due ${fmtModuleDate(esc.due, now)} · ${when}`;
}

/* a suggestion for a project with no status yet, from what's happening on it:
   a build in 60 days, owned open plan tasks, or open bugs → active; else on hold */
export function suggestStatus({ releases = [], tasks = [], openBugs = 0, now = Date.now() }) {
  const last = releases.reduce((m, r) => (r.createdAt && r.createdAt > m ? r.createdAt : m), '');
  const days = last ? Math.floor((now - new Date(last).getTime()) / 86_400_000) : null;
  const owned = tasks.filter((t) => t.status !== 'completed' && (t.assignedTo || t.backendAssignedTo)).length;
  const why = [
    days != null && days <= 60 ? `a build ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}` : null,
    owned ? `${owned} open task${owned === 1 ? '' : 's'} with an owner` : null,
    openBugs ? `${openBugs} open bug${openBugs === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  if (why.length) return { key: 'active', why: `Looks active: ${why.join(', ')}.` };
  return { key: 'on_hold', why: days != null ? `Looks quiet: last build ${days} days ago, no owned open tasks, no open bugs.` : 'Looks quiet: no builds, no owned open tasks, no open bugs.' };
}
