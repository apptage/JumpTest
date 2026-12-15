/* The numbers behind the Team matrix homes (plan §5, "B · Team matrix").
   Everything here is counted from what the app already loads: live builds and
   bugs (metrics_dataset), project health facts (project_health_facts), WBS
   task counts (wbs_status_counts), CMS task counts and open tasks. Nothing is
   written and nothing is invented: a figure we don't have is shown as missing.

   Words used on screen:
     waiting items  bugs to fix + builds to test + re-tests + tasks in progress
                    + builds sent back, for one person
     team normal    the median of waiting items across the team's people
     blocking bug   an open critical or major bug on a live build
     in QA          a live build waiting for QA, being tested or waiting sign-off
     decision       a bug a developer proposed to close, waiting for the Team Lead */
import { isBlockingSeverity, slaLevel, projectInTeam } from '@/constants.js';
import { statusSince } from '@shared/ui-kit.jsx';
import { computeReleaseMetrics } from '@shared/releaseMetrics.js';
import { bugOwnerId } from './metrics.js';
import { ownsTask } from '@shared/wbsMetrics.js';

export const DAY = 86_400_000;
export const IN_QA = ['qa_pending', 'qa_in_progress', 'qa_done'];
const STAFF_ROLES = ['Developer', 'QA', 'Team Lead', 'Project Manager'];

export const median = (list) => {
  const s = list.slice().sort((a, b) => a - b);
  const n = s.length;
  if (!n) return 0;
  return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2);
};
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const N = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
export const fmtDay = (v) => {
  if (!v) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00` : v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const daysSince = (iso, now) => (iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY)) : null);
const daysPast = (isoDay, now) => {
  const t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(isoDay) ? `${isoDay}T00:00` : isoDay).getTime();
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / DAY));
};

/* ---------- per project ---------- */
/* wbsRows: [{ projectId, status, n }] · cms: { [projectId]: { open, done, total } } */
export function projectStats(ctx, { facts = {}, healthById = {}, wbsRows = [], cms = {}, periodDays = 30 }) {
  const by = {};
  const get = (id) => (by[id] = by[id] || {
    id, tasks: 0, done: 0, cmsDone: 0, cmsTotal: 0, blocking: 0, critical: 0, inQa: 0, overLimit: 0, noTester: 0,
    retests: 0, decisions: 0, sentBack: 0, approvedPeriod: 0, lastBuild: null, overdue: [], dueSoon: [],
    // the items behind the numbers, so panels can list them
    lists: { blocking: [], inQa: [], retests: [], decisions: [], sentBack: [] },
  });
  ctx.projects.forEach((p) => {
    const s = get(p.id);
    s.project = p;
    s.health = healthById[p.id] || null;
    const f = facts[p.id];
    if (f) {
      s.overdue = (f.overdue || []).map((d) => ({ ...d, days: daysPast(d.date, ctx.now) }));
      s.dueSoon = f.dueSoon || [];
      s.cmsOverdue = f.cmsOverdue || 0;
    }
    const c = cms[p.id];
    if (c) { s.cmsDone = c.done || 0; s.cmsTotal = c.total || 0; }
  });
  (wbsRows || []).forEach((r) => {
    const s = get(r.projectId);
    s.tasks += r.n;
    if (r.status === 'completed') s.done += r.n;
  });
  const since = ctx.now - periodDays * DAY;
  ctx.activeReleases.forEach((r) => {
    const s = get(r.projectId);
    if (IN_QA.includes(r.status)) {
      s.inQa += 1;
      s.lists.inQa.push(r);
      if (r.status !== 'qa_done' && slaLevel(r.status, statusSince(r)) === 'over') s.overLimit += 1;
      if (r.status === 'qa_pending' && !r.assignedQa) s.noTester += 1;
    }
    if (r.status === 'sent_back') { s.sentBack += 1; s.lists.sentBack.push(r); }
  });
  ctx.releases.forEach((r) => {
    const s = get(r.projectId);
    if (!s.lastBuild || r.createdAt > s.lastBuild) s.lastBuild = r.createdAt;
    if (r.status === 'approved' && r.qaCompletedAt && new Date(r.qaCompletedAt).getTime() >= since) s.approvedPeriod += 1;
  });
  ctx.activeBugs.forEach((b) => {
    const r = ctx.releaseById[b.releaseId];
    if (!r) return;
    const s = get(r.projectId);
    if (isBlockingSeverity(b.severity)) { s.blocking += 1; s.lists.blocking.push({ ...b, rel: r }); }
    if (b.severity === 'critical') s.critical += 1;
    if (b.status === 'fixed') { s.retests += 1; s.lists.retests.push({ ...b, rel: r }); }
    if (b.status === 'pending_tl') { s.decisions += 1; s.lists.decisions.push({ ...b, rel: r }); }
  });
  Object.values(by).forEach((s) => {
    s.pct = s.tasks ? pct(s.done, s.tasks) : s.cmsTotal ? pct(s.cmsDone, s.cmsTotal) : null;
    s.planKind = s.tasks ? 'plan' : s.cmsTotal ? 'cms' : null;
    s.lastDays = daysSince(s.lastBuild, ctx.now);
    s.open = s.tasks - s.done + s.blocking + s.inQa + s.decisions;
  });
  return by;
}

/* ---------- per person ---------- */
export function personStats(ctx, people, { periodDays = 30 } = {}) {
  const since = ctx.now - periodDays * DAY;
  const rows = people.map((p) => {
    const mine = ctx.activeReleases.filter((r) => r.submittedById === p.id);
    const bugsToFix = ctx.activeBugs.filter((b) => bugOwnerId(ctx, b) === p.id && ['open', 'in_progress', 'disputed'].includes(b.status));
    const toTest = ctx.activeReleases.filter((r) => r.assignedQa === p.id && (r.status === 'qa_pending' || r.status === 'qa_in_progress'));
    const retests = ctx.activeBugs.filter((b) => b.status === 'fixed' && ctx.releaseById[b.releaseId]?.assignedQa === p.id);
    const tasks = ctx.tasks.filter((t) => ownsTask(t, p.id));
    const activeList = tasks.filter((t) => t.state === 'doing' || t.state === 'blocked');
    const tasksActive = activeList.length;
    const sentBackList = mine.filter((r) => r.status === 'sent_back');
    const inQaList = mine.filter((r) => IN_QA.includes(r.status));
    const sentBack = sentBackList.length;
    const inQa = inQaList.length;
    const blocking = bugsToFix.filter((b) => isBlockingSeverity(b.severity)).length;
    // in the period
    const submittedP = ctx.releases.filter((r) => r.submittedById === p.id && new Date(r.createdAt).getTime() >= since);
    const m = computeReleaseMetrics(submittedP, ctx.bugs);
    const testedP = ctx.releases.filter((r) => r.assignedQa === p.id && r.qaCompletedAt && new Date(r.qaCompletedAt).getTime() >= since).length;
    const verifiedP = ctx.bugs.filter((b) => b.verifiedById === p.id && b.verifiedAt && new Date(b.verifiedAt).getTime() >= since).length;
    const load = bugsToFix.length + toTest.length + retests.length + tasksActive + sentBack;
    return {
      person: p, id: p.id, name: p.name, role: p.role, teamId: p.teamId,
      bugsToFix: bugsToFix.length, blocking, toTest: toTest.length, retests: retests.length,
      tasks: tasks.length, tasksActive, sentBack, inQa, load,
      approvedP: m.approved, sentBackP: m.rejected, decidedP: m.decided, firstTimeP: m.decided ? m.passRate : null,
      testedP, verifiedP,
      // the items behind each number, so the panel can list them
      lists: { tasks: activeList, bugs: bugsToFix, toTest, retests, sentBack: sentBackList, inQa: inQaList },
    };
  });
  return rows.sort((a, b) => b.load - a.load || a.name.localeCompare(b.name));
}

/* ---------- per team ---------- */
export function teamStats(ctx, { teams, profiles, projStats, peopleStats }) {
  const list = teams.map((t) => {
    const projects = ctx.projects.filter((p) => projectInTeam(p, t.id));
    const ps = projects.map((p) => projStats[p.id]).filter(Boolean);
    const people = peopleStats.filter((r) => r.teamId === t.id && STAFF_ROLES.includes(r.role));
    const sum = (k) => ps.reduce((n, s) => n + (s[k] || 0), 0);
    const lead = profiles.find((p) => p.teamId === t.id && p.role === 'Team Lead') || null;
    const tasks = sum('tasks');
    const done = sum('done');
    const cmsTotal = sum('cmsTotal');
    const cmsDone = sum('cmsDone');
    const normal = median(people.map((r) => r.load));
    const overdue = ps.flatMap((s) => s.overdue.map((d) => ({ ...d, project: s.project })))
      .sort((a, b) => (b.days || 0) - (a.days || 0));
    const dueSoon = ps.flatMap((s) => s.dueSoon.map((d) => ({ ...d, project: s.project })))
      .sort((a, b) => a.days - b.days);
    const health = { at_risk: 0, attention: 0, on_track: 0, idle: 0 };
    ps.forEach((s) => { if (s.health) health[s.health.key] += 1; });
    return {
      id: t.id, name: t.name, team: t, lead, projects, ps, people,
      qa: people.filter((r) => r.role === 'QA'),
      tasks, done, cmsTotal, cmsDone,
      pct: tasks ? pct(done, tasks) : cmsTotal ? pct(cmsDone, cmsTotal) : null,
      planKind: tasks ? 'plan' : cmsTotal ? 'cms' : null,
      blocking: sum('blocking'), critical: sum('critical'), inQa: sum('inQa'), overLimit: sum('overLimit'),
      noTester: sum('noTester'), retests: sum('retests'), decisions: sum('decisions'), sentBack: sum('sentBack'),
      approvedPeriod: sum('approvedPeriod'),
      normal, busiest: people[0] || null, free: people.filter((r) => r.load === 0 && r.role !== 'Team Lead').length,
      overdue, dueSoon, health,
    };
  });
  return list;
}

/* Developers, QA and Team Leads listed in no team, for the Admin's setup gaps
   (Project Managers cover every project, so they sit outside the teams) */
export const peopleWithoutTeam = (profiles) => profiles.filter((p) => !p.teamId && ['Developer', 'QA', 'Team Lead'].includes(p.role));
