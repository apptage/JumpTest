/* Completion risk (stage 5 of design-plans/workload-plan.md), computed live.
   There are no estimates yet (a later stage), so risk comes from what exists:
     · tasks left vs the project's recent pace (tasks finished per working day,
       last 10 working days, days with bulk marking left out)
     · time logged on the project in the same days
     · owners: unowned open tasks, owners Overloaded (stage 4)
     · blocked tasks
     · dates: the escalation date first, then the project's target date,
       otherwise each module's own date.
   Levels: Late → Delivery at risk → Watch → On track (→ No date).
   "Delivery at risk" is kept apart from project health's "At risk". */
import { daysUntil, fmtModuleDate } from './moduleDates.js';
import { isEscalated } from './projectStatus.js';

export const RISK = {
  late: { label: 'Late', k: 'risk', tone: 'danger', rank: 0 },
  risk: { label: 'Delivery at risk', k: 'risk', tone: 'danger', rank: 1 },
  watch: { label: 'Watch', k: 'warn', tone: 'warning', rank: 2 },
  ok: { label: 'On track', k: 'good', tone: 'success', rank: 3 },
  none: { label: 'No date', k: 'neutral', tone: 'neutral', rank: 4 },
};
export const PACE_DAYS = 10; // working days of history for the pace
export const BULK_DAY = 30; // more tasks than this in a day = marked in bulk, left out (as in daily work)
export const SOON_DAYS = 7;
export const QUIET_DAYS = 14; // no progress and no time this close to a date = at risk

const pad = (n) => String(n).padStart(2, '0');
const localDay = (v) => { const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
const round1 = (x) => Math.round(x * 10) / 10;

/* Mon–Fri from today to the day (both counted); at least 1 */
export function workingDaysLeft(iso, now = Date.now()) {
  const n = daysUntil(iso, now);
  if (n < 0) return 0;
  let count = 0;
  const d = new Date(now);
  for (let i = 0; i <= n; i += 1) {
    const wd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getDay();
    if (wd !== 0 && wd !== 6) count += 1;
  }
  return Math.max(1, count);
}
/* the day PACE_DAYS working days back (for the query) */
export function paceFrom(now = Date.now()) {
  const d = new Date(now);
  let left = PACE_DAYS;
  let i = 0;
  while (left > 0) { i += 1; const wd = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i).getDay(); if (wd !== 0 && wd !== 6) left -= 1; }
  return localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i));
}

/* progress rows → per project { done, pace, bulk, hours } */
export function progressByProject({ done = [], logs = [] } = {}) {
  const perDay = new Map();
  done.forEach((t) => {
    const k = `${t.projectId}|${localDay(t.doneAt)}`;
    perDay.set(k, (perDay.get(k) || 0) + 1);
  });
  const out = new Map();
  const get = (id) => { if (!out.has(id)) out.set(id, { done: 0, bulk: 0, hours: 0, pace: 0 }); return out.get(id); };
  perDay.forEach((n, k) => { const p = get(k.split('|')[0]); if (n > BULK_DAY) p.bulk += n; else p.done += n; });
  logs.forEach((l) => { if (l.projectId) get(l.projectId).hours += l.hours || 0; });
  out.forEach((p) => { p.pace = p.done / PACE_DAYS; p.hours = round1(p.hours); });
  return out;
}

const R = (key, reason, extra = {}) => ({ key, ...RISK[key], reason, ...extra });
const ownerIds = (m) => [...m.owners];
const unowned = (m) => m.items.filter((t) => !t.assignedTo && !t.backendAssignedTo).length;
const blocked = (m) => m.items.filter((t) => t.state === 'blocked' || t.status === 'blocked').length;

/* one open module against its own date */
export function moduleRisk(m, { modules, progress, statusOf, now = Date.now() }) {
  const st = m.state;
  if (st.key === 'done') return null;
  if (st.key === 'overdue') return R('late', `${st.date.iso ? `Due ${fmtModuleDate(st.date.iso, now)}` : 'Date passed'}, ${plural(st.open, 'task')} still open`);
  if (st.key === 'nodate') return R('none', st.date.unreadable ? 'Its date can’t be read' : 'No delivery date set');
  const days = st.days;
  const wd = workingDaysLeft(st.date.iso, now);
  const prog = progress.get(m.projectId) || { done: 0, pace: 0, hours: 0 };
  // everything on the project that must be done by this date competes for the same pace
  const competing = modules.filter((x) => x.projectId === m.projectId && x.state.key !== 'done'
    && (x.state.key === 'overdue' || (x.state.date.iso && x.state.date.iso <= st.date.iso)));
  const need = competing.reduce((n, x) => n + x.state.open, 0);
  const can = prog.pace * wd;
  const nobody = unowned(m);
  const stuck = blocked(m);
  const over = ownerIds(m).filter((id) => statusOf(id)?.key === 'overloaded');
  const busy = ownerIds(m).filter((id) => statusOf(id)?.key === 'busy');
  const soon = days <= SOON_DAYS;
  const paceLine = `${plural(need, 'task')} left on the project by then, ${plural(wd, 'working day')}; recent pace ${round1(prog.pace)} a day`;

  if (!m.owners.size) return R('risk', `Nobody owns its ${plural(st.open, 'open task')}`);
  if (soon && stuck) return R('risk', `${plural(stuck, 'task')} blocked, due in ${plural(days, 'day')}`);
  if (days <= QUIET_DAYS && !prog.done && !prog.hours) return R('risk', `No task finished and no time logged on ${m.project.name} in ${PACE_DAYS} working days`);
  if (prog.done && need > can) return R('risk', paceLine, { need, can: round1(can) });
  if (soon && over.length) return R('risk', `Owner overloaded, due in ${plural(days, 'day')}`, { owners: over });
  if (nobody) return R('watch', `${plural(nobody, 'open task')} with no owner`);
  if (stuck) return R('watch', `${plural(stuck, 'task')} blocked`);
  if (over.length) return R('watch', 'Owner overloaded', { owners: over });
  if (!prog.done) return R('watch', `No task finished on ${m.project.name} in ${PACE_DAYS} working days${prog.hours ? ` (${prog.hours}h logged)` : ''}`);
  if (soon && need > can / 1.5) return R('watch', `Tight: ${paceLine}`, { need, can: round1(can) });
  if (soon && busy.length) return R('watch', `Owner busy, due in ${plural(days, 'day')}`);
  return R('ok', `${paceLine}`, { need, can: round1(can) });
}

/* the project's deadline: escalation first, then its target date */
export function projectDeadline(p) {
  if (isEscalated(p) && p.escalation.due) return { iso: p.escalation.due, kind: 'escalation', label: 'escalation date' };
  if (p.targetCompletionDate) return { iso: String(p.targetCompletionDate).slice(0, 10), kind: 'target', label: 'target date' };
  return null;
}

/* the project: against its deadline when it has one, else its worst module */
export function projectRisk(project, { modules, progress, statusOf, now = Date.now() }) {
  const mine = modules.filter((m) => m.projectId === project.id && m.state.key !== 'done');
  const modRisks = mine.map((m) => ({ m, r: m.risk || moduleRisk(m, { modules, progress, statusOf, now }) }));
  // the worst level; among those, the most overdue / soonest
  const worst = modRisks.filter((x) => x.r && x.r.key !== 'none').sort((a, b) => a.r.rank - b.r.rank || (a.m.state.days ?? 0) - (b.m.state.days ?? 0))[0];
  const dl = projectDeadline(project);
  if (!dl) {
    if (!worst) return mine.length ? R('none', 'No module has a delivery date', { modules: modRisks }) : null;
    const same = modRisks.filter((x) => x.r?.key === worst.r.key).length;
    const lead = same > 1 ? `${plural(same, 'module')} ${RISK[worst.r.key].label.toLowerCase()}, worst ` : '';
    return { ...worst.r, reason: `${lead}${worst.m.name}: ${worst.r.reason}`, modules: modRisks, against: null };
  }
  const days = daysUntil(dl.iso, now);
  const open = mine.reduce((n, m) => n + m.state.open, 0);
  const when = `${dl.kind === 'escalation' ? 'Escalation' : 'Target'} ${fmtModuleDate(dl.iso, now)}`;
  const extra = { modules: modRisks, against: dl };
  if (!open) return R('ok', `${when}: no open tasks`, extra);
  if (days < 0) return R('late', `${when} passed, ${plural(open, 'task')} still open`, extra);
  const wd = workingDaysLeft(dl.iso, now);
  const prog = progress.get(project.id) || { done: 0, pace: 0, hours: 0 };
  const can = prog.pace * wd;
  const late = mine.filter((m) => m.state.key === 'overdue');
  const after = mine.filter((m) => m.state.date.iso && m.state.date.iso > dl.iso);
  const noOwner = mine.reduce((n, m) => n + unowned(m), 0);
  const undated = mine.filter((m) => m.state.key === 'nodate');
  const paceLine = `${plural(open, 'open task')}, ${plural(wd, 'working day')} to the ${dl.label}; recent pace ${round1(prog.pace)} a day`;
  if (late.length) return R('risk', `${when}: ${plural(late.length, 'module')} already overdue`, extra);
  if (after.length) return R('risk', `${when}: ${plural(after.length, 'module')} dated after it (${after.slice(0, 2).map((m) => m.name).join(', ')})`, extra);
  if (days <= QUIET_DAYS && !prog.done && !prog.hours) return R('risk', `${when}: nothing finished and no time logged in ${PACE_DAYS} working days`, extra);
  if (prog.done && open > can) return R('risk', `${when}: ${paceLine}`, { ...extra, need: open, can: round1(can) });
  if (!prog.done) return R('watch', `${when}: no task finished in ${PACE_DAYS} working days${prog.hours ? ` (${prog.hours}h logged)` : ''}`, extra);
  if (noOwner) return R('watch', `${when}: ${plural(noOwner, 'open task')} with no owner`, extra);
  if (worst && worst.r.rank <= RISK.watch.rank) return R('watch', `${when}: ${worst.m.name} — ${worst.r.reason}`, extra);
  if (undated.length) return R('watch', `${when}: ${plural(undated.length, 'module')} with no date`, extra);
  return R('ok', `${when}: ${paceLine}`, { ...extra, need: open, can: round1(can) });
}

/* everything at once: sets m.risk on each module, returns project risks by id */
export function assessRisk({ modules, projects, progress, statusOf, now = Date.now() }) {
  modules.forEach((m) => { m.risk = moduleRisk(m, { modules, progress, statusOf, now }); });
  return new Map(projects.map((p) => [p.id, projectRisk(p, { modules, progress, statusOf, now })]));
}
