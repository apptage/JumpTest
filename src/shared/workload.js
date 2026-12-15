/* Workload (stage 4 of design-plans/workload-plan.md): committed work, next
   delivery and a workload status per person, computed live from what Home
   already loads (open plan tasks, bugs, builds) — nothing is stored.

   Module      = project + tab + part + module name, from its open tasks.
   Belongs to  = someone who owns (Frontend or Backend) an open task in it.
   Only active projects count (no status yet = active); escalated ones first.

   Committed work
     Developer: modules overdue or due this week + bugs to fix + builds sent back
     QA:        builds to test + bugs to re-test
     Team Lead / PM: shown for information, no status.
   Status, first match wins: Overloaded → Busy → Light → Available. */
import { moduleState, fmtModuleDate, daysUntil } from './moduleDates.js';
import { isActiveProject, isEscalated } from './projectStatus.js';
import { BUG_SLA_DAYS } from '../constants.js';

export const WORKLOAD = {
  overloaded: { label: 'Overloaded', k: 'risk', tone: 'danger' },
  busy: { label: 'Busy', k: 'warn', tone: 'warning' },
  light: { label: 'Light', k: 'neutral', tone: 'info' },
  available: { label: 'Available', k: 'good', tone: 'success' },
};
export const WORKLOAD_ORDER = ['overloaded', 'busy', 'light', 'available'];
export const RATED_ROLES = ['Developer', 'QA'];
export const OVER_NORMAL = 1.5; // committed items over 1.5 × team normal (plan §8: tune on real numbers)
export const OVER_MIN = 4; // …and at least this many, so a team normal of 0–2 doesn't flag 2 items
export const FULL_DAY_H = 6;
export const MIN_PEERS = 3; // fewer of a role in a team → no team normal, that rule is skipped

const DAY = 86_400_000;
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
const list = (xs, n = 3) => (xs.length > n ? `${xs.slice(0, n).join(', ')} and ${xs.length - n} more` : xs.join(', '));

/* open plan tasks → modules on active projects */
export function buildModules(tasks, projectById, now = Date.now()) {
  const map = new Map();
  (tasks || []).forEach((t) => {
    if (t.kind !== 'wbs') return;
    const project = projectById[t.projectId];
    if (!project || !isActiveProject(project)) return;
    const key = [t.projectId, t.track || 'scope', t.platformType || '', t.module || ''].join('\u0000');
    let m = map.get(key);
    if (!m) {
      m = { key, projectId: t.projectId, project, track: t.track || 'scope', platform: t.platformType || '', module: t.module || '', name: t.module || 'Tasks with no module', items: [], owners: new Set() };
      map.set(key, m);
    }
    m.items.push(t);
    if (t.assignedTo) m.owners.add(t.assignedTo);
    if (t.backendAssignedTo) m.owners.add(t.backendAssignedTo);
  });
  const out = [...map.values()];
  out.forEach((m) => { m.state = moduleState(m.items, now); });
  return out;
}

const bugLate = (b, now) => b.createdAt && (now - new Date(b.createdAt).getTime()) / DAY >= BUG_SLA_DAYS;
const escDays = (p, now) => (p.escalation?.due ? daysUntil(p.escalation.due, now) : null);
const byDate = (a, b) => (a.iso || '').localeCompare(b.iso || '') || a.label.localeCompare(b.label);

/* one person's committed work and next delivery (no status yet: that needs the team normal) */
function personPart(r, { modules, ctx, now }) {
  const isQa = r.role === 'QA';
  const proj = (id) => ctx.projectById[id];
  const active = (id) => isActiveProject(proj(id));
  const bugProject = (b) => ctx.releaseById[b.releaseId]?.projectId;
  const L = r.lists || {};

  const mine = modules.filter((m) => m.owners.has(r.id));
  const pick = (k) => mine.filter((m) => m.state.key === k).sort((a, b) => (a.state.date.iso || '').localeCompare(b.state.date.iso || ''));
  const overdue = isQa ? [] : pick('overdue');
  const week = isQa ? [] : pick('week');
  const upcoming = pick('upcoming');
  const nodate = pick('nodate');
  const bugs = isQa ? [] : (L.bugs || []).filter((b) => active(bugProject(b)));
  // past the fix time: still waiting on the developer (not disputed) after BUG_SLA_DAYS
  const lateBugs = bugs.filter((b) => (b.status === 'open' || b.status === 'in_progress') && bugLate(b, now));
  const sentBack = isQa ? [] : (L.sentBack || []).filter((x) => active(x.projectId));
  const toTest = isQa ? (L.toTest || []).filter((x) => active(x.projectId)) : [];
  const retests = isQa ? (L.retests || []).filter((b) => active(bugProject(b))) : [];

  const count = overdue.length + week.length + bugs.length + sentBack.length + toTest.length + retests.length;
  const committedIds = new Set([
    ...overdue.map((m) => m.projectId), ...week.map((m) => m.projectId),
    ...bugs.map(bugProject), ...sentBack.map((x) => x.projectId),
    ...toTest.map((x) => x.projectId), ...retests.map(bugProject),
  ].filter(Boolean));
  // escalated projects they're on: any open module of theirs, or committed work there
  const onIds = new Set([...committedIds, ...mine.map((m) => m.projectId)]);
  const escalated = [...onIds].map(proj).filter(isEscalated);
  const escLate = escalated.filter((p) => escDays(p, now) != null && escDays(p, now) < 0);

  // deliveries: module dates + escalation dates (escalations count as deliveries)
  const asDelivery = (m) => ({ kind: 'module', iso: m.state.date.iso, label: m.name, projectId: m.projectId, project: m.project, module: m });
  const escDelivery = (p) => ({ kind: 'escalation', iso: p.escalation.due, label: 'Escalation', projectId: p.id, project: p, reason: p.escalation.reason });
  const thisWeek = [
    ...week.map(asDelivery),
    ...escalated.filter((p) => { const n = escDays(p, now); return n != null && n >= 0 && n <= 7; }).map(escDelivery),
  ].sort(byDate);
  const ahead = [
    ...[...week, ...upcoming].map(asDelivery),
    ...escalated.filter((p) => { const n = escDays(p, now); return n != null && n >= 0; }).map(escDelivery),
  ].sort(byDate);
  const nextIso = ahead[0]?.iso || null;
  const next = nextIso ? { iso: nextIso, days: daysUntil(nextIso, now), items: ahead.filter((d) => d.iso === nextIso) } : null;

  return {
    role: r.role, rated: RATED_ROLES.includes(r.role), isQa,
    modules: { overdue, week, upcoming, nodate, all: mine },
    bugs, lateBugs, sentBack, toTest, retests, count,
    committedIds, escalated, escLate, thisWeek, next,
  };
}

const projName = (ctx, id) => ctx.projectById[id]?.name || 'a project';
const dayOf = (iso, now) => fmtModuleDate(iso, now);

/* the status and its reason, in the plan's order */
function statusOf(w, { normal, avgHours, ctx, now }) {
  if (!w.rated) return null;
  const S = (key, reason) => ({ key, ...WORKLOAD[key], reason });
  // 1 · Overloaded
  if (w.modules.overdue.length || w.escLate.length || w.lateBugs.length) {
    const bits = [
      w.modules.overdue.length ? `${plural(w.modules.overdue.length, 'module')} overdue (${list(w.modules.overdue.map((m) => `${m.name}, ${m.project.name}`), 2)})` : null,
      w.escLate.length ? `escalation past its date on ${list(w.escLate.map((p) => p.name))}` : null,
      w.lateBugs.length ? `${plural(w.lateBugs.length, 'bug')} open over ${BUG_SLA_DAYS} days` : null,
    ].filter(Boolean);
    return S('overloaded', `Overdue work: ${bits.join('; ')}`);
  }
  const weekIds = new Set(w.thisWeek.map((d) => d.projectId));
  if (weekIds.size >= 2) {
    return S('overloaded', `${plural(w.thisWeek.length, 'delivery', 'deliveries')} this week on ${weekIds.size} projects: ${list(w.thisWeek.map((d) => `${d.project.name} ${dayOf(d.iso, now)}`))}`);
  }
  const escIds = new Set(w.escalated.map((p) => p.id));
  const otherIds = [...w.committedIds].filter((id) => !escIds.has(id));
  if (w.escalated.length && otherIds.length) {
    return S('overloaded', `On escalated ${list(w.escalated.map((p) => p.name))} and committed on ${list(otherIds.map((id) => projName(ctx, id)))}`);
  }
  if (normal != null && w.count >= OVER_MIN && w.count > OVER_NORMAL * normal) {
    return S('overloaded', `${plural(w.count, 'committed item')}, team normal ${normal}`);
  }
  // 2 · Busy
  if (w.committedIds.size >= 2) {
    return S('busy', `Committed on ${w.committedIds.size} projects: ${list([...w.committedIds].map((id) => projName(ctx, id)))}`);
  }
  if (w.count && avgHours >= FULL_DAY_H) {
    return S('busy', `Averaging ${Math.round(avgHours * 10) / 10}h a day on committed work`);
  }
  if (w.count && w.thisWeek.length) {
    // not in the plan's table: one project with a delivery this week isn't Light
    return S('busy', `Delivery this week: ${list(w.thisWeek.map((d) => `${d.label === 'Escalation' ? 'escalation' : d.label}, ${d.project.name} ${dayOf(d.iso, now)}`))}`);
  }
  // 3 · Light
  if (w.count) return S('light', `Committed on ${projName(ctx, [...w.committedIds][0])} only, nothing due this week`);
  // 4 · Available
  return S('available', w.modules.all.length ? `Nothing overdue or due this week; ${plural(w.modules.all.length, 'later module')} owned` : 'No committed work');
}

/* the whole team (or company) at once: rows are personStats rows (with .daily) */
export function workloadFor(rows, { ctx, modules, now = Date.now() }) {
  const parts = new Map(rows.map((r) => [r.id, personPart(r, { modules, ctx, now })]));
  // team normal: the middle committed count among the same role in the same team.
  // With fewer than MIN_PEERS of that role in the team (one QA per team is usual)
  // there's no fair normal, so that rule is skipped — the same answer whether a
  // Team Lead (their team only) or a Manager (everyone) is looking.
  const groups = new Map();
  rows.forEach((r) => {
    if (!RATED_ROLES.includes(r.role)) return;
    const g = `${r.teamId || ''}|${r.role}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(parts.get(r.id).count);
  });
  const median = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    if (!s.length) return 0;
    return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  };
  const out = new Map();
  rows.forEach((r) => {
    const w = parts.get(r.id);
    const peers = groups.get(`${r.teamId || ''}|${r.role}`) || [];
    const normal = peers.length >= MIN_PEERS ? median(peers) : null;
    const avgHours = r.daily?.sum?.avg || 0;
    out.set(r.id, { ...w, normal, peers: peers.length, avgHours, status: statusOf(w, { normal, avgHours, ctx, now }) });
  });
  return out;
}

/* per project: overdue modules, this week's, and the next delivery date */
export function projectDeliveries(modules, project, now = Date.now()) {
  const mine = modules.filter((m) => m.projectId === project.id);
  const of = (k) => mine.filter((m) => m.state.key === k).sort((a, b) => (a.state.date.iso || '').localeCompare(b.state.date.iso || ''));
  const esc = isEscalated(project) && project.escalation.due ? { iso: project.escalation.due, days: daysUntil(project.escalation.due, now) } : null;
  const ahead = [...of('week'), ...of('upcoming')].map((m) => ({ iso: m.state.date.iso, m }));
  if (esc && esc.days >= 0) ahead.push({ iso: esc.iso, esc: true });
  ahead.sort((a, b) => a.iso.localeCompare(b.iso));
  const nextIso = ahead[0]?.iso || null;
  return {
    modules: mine, overdue: of('overdue'), week: of('week'), upcoming: of('upcoming'), nodate: of('nodate'),
    next: nextIso ? { iso: nextIso, days: daysUntil(nextIso, now), modules: ahead.filter((a) => a.iso === nextIso && a.m).map((a) => a.m), escalation: ahead.some((a) => a.iso === nextIso && a.esc) } : null,
  };
}

/* "19 Dec · in 4 days" / "Today" */
export function whenLine(iso, now = Date.now()) {
  const n = daysUntil(iso, now);
  return `${fmtModuleDate(iso, now)} · ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 ? `in ${n} days` : `${-n} days late`}`;
}
