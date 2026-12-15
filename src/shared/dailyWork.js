/* Daily work (workload stage 2) — pure functions, no fetching.
   For each person and working day (Mon–Fri): hours logged, split by project
   and kind of work, and what they finished that day.

   Hours: a stopped log counts its hours; a running or paused timer counts the
   time so far (so "today" is live). A day over 12 h is flagged as a probable
   forgotten timer and counts as 12 h in averages.
   Finished: bugs fixed and bugs approved (bug_history, by who moved them),
   builds submitted and builds QA finished (releases), plan tasks completed.
   Tasks completed are left out on a day with more than 30 for one person:
   that is marking in bulk, not a day's work. */
import { elapsedMs } from '@/api.js';

const DAY = 86_400_000;
export const DAY_CAP_H = 12;
export const BULK_TASKS = 30;
export const WORK_KINDS = { wbs: 'Plan tasks', bug: 'Bugs', qa: 'QA', cms: 'CMS', other: 'Other work' };
const OTHER_LABEL = {
  backend_development: 'Backend development', beta_integration: 'Beta integration', alpha_development: 'Alpha development',
  research: 'Research', general: 'General', deployment: 'Deployment', support: 'Support', code_review: 'Code review', meeting: 'Meeting',
};
export const otherLabel = (k) => OTHER_LABEL[k] || (k ? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Other work');

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (v) => {
  const d = v instanceof Date ? v : new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const isWorkday = (d) => d.getDay() !== 0 && d.getDay() !== 6;

/* the last n working days up to and including `end` (newest first) */
export function workingDays(n = 3, end = Date.now()) {
  const out = [];
  const d = new Date(end);
  d.setHours(12, 0, 0, 0);
  while (out.length < n) {
    if (isWorkday(d)) out.push(dayKey(d));
    d.setTime(d.getTime() - DAY);
  }
  return out;
}

/* "Today", "Yesterday", or "Fri 12 Dec" */
export function dayName(key, now = Date.now()) {
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(now - DAY)) return 'Yesterday';
  const d = new Date(`${key}T12:00:00`);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '').replace('Sept', 'Sep');
}

export const logHours = (l, now = Date.now()) =>
  (l.status === 'running' || l.status === 'paused' ? elapsedMs(l, now) / 3_600_000 : Number(l.hours ?? l.workedMs / 3_600_000) || 0);
export const fmtH = (h) => (h >= 10 ? `${Math.round(h)}h` : `${Math.round(h * 10) / 10}h`).replace('.0h', 'h');

/* one person's days. data = fetchDailyWork(); ctx = Home's context (releases) */
export function personDays(personId, data, ctx, days, now = Date.now()) {
  const want = new Set(days);
  const by = Object.fromEntries(days.map((k) => [k, {
    day: k, hours: 0, running: false, projects: {}, kinds: {},
    fixed: [], approved: [], submitted: [], tested: [], tasks: [], bulk: 0,
  }]));
  (data?.logs || []).forEach((l) => {
    if (l.userId !== personId) return;
    const k = l.status === 'running' || l.status === 'paused' ? (want.has(l.logDate) ? l.logDate : null) : l.logDate;
    if (!want.has(k)) return;
    const h = logHours(l, now);
    const d = by[k];
    d.hours += h;
    if (l.status === 'running') d.running = true;
    const p = (d.projects[l.projectId || ''] = d.projects[l.projectId || ''] || { projectId: l.projectId, hours: 0, kinds: {} });
    p.hours += h;
    const kind = l.workType === 'other' ? otherLabel(l.workLabel) : WORK_KINDS[l.workType] || 'Other work';
    p.kinds[kind] = (p.kinds[kind] || 0) + h;
    d.kinds[l.workType] = (d.kinds[l.workType] || 0) + h;
  });
  (data?.moves || []).forEach((m) => {
    if (m.by !== personId) return;
    const k = dayKey(m.at);
    if (!want.has(k)) return;
    (m.action === 'fixed' ? by[k].fixed : by[k].approved).push(m);
  });
  (ctx?.releases || []).forEach((r) => {
    if (r.submittedById === personId && r.createdAt && want.has(dayKey(r.createdAt))) by[dayKey(r.createdAt)].submitted.push(r);
    if (r.assignedQa === personId && r.qaCompletedAt && want.has(dayKey(r.qaCompletedAt))) by[dayKey(r.qaCompletedAt)].tested.push(r);
  });
  (data?.tasks || []).forEach((t) => {
    if (t.assignedTo !== personId && t.backendAssignedTo !== personId) return;
    const k = dayKey(t.doneAt);
    if (want.has(k)) by[k].tasks.push(t);
  });
  return days.map((k) => {
    const d = by[k];
    if (d.tasks.length > BULK_TASKS) { d.bulk = d.tasks.length; d.tasks = []; }
    d.overCap = d.hours > DAY_CAP_H;
    d.projectList = Object.values(d.projects).sort((a, b) => b.hours - a.hours);
    d.finished = d.fixed.length + d.approved.length + d.submitted.length + d.tested.length + d.tasks.length;
    return d;
  });
}

/* the summary a matrix cell needs. The average leaves out today (still going),
   unless today is all there is */
export function daysSummary(list, now = Date.now()) {
  const full = list.filter((d) => d.day !== dayKey(now));
  const base = full.length ? full : list;
  const capped = base.map((d) => Math.min(d.hours, DAY_CAP_H));
  const avg = base.length ? capped.reduce((a, b) => a + b, 0) / base.length : 0;
  return { avg, overCap: list.some((d) => d.overCap), finished: list.reduce((n, d) => n + d.finished, 0), running: list.some((d) => d.running) };
}
