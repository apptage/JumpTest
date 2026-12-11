/* The numbers behind Insights: how a team, project or person did in a period,
   compared with the period before. Home answers "what is happening now";
   Insights answers "are we getting better".

   A lens says which builds and bugs count for a row:
     projects  the builds of these projects (a team, a project, or the whole scope)
     dev       only builds this person submitted (Developer, Team Lead)
     qa        only builds this person tested, and bugs they reported / verified (QA)

   Words used on screen (the same as the homes):
     approved         builds QA approved in the period (QA: builds they finished testing)
     first-time pass  of the builds submitted in the period and decided, the share
                      approved with no blocking bug (computeReleaseMetrics)
     days to decision submit to QA verdict, for builds decided in the period
     bugs found       bugs reported in the period (QA: bugs they reported)
     bugs fixed       fixes QA confirmed in the period (QA: fixes they confirmed)
   Nothing is written and nothing is invented: a figure we don't have is "—". */
import { computeReleaseMetrics } from '@shared/releaseMetrics.js';
import { isBlockingSeverity, BUG_RESOLUTIONS, SEVERITY_ORDER } from '@/constants.js';

export const DAY = 86_400_000;
const ms = (iso) => (iso ? new Date(iso).getTime() : NaN);
const avg = (list) => (list.length ? Math.round((list.reduce((s, n) => s + n, 0) / list.length) * 10) / 10 : null);

export const lens = ({ projectIds = null, dev = null, qa = null } = {}) => ({ projects: projectIds, dev, qa });
const inLens = (l, r) => (!l.projects || l.projects.has(r.projectId)) && (!l.dev || r.submittedById === l.dev) && (!l.qa || r.assignedQa === l.qa);

/* one window [from, to) for one lens */
export function windowStats(ctx, l, from, to) {
  const inW = (iso) => { const t = ms(iso); return t >= from && t < to; };
  const rel = ctx.releases.filter((r) => inLens(l, r));
  const relIds = new Set(rel.map((r) => r.id));
  const onRel = ctx.bugs.filter((b) => relIds.has(b.releaseId));

  const submitted = rel.filter((r) => inW(r.createdAt));
  const subIds = new Set(submitted.map((r) => r.id));
  const m = computeReleaseMetrics(submitted, onRel.filter((b) => subIds.has(b.releaseId)), { releaseById: ctx.releaseById });

  const approved = rel.filter((r) => r.status === 'approved' && inW(r.qaCompletedAt)).length;
  const decided = rel.filter((r) => inW(r.qaCompletedAt) && r.createdAt);
  const days = (a, b) => (ms(b) - ms(a)) / DAY;
  const speed = avg(decided.map((r) => days(r.createdAt, r.qaCompletedAt)));
  const wait = avg(decided.filter((r) => r.qaAssignedAt).map((r) => days(r.createdAt, r.qaAssignedAt)));
  const test = avg(decided.filter((r) => r.qaAssignedAt).map((r) => days(r.qaAssignedAt, r.qaCompletedAt)));

  // QA: the bugs they reported and confirmed, on any build in scope
  const scopeIds = l.qa ? new Set(ctx.releases.filter((r) => !l.projects || l.projects.has(r.projectId)).map((r) => r.id)) : null;
  const foundPool = l.qa ? ctx.bugs.filter((b) => b.createdById === l.qa && scopeIds.has(b.releaseId)) : onRel;
  const fixedPool = l.qa ? ctx.bugs.filter((b) => b.verifiedById === l.qa && scopeIds.has(b.releaseId)) : onRel;
  const found = foundPool.filter((b) => inW(b.createdAt));
  const bySev = {};
  SEVERITY_ORDER.forEach((s) => (bySev[s] = 0));
  found.forEach((b) => (bySev[b.severity] = (bySev[b.severity] || 0) + 1));
  const prod = found.filter((b) => (ctx.releaseById[b.releaseId]?.environment || 'Production') === 'Production').length;

  return {
    submitted: submitted.length,
    approved,
    tested: l.qa ? decided.length : null,
    pass: { pct: m.decided ? m.passRate : null, decided: m.decided, approved: m.approved, rejected: m.rejected },
    speed, wait, test, decidedN: decided.length,
    found: found.length,
    blocking: found.filter((b) => isBlockingSeverity(b.severity)).length,
    bySev,
    prod,
    invalid: found.filter((b) => BUG_RESOLUTIONS.includes(b.resolution)).length,
    carried: found.filter((b) => b.carriedForward).length,
    rounds: m.avgIterations,
    fixed: fixedPool.filter((b) => inW(b.verifiedAt)).length,
  };
}

/* this period and the one before */
export function compare(ctx, l, periodDays) {
  const now = ctx.now;
  const P = periodDays * DAY;
  return { cur: windowStats(ctx, l, now - P, now + 1), prev: windowStats(ctx, l, now - 2 * P, now - P) };
}
export const quiet = ({ cur, prev }) => !cur.submitted && !prev.submitted && !cur.approved && !prev.approved
  && !cur.found && !prev.found && !cur.fixed && !prev.fixed && !cur.decidedN && !prev.decidedN;

/* the period split into weeks (two-week steps for 180 days), oldest first */
export function buckets(ctx, periodDays) {
  const step = periodDays > 90 ? 14 : 7;
  const n = Math.ceil(periodDays / step);
  const end = ctx.now + 1;
  return Array.from({ length: n }, (_, i) => {
    const to = end - (n - 1 - i) * step * DAY;
    return { from: to - step * DAY, to, step };
  });
}
export function trend(ctx, l, periodDays) {
  return buckets(ctx, periodDays).map((b) => ({ ...b, s: windowStats(ctx, l, b.from, b.to) }));
}

/* the figure each column judges, and whether more is better */
export const METRICS = {
  delivered: { label: 'Delivered', hint: 'Builds approved', get: (s, qa) => (qa ? s.tested : s.approved), up: true },
  pass: { label: 'First-time pass', hint: 'Approved at the first try', get: (s) => s.pass.pct, up: true },
  speed: { label: 'Speed', hint: 'Days to a QA decision', get: (s) => s.speed, up: false },
  found: { label: 'Bugs found', hint: 'Reported in the period', get: (s) => s.found, up: null },
  fixed: { label: 'Bugs fixed', hint: 'Fixes QA confirmed', get: (s) => s.fixed, up: true },
};
