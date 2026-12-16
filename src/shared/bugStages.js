/* Where a bug is waiting, in one set of words used everywhere (audit stage 4).
   "Open" only ever means "still with the developer"; a fixed bug waiting for
   QA is never called open. */
export const BUG_STAGES = [
  { key: 'dev', label: 'With the developer', short: 'with the developer', statuses: ['open', 'in_progress'] },
  { key: 'clarify', label: 'Needs clarification', short: 'need clarification', statuses: ['disputed'] },
  { key: 'decision', label: 'Waiting for the lead’s decision', short: 'waiting for a decision', statuses: ['pending_tl'] },
  { key: 'qa', label: 'Fixed, waiting for QA', short: 'fixed, waiting for QA', statuses: ['fixed'] },
  { key: 'done', label: 'Verified', short: 'verified', statuses: ['verified'] },
  { key: 'parked', label: 'Parked', short: 'parked', statuses: [] }, // kept, out of the counts (audit stage 11)
];
const STAGE_OF = Object.fromEntries(BUG_STAGES.flatMap((s) => s.statuses.map((st) => [st, s.key])));
export const bugStage = (bug) => (bug.parkedAt && bug.status !== 'verified' ? 'parked' : STAGE_OF[bug.status] || 'dev');

const SEV = { critical: 0, major: 1, minor: 2 };
const t = (v) => (v ? new Date(v).getTime() : 0);
/* most severe first, then waiting longest */
export const byUrgency = (a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || t(a.createdAt) - t(b.createdAt);

/* { dev: [...], clarify: [...], decision: [...], qa: [...], done: [...] }, each sorted by urgency */
export function groupBugs(bugs) {
  const out = Object.fromEntries(BUG_STAGES.map((s) => [s.key, []]));
  (bugs || []).forEach((b) => out[bugStage(b)].push(b));
  Object.values(out).forEach((list) => list.sort(byUrgency));
  return out;
}

/* "2 with the developer · 3 fixed, waiting for QA · 23 verified" (zeros left out) */
export function bugStageLine(bugs) {
  const g = groupBugs(bugs);
  return BUG_STAGES.filter((s) => g[s.key].length).map((s) => `${g[s.key].length} ${s.short}`).join(' · ');
}
