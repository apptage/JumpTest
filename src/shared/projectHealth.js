/* The ONE project health rule, used everywhere a project's health is shown:
   project cards, Home dashboard, project Overview, Reports, Analytics and the
   Manager dashboard. The facts come from project_health_facts()
   (supabase/migrations/202612130001_project_health.sql). Checked in order:

     At risk          3+ open Critical bugs, or a deadline passed with the work unfinished
     Needs attention  1–2 open Critical bugs, 3+ open Major bugs, or a deadline within 7 days
     Not active         nothing in QA, no task in progress, no activity for 30 days
     On track         everything else

   Progress and pass rate are shown as numbers, never as health. */

export const HEALTH_LEVELS = {
  at_risk: { key: 'at_risk', label: 'At risk', tone: 'danger', rank: 0 },
  attention: { key: 'attention', label: 'Needs attention', tone: 'warning', rank: 1 },
  on_track: { key: 'on_track', label: 'On track', tone: 'success', rank: 2 },
  idle: { key: 'idle', label: 'Not active', tone: 'neutral', rank: 3 },
};
export const HEALTH_ORDER = ['at_risk', 'attention', 'on_track', 'idle'];

export const HEALTH_RULES = [
  ['At risk', '3 or more open Critical bugs, or a deadline has passed with the work unfinished'],
  ['Needs attention', '1–2 open Critical bugs, 3 or more open Major bugs, or a deadline within 7 days'],
  ['Not active', 'Nothing in QA, no task in progress and no activity for 30 days'],
  ['On track', 'Everything else'],
];
export const HEALTH_RULES_TEXT = HEALTH_RULES.map(([l, r]) => `${l}: ${r}`).join(' · ');

export const IDLE_DAYS = 30;
const DAY = 86_400_000;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const fmtDate = (iso) => {
  const d = new Date(`${iso}T00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

/* facts → { key, label, tone, rank, reason }. facts null/undefined → null (unknown). */
export function projectHealth(facts, nowMs = Date.now()) {
  if (!facts) return null;
  const critical = facts.criticalOpen || 0;
  const major = facts.majorOpen || 0;
  const overdue = facts.overdue || [];
  const dueSoon = facts.dueSoon || [];
  const cmsOverdue = facts.cmsOverdue || 0;
  const reasons = [];
  const pick = (key) => ({ ...HEALTH_LEVELS[key], reason: reasons.slice(0, 2).join(' · ') });

  // At risk
  if (critical >= 3) reasons.push(`${plural(critical, 'critical bug')} open`);
  overdue.forEach((d) => reasons.push(`${d.label} date passed ${fmtDate(d.date)} (${d.pct}% done)`));
  if (cmsOverdue) reasons.push(`${plural(cmsOverdue, 'CMS task')} past due`);
  if (reasons.length) return pick('at_risk');

  // Needs attention
  if (critical) reasons.push(`${plural(critical, 'critical bug')} open`);
  if (major >= 3) reasons.push(`${plural(major, 'major bug')} open`);
  dueSoon.forEach((d) => reasons.push(`${d.label} due ${d.days === 0 ? 'today' : `in ${plural(d.days, 'day')}`} (${d.pct}% done)`));
  if (reasons.length) return pick('attention');

  // Not active
  const last = facts.lastActivity ? Date.parse(facts.lastActivity) : NaN;
  const quietDays = Number.isNaN(last) ? null : Math.floor((nowMs - last) / DAY);
  if (!facts.inQa && !facts.tasksInProgress && (quietDays == null || quietDays >= IDLE_DAYS)) {
    reasons.push(quietDays == null ? 'No activity yet' : `No activity for ${plural(quietDays, 'day')}`);
    return pick('idle');
  }

  // On track
  if (facts.inQa) reasons.push(`${plural(facts.inQa, 'build')} in QA`);
  if (facts.tasksInProgress) reasons.push(`${plural(facts.tasksInProgress, 'task')} in progress`);
  if (major) reasons.push(`${plural(major, 'major bug')} open`);
  if (!reasons.length) reasons.push(`Active in the last ${IDLE_DAYS} days`);
  return pick('on_track');
}

/* { [projectId]: facts } → { [projectId]: health } */
export function projectHealthMap(factsById, nowMs = Date.now()) {
  const out = {};
  Object.entries(factsById || {}).forEach(([id, f]) => { out[id] = projectHealth(f, nowMs); });
  return out;
}

/* Count per level: { at_risk: n, attention: n, on_track: n, idle: n } */
export function healthTally(healths) {
  const t = { at_risk: 0, attention: 0, on_track: 0, idle: 0 };
  (healths || []).forEach((h) => { if (h) t[h.key] += 1; });
  return t;
}
