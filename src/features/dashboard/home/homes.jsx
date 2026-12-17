/* The six role homes on the Team matrix (plan §5 and §6).
     Manager          rows: teams · progress, quality, flow, workload, dates
     Admin            rows: teams · progress, quality, flow, workload, setup
     Project Manager  rows: active projects grouped by team · progress, dates, quality, flow, last build
     Team Lead        rows: my people (or my projects) · current work, bugs, QA queue, sent back, load
     Developer        rows: my projects · my tasks, bugs to fix, my builds in QA, sent back
     QA               rows: projects with my testing · to test, re-tests, past limit, waiting for a tester
   Altitude: the Manager and Admin see each team's signal; the build-by-build and
   bug-by-bug work stays with the Team Lead, the Developer and QA.

   THE PERIOD (7 / 30 / 90 days or custom dates; period.js, kept in the address).
   One `range` is made by usePeriod() in each Home and handed to the data, the
   cells, the summary line, the chips, the strip and the side panels. Per column:
     Activity   builds approved / sent back / tested, bugs reported / verified,
                tasks done, hours logged, first-time pass, days to a QA decision:
                only what happened inside the period.
     Queues     bugs to fix, blocking bugs, builds in QA, to test, re-tests,
                decisions, sent back, past the QA limit, no tester: the figure is
                what ARRIVED in the period (build submitted, bug reported, close
                proposed, build sent back). Older work is never dropped: the cell
                says "+ N older, from before this period" and the panel lists it
                under "older than this period". Status word, colour and meter
                still judge everything that is waiting, so old stuck work keeps
                its warning.
     Workload   the status is a judgement of today (overdue work must not vanish
                with a short period), so the word stays; the cell adds how many
                committed items arrived in the period ("5 committed · 2 new").
     Dates      delivery, completion risk, next delivery and "due in 7 days" look
                ahead and are not cut by the period (the column hint says so);
                dates already passed are split into passed in the period / before.
     Progress   plan % is where the plan stands now; the line adds tasks done and
                builds approved in the period.
     Setup      (Admin) who leads and tests a team has no date: not affected.
     Open tasks have no "assigned on" day, so My tasks stays what is open now and
     adds the tasks done in the period. */
import { useMemo, useState, useEffect, Fragment } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
import { primaryButton, ghostButton } from '@/ui.jsx';
import { useMetricsData } from '@shared/useMetricsData.js';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { computeReleaseMetrics } from '@shared/releaseMetrics.js';
import { statusSince } from '@shared/ui-kit.jsx';
import { hasCms, slaLevel, isBlockingSeverity, SLA_HOURS, projectInTeam, STATUSES, BUG_STATUSES, projectParts } from '@/constants.js';
import { IconUpload } from '@/icons.jsx';
import { buildContext, normaliseTasks, bugOwnerId, releaseLabel, ageDays, ageText } from './metrics.js';
import { projectStats, personStats, teamStats, peopleWithoutTeam, IN_QA, DAY, plural, N, fmtDay, ARRIVED } from './model.js';
import { qTotal, usePeriod, inPeriod, splitQueue, countQueue, emptyQ, bumpQ, sumQ, outsideLine, withOutside, qShort, qTail } from './period.js';
import { ownsTask } from '@shared/wbsMetrics.js';
import {
  St, C, Items, NeedsAction, KeyNumbers, MoreDetails, HomeHead, TeamSelect, ScopeFixed, PeriodSeg, AboveLine, Matrix, Strip, Facts, Bars, Note, CellPanel, QueueItems, worse, meter,
} from './matrix.jsx';
import { useDailyWork, dailyFor, daysLine, DaysSections } from './daily.jsx';
import { UnassignedTimeSection, UnassignedLine, useScopeUnassigned, unassignedChip, leaderUnassignedPanel } from './unassigned.jsx';
import { fmtH } from '@shared/dailyWork.js';
import { isEscalated, isActiveProject, escalationLine } from '@shared/projectStatus.js';
import { groupBugs, BUG_STAGES, bugStage, byUrgency } from '@shared/bugStages.js';
import { buildModules, workloadFor, projectDeliveries, whenLine, WORKLOAD_ORDER } from '@shared/workload.js';
import { fmtModuleDate, moduleStateLine, daysUntil } from '@shared/moduleDates.js';
import { assessRisk, progressByProject, paceFrom, RISK, PACE_DAYS } from '@shared/completionRisk.js';

const STAFF = ['Developer', 'QA', 'Team Lead', 'Project Manager'];
const NO_TEAM = 'none';

/* ======================= data ======================= */
function useHomeData({ scopeProjectIds = null, projects, profiles, range, wantTasks = true }) {
  // range.since covers the whole period (custom ranges too), and never less than 30 days
  const data = useMetricsData({ scopeProjectIds, since: range.since });
  const ids = useMemo(() => projects.map((p) => p.id).sort(), [projects]);
  const key = ids.join(',');
  const health = useProjectHealth(ids);
  const planIds = useMemo(() => projects.filter((p) => p.type !== 'cms').map((p) => p.id), [projects]);
  const cmsIds = useMemo(() => projects.filter((p) => hasCms(p)).map((p) => p.id), [projects]);
  const wbsQ = useQuery({ queryKey: ['metrics', 'home', 'wbsCounts', key], queryFn: () => api.fetchWbsStatusCounts(planIds), enabled: ids.length > 0, staleTime: 60_000 });
  const cmsQ = useQuery({ queryKey: ['metrics', 'home', 'cmsCounts', key], queryFn: () => api.fetchCmsTaskCounts(cmsIds), enabled: cmsIds.length > 0, staleTime: 60_000 });
  const openWbsQ = useQuery({ queryKey: ['dashboardWbs', 'open', 'home', key], queryFn: () => api.fetchOpenWbsItemsForProjects(planIds), enabled: wantTasks && planIds.length > 0, staleTime: 60_000 });
  const openCmsQ = useQuery({ queryKey: ['dashboardCms', 'open', 'home', key], queryFn: () => api.fetchOpenCmsTasksForProjects(cmsIds), enabled: wantTasks && cmsIds.length > 0, staleTime: 60_000 });
  const tasks = useMemo(() => normaliseTasks(openWbsQ.data || [], openCmsQ.data || []), [openWbsQ.data, openCmsQ.data]);
  // plan tasks finished in the period, per project and per person (null until loaded)
  const doneQ = useQuery({ queryKey: ['metrics', 'home', 'tasksDone', key, range.fromDay], queryFn: () => api.fetchTasksCompleted(planIds, range.fromDay), enabled: wantTasks && planIds.length > 0, staleTime: 120_000, placeholderData: keepPreviousData });
  const done = doneQ.data || null;
  // bug history in the period: reopened bugs and fixes (for average fix time) — read-only
  const evQ = useQuery({ queryKey: ['metrics', 'home', 'bugEvents', key, range.key], queryFn: () => api.fetchBugEvents(ids, ['reopened', 'fixed'], range.fromDay, range.toDay), enabled: ids.length > 0, staleTime: 120_000, placeholderData: keepPreviousData });
  const events = evQ.data || [];
  const ctx = useMemo(
    () => buildContext({ releases: data.releases, bugs: data.bugs, projects, profiles, tasks }),
    [data.releases, data.bugs, projects, profiles, tasks],
  );
  // recent progress per project for completion risk (stage 5)
  const paceDay = paceFrom();
  const progQ = useQuery({ queryKey: ['metrics', 'home', 'progress', key, paceDay], queryFn: () => api.fetchProjectProgress(planIds, paceDay), enabled: wantTasks && planIds.length > 0, staleTime: 120_000 });
  const progress = useMemo(() => (progQ.data ? progressByProject(progQ.data) : null), [progQ.data]);
  // open modules on active projects (workload stage 4), and each project's deliveries
  const modules = useMemo(() => buildModules(ctx.tasks, ctx.projectById, ctx.now), [ctx]);
  const projStats = useMemo(() => {
    const all = projectStats(ctx, { facts: health.facts, healthById: health.byId, wbsRows: wbsQ.data || [], cms: cmsQ.data || {}, range, doneRows: done });
    if (!wantTasks) return all;
    return Object.fromEntries(Object.entries(all).map(([id, st]) => [id, st?.project ? { ...st, deliv: projectDeliveries(modules, st.project, ctx.now) } : st]));
  }, [ctx, health.facts, health.byId, wbsQ.data, cmsQ.data, range, done, modules, wantTasks]);
  const loading = data.loading || health.loading || (ids.length > 0 && wbsQ.isPending)
    || (wantTasks && planIds.length > 0 && openWbsQ.isPending);
  const pass = computeReleaseMetrics(ctx.releases.filter((r) => inPeriod(range, r.createdAt)), ctx.bugs);
  return { ctx, projStats, modules, progress, done, events, health, loading, error: data.error || health.error, pass, planMissing: wbsQ.data === null };
}

/* reopened bugs and average fix time from the period's history (audit: the 8 missing answers)
   pick: which events count (e.g. a team's projects, a tester's builds) */
function bugEventStats(events, pick = () => true) {
  const ev = events.filter(pick);
  const reopenedBugs = new Set(ev.filter((e) => e.action === 'reopened').map((e) => e.bugId));
  // a bug's first fix in the period, minus when it was reported
  const firstFix = new Map();
  ev.filter((e) => e.action === 'fixed').forEach((e) => { const t = new Date(e.at).getTime(); if (!firstFix.has(e.bugId) || t < firstFix.get(e.bugId).t) firstFix.set(e.bugId, { t, from: new Date(e.bugCreatedAt).getTime() }); });
  const days = [...firstFix.values()].map((x) => (x.t - x.from) / 86_400_000).filter((d) => d >= 0);
  days.sort((a, b) => a - b);
  const median = days.length ? days[Math.floor(days.length / 2)] : null;
  return { reopened: reopenedBugs.size, reopenEvents: ev.filter((e) => e.action === 'reopened').length, fixed: firstFix.size, fixDays: median == null ? null : Math.round(median * 10) / 10 };
}
const fixLine = (st) => (st.fixDays == null ? 'no fixes in the period' : `${st.fixDays} days from report to fix (median of ${plural(st.fixed, 'bug')})`);

/* completion risk (stage 5): needs the owners' workload, so it runs after it.
   Returns projStats with .risk on each project (modules get .risk too). */
function useRisk(d, people) {
  return useMemo(() => {
    if (!d.progress) return d.projStats;
    const statusById = new Map(people.map((r) => [r.id, r.w?.status]));
    const list = Object.values(d.projStats).filter((x) => x?.project).map((x) => x.project);
    const risks = assessRisk({ modules: d.modules, projects: list, progress: d.progress, statusOf: (id) => statusById.get(id), now: d.ctx.now });
    return Object.fromEntries(Object.entries(d.projStats).map(([id, x]) => [id, x?.project ? { ...x, risk: risks.get(id) || null } : x]));
  }, [d.projStats, d.modules, d.progress, d.ctx.now, people]);
}

/* hours logged in the period, per person (finished time logs): { data, error } */
function usePeriodHours(userIds, range) {
  const key = [...new Set(userIds)].sort().join(',');
  const q = useQuery({ queryKey: ['home-hours', key, range.fromDay, range.toDay], queryFn: () => api.fetchHoursLogged(key ? key.split(',') : [], range.fromDay, range.toDay), enabled: !!key, staleTime: 300_000, placeholderData: keepPreviousData });
  return { data: q.data || null, error: q.error };
}
/* committed items (workload) that arrived in the period: bugs, sent-back builds, builds to test, re-tests.
   Modules are dated by their delivery, not by when they arrived, so they aren't counted here. */
const committedNew = (w, range) => (w ? countQueue(w.bugs, ARRIVED.bug, range).n + countQueue(w.sentBack, ARRIVED.sentBack, range).n
  + countQueue(w.toTest, ARRIVED.toTest, range).n + countQueue(w.retests, ARRIVED.bug, range).n : 0);
/* under a matrix: what the figures mean in this period */
const periodFoot = (range) => ` Period: ${range.label}. A queue figure is what arrived in it; “+ N older” is earlier work still waiting.`;
const hoursLine = (hp) => `${fmtH(hp.total)} · logged on ${hp.logged} of ${plural(hp.workdays, 'working day')}`;

const passText = (pass) => (pass.decided ? `${pass.passRate}% of ${pass.decided} decided` : 'none decided');
const passTone = (pass) => (!pass.decided ? 'neutral' : pass.passRate >= 75 ? 'good' : pass.passRate >= 55 ? 'warn' : 'risk');

/* ======================= cells ======================= */
/* a team's workload: people by status, escalated projects, deliveries this week */
function teamWorkload(t, now = Date.now()) {
  const rated = t.people.filter((r) => r.w?.status);
  const by = { overloaded: 0, busy: 0, light: 0, available: 0 };
  rated.forEach((r) => { by[r.w.status.key] += 1; });
  const escalated = t.ps.filter((s) => isEscalated(s.project));
  const escWeek = escalated.filter((s) => { const n = s.project.escalation.due ? daysUntil(s.project.escalation.due, now) : null; return n != null && n >= 0 && n <= 7; });
  const weekModules = t.ps.flatMap((s) => s.deliv?.week || []);
  const atRisk = t.ps.filter((s) => s.risk && (s.risk.key === 'late' || s.risk.key === 'risk')).sort((a, b) => a.risk.rank - b.risk.rank);
  const newP = rated.reduce((n, r) => n + (r.wNew || 0), 0); // committed items that arrived in the period
  return { rated, by, escalated, escWeek, weekModules, atRisk, newP, thisWeek: weekModules.length + escWeek.length };
}
function teamCell(t, key, mx, range) {
  if (key === 'progress') {
    if (t.pct == null) {
      return t.approvedPeriod
        ? C('good', 'Shipping', t.approvedPeriod, 'builds approved', `No plan tasks · ${range.lower}`, 50)
        : C('neutral', 'No plan', '—', '', 'No plan or CMS tasks yet', 0);
    }
    const what = t.planKind === 'cms' ? `${N(t.cmsDone)} of ${N(t.cmsTotal)} CMS tasks` : `${N(t.done)} of ${N(t.tasks)} tasks`;
    const doneP = t.doneP != null ? `${plural(t.doneP, 'task')} done, ` : '';
    const sb = `${doneP}${plural(t.approvedPeriod, 'build')} approved ${range.lower} · ${what}`;
    if (t.planKind === 'cms' && !t.approvedPeriod) return C(t.pct ? 'good' : 'neutral', 'CMS work', `${t.pct}%`, 'of CMS tasks', what, t.pct);
    return t.approvedPeriod
      ? C('good', 'Shipping', `${t.pct}%`, 'of plan', sb, t.pct)
      : C('warn', 'No approvals', `${t.pct}%`, 'of plan', `${doneP}no builds approved ${range.inThe} · ${what}`, t.pct);
  }
  if (key === 'quality') {
    const k = worse(t.blocking, mx.blocking);
    const word = { good: 'Clear', risk: 'Highest', warn: 'High', neutral: 'Low' }[k];
    const q = t.q.blocking;
    const top = t.ps.filter((s) => s.q.blocking.n).sort((a, b) => b.q.blocking.n - a.q.blocking.n).slice(0, 2).map((s) => `${s.project.name} ${s.q.blocking.n}`).join(' · ');
    return C(k, word, N(qTotal(q)), 'blocking', withOutside(q, top) || (t.blocking ? `None reported ${range.inThe}` : 'No open critical or major bugs'), meter(t.blocking, mx.blocking));
  }
  if (key === 'flow') {
    if (!t.inQa && !t.retests && !t.decisions) return C('neutral', 'Nothing in QA', 0, 'in QA', 'No builds waiting', 0);
    const noLead = t.decisions && !t.lead;
    const k = noLead ? 'risk' : t.overLimit ? 'warn' : 'neutral';
    const word = noLead ? 'Decisions have no lead' : t.overLimit ? `${t.overLimit} past the QA limit` : 'Moving';
    // "+ N older" is about the builds; re-tests and decisions carry their own older count
    return C(k, word, N(qTotal(t.q.inQa)), 'builds in QA', withOutside(t.q.inQa, `${qShort(t.q.retests)} re-tests · ${qShort(t.q.decisions)} decisions`), meter(t.inQa, mx.inQa));
  }
  if (key === 'workload') {
    const wl = teamWorkload(t);
    if (!wl.rated.length) return C('neutral', 'No one rated', '—', '', 'No developers or QA on this team', 0);
    const n = wl.by;
    const k = n.overloaded ? 'risk' : n.busy * 2 > wl.rated.length ? 'warn' : 'good';
    const word = n.overloaded ? `${n.overloaded} overloaded` : n.busy ? `${n.busy} busy` : 'Room for work';
    const sub = [`${plural(wl.newP, 'new item')} ${range.lower}`, `${n.busy} busy`, `${n.light} light`, wl.escalated.length ? `${wl.escalated.length} escalated` : null, wl.thisWeek ? `${wl.thisWeek} due this week` : null, wl.atRisk.length ? `${wl.atRisk.length} late or at risk` : null].filter(Boolean).join(' · ');
    return C(k, word, n.available, 'available', sub, Math.round(((n.overloaded + n.busy) / wl.rated.length) * 100));
  }
  if (key === 'dates') {
    // one date rule (audit stage 5): delivery risk from module and escalation dates first,
    // platform milestones only when nothing is late or at risk
    const wlD = teamWorkload(t);
    if (wlD.atRisk.length) {
      const late = wlD.atRisk.filter((x) => x.risk.key === 'late').length;
      return C('risk', late ? `${late} late` : `${wlD.atRisk.length} at risk`, wlD.atRisk.length, wlD.atRisk.length === 1 ? 'delivery' : 'deliveries', wlD.atRisk.slice(0, 2).map((x) => x.project.name).join(' · '), 100);
    }
    if (wlD.thisWeek) return C('warn', `${wlD.thisWeek} due this week`, wlD.thisWeek, wlD.thisWeek === 1 ? 'delivery' : 'deliveries', 'Module or escalation dates in the next 7 days', 60);
    if (t.overdue.length) {
      const o = t.overdue[0];
      const inP = t.overdue.filter((d) => d.inPeriod).length;
      return C('risk', t.overdue.length === 1 ? '1 date passed' : `${t.overdue.length} dates passed`, o.days ?? '—', 'days, oldest',
        withOutside({ n: inP, older: t.overdue.length - inP }, [...new Set(t.overdue.map((d) => d.project.name))].join(' · ')), meter(o.days, mx.overdue));
    }
    if (t.dueSoon.length) {
      const d = t.dueSoon[0];
      return C('warn', `${t.dueSoon.length} due in 7 days`, d.days, d.days === 1 ? 'day left' : 'days left', `${d.project.name} · ${d.label} · ${d.pct}% done`, 60);
    }
    return C('neutral', 'Nothing due', 0, 'dates passed', 'Nothing due in 7 days', 0);
  }
  // setup (Admin)
  const builds = t.inQa || t.ps.some((s) => s.lastBuild);
  const gaps = (t.lead ? 0 : 1) + (!t.qa.length && builds ? 1 : 0);
  const sb = `${t.lead ? 'Lead set' : 'No lead'} · ${t.qa.length} QA for ${plural(t.people.length, 'person', 'people')}`;
  if (!t.lead) return C('risk', 'No Team Lead', gaps, gaps === 1 ? 'gap' : 'gaps', sb, 100);
  if (!t.qa.length && builds) return C('warn', 'No QA tester', gaps, 'gap', sb, 50);
  return C('good', 'Complete', 0, 'gaps', sb, 0);
}

function projectCell(s, key, mx, range) {
  if (key === 'delivery') {
    const dl = s.deliv;
    if (!dl) return C('neutral', 'Not loaded', '—', '', '', 0);
    const rk = s.risk;
    if (rk && rk.key !== 'none') {
      const iso = rk.against?.iso || dl.next?.iso || null;
      const fig = rk.key === 'late' && !rk.against ? dl.overdue.length : iso ? fmtModuleDate(iso) : '—';
      const unit = rk.key === 'late' && !rk.against ? (dl.overdue.length === 1 ? 'module late' : 'modules late') : rk.against ? rk.against.kind : '';
      return C(rk.k, rk.label, fig, unit, rk.reason, { late: 100, risk: 85, watch: 55, ok: 25 }[rk.key]);
    }
    if (dl.overdue.length) {
      const o = dl.overdue[0];
      return C('risk', `${dl.overdue.length} overdue`, dl.overdue.length, dl.overdue.length === 1 ? 'module' : 'modules', `${o.name} · ${moduleStateLine(o.state)}`, 100);
    }
    if (dl.next) {
      const soon = dl.next.days <= 7;
      const what = [dl.next.escalation ? 'Escalation' : null, ...dl.next.modules.map((m) => m.name)].filter(Boolean);
      return C(soon ? 'warn' : 'neutral', dl.next.days === 0 ? 'Due today' : soon ? 'This week' : 'Upcoming', fmtModuleDate(dl.next.iso), '', `${what.slice(0, 2).join(' · ')}${what.length > 2 ? ` +${what.length - 2}` : ''}`, soon ? 70 : 30);
    }
    if (dl.nodate.length) return C('neutral', 'No date', dl.nodate.length, dl.nodate.length === 1 ? 'open module' : 'open modules', 'No open module has a delivery date', 0);
    return C('neutral', 'Nothing open', '—', '', 'No open modules', 0);
  }
  if (key === 'progress') {
    if (s.pct == null) return C('neutral', 'No plan', '—', '', 'No plan tasks', 0);
    const done = s.planKind === 'cms' ? `${N(s.cmsDone)} of ${N(s.cmsTotal)} CMS tasks` : `${N(s.done)} of ${N(s.tasks)} tasks`;
    const k = s.pct >= 80 ? 'good' : s.pct > 0 ? 'neutral' : 'warn';
    return C(k, { good: 'Nearly done', neutral: 'In progress', warn: 'Not started' }[k], `${s.pct}%`, '', s.doneP != null && s.planKind !== 'cms' ? `${N(s.doneP)} done ${range.lower} · ${done}` : done, s.pct);
  }
  if (key === 'date') {
    const o = s.overdue.slice().sort((a, b) => (b.days || 0) - (a.days || 0))[0];
    if (o) return C('risk', 'Date passed', o.days ?? '—', 'days late', `${o.label} · ${fmtDay(o.date)}${o.inPeriod ? '' : ', before this period'} · ${o.pct}% done`, meter(o.days, mx.overdue));
    if (s.cmsOverdue) return C('risk', 'CMS tasks late', s.cmsOverdue, 'past due', 'CMS tasks past their due date', 60);
    const d = s.dueSoon[0];
    if (d) return C('warn', 'Due soon', d.days, d.days === 1 ? 'day left' : 'days left', `${d.label} · ${d.pct}% done`, 60);
    return C('neutral', 'Nothing due', '—', '', 'Nothing passed or due in 7 days', 0);
  }
  if (key === 'quality' || key === 'blocking') {
    const k = s.blocking ? (s.critical >= 3 ? 'risk' : s.blocking >= 4 ? 'warn' : 'neutral') : 'good';
    const word = { good: 'Clear', risk: 'High', warn: 'Needs attention', neutral: 'Low' }[k];
    const q = s.q.blocking;
    return C(k, word, N(qTotal(q)), 'blocking', s.blocking ? withOutside(q, qTotal(q) ? `${qTotal(s.q.critical)} critical · ${qTotal(q) - qTotal(s.q.critical)} major` : null) : 'None open', meter(s.blocking, mx.blocking));
  }
  if (key === 'flow' || key === 'inqa') {
    if (!s.inQa) return C('neutral', 'Nothing in QA', 0, 'in QA', s.retests ? withOutside(s.q.retests, `${qTotal(s.q.retests)} re-tests waiting`) : 'No builds waiting', 0);
    const k = s.overLimit ? 'warn' : 'neutral';
    const q = s.q.inQa;
    return C(k, s.overLimit ? `${s.overLimit} past the QA limit` : 'In QA', q.n, q.n === 1 ? 'build in QA' : 'builds in QA',
      withOutside(q, s.noTester && `${s.noTester} with no tester`, `${qShort(s.q.retests)} re-tests`), meter(s.inQa, mx.inQa));
  }
  if (key === 'decisions') {
    const q = s.q.decisions;
    return s.decisions
      ? C('warn', 'Waiting for you', qTotal(q), qTotal(q) === 1 ? 'decision' : 'decisions', withOutside(q, 'Bug closes to approve or reject'), meter(s.decisions, mx.decisions))
      : C('good', 'None', 0, 'decisions', 'Nothing to decide', 0);
  }
  // last build: recent = one was submitted inside the period
  if (s.lastDays == null) return C('neutral', 'No builds yet', '—', '', 'None submitted', 0);
  const lk = s.lastInPeriod ? 'good' : s.lastDays <= 30 ? 'neutral' : 'warn';
  return C(lk, s.lastInPeriod ? 'Recent' : s.lastDays <= 30 ? 'None in the period' : 'Quiet', s.lastDays, s.lastDays === 1 ? 'day ago' : 'days ago', `${plural(s.submittedP, 'build')} ${range.lower} · last on ${fmtDay(s.lastBuild)}`, Math.min(100, (s.lastDays / 90) * 100));
}

const maxOf = (list, k) => Math.max(0, ...list.map((x) => (typeof k === 'function' ? k(x) : x[k]) || 0));

/* ======================= shared panels ======================= */
/* Every number in a panel is followed by the items behind it, each one openable
   (same rows for every role; only which numbers a role sees differs). */
const SEV_K = { critical: 'risk', major: 'warn', minor: 'neutral' };
const SEV_RANK = { critical: 0, major: 1, minor: 2 };
const cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : '');
const vName = (rel) => (rel ? `v${String(rel.version || '').replace(/^v/i, '')}` : null);
const bySeverity = (list) => list.slice().sort((a, b) => (SEV_RANK[a.severity] ?? 3) - (SEV_RANK[b.severity] ?? 3));
const oldestFirst = (list) => list.slice().sort((a, b) => new Date(statusSince(a)) - new Date(statusSince(b)));
/* opts.build(rel) names the build (with its project when the panel spans projects) */
function bugItem(b, nav, { build = vName, rel = b.rel } = {}) {
  return {
    key: b.id, label: b.title,
    // where it waits, in the shared words (a fixed bug is never called "open")
    note: [build(rel), BUG_STAGES.find((st) => st.key === bugStage(b))?.label, `reported ${ageText(ageDays(b.createdAt))} ago`].filter(Boolean).join(' · '),
    tag: cap(b.severity), tagK: SEV_K[b.severity] || 'neutral',
    onClick: () => nav.go(`/bugs/${b.id}`),
  };
}
function buildItem(x, nav, { name = vName, extra = null } = {}) {
  return {
    key: x.id, label: name(x),
    note: [extra, `${STATUSES[x.status]?.label || x.status} for ${ageText(ageDays(statusSince(x)))}`].filter(Boolean).join(' · '),
    tag: x.status !== 'sent_back' && x.status !== 'qa_done' && slaLevel(x.status, statusSince(x)) === 'over' ? 'Past the QA limit' : null, tagK: 'warn',
    onClick: () => nav.release(x.id),
  };
}

/* ---------- workload (stage 4): modules, deliveries, status ---------- */
const openPlan = (nav, projectId) => nav.go(`/projecthub/${projectId}/plan`);
function moduleItem(m, nav, opts = {}) {
  const hot = m.state.key === 'overdue' || m.state.key === 'week';
  const rk = m.risk && m.risk.key !== 'none' && m.risk.key !== 'ok' ? m.risk : null;
  // inside the project's own panel the project name is not repeated, and the tag
  // ("Late") says what "Overdue ·" would have said
  const line = rk || hot ? moduleStateLine(m.state).replace(/^Overdue · /, 'due ') : moduleStateLine(m.state);
  return {
    key: m.key, label: m.name,
    note: [opts.inProject ? null : m.project.name, m.platform || null, line, rk && rk.key !== 'late' ? rk.reason : null].filter(Boolean).join(' · '),
    tag: rk ? rk.label : hot ? m.state.label : null, tagK: rk ? rk.k : m.state.key === 'overdue' ? 'risk' : 'warn',
    onClick: () => openPlan(nav, m.projectId),
  };
}
function deliveryItem(d, nav) {
  if (d.kind === 'module') return moduleItem(d.module, nav);
  return { key: `esc-${d.projectId}`, label: `${d.project.name} escalation`, note: d.reason || 'Escalated delivery', tag: 'Escalated', tagK: 'risk', onClick: () => nav.project(d.projectId) };
}
/* the status is today's judgement; `fresh` = committed items that arrived in the period */
function statusCell(w, mx, fresh = null) {
  if (!w) return C('neutral', 'Counting', '…', '', '', 0);
  if (!w.status) return C('neutral', 'Not rated', '—', '', `${w.role === 'Team Lead' ? 'Team Leads' : 'Project Managers'} get no workload status`, 0);
  return C(w.status.k, w.status.label, w.count, fresh == null ? (w.count === 1 ? 'committed item' : 'committed items') : `committed · ${fresh} new`, w.status.reason, meter(w.count, mx));
}
function nextCell(w) {
  if (!w) return C('neutral', 'Counting', '…', '', '', 0);
  if (w.next) {
    const n = w.next.days;
    const what = w.next.items.map((d) => (d.kind === 'escalation' ? `Escalation, ${d.project.name}` : `${d.label}, ${d.project.name}`));
    return C(n <= 7 ? 'warn' : 'neutral', n === 0 ? 'Due today' : n <= 7 ? 'This week' : 'Upcoming', fmtModuleDate(w.next.iso), '', `${what.slice(0, 2).join(' · ')}${what.length > 2 ? ` +${what.length - 2}` : ''}`, n <= 7 ? 70 : 30);
  }
  const { overdue, nodate } = w.modules;
  if (overdue.length) return C('risk', 'Only overdue', overdue.length, overdue.length === 1 ? 'module' : 'modules', `${overdue[0].name}, ${overdue[0].project.name} · nothing dated ahead`, 100);
  if (nodate.length) return C('neutral', 'No date', nodate.length, nodate.length === 1 ? 'module' : 'modules', 'Their open modules have no delivery date', 0);
  return C('neutral', 'Nothing planned', '—', '', 'No open modules', 0);
}
/* the person panel's workload section: why the status, and the modules behind it */
function WorkloadSection({ w, nav }) {
  const { overdue, week, upcoming, nodate } = w.modules;
  return (
    <>
      <Facts items={[
        w.status ? ['Committed', `${plural(w.count, 'item')} · ${w.normal != null ? `team normal ${w.normal}` : `no team normal (fewer than 3 ${w.isQa ? 'QA' : 'developers'} in the team)`}`] : null,
        w.isQa ? ['To test', `${plural(w.toTest.length, 'build')} · ${plural(w.retests.length, 're-test')}`]
          : ['Counted', `${plural(overdue.length + week.length, 'module')} overdue or due this week · ${plural(w.bugs.length, 'bug')} to fix · ${w.sentBack.length} sent back`],
        ['Next delivery', w.next ? whenLine(w.next.iso) : overdue.length ? 'Nothing dated ahead' : 'None dated'],
        w.escalated.length ? ['Escalated projects', w.escalated.map((p) => `${p.name} (${escalationLine(p.escalation).replace(/^Escalated · /, '')})`).join(', ')] : null,
      ]} />
      {w.next && <Items title={`Next delivery · ${whenLine(w.next.iso)}`} rows={w.next.items.map((d) => deliveryItem(d, nav))} />}
      {!w.isQa && <Items title="Modules overdue or due this week" rows={[...overdue, ...week].map((m) => moduleItem(m, nav))} empty="None — nothing overdue or due in the next 7 days" />}
      {upcoming.length > 0 && <Items title="Later modules" rows={upcoming.map((m) => moduleItem(m, nav))} limit={4} />}
      {nodate.length > 0 && <Items title="Their modules with no delivery date" rows={nodate.map((m) => moduleItem(m, nav))} limit={4} />}
    </>
  );
}

/* ---- the project panel (audit stage 5) ----
   One status with one reason; what this person can act on; the answer to the
   cell that was clicked; at most 4 key numbers; the rest under "More details".
   opts: { focus: clicked column, canAct: the person manages the project,
           answer: { title, rows, line } a role's own list for its own columns,
           needs: role-specific actions, note, actions } */
const RISK_K = { danger: 'risk', warning: 'warn', success: 'good' };
function projectHeadline(s) {
  const p = s.project;
  const rk = s.risk && (s.risk.key === 'late' || s.risk.key === 'risk') ? s.risk : null;
  if (rk) return { k: rk.k, label: rk.label, reason: rk.reason };
  if (isEscalated(p)) return { k: 'risk', label: 'Escalated', reason: escalationLine(p.escalation).replace(/^Escalated · /, 'due ') };
  if (!s.health) return { k: 'neutral', label: 'Health not known yet', reason: '' };
  // health counts bugs not fixed yet (with the developer or waiting for a decision): say so
  const reason = (s.health.reason || '').replace(/(\d+) (critical|major)( and \d+ (?:critical|major))? bugs? open/g, (m) => m.replace(/ open$/, ' not fixed yet'));
  return { k: RISK_K[s.health.tone] || 'neutral', label: s.health.label, reason };
}
/* ---- data to tidy (audit stage 11): lists only, people decide; nothing is changed here ---- */
const NAME_NOISE = /\b(app|apps|application|website|web|site|mobile|pwa|hybrid|landing|page|admin|panel|the|new|v\d+)\b/g;
const nameKey = (n) => String(n || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(NAME_NOISE, ' ').replace(/\s+/g, ' ').trim();
/* pairs of project names that look like the same project */
function likelyDuplicates(projects) {
  const list = projects.map((p) => ({ p, k: nameKey(p.name) })).filter((x) => x.k.length >= 4);
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i]; const b = list[j];
      const ka = a.k.replace(/ /g, ''); const kb = b.k.replace(/ /g, '');
      if (ka === kb || (ka.length >= 5 && kb.startsWith(ka)) || (kb.length >= 5 && ka.startsWith(kb))) out.push([a.p, b.p]);
    }
  }
  return out;
}
/* a plan part (Mobile App, Web App…) the project isn't set to have */
const PLATFORM_PART = (platform) => (/mobile|android|ios|app$/i.test(platform) && !/web app/i.test(platform) ? 'mobile' : /web|admin|landing|dashboard|portal/i.test(platform) ? 'web' : null);
function partsMismatch(modules, projectsById) {
  const out = new Map();
  modules.forEach((m) => {
    const part = PLATFORM_PART(m.platform || '');
    const p = projectsById[m.projectId];
    if (!part || !p || p.type === 'cms') return;
    if (!projectParts(p).includes(part)) {
      const x = out.get(p.id) || { p, platforms: new Set() };
      x.platforms.add(m.platform);
      out.set(p.id, x);
    }
  });
  return [...out.values()];
}
function tidyPanel(title, sub, rows, note) {
  return { title, sub, body: <>{note && <Note>{note}</Note>}<Items title="" count={false} rows={rows} limit={12} empty="Nothing to tidy." /></> };
}

/* one line for a project row: the headline status and its reason */
function headLine(s) {
  const h = projectHeadline(s);
  return h.reason ? `${h.label} · ${h.reason}` : h.label;
}
function bugGroupsRows(list, nav) {
  const g = groupBugs(list);
  return BUG_STAGES.filter((st) => st.key !== 'done' && g[st.key].length).map((st) => ({ st, rows: g[st.key].map((b) => bugItem(b, nav)) }));
}
/* the period in a panel's answer: what arrived in it first, then the older work
   under its own heading (shown through answer.groups, like the bug stages) */
function outsideGroups(sp, toRow) {
  return [
    sp.newer.length ? { st: { key: 'newer', label: 'Newer than this period' }, rows: sp.newer.map(toRow) } : null,
    sp.older.length ? { st: { key: 'older', label: 'Older than this period' }, rows: sp.older.map(toRow) } : null,
  ].filter(Boolean);
}
function queueAnswer(list, dateOf, range, toRow) {
  const sp = splitQueue(list, dateOf, range);
  if (!sp.older.length && !sp.newer.length) return { rows: sp.inP.map(toRow) };
  // nothing arrived in the period: no empty "Arrived" section, the older list says so in its title
  if (!sp.inP.length && !sp.newer.length) return { groups: [{ st: { key: 'older', label: `None ${range.inThe}, all from before` }, rows: sp.older.map(toRow) }] };
  return { groups: [...(sp.inP.length ? [{ st: { key: 'in', label: `Arrived ${range.inThe}` }, rows: sp.inP.map(toRow) }] : []), ...outsideGroups(sp, toRow)] };
}
// total first, then how many fall in the period (same rule as the cells)
const periodLine = (q, verb, range) => (q.total ? `${q.total} ${verb}${q.older || q.newer ? ` (${q.n ? `${q.n} in this period` : 'none in this period'})` : ''}` : null);
function projectPanel(s, nav, extra = {}) {
  const p = s.project;
  const range = extra.range;
  const focus = extra.focus || null;
  const head = projectHeadline(s);
  const L = s.lists || { blocking: [], inQa: [], retests: [], decisions: [], sentBack: [] };
  const dl = s.deliv;
  const tester = (x) => (x.assignedQa ? `tester ${extra.nameOf?.(x.assignedQa) || '—'}` : 'no tester');
  const bugSplit = (list) => {
    const g = groupBugs(list);
    return BUG_STAGES.filter((st) => st.key !== 'done' && g[st.key].length).map((st) => `${g[st.key].length} ${st.short}`).join(' · ');
  };

  // what this person can act on here (only for those who manage the project, unless the role passes its own)
  const needs = extra.needs || (extra.canAct ? [
    s.decisions ? { text: `${plural(s.decisions, '"Not a bug" decision')} waiting for you`, label: 'Review', onClick: () => nav.go(`/bugs?project=${p.id}&status=pending_tl`) } : null,
    s.noTester ? { text: `${plural(s.noTester, 'build')} waiting with no tester`, label: 'Assign a tester', onClick: () => nav.go(`/releases?project=${p.id}&status=qa_pending`) } : null,
    dl?.overdue.length ? { k: 'risk', text: `${plural(dl.overdue.length, 'module')} past ${dl.overdue.length === 1 ? 'its' : 'their'} delivery date`, label: 'Set new dates', onClick: () => openPlan(nav, p.id) } : null,
    !dl?.overdue.length && dl?.nodate.length && dl.modules.length === dl.nodate.length ? { k: 'neutral', text: `No module has a delivery date (${dl.nodate.length} open)`, label: 'Add dates', onClick: () => openPlan(nav, p.id) } : null,
  ] : []);

  // the answer to the clicked cell
  let answer = null;
  if (extra.answer) answer = extra.answer;
  else if (focus === 'quality' || focus === 'blocking') {
    const sp = splitQueue(L.blocking, ARRIVED.bug, range);
    const groups = [...bugGroupsRows(sp.inP, nav), ...outsideGroups(sp, (b) => bugItem(b, nav))];
    answer = { title: `Critical and major bugs · ${s.blocking}`, line: s.blocking ? [periodLine(s.q.blocking, 'reported', range), bugSplit(L.blocking)].filter(Boolean).join(' · ') : 'None open', groups };
  } else if (focus === 'flow' || focus === 'inqa') {
    answer = { title: `Builds in QA · ${s.inQa}`, line: [periodLine(s.q.inQa, 'submitted', range), s.overLimit ? `${s.overLimit} past the QA limit` : null, s.noTester ? `${s.noTester} with no tester` : null, s.retests ? `${plural(s.retests, 'fixed bug')} waiting for a re-test` : null].filter(Boolean).join(' · ') || 'Moving within the limits',
      ...queueAnswer(oldestFirst(L.inQa), ARRIVED.build, range, (x) => buildItem(x, nav, { extra: tester(x) })) };
  } else if (focus === 'decisions') {
    answer = { title: `Decisions waiting · ${s.decisions}`, line: s.decisions ? [periodLine(s.q.decisions, 'proposed', range), 'A developer proposed closing these; you approve or send them back.'].filter(Boolean).join(' · ') : 'None waiting', ...queueAnswer(L.decisions, ARRIVED.decision, range, (b) => bugItem(b, nav)) };
  } else if (focus === 'progress') {
    const planLine = s.pct == null ? 'No plan tasks yet' : s.planKind === 'cms' ? `${N(s.cmsDone)} of ${N(s.cmsTotal)} CMS tasks done (${s.pct}%)` : `${N(s.done)} of ${N(s.tasks)} tasks done (${s.pct}%)`;
    const mods = dl ? [...dl.overdue, ...dl.week, ...dl.upcoming] : [];
    answer = { title: 'Progress', line: [planLine, s.doneP != null && s.planKind !== 'cms' ? `${plural(s.doneP, 'task')} done ${range.lower}` : null, `${plural(s.approvedPeriod, 'build')} approved ${range.lower}`, dl?.modules.length ? `${dl.modules.length} open modules: ${[dl.overdue.length && `${dl.overdue.length} overdue`, dl.week.length && `${dl.week.length} this week`, dl.upcoming.length && `${dl.upcoming.length} later`, dl.nodate.length && `${dl.nodate.length} no date`].filter(Boolean).join(', ')}` : null].filter(Boolean).join(' · '),
      rows: mods.map((m) => moduleItem(m, nav, { inProject: true })) };
  } else if (focus === 'last') {
    answer = { title: 'Last build', line: s.lastBuild ? `${fmtDay(s.lastBuild)} · ${plural(s.lastDays, 'day')} ago · ${plural(s.submittedP, 'build')} submitted ${range.lower}` : 'No build yet',
      rows: [...oldestFirst(L.inQa), ...L.sentBack].map((x) => buildItem(x, nav, { extra: x.status === 'sent_back' ? (x.submittedBy ? `sent back to ${x.submittedBy}` : 'sent back') : tester(x) })) };
  } else {
    // delivery / dates / milestones (and the default): one date answer
    const ms = s.overdue[0];
    const next = dl ? [...dl.overdue, ...dl.week, ...(dl.next && dl.next.days > 7 ? dl.next.modules : [])] : [];
    answer = { title: 'Delivery',
      line: [s.risk && s.risk.key !== 'none' && head.label !== s.risk.label ? `${s.risk.label}: ${s.risk.reason}` : null,
        dl?.modules.length ? [dl.overdue.length && `${dl.overdue.length} overdue`, dl.week.length && `${dl.week.length} due this week`, dl.upcoming.length && `${dl.upcoming.length} later`, dl.nodate.length && `${dl.nodate.length} with no date`].filter(Boolean).join(', ') : 'No open modules',
        dl?.next ? `next delivery ${whenLine(dl.next.iso)}` : null,
        ms ? `milestone ${ms.label} passed ${fmtDay(ms.date)}` : null].filter(Boolean).join(' · '),
      rows: next.map((m) => moduleItem(m, nav, { inProject: true })) };
  }

  const keys = [
    focus !== 'progress' && s.pct != null ? ['Plan done', `${s.pct}%`, s.planKind === 'cms' ? 'CMS tasks' : 'plan tasks'] : null,
    focus !== 'quality' && focus !== 'blocking' ? ['Bugs not fixed', groupBugs(L.blocking).dev.length + groupBugs(L.blocking).decision.length + groupBugs(L.blocking).clarify.length, 'critical and major, with the developer or waiting for a decision'] : null,
    focus !== 'flow' && focus !== 'inqa' ? ['In QA', s.inQa] : null,
    s.retests && focus !== 'flow' && focus !== 'retest' ? ['Re-tests waiting', s.retests] : null,
    focus !== 'last' && s.lastBuild ? ['Last build', `${s.lastDays}d ago`] : null,
  ];

  return {
    title: p.name,
    sub: <><St k={head.k}>{head.label}</St>{head.reason ? <> · {head.reason}</> : null}</>,
    body: (
      <>
        <NeedsAction items={needs} />
        {extra.note && <Note>{extra.note}</Note>}
        {answer && (
          <div className="hm-items">
            <p className="hm-sec-t">{answer.title}</p>
            {answer.line && <p className="hm-answer-line">{answer.line}</p>}
            {answer.groups
              ? answer.groups.map(({ st, rows }) => <Items key={st.key} title={st.label} rows={rows} limit={3} />)
              : answer.rows?.length ? <Items title="" count={false} rows={answer.rows} limit={3} empty="" /> : null}
          </div>
        )}
        <KeyNumbers items={keys} />
        <MoreDetails>
          <Facts items={[
            [range.label, [`${plural(s.submittedP, 'build')} submitted`, `${s.approvedPeriod} approved`, `${s.sentBackP} sent back`, `${plural(s.foundP, 'bug')} reported`, `${s.verifiedP} verified`, s.doneP != null ? `${plural(s.doneP, 'task')} done` : null].filter(Boolean).join(' · ')],
            isEscalated(p) ? ['Escalation', <>{escalationLine(p.escalation)}{p.escalation.reason ? <div className="hm-muted">{p.escalation.reason}</div> : null}</>] : null,
            ['Plan', s.pct == null ? 'No plan tasks' : s.planKind === 'cms' ? `${N(s.cmsDone)} of ${N(s.cmsTotal)} CMS tasks done` : `${N(s.done)} of ${N(s.tasks)} tasks done`],
            ['Critical and major bugs', s.blocking ? `${bugSplit(L.blocking)}${qTail(s.q.blocking) && ` · ${s.q.blocking.n} reported ${range.lower}${qTail(s.q.blocking)}`}` : 'None'],
            ['Builds in QA', s.inQa ? `${qShort(s.q.inQa)}${s.overLimit ? ` · ${s.overLimit} past the QA limit` : ''}${s.noTester ? ` · ${s.noTester} with no tester` : ''}` : 'None'],
            ['Re-tests waiting', s.retests ? qShort(s.q.retests) : 'None'],
            ['Decisions waiting', s.decisions ? qShort(s.q.decisions) : 'None'],
            ['Sent back', s.sentBack ? qShort(s.q.sentBack) : 'None'],
            ['Last build', s.lastBuild ? `${fmtDay(s.lastBuild)} · ${plural(s.lastDays, 'day')} ago` : 'None yet'],
            s.risk ? ['Completion risk', `${s.risk.label} · ${s.risk.reason}`] : null,
            dl ? ['Open modules', dl.modules.length ? `${dl.overdue.length} overdue · ${dl.week.length} this week · ${dl.upcoming.length} later · ${dl.nodate.length} no date` : 'None'] : null,
            s.overdue[0] ? ['Milestones passed', s.overdue.map((d) => `${d.label} ${fmtDay(d.date)}`).join(', ')] : null,
          ]} />
        </MoreDetails>
      </>
    ),
    actions: [
      ...(extra.actions || []),
      { label: 'Open project', onClick: () => nav.project(p.id) },
      { label: 'Open its bugs', onClick: () => nav.go(`/bugs?project=${p.id}`) },
    ].slice(0, 3),
  };
}

/* the person panel lists the actual tasks, bugs and builds behind each number;
   the column that was clicked comes first */
function personPanel(r, nav, range, ctx, focus) {
  const isQa = r.role === 'QA';
  const L = r.lists || {};
  const proj = (id) => ctx?.projectById[id]?.name || 'Project';
  const build = (x) => (x ? (ctx ? releaseLabel(ctx, x) : vName(x)) : null);
  const taskRows = (L.tasks || []).map((t) => ({
    key: t.id, label: t.title,
    note: [proj(t.projectId), t.kind === 'cms' ? 'CMS' : null, t.due ? `due ${fmtDay(t.due)}` : null].filter(Boolean).join(' · '),
    tag: t.statusLabel, tagK: t.state === 'blocked' ? 'risk' : 'good',
    onClick: () => (t.kind === 'wbs' ? nav.go(`/task/${t.id.slice(2)}`) : nav.project(t.projectId)),
  }));
  const bugRow = (b) => bugItem(b, nav, { build, rel: ctx?.releaseById[b.releaseId] });
  const bugs = bySeverity(L.bugs || []);
  const buildRow = (x, extra) => buildItem(x, nav, { name: build, extra });
  const tester = (x) => (x.assignedQa ? `tester ${ctx?.profileById[x.assignedQa]?.name || '—'}` : 'no tester');
  const sections = {
    work: <Items key="work" title="Tasks in progress" rows={taskRows} empty={r.tasks ? `${r.tasks} open tasks, none in progress` : 'No open tasks'} />,
    bugs: <QueueItems key="bugs" title="Bugs to fix" list={bugs} dateOf={ARRIVED.bug} toRow={bugRow} range={range} empty="No bugs waiting on them" limit={3} />,
    qa: isQa ? (
      <Fragment key="qa">
        <QueueItems title="Builds to test" list={L.toTest || []} dateOf={ARRIVED.toTest} toRow={(x) => buildRow(x, `by ${x.submittedBy || '—'}`)} range={range} empty="No builds to test" />
        <QueueItems title="Bugs to re-test" list={L.retests || []} dateOf={ARRIVED.bug} toRow={bugRow} range={range} empty="No re-tests waiting" />
      </Fragment>
    ) : null,
    back: <QueueItems key="back" title="Sent back to them" list={L.sentBack || []} dateOf={ARRIVED.sentBack} toRow={(x) => buildRow(x)} range={range} empty="Nothing sent back" />,
    inqa: <QueueItems key="inqa" title="Their builds in QA" list={L.inQa || []} dateOf={ARRIVED.build} toRow={(x) => buildRow(x, tester(x))} range={range} empty="No builds in QA" />,
    days: r.daily ? <DaysSections key="days" list={r.daily.list} ctx={ctx} nav={nav} /> : null,
    status: r.w ? <WorkloadSection key="status" w={r.w} nav={nav} /> : null,
  };
  const order = isQa ? ['status', 'qa', 'work', 'bugs', 'back', 'inqa', 'days'] : ['status', 'work', 'bugs', 'back', 'inqa', 'qa', 'days'];
  // the clicked column's answer first; everything else under "More details" (audit stage 5)
  const first = focus === 'next' || focus === 'load' || !focus || !sections[focus] ? 'status' : focus;
  const rest = order.filter((k) => k !== first && sections[k]);
  const w = r.w;
  const overdueMods = w?.modules.overdue || [];
  // what the Team Lead can do about this person
  const needs = [
    w?.status?.key === 'overloaded' ? { k: 'risk', text: `${plural(w.count, 'item')} waiting on them: move some to someone Available`, label: isQa ? 'See their queue' : 'See their bugs', onClick: () => nav.go(isQa ? `/releases?status=qa_pending` : `/bugs?developer=${r.id}`) } : null,
    overdueMods.length ? { k: 'risk', text: `${plural(overdueMods.length, 'module')} of theirs past the date`, label: 'Set new dates', onClick: () => openPlan(nav, overdueMods[0].projectId) } : null,
    w?.modules.nodate.length && !overdueMods.length ? { k: 'neutral', text: `${plural(w.modules.nodate.length, 'module')} of theirs with no date`, label: 'Add dates', onClick: () => openPlan(nav, w.modules.nodate[0].projectId) } : null,
    r.daily && !r.daily.sum.avg && r.role !== 'Team Lead' ? { k: 'warn', text: 'No time logged in the last working days' } : null,
  ];
  const keysRow = [
    w?.status ? ['Committed', w.count, 'items that count towards workload'] : null,
    !isQa ? ['Bugs to fix', r.bugsToFix] : ['To test', r.toTest],
    isQa ? ['Re-tests', r.retests] : ['Builds in QA', r.inQa],
    r.daily ? ['Hours a day', `${Math.round((r.daily.sum.avg || 0) * 10) / 10}h`, 'average of the last finished working days'] : null,
  ];
  return {
    title: r.name,
    sub: w?.status ? <><St k={w.status.k}>{w.status.label}</St> · {r.role} · {w.status.reason}</> : r.role,
    body: (
      <>
        <NeedsAction items={needs} />
        {sections[first]}
        <KeyNumbers items={keysRow} />
        <MoreDetails>
        {rest.map((k) => sections[k])}
        <div>
          <p className="hm-sec-t">{range.label}</p>
          <Facts items={[...(isQa ? [
            ['Builds tested', r.testedP],
            ['Bugs verified', r.verifiedP],
            ['Bugs reported', r.foundP],
          ] : [
            ['Builds submitted', r.submittedP],
            ['Builds approved', r.approvedP],
            ['Builds sent back', r.sentBackP],
            ['First-time pass', r.firstTimeP == null ? '—' : `${r.firstTimeP}%`],
            r.cycleDaysP != null ? ['Days to a QA decision', r.cycleDaysP] : null,
          ]),
          r.doneP != null && !isQa ? ['Plan tasks done', r.doneP] : null,
          r.hoursP ? ['Hours logged', `${hoursLine(r.hoursP)}${r.hoursP.overCap ? ' · a day over 12 h counts as 12 h' : ''}`] : null,
          ]} />
        </div>
        </MoreDetails>
      </>
    ),
    actions: [
      { label: 'Open profile', onClick: () => nav.person(r.id) },
      { label: isQa ? 'Open their re-tests' : 'Open their bugs', onClick: () => nav.go(isQa ? `/bugs?qa=${r.id}&status=fixed` : `/bugs?developer=${r.id}`) },
    ],
  };
}

function teamPanel(t, key, nav, { role, range }) {
  const teamActs = [{ label: 'Open Team page', onClick: () => nav.team(t.id) }];
  const projBars = (k, show) => t.ps.filter((s) => s[k]).sort((a, b) => b[k] - a[k]).map((s) => ({
    key: s.id, label: s.project.name, value: s[k], show: show ? show(s) : s[k], onClick: () => nav.project(s.id),
  }));
  // one frame for every team panel (audit stage 5): status line, what this person can act on,
  // the answer to the clicked column, key numbers, the rest under "More details"
  const wl0 = teamWorkload(t);
  const head = !t.lead ? { k: 'risk', text: 'No Team Lead' }
    : wl0.atRisk.length ? { k: 'risk', text: `${plural(wl0.atRisk.length, 'delivery', 'deliveries')} late or at risk` }
      : wl0.by.overloaded ? { k: 'warn', text: `${wl0.by.overloaded} overloaded` }
        : { k: 'good', text: 'No delivery at risk' };
  const base = { title: t.name, sub: <><St k={head.k}>{head.text}</St>{t.lead ? <> · Team Lead {t.lead.name}</> : null}</> };
  const needs = [
    !t.lead ? { k: 'risk', text: 'This team has no Team Lead', label: 'Assign one', onClick: () => nav.go(`/users?team=${t.id}`) } : null,
    wl0.atRisk[0] ? { k: 'risk', text: `${wl0.atRisk[0].project.name}: ${wl0.atRisk[0].risk.label.toLowerCase()}`, label: 'Open project', onClick: () => nav.project(wl0.atRisk[0].id) } : null,
    t.noTester ? { text: `${plural(t.noTester, 'build')} waiting with no tester`, label: 'Open Builds', onClick: () => nav.go('/releases?status=qa_pending') } : null,
    wl0.by.overloaded && t.lead ? { k: 'warn', text: `${wl0.by.overloaded} overloaded, ${wl0.by.available} available: ask ${t.lead.name} to rebalance`, label: 'Open Team page', onClick: () => nav.team(t.id) } : null,
  ];
  const keys = (skip) => [
    skip !== 'progress' && t.pct != null ? ['Plan done', `${t.pct}%`] : null,
    skip !== 'quality' ? ['Blocking bugs', t.blocking] : null,
    skip !== 'flow' ? ['In QA', t.inQa] : null,
    skip !== 'workload' ? ['Overloaded', wl0.by.overloaded] : null,
    skip !== 'workload' ? ['Available', wl0.by.available] : null,
  ].filter(Boolean);
  const frame = (focusKey, answer, more) => (
    <>
      <NeedsAction items={needs} />
      {answer}
      <KeyNumbers items={keys(focusKey)} />
      {more && <MoreDetails>{more}</MoreDetails>}
    </>
  );
  if (key === 'progress') {
    const rows = t.ps.filter((s) => s.pct != null).sort((a, b) => b.pct - a.pct).map((s) => ({
      key: s.id, label: s.project.name, note: s.planKind === 'cms' ? 'CMS' : `${N(s.done)}/${N(s.tasks)}`, value: s.pct, show: `${s.pct}%`, onClick: () => nav.project(s.id),
    }));
    return { ...base, body: frame('progress',
      <>
        <Facts items={[
          ['Plan', t.tasks ? `${N(t.done)} of ${N(t.tasks)} tasks done` : 'No plan tasks'],
          t.doneP != null ? [`Tasks done, ${range.lower}`, N(t.doneP)] : null,
          [`Builds approved, ${range.lower}`, t.approvedPeriod],
        ]} />
        <Bars title="Plan progress by project" rows={rows.slice(0, 5)} empty="No project in this team has a plan yet." />
      </>,
      <>
        <Facts items={[
          t.cmsTotal ? ['CMS tasks', `${N(t.cmsDone)} of ${N(t.cmsTotal)} done`] : null,
          [`Builds submitted, ${range.lower}`, t.submittedP],
        ]} />
        {rows.length > 5 && <Bars title="Every project" rows={rows} />}
      </>,
    ), actions: [...teamActs, { label: 'Open plans', onClick: () => nav.page('wbs') }] };
  }
  const withProject = (rel) => (rel ? `${t.ps.find((s) => s.id === rel.projectId)?.project.name || 'Project'} ${vName(rel)}` : null);
  const all = (k) => t.ps.flatMap((s) => s.lists?.[k] || []);
  const tester = (x) => (x.assignedQa ? `tester ${t.people.find((r) => r.id === x.assignedQa)?.name || 'outside the team'}` : 'no tester');
  if (key === 'quality') {
    const g = groupBugs(all('blocking'));
    return { ...base, body: frame('quality',
      <>
        <div className="hm-items">
          <p className="hm-sec-t">Critical and major bugs · {t.blocking}</p>
          <p className="hm-answer-line">{BUG_STAGES.filter((st) => st.key !== 'done' && g[st.key].length).map((st) => `${g[st.key].length} ${st.short}`).join(' · ') || 'None open'}</p>
        </div>
        <Bars title="By project" rows={projBars('blocking').slice(0, 5)} empty="No open critical or major bugs." />
        <Facts items={[[`Bugs reported, ${range.lower}`, t.foundP], [`Bugs verified, ${range.lower}`, t.verifiedP]]} />
      </>,
      t.blocking > 0 ? <QueueItems title="The bugs" list={bySeverity(all('blocking'))} dateOf={ARRIVED.bug} toRow={(b) => bugItem(b, nav, { build: withProject })} range={range} limit={5} /> : null,
    ),
      actions: [...teamActs, { label: 'Open the team\'s bugs', onClick: () => nav.go(`/bugs?team=${t.id}`) }] };
  }
  if (key === 'flow') {
    return { ...base, body: frame('flow',
      <>
        <Facts items={[
          ['Builds in QA', qShort(t.q.inQa)],
          ['Past the QA limit', qShort(t.q.overLimit)],
          ['Waiting for a tester', qShort(t.q.noTester)],
          ['Bugs QA must re-test', qShort(t.q.retests)],
          ['Decisions waiting', qShort(t.q.decisions)],
          ['Sent back, not resubmitted', qShort(t.q.sentBack)],
          [`Builds approved, ${range.lower}`, t.approvedPeriod],
        ]} />
        <Bars title="Builds in QA, by project" rows={projBars('inQa').slice(0, 5)} empty="No builds in QA." />
      </>,
      <>
        <Note>Each figure is what arrived {range.inThe}; “older” is earlier work still waiting. The Team Lead works these build by build{t.lead ? '' : ', and they are yours until the team has a Team Lead'}.</Note>
        {t.inQa > 0 && <QueueItems title="The builds in QA, oldest first" list={oldestFirst(all('inQa'))} dateOf={ARRIVED.build} toRow={(x) => buildItem(x, nav, { name: withProject, extra: tester(x) })} range={range} />}
        {t.sentBack > 0 && <QueueItems title="Sent back, not resubmitted" list={oldestFirst(all('sentBack'))} dateOf={ARRIVED.sentBack} toRow={(x) => buildItem(x, nav, { name: withProject, extra: x.submittedBy ? `by ${x.submittedBy}` : null })} range={range} />}
        {t.decisions > 0 && <QueueItems title="Decisions waiting" list={all('decisions')} dateOf={ARRIVED.decision} toRow={(b) => bugItem(b, nav, { build: withProject })} range={range} />}
      </>,
    ), actions: [...teamActs, t.lead ? { label: 'Open Builds', onClick: () => nav.page('releases') } : { label: 'Assign a Team Lead', onClick: () => nav.go(`/users?team=${t.id}`) }] };
  }
  if (key === 'workload') {
    const wl = teamWorkload(t);
    const rank = (r) => WORKLOAD_ORDER.indexOf(r.w.status.key);
    const names = (k) => wl.rated.filter((r) => r.w.status.key === k).map((r) => r.name).join(', ') || 'None';
    return { ...base, body: frame('workload',
      <>
        <Items
          title="People, by workload"
          rows={wl.rated.slice().sort((a, b) => rank(a) - rank(b) || b.w.count - a.w.count).map((r) => ({
            key: r.id, label: r.name, note: `${r.role} · ${r.w.status.reason}`, tag: r.w.status.label, tagK: r.w.status.k, onClick: () => nav.person(r.id),
          }))}
          limit={5}
          empty="No developers or QA on this team."
        />
        {wl.atRisk.length > 0 && (
          <Items title="Deliveries late or at risk" rows={wl.atRisk.map((x) => ({ key: `r-${x.id}`, label: x.project.name, note: x.risk.reason, tag: x.risk.label, tagK: x.risk.k, onClick: () => nav.project(x.id) }))} limit={3} />
        )}
      </>,
      <>
        <Facts items={[
          ['Overloaded', names('overloaded')],
          ['Busy', names('busy')],
          ['Light', names('light')],
          ['Available', names('available')],
          ['Escalated projects', wl.escalated.length ? wl.escalated.map((s) => s.project.name).join(', ') : 'None'],
          ['Late or at risk', wl.atRisk.length ? wl.atRisk.map((x) => x.project.name).join(', ') : 'None'],
          ['Due this week', wl.thisWeek ? `${plural(wl.weekModules.length, 'module')}${wl.escWeek.length ? ` · ${plural(wl.escWeek.length, 'escalation')}` : ''}` : 'Nothing'],
          [`Committed items new, ${range.lower}`, wl.newP],
        ]} />
        {wl.escalated.length > 0 && (
          <Items title="Escalated projects" rows={wl.escalated.map((s) => ({ key: s.id, label: s.project.name, note: [escalationLine(s.project.escalation), s.project.escalation.reason].filter(Boolean).join(' · '), tag: 'Escalated', tagK: 'risk', onClick: () => nav.project(s.id) }))} />
        )}
        {wl.weekModules.length > 0 && <Items title="Modules due this week" rows={wl.weekModules.map((m) => moduleItem(m, nav))} />}
        {t.people.some((r) => r.hoursP) && (
          <Bars
            title={`Hours logged a working day · ${range.lower}`}
            rows={t.people.filter((r) => r.hoursP).sort((a, b) => b.hoursP.avg - a.hoursP.avg).map((r) => ({
              key: `hp-${r.id}`, label: r.name, note: hoursLine(r.hoursP), value: Math.min(r.hoursP.avg, 12),
              show: `${Math.round(r.hoursP.avg * 10) / 10}h${r.hoursP.overCap ? ' !' : ''}`, onClick: () => nav.person(r.id),
            }))}
          />
        )}
        {t.people.some((r) => r.daily) && (
          <Bars
            title="Hours logged a day · last working days"
            rows={t.people.filter((r) => r.daily).sort((a, b) => b.daily.sum.avg - a.daily.sum.avg).map((r) => ({
              key: `h-${r.id}`, label: r.name, note: daysLine(r.daily.list), value: Math.min(r.daily.sum.avg, 12),
              show: `${Math.round(r.daily.sum.avg * 10) / 10}h${r.daily.sum.overCap ? ' !' : ''}`, onClick: () => nav.person(r.id),
            }))}
          />
        )}
        <Note>Committed work is modules overdue or due this week, bugs to fix and builds sent back (QA: builds to test and re-tests), on active projects. Each status says why. Hours are the average of the last finished working days (today shows in the line); a day over 12 h is marked ! and counts as 12 h. Hours are a signal, not the status.</Note>
      </>,
    ), actions: [...teamActs, { label: 'Move people between teams', onClick: () => nav.go(`/users?team=${t.id}`) }] };
  }
  if (key === 'dates') {
    const rows = t.overdue.map((d, i) => ({ key: `${d.project.id}-${i}`, label: d.project.name, note: `${d.label} · ${fmtDay(d.date)}${d.inPeriod ? '' : ', before this period'} · ${d.pct}% done`, value: d.days, show: `${d.days}d`, onClick: () => nav.project(d.project.id) }));
    const soon = t.dueSoon.map((d, i) => ({ key: `s-${d.project.id}-${i}`, label: d.project.name, note: `${d.label} · ${d.pct}% done`, value: 7 - d.days, show: `${d.days}d left`, onClick: () => nav.project(d.project.id) }));
    return { ...base, body: frame('dates',
      <>
        <Bars title={`Dates passed with the work unfinished · ${t.overdue.filter((d) => d.inPeriod).length} ${range.lower}`} rows={rows} empty="No dates passed." />
        <Bars title="Due in the next 7 days" rows={soon} empty="Nothing due in the next 7 days." />
      </>,
      null,
    ), actions: teamActs };
  }
  // setup
  return { ...base, body: (
    <Facts items={[
      ['Team Lead', t.lead ? t.lead.name : <St k="risk">Not set</St>],
      ['QA testers', t.qa.length ? t.qa.map((r) => r.name).join(', ') : 'None'],
      ['People', t.people.length],
      ['Projects', t.projects.length],
    ]} />
  ), actions: [{ label: role === 'Admin' ? 'Open Teams' : 'Open People', onClick: () => nav.page(role === 'Admin' ? 'teams' : 'users') }, { label: 'Open People', onClick: () => nav.go(`/users?team=${t.id}`) }].slice(0, role === 'Admin' ? 2 : 1) };
}

/* a team row, expanded: its projects or its people, top 5 */
function TeamExpand({ t, nav }) {
  const [mode, setMode] = useState('projects');
  const projs = t.ps.filter((s) => s.open > 0 || s.overdue.length).sort((a, b) => b.blocking - a.blocking || b.inQa - a.inQa).slice(0, 5);
  const people = t.people.slice(0, 5);
  return (
    <>
      <div className="hm-sub-h">
        <span className="hm-seg2">
          <button type="button" aria-pressed={mode === 'projects'} onClick={() => setMode('projects')}>Projects</button>
          <button type="button" aria-pressed={mode === 'people'} onClick={() => setMode('people')}>People</button>
        </span>
        <span>{mode === 'projects' ? `${projs.length} of ${t.projects.length} projects, most blocking bugs first` : `${people.length} of ${t.people.length} people, most waiting items first · team normal ${t.normal}`}</span>
        <button type="button" className="hm-lk" style={{ marginLeft: 'auto' }} onClick={() => nav.team(t.id)}>Open Team page →</button>
      </div>
      <table>
        <tbody>
          {mode === 'projects' ? (
            projs.length ? projs.map((s) => (
              <tr key={s.id}>
                <td><button type="button" className="hm-lk" onClick={() => nav.project(s.id)}>{s.project.name}</button></td>
                <td>{s.pct == null ? 'No plan' : `${s.pct}% of plan`}</td>
                <td>{qShort(s.q.blocking)} blocking</td>
                <td>{s.inQa ? `${qShort(s.q.inQa)} in QA` : 'Nothing in QA'}</td>
                <td>{s.decisions ? `${qShort(s.q.decisions)} ${s.q.decisions.n === 1 ? 'decision' : 'decisions'}` : 'No decisions'}</td>
                <td>{s.overdue.length ? <St k="risk">Date passed</St> : s.lastBuild ? `Last build ${fmtDay(s.lastBuild)}` : 'No builds yet'}</td>
              </tr>
            )) : <tr><td colSpan={6}>No open work on this team's projects.</td></tr>
          ) : (
            people.length ? people.map((r) => (
              <tr key={r.id}>
                <td><button type="button" className="hm-lk" onClick={() => nav.person(r.id)}>{r.name}</button> <span className="hm-muted">{r.role}</span></td>
                <td>{r.w ? `${r.w.count} committed` : `${r.load} waiting`}</td>
                <td>{qShort(r.q.bugs)} bugs to fix</td>
                <td>{r.role === 'QA' ? `${qShort(r.q.toTest)} to test · ${qShort(r.q.retests)} re-tests` : `${r.tasksActive} tasks active`}</td>
                <td>{r.sentBack ? `${qShort(r.q.sentBack)} sent back` : ''}</td>
                <td>{r.w?.status ? <St k={r.w.status.k}>{r.w.status.label}</St> : ''}</td>
              </tr>
            )) : <tr><td colSpan={6}>Nobody is on this team yet.</td></tr>
          )}
        </tbody>
      </table>
    </>
  );
}

/* ======================= Manager · Admin · Project Manager ======================= */
export function ExecHome({ user, teams, profiles, projects, canSubmit, onSubmit, nav }) {
  const role = user.role;
  const { range, control: periodCtl } = usePeriod();
  const [teamSel, setTeamSel] = useState('all');
  const [cell, setCell] = useState(null); // { row, col, panel }
  useEffect(() => { setCell(null); }, [range.key]); // an open panel was counted for the old period
  const isPm = role === 'Project Manager';
  const d = useHomeData({ scopeProjectIds: null, projects, profiles, range });
  const { ctx, loading, pass } = d;
  const staff = useMemo(() => profiles.filter((p) => STAFF.includes(p.role)), [profiles]);
  const daily = useDailyWork(isPm ? [] : staff.map((p) => p.id));
  const hours = usePeriodHours(isPm ? [] : staff.map((p) => p.id), range);
  const peopleStats0 = useMemo(() => personStats(ctx, staff, { range, doneRows: d.done, hours: hours.data }), [ctx, staff, range, d.done, hours.data]);
  const peopleStats = useMemo(() => {
    const rows = peopleStats0.map((r) => ({ ...r, daily: dailyFor(r.id, daily, ctx) }));
    const wl = workloadFor(rows, { ctx, modules: d.modules, now: ctx.now });
    return rows.map((r) => ({ ...r, w: wl.get(r.id), wNew: committedNew(wl.get(r.id), range) }));
  }, [peopleStats0, daily.data, daily.days, ctx, d.modules, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const projStats = useRisk(d, peopleStats); // with completion risk
  const allTeams = useMemo(() => teamStats(ctx, { teams, profiles, projStats, peopleStats }), [ctx, teams, profiles, projStats, peopleStats]);
  const shown = teamSel === 'all' ? allTeams : allTeams.filter((t) => t.id === teamSel);
  const teamOf = (pid) => allTeams.find((t) => t.projects.some((p) => p.id === pid));

  const all = Object.values(projStats).filter((s) => s.project);
  const tally = { at_risk: 0, attention: 0, on_track: 0, idle: 0 };
  all.forEach((s) => { if (s.health) tally[s.health.key] += 1; });
  const active = all.length - tally.idle;
  const open = (row, col, panel) => setCell({ row: row.id, col: col.key, panel });

  const controls = <>{teams.length > 1 && <TeamSelect teams={teams} value={teamSel} onChange={setTeamSel} />}<PeriodSeg {...periodCtl} /></>;
  const actions = canSubmit && role !== 'Manager' ? (
    <button type="button" style={{ ...ghostButton, display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 32 }} onClick={onSubmit}><IconUpload size={15} /> Submit a build</button>
  ) : null;

  let summary; let matrix; let strip;
  if (!isPm) {
    const cols = [
      { key: 'progress', label: 'Progress', hint: 'Plan done · tasks done and builds approved in the period' },
      { key: 'quality', label: 'Quality', hint: 'Open critical and major bugs · how many came in the period' },
      { key: 'flow', label: 'Flow', hint: 'Builds in QA now · how many came in the period' },
      { key: 'workload', label: 'Workload', hint: 'People now · committed items new in the period' },
      role === 'Admin'
        ? { key: 'setup', label: 'Setup', hint: 'Team Lead · QA testers (no period)' }
        : { key: 'dates', label: 'Delivery', hint: 'Late or at risk, due this week, then milestones' },
    ];
    const mx = { blocking: maxOf(allTeams, 'blocking'), inQa: maxOf(allTeams, 'inQa'), busiest: maxOf(allTeams, (t) => t.busiest?.load), overdue: maxOf(allTeams, (t) => t.overdue[0]?.days) };
    const rows = shown.map((t) => ({
      id: t.id,
      label: t.name,
      onOpen: () => nav.team(t.id),
      openTitle: 'Open the Team page',
      lead: t.lead ? `Lead ${t.lead.name}` : <St k="risk">No Team Lead</St>,
      meta: `${plural(t.people.length, 'person', 'people')} · ${plural(t.projects.length, 'project')}`,
      cells: cols.map((c) => teamCell(t, c.key, mx, range)),
      expand: () => <TeamExpand t={t} nav={nav} />,
      ref: t,
    }));
    matrix = (
      <Matrix
        head="Team"
        cols={cols}
        rows={rows}
        loading={loading}
        active={cell && [cell.row, cell.col]}
        onCell={(row, col) => open(row, col, teamPanel(row.ref, col.key, nav, { role, range }))}
        foot={`Status words compare the teams with each other. Meters share one scale per column. Open a cell for the detail, or ▸ for the team's projects and people.${periodFoot(range)}`}
        empty={{ title: 'No teams yet.', text: 'Teams appear here once they have people and projects.' }}
      />
    );
    // strip
    const noLead = allTeams.filter((t) => !t.lead);
    const oldestOver = (t) => {
      const list = ctx.activeReleases.filter((r) => t.projects.some((p) => p.id === r.projectId) && IN_QA.includes(r.status) && r.status !== 'qa_done' && slaLevel(r.status, statusSince(r)) === 'over');
      return list.length ? Math.max(...list.map((r) => Math.floor((ctx.now - new Date(statusSince(r)).getTime()) / DAY))) : 0;
    };
    const support = peopleStats
      .filter((r) => r.w?.status?.key === 'overloaded')
      .sort((a, b) => b.w.count - a.w.count)
      .map((r) => ({ label: r.name, detail: `${allTeams.find((t) => t.id === r.teamId)?.name || 'no team'} · ${r.w.status.reason}`, onClick: () => nav.person(r.id) }));
    // Manager questions 6 and 19: whole-company plan completion, done vs ongoing by project status
    const planTasks = all.reduce((n, x) => n + (x.tasks || 0), 0);
    const orgPct = planTasks ? Math.round((all.reduce((n, x) => n + (x.done || 0), 0) / planTasks) * 100) : null;
    const orgDone = all.filter((x) => x.project.status === 'done').length;
    const orgOngoing = all.filter((x) => isActiveProject(x.project) || x.project.status === 'on_hold').length;
    const escalatedProjects = all.filter((s) => isEscalated(s.project))
      .sort((a, b) => (a.project.escalation.due || '').localeCompare(b.project.escalation.due || ''))
      .map((s) => ({ label: `${s.project.name} escalated`, detail: [escalationLine(s.project.escalation).replace(/^Escalated · /, ''), s.risk && s.risk.key !== 'ok' ? s.risk.label.toLowerCase() : null].filter(Boolean).join(' · '), onClick: () => nav.project(s.id) }));
    const devsWell = peopleStats.filter((r) => r.role === 'Developer' && r.approvedP >= 2).sort((a, b) => b.approvedP - a.approvedP || (b.firstTimeP || 0) - (a.firstTimeP || 0));
    const qaWell = peopleStats.filter((r) => r.role === 'QA' && (r.testedP || r.verifiedP)).sort((a, b) => (b.verifiedP + b.testedP * 5) - (a.verifiedP + a.testedP * 5));
    const well = [
      ...devsWell.slice(0, 2).map((r) => ({ label: r.name, detail: `${plural(r.approvedP, 'build')} approved${r.firstTimeP != null ? `, ${r.firstTimeP}% first time` : ''}`, onClick: () => nav.person(r.id) })),
      ...qaWell.slice(0, 2).map((r) => ({ label: r.name, detail: `${plural(r.testedP, 'build')} tested, ${plural(r.verifiedP, 'bug')} verified`, onClick: () => nav.person(r.id) })),
    ];
    if (role === 'Admin') {
      const loose = peopleWithoutTeam(profiles);
      const orphanProjects = projects.filter((p) => !p.teamId && !p.cmsTeamId);
      const noQa = allTeams.filter((t) => t.lead && !t.qa.length && (t.inQa || t.ps.some((s) => s.lastBuild)));
      // delivery dates (workload plan §6): open modules with no date, or dates that can't be read
      const undated = all.filter((x) => x.deliv?.modules.length && !x.deliv.modules.some((m) => m.state.date.iso));
      const unreadable = all.flatMap((x) => (x.deliv?.modules || []).filter((m) => m.state.date.unreadable));
      const waiting = profiles.filter((p) => p.pendingApproval);
      // data to tidy (audit stage 11): each opens a list; the app changes nothing by itself
      const openTidy = (key, panel) => setCell({ row: 'tidy', col: key, panel });
      const allProjects = all.map((x) => x.project);
      const noStatus = all.filter((x) => !x.project.status).sort((a, b) => (b.lastDays ?? 0) - (a.lastDays ?? 0));
      const quietNoStatus = noStatus.filter((x) => x.health?.key === 'idle');
      const dups = likelyDuplicates(allProjects);
      const mismatch = partsMismatch(d.modules, ctx.projectById);
      const oddNames = profiles.filter((p) => p.name && (p.name.includes('@') || p.name === p.name.toLowerCase()));
      const tidy = [
        noStatus.length ? { label: `${plural(noStatus.length, 'project')} with no status`, detail: `${quietNoStatus.length} of them quiet: set Done, On hold or Cancelled`, onClick: () => openTidy('status', tidyPanel('Projects with no status', `${noStatus.length} count as active; quiet ones first`,
          noStatus.map((x) => ({ key: x.id, label: x.project.name, note: [x.health?.label, x.lastBuild ? `last build ${x.lastDays} days ago` : 'no build yet'].filter(Boolean).join(' · '), tag: x.health?.key === 'idle' ? 'Quiet' : null, tagK: 'neutral', onClick: () => nav.project(x.id) })),
          'Open a project and use Set status. Done and Cancelled projects drop out of workload, risk and Home.')) } : null,
        dups.length ? { label: `${plural(dups.length, 'pair')} of projects that may be the same`, detail: dups.slice(0, 2).map(([a, b]) => `${a.name} / ${b.name}`).join(' · '), onClick: () => openTidy('dups', tidyPanel('Projects that may be the same', 'Names that match once words like App, Web or PWA are set aside',
          dups.map(([a, b]) => ({ key: `${a.id}-${b.id}`, label: `${a.name}  ·  ${b.name}`, note: 'Open one; Settings → merge moves the other\'s builds, bugs and plan into it', onClick: () => nav.project(a.id) })),
          'Some pairs are really separate projects (an app and its website). Merge only the real duplicates.')) } : null,
        mismatch.length ? { label: `${plural(mismatch.length, 'project')} planning a part they aren’t set to`, detail: mismatch.slice(0, 2).map((x) => `${x.p.name}: ${[...x.platforms].join(', ')}`).join(' · '), onClick: () => openTidy('parts', tidyPanel('Plan parts the project isn’t set to', 'Their plan has open work for a part missing from the project’s Parts',
          mismatch.map((x) => ({ key: x.p.id, label: x.p.name, note: `set to ${projectParts(x.p).join(' & ') || '—'} · plan has ${[...x.platforms].join(', ')}`, onClick: () => nav.go(`/projecthub/${x.p.id}/settings`) })),
          'Tick the missing part in the project’s Settings, or move the work. Health and builds follow the parts.')) } : null,
        oddNames.length ? { label: `${plural(oddNames.length, 'person', 'people')} with an unfinished name`, detail: oddNames.slice(0, 3).map((p) => p.name).join(', '), onClick: () => openTidy('names', tidyPanel('Names to finish', 'All lower case, or an email address',
          oddNames.map((p) => ({ key: p.id, label: p.name, note: p.email, onClick: () => nav.go(`/users`) })), 'Open People, pick the person and use Edit details.')) } : null,
      ].filter(Boolean);
      const gaps = [
        // new sign-ups waiting for an Admin (audit stage 10)
        waiting.length ? { label: `${plural(waiting.length, 'account')} waiting for approval`, detail: waiting.slice(0, 3).map((p) => p.name).join(', '), onClick: () => nav.page('users') } : null,
        ...noLead.map((t) => ({ label: `${t.name} has no Team Lead`, detail: 'set one on People', onClick: () => nav.go(`/users?team=${t.id}`) })),
        ...noQa.map((t) => ({ label: `${t.name} has no QA tester`, detail: 'its builds have no one to test them', onClick: () => nav.go(`/users?team=${t.id}`) })),
        loose.length ? { label: `${plural(loose.length, 'person', 'people')} in no team`, detail: loose.slice(0, 2).map((p) => p.name).join(', '), onClick: () => nav.page('users') } : null,
        orphanProjects.length ? { label: `${plural(orphanProjects.length, 'project')} with no team`, detail: orphanProjects.slice(0, 2).map((p) => p.name).join(', '), onClick: () => nav.page('projecthub') } : null,
        undated.length ? { label: `${plural(undated.length, 'active project')} with no module dates`, detail: `${undated.slice(0, 2).map((x) => x.project.name).join(', ')} · their leads set them with Edit module`, onClick: () => nav.project(undated[0].id) } : null,
        unreadable.length ? { label: `${plural(unreadable.length, 'module date')} that can’t be read`, detail: unreadable.slice(0, 2).map((m) => `${m.project.name}: “${m.state.date.unreadable}”`).join(', '), onClick: () => nav.go(`/projecthub/${unreadable[0].projectId}/plan`) } : null,
      ].filter(Boolean);
      const overAll = sumQ(allTeams.map((t) => t.q.overLimit));
      const noTester = sumQ(allTeams.map((t) => t.q.noTester));
      const verifiedP = ctx.bugs.filter((b) => b.verifiedAt && inPeriod(range, b.verifiedAt)).length;
      summary = (
        <>
          {range.label} · <b>{N(staff.length)}</b> people in {plural(teams.length, 'team')} · {gaps.length ? <St k="risk">{plural(gaps.length, 'setup gap')}</St> : <St k="good">Setup complete</St>}
          {' · '}<b>{active}</b> active projects, {tally.on_track} on track · first-time pass <b>{passText(pass)}</b>, target 75%
        </>
      );
      strip = (
        <Strip loading={loading} groups={[
          { k: gaps.length ? 'risk' : 'good', title: 'Setup gaps', items: gaps, empty: 'Every team has a lead and a tester.' },
          { k: tidy.length ? 'warn' : 'good', title: 'Data to tidy', count: tidy.length, items: tidy, empty: 'Nothing to tidy.' },
          { k: 'warn', title: 'Company signals', items: [
            overAll.total ? { label: `${plural(qTotal(overAll), 'build')} past the QA limit`, detail: withOutside(overAll, 'across all teams'), onClick: () => nav.go('/releases?status=qa_pending') } : null,
            noTester.total ? { label: `${plural(qTotal(noTester), 'build')} waiting with no tester`, detail: withOutside(noTester, 'the Team Leads assign them'), onClick: () => nav.go('/releases?status=qa_pending') } : null,
            tally.at_risk ? { label: `${plural(tally.at_risk, 'project')} at risk`, detail: 'open Projects for the reasons', onClick: () => nav.page('projecthub') } : null,
          ].filter(Boolean), empty: 'Nothing unusual across the teams.' },
          { k: 'good', title: `Company, ${range.lower}`, items: [
            { label: `${plural(pass.approved, 'build')} approved`, detail: pass.decided ? `${pass.passRate}% first time of ${pass.decided} decided` : 'none decided yet' },
            { label: `${plural(verifiedP, 'bug')} verified`, detail: 'fixes QA confirmed' },
            { label: `${tally.on_track} of ${active}`, detail: 'active projects on track', onClick: () => nav.page('projecthub') },
          ] },
        ]} />
      );
    } else {
      const longWait = allTeams.filter((t) => t.overLimit && oldestOver(t) > 7);
      // Manager questions 16 and 18: average delivery time, team with the most reopened bugs
      const teamOfProject = new Map(allTeams.flatMap((t) => t.ps.map((x) => [x.id, t])));
      const reopenByTeam = allTeams.map((t) => ({ t, st: bugEventStats(d.events, (e) => teamOfProject.get(e.projectId) === t) })).sort((a, b) => b.st.reopened - a.st.reopened);
      const doneInP = all.filter((x) => x.project.status === 'done' && x.project.statusChangedAt && inPeriod(range, x.project.statusChangedAt) && x.project.createdAt);
      const delivDays = doneInP.map((x) => (new Date(x.project.statusChangedAt) - new Date(x.project.createdAt)) / 86_400_000).sort((a, b) => a - b);
      const orgEv = bugEventStats(d.events);
      const mgrQuality = [
        reopenByTeam[0]?.st.reopened ? { label: `${plural(orgEv.reopened, 'bug')} reopened`, detail: `most in ${reopenByTeam[0].t.name} (${reopenByTeam[0].st.reopened})`, onClick: () => nav.team(reopenByTeam[0].t.id) } : { label: 'No bug reopened' },
        { label: 'Bug fix time', detail: fixLine(orgEv) },
        { label: delivDays.length ? `${Math.round(delivDays[Math.floor(delivDays.length / 2)])} days to deliver a project` : 'Delivery time: no project marked done', detail: delivDays.length ? `median of ${plural(delivDays.length, 'project')} marked done, from creation` : 'set projects to Done when delivered to measure this' },
      ];
      const esc = [
        ...escalatedProjects,
        ...noLead.map((t) => ({ label: `${t.name} has no Team Lead`, detail: t.decisions ? `${plural(t.decisions, 'bug decision')} wait for one` : 'assign one on People', onClick: () => nav.go(`/users?team=${t.id}`) })),
        ...longWait.map((t) => ({ label: `${t.name}: ${plural(t.overLimit, 'build')} past the QA limit`, detail: `oldest ${oldestOver(t)} days`, onClick: () => nav.team(t.id) })),
      ];
      summary = (
        <>
          {range.label} · <b>{active}</b> active projects ({orgDone} done, {orgOngoing} ongoing by status) · plan {orgPct == null ? '—' : `${orgPct}% done`} · {tally.at_risk ? <St k="risk">{tally.at_risk} at risk</St> : '0 at risk'}
          {' · '}{escalatedProjects.length ? <St k="risk">{plural(escalatedProjects.length, 'escalated project')}</St> : 'no escalated projects'}
          {esc.length > escalatedProjects.length ? <> · {plural(esc.length - escalatedProjects.length, 'team problem')}</> : null}
          {' · '}first-time pass <St k={passTone(pass)}>{passText(pass)}</St>, target 75%
        </>
      );
      strip = (
        <Strip loading={loading} groups={[
          { k: esc.length ? 'risk' : 'good', title: 'Needs you', items: esc, empty: 'Nothing is waiting on you.' },
          { k: support.length ? 'risk' : 'good', title: 'Overloaded', count: support.length, items: support, empty: 'Nobody is overloaded.' },
          { k: 'good', title: `Doing well, ${range.lower}`, items: well, empty: `No builds approved or tested ${range.inThe}.` },
          { k: 'neutral', title: `Quality and delivery, ${range.lower}`, items: mgrQuality },
        ]} />
      );
    }
  } else {
    /* Project Manager: active projects, grouped by team */
    const cols = [
      { key: 'progress', label: 'Progress', hint: 'Plan tasks done · done in the period' },
      { key: 'delivery', label: 'Delivery', hint: 'Looks ahead: completion risk · escalation, target or module date' },
      { key: 'quality', label: 'Quality', hint: 'Open critical and major bugs · how many came in the period' },
      { key: 'flow', label: 'Flow', hint: 'Builds in QA now · how many came in the period' },
      { key: 'last', label: 'Last build', hint: 'Builds in the period · days since the last' },
    ];
    const withWork = all.filter((s) => s.open > 0 || s.overdue.length || s.dueSoon.length || s.cmsOverdue || isEscalated(s.project));
    const mx = { blocking: maxOf(withWork, 'blocking'), inQa: maxOf(withWork, 'inQa'), overdue: maxOf(withWork, (s) => s.overdue[0]?.days) };
    const rank = (s) => (s.overdue.length ? 1e6 + (s.overdue[0].days || 0) : 0) + (s.dueSoon.length ? 1e5 : 0) + s.blocking * 10 + s.inQa;
    const groupsAll = [
      ...allTeams.map((t) => ({ t, list: withWork.filter((s) => projectInTeam(s.project, t.id)) })),
      { t: { id: NO_TEAM, name: 'No team', pct: null }, list: withWork.filter((s) => !s.project.teamId && !s.project.cmsTeamId) },
    ].filter((g) => g.list.length && (teamSel === 'all' || g.t.id === teamSel));
    const groups = groupsAll.map(({ t, list }) => {
      const late = list.filter((s) => s.overdue.length).length;
      return {
        id: t.id,
        name: t.name,
        head: (
          <>
            <b>{t.name}</b><span>{plural(list.length, 'project')} with open work</span>
            {t.pct != null && <span>{t.pct}% of plan</span>}<span>{qShort(sumQ(list.map((s) => s.q.blocking)))} blocking</span><span>{qShort(sumQ(list.map((s) => s.q.inQa)))} in QA</span>
            {late > 0 && <St k="risk">{late} date{late === 1 ? '' : 's'} passed</St>}
          </>
        ),
        rows: list.sort((a, b) => isEscalated(b.project) - isEscalated(a.project) || (a.risk?.rank ?? 9) - (b.risk?.rank ?? 9) || rank(b) - rank(a)).map((s) => ({
          id: s.id, label: s.project.name, onOpen: () => nav.project(s.id), openTitle: 'Open the project',
          // one headline per row, the same the side panel opens with (audit stage 8)
          meta: headLine(s), ref: s,
          cells: cols.map((c) => projectCell(s, c.key, mx, range)),
        })),
      };
    });
    matrix = (
      <Matrix
        head="Project"
        cols={cols}
        groups={groups}
        compact
        loading={loading}
        active={cell && [cell.row, cell.col]}
        onCell={(row, col) => open(row, col, projectPanel(row.ref, nav, { range, focus: col.key, canAct: role !== 'Manager', nameOf: (id) => ctx.profileById[id]?.name, note: teamOf(row.id)?.lead ? null : 'This project\'s team has no Team Lead.' }))}
        foot={`Shows projects with plan tasks left, open blocking bugs, builds in QA, decisions waiting or a date passed or due. Quiet, finished projects are on the Projects page.${periodFoot(range)}`}
        empty={{ title: 'No projects with open work.', text: 'Projects appear here once they have a plan, a build or open bugs.' }}
      />
    );
    const passed = withWork.flatMap((s) => s.overdue.map((o) => ({ s, o }))).sort((a, b) => (b.o.days || 0) - (a.o.days || 0));
    const soon = withWork.flatMap((s) => s.dueSoon.map((o) => ({ s, o }))).sort((a, b) => a.o.days - b.o.days);
    const blocking = sumQ(withWork.map((s) => s.q.blocking));
    const inQa = sumQ(withWork.map((s) => s.q.inQa));
    const passedQ = { n: passed.filter(({ o }) => o.inPeriod).length, older: passed.filter(({ o }) => !o.inPeriod).length };
    const noPlan = withWork.filter((s) => s.pct == null && s.project.type !== 'cms');
    // PM questions 1–4, 9, 13, 19 (audit stage 5): counts by real project status, deliveries ahead
    const live = all.filter((x) => isActiveProject(x.project));
    const unset = live.filter((x) => !x.project.status).length; // no status yet = counted as active
    const escalatedAll = live.filter((x) => isEscalated(x.project));
    const delayed = live.filter((x) => x.risk && (x.risk.key === 'late' || x.risk.key === 'risk'));
    const ahead = [];
    live.forEach((x) => {
      (x.deliv?.week || []).concat(x.deliv?.upcoming || []).forEach((m) => { const dd = m.state.days; if (dd != null && dd <= 30) ahead.push({ key: m.key, iso: m.state.date.iso, days: dd, label: m.name, s: x }); });
      if (isEscalated(x.project) && x.project.escalation.due) { const dd = daysUntil(x.project.escalation.due, ctx.now); if (dd >= 0 && dd <= 30) ahead.push({ key: `esc-${x.id}`, iso: x.project.escalation.due, days: dd, label: 'Escalation', s: x, esc: true }); }
    });
    ahead.sort((a, b) => a.iso.localeCompare(b.iso));
    const thisWeek = ahead.filter((a) => a.days <= 7);
    const approvedP = all.reduce((n, x) => n + (x.approvedPeriod || 0), 0);
    const doneP = all.filter((x) => x.project.status === 'done' && x.project.statusChangedAt && inPeriod(range, x.project.statusChangedAt)).length;
    const rated = peopleStats.filter((r) => r.w?.status);
    const over = rated.filter((r) => r.w.status.key === 'overloaded').sort((a, b) => b.w.count - a.w.count);
    const free = rated.filter((r) => r.w.status.key === 'available');
    summary = (
      <>
        {range.label} · <b>{live.length}</b> active projects{unset ? <> ({unset === live.length ? 'none has a status yet, so all count as active' : `${unset} without a status`}: <button type="button" className="hm-lk" onClick={() => nav.page('projecthub')}>set them</button>)</> : null}
        {' · '}{escalatedAll.length ? <St k="risk">{escalatedAll.length} escalated</St> : '0 escalated'}
        {' · '}{delayed.length ? <St k="risk">{plural(delayed.length, 'delayed project')}</St> : 'none delayed'} · {plural(thisWeek.length, 'delivery', 'deliveries')} this week
        {' · '}{plural(approvedP, 'build')} approved, {plural(doneP, 'project')} marked done
      </>
    );
    strip = (
      <Strip loading={loading} groups={[
        { k: delayed.length ? 'risk' : 'good', title: 'Late or at risk', count: delayed.length, items: delayed.sort((a, b) => a.risk.rank - b.risk.rank).map((x) => ({ label: x.project.name, detail: `${x.risk.label.toLowerCase()}: ${x.risk.reason}`, onClick: () => nav.project(x.id) })), empty: 'No delivery is late or at risk.' },
        { k: thisWeek.length ? 'warn' : 'neutral', title: 'Upcoming deliveries · next 30 days', count: ahead.length, items: ahead.map((a) => ({ label: `${fmtModuleDate(a.iso)} · ${a.s.project.name}`, detail: a.esc ? 'escalation date' : a.label, onClick: () => (a.esc ? nav.project(a.s.id) : openPlan(nav, a.s.id)) })), empty: noPlan.length ? `Nothing dated in the next 30 days; ${plural(noPlan.length, 'project')} with open work have no plan.` : 'Nothing dated in the next 30 days. Modules need delivery dates.' },
        { k: over.length ? 'warn' : 'good', title: 'People', items: [
          over.length ? { label: `${over.length} overloaded`, detail: over.slice(0, 3).map((r) => r.name).join(', '), onClick: () => nav.person(over[0].id) } : null,
          { label: `${free.length} available`, detail: free.slice(0, 3).map((r) => r.name).join(', ') || 'nobody free right now', onClick: free[0] ? () => nav.person(free[0].id) : undefined },
          { label: `${tally.on_track} of ${active}`, detail: 'projects on track by health', onClick: () => nav.page('projecthub') },
        ].filter(Boolean) },
      ]} />
    );
  }

  const scope = teamSel === 'all' ? 'All teams' : teams.find((t) => t.id === teamSel)?.name;
  return (
    <div className="anim-in hm">
      <HomeHead user={user} who={`${role} · ${scope}`} summary={summary} controls={controls} actions={actions} loading={loading} />
      {!loading && <UnassignedLine user={user} nameOf={(id) => ctx.profileById[id]?.name} projects={projects} onOpen={(panel) => setCell({ row: null, col: null, panel })} />}
      {matrix}
      {strip}
      <CellPanel panel={cell?.panel} onClose={() => setCell(null)} />
    </div>
  );
}

/* ======================= Team Lead ======================= */
export function LeadHome({ user, teams, profiles, projects, scopeProjectIds, canSubmit, onSubmit, nav }) {
  const { range, control: periodCtl } = usePeriod();
  const [mode, setMode] = useState('people');
  const [cell, setCell] = useState(null);
  useEffect(() => { setCell(null); }, [range.key]); // an open panel was counted for the old period
  const team = teams.find((t) => t.id === user.teamId) || null;
  // the lead's own team only (an org-wide list is never a Team Lead's home)
  const mine = useMemo(() => (user.teamId ? projects.filter((p) => projectInTeam(p, user.teamId)) : projects), [projects, user.teamId]);
  const d = useHomeData({ scopeProjectIds, projects: mine, profiles, range });
  const { ctx, loading } = d;
  const people = useMemo(() => profiles.filter((p) => p.teamId && p.teamId === user.teamId && STAFF.includes(p.role)), [profiles, user.teamId]);
  const daily = useDailyWork(people.map((p) => p.id));
  const hours = usePeriodHours(people.map((p) => p.id), range);
  const unassigned = useScopeUnassigned(user); // time not on a WBS task, in the lead's scope
  const ps0 = useMemo(() => personStats(ctx, people, { range, doneRows: d.done, hours: hours.data }), [ctx, people, range, d.done, hours.data]);
  const ps = useMemo(() => {
    const rows = ps0.map((r) => ({ ...r, daily: dailyFor(r.id, daily, ctx) }));
    const wl = workloadFor(rows, { ctx, modules: d.modules, now: ctx.now });
    const rank = (r) => (r.w.status ? WORKLOAD_ORDER.indexOf(r.w.status.key) : 9);
    return rows.map((r) => ({ ...r, w: wl.get(r.id), wNew: committedNew(wl.get(r.id), range) })).sort((a, b) => rank(a) - rank(b) || b.w.count - a.w.count || a.name.localeCompare(b.name));
  }, [ps0, daily.data, daily.days, ctx, d.modules, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const projStats = useRisk(d, ps); // with completion risk
  const projs = Object.values(projStats).filter((s) => s.project);
  const qa = ps.filter((r) => r.role === 'QA');
  const passed = projs.flatMap((s) => s.overdue.map((o) => ({ s, o }))).sort((a, b) => (b.o.days || 0) - (a.o.days || 0));
  const open = (row, col, panel) => setCell({ row: row.id, col: col.key, panel });

  // the period: each chip counts what arrived in it and says how much is older (never hidden)
  const qs = (k) => sumQ(projs.map((s) => s.q[k]));
  const chip = (k, label, tone, href, keep = false) => {
    const q = qs(k);
    return { n: qTotal(q), show: keep || q.total > 0, label: `${label}${qTail(q)}`, k: q.total ? tone : 'neutral', onClick: () => nav.go(href) };
  };
  const passedQ = { n: passed.filter(({ o }) => o.inPeriod).length, older: passed.filter(({ o }) => !o.inPeriod).length };
  // escalated projects of the team come first in "Needs you" (Lead question 19)
  const escalatedHere = projs.filter((x) => isEscalated(x.project));
  const chips = [
    escalatedHere.length ? { n: escalatedHere.length, show: true, label: `escalated · ${escalatedHere.map((x) => x.project.name).slice(0, 2).join(', ')}`, k: 'risk', onClick: () => nav.project(escalatedHere[0].id) } : null,
    chip('decisions', 'bug decisions', 'warn', '/bugs?status=pending_tl', true),
    chip('overLimit', 'builds past the QA limit', 'risk', '/releases?status=qa_pending'),
    chip('noTester', 'builds with no tester', 'warn', '/releases?status=qa_pending'),
    chip('retests', 'bugs to re-test', undefined, '/bugs?status=fixed'),
    chip('sentBack', 'sent back', undefined, '/releases?status=sent_back'),
    passed.length ? { n: qTotal(passedQ), show: true, label: `date${qTotal(passedQ) === 1 ? '' : 's'} passed${qTail(passedQ)} · ${passed[0].s.project.name}`, k: 'risk', onClick: () => nav.project(passed[0].s.id) } : null,
    unassignedChip({
      logs: unassigned.data,
      onOpen: () => setCell({ row: null, col: null, panel: leaderUnassignedPanel({ user, logs: unassigned.data, nameOf: (id) => ctx.profileById[id]?.name, projects }) }),
    }),
  ].filter((c) => c && c.show);

  let cols; let rows;
  if (mode === 'people') {
    cols = [
      { key: 'status', label: 'Workload', hint: 'Status now, and why · new = arrived in the period' },
      { key: 'next', label: 'Next delivery', hint: 'Looks ahead: nearest module date or escalation' },
      { key: 'work', label: 'Tasks', hint: 'Working on now · open · blocked' },
      { key: 'bugs', label: 'Bugs to fix', hint: 'Waiting on them now · how many came in the period' },
      { key: 'qa', label: 'QA queue', hint: 'Builds to test + re-tests now · how many came in the period' },
      { key: 'back', label: 'Sent back', hint: 'Sent back, not resubmitted · how many in the period' },
      { key: 'days', label: 'Hours logged', hint: `A working day, on average · ${range.lower}` },
    ];
    const mxBugs = maxOf(ps, 'bugsToFix');
    const mxQ = maxOf(ps, (r) => r.toTest + r.retests);
    const mxCount = maxOf(ps, (r) => r.w?.count);
    const cellFor = (r, k) => {
      if (k === 'status') return statusCell(r.w, mxCount, r.wNew);
      if (k === 'next') return nextCell(r.w);
      if (k === 'work') {
        // what they're on right now, and whether anything is blocked (Lead questions 5 and 10)
        const act = (r.lists?.tasks || []);
        const blocked = act.filter((t) => t.state === 'blocked').length;
        const doing = act.find((t) => t.state === 'doing');
        if (blocked) return C('risk', `${blocked} blocked`, r.tasksActive, r.tasksActive === 1 ? 'active' : 'active', `${r.tasks} open · ${act.find((t) => t.state === 'blocked')?.title || ''}`, 100);
        const doneTxt = r.doneP ? ` · ${r.doneP} done ${range.lower} (${Math.round((r.doneP / (r.doneP + r.tasks)) * 100)}%)` : '';
        return r.tasksActive ? C('good', 'Working on', r.tasksActive, r.tasksActive === 1 ? 'task' : 'tasks', `${doing ? doing.title : `${r.tasks} open in all`}${doneTxt}`, Math.min(100, r.tasksActive * 25))
          : C('neutral', 'Nothing active', 0, 'tasks', r.tasks ? `${r.tasks} open, none started` : 'No open tasks', 0);
      }
      if (k === 'bugs') {
        if (!r.bugsToFix) return C('good', 'Clear', 0, 'to fix', 'None waiting', 0);
        const kk = r.bugsToFix === mxBugs && r.bugsToFix >= 8 ? 'warn' : 'neutral';
        return C(kk, kk === 'warn' ? 'Most on the team' : 'Normal', qTotal(r.q.bugs), 'to fix', withOutside(r.q.bugs, `${qTotal(r.q.blocking)} blocking`), meter(r.bugsToFix, mxBugs));
      }
      if (k === 'qa') {
        if (r.role !== 'QA') return C('neutral', 'Not a tester', '—', '', r.role, 0);
        const q = r.toTest + r.retests;
        if (!q) return C('good', 'Clear', 0, 'in queue', 'Nothing to test', 0);
        const qq = sumQ([r.q.toTest, r.q.retests]);
        return C(q === mxQ && qa.length > 1 ? 'warn' : 'neutral', q === mxQ && qa.length > 1 ? 'Largest queue' : 'Normal', qTotal(qq), 'in queue', withOutside(qq, `${qTotal(r.q.toTest)} builds · ${qTotal(r.q.retests)} re-tests`), meter(q, mxQ));
      }
      if (k === 'days' && (r.hoursP || !hours.error)) {
        // hours logged over the period: the average per working day, and how many of them had time logged
        const hp = r.hoursP;
        if (!hp) return C('neutral', 'Loading', '…', '', '', 0);
        const h = Math.round(hp.avg * 10) / 10;
        const line = hoursLine(hp);
        if (hp.overCap) return C('warn', 'Check timer', h, 'h a day', line, Math.min(100, (hp.avg / 8) * 100));
        if (hp.avg >= 6) return C('good', 'Full days', h, 'h a day', line, Math.min(100, (hp.avg / 8) * 100));
        if (hp.avg >= 4) return C('neutral', 'Part days', h, 'h a day', line, (hp.avg / 8) * 100);
        return C(r.role === 'Team Lead' ? 'neutral' : 'warn', hp.total ? 'Low hours' : 'No time logged', h, 'h a day', line, (hp.avg / 8) * 100);
      }
      if (k === 'days') {
        if (!r.daily) return C('neutral', daily.error ? 'Not available' : 'Loading', '…', '', daily.error ? 'Could not load time logs' : '', 0);
        const { avg, overCap, finished } = r.daily.sum;
        const line = daysLine(r.daily.list);
        const h = Math.round(avg * 10) / 10;
        if (overCap) return C('warn', 'Check timer', h, 'h a day', line, Math.min(100, (avg / 8) * 100));
        if (avg >= 6) return C('good', 'Full days', h, 'h a day', line, Math.min(100, (avg / 8) * 100));
        if (avg >= 4) return C('neutral', 'Part days', h, 'h a day', line, (avg / 8) * 100);
        return C(r.role === 'Team Lead' ? 'neutral' : 'warn', avg ? 'Low hours' : finished ? 'No time logged' : 'Nothing logged', h, 'h a day', line, (avg / 8) * 100);
      }
      if (k === 'back') return r.sentBack ? C('warn', 'Fix and resubmit', qTotal(r.q.sentBack), 'sent back', withOutside(r.q.sentBack, `${r.approvedP} approved ${range.lower}`), Math.min(100, r.sentBack * 34)) : C(r.approvedP ? 'good' : 'neutral', r.approvedP ? 'None sent back' : 'None', 0, 'sent back', `${r.approvedP} approved ${range.lower}`, 0);
      return C('neutral', '—', '—', '', '', 0);
    };
    rows = ps.map((r) => ({ id: r.id, label: r.name, meta: r.role, onOpen: () => nav.person(r.id), openTitle: 'Open their profile', ref: r, cells: cols.map((c) => cellFor(r, c.key)) }));
  } else {
    cols = [
      { key: 'progress', label: 'Progress', hint: 'Plan tasks done · done in the period' },
      { key: 'delivery', label: 'Delivery', hint: 'Looks ahead: completion risk · escalation, target or module date' },
      { key: 'blocking', label: 'Blocking bugs', hint: 'Open critical and major · how many came in the period' },
      { key: 'inqa', label: 'In QA', hint: 'Builds in QA now · how many came in the period' },
      { key: 'decisions', label: 'Decisions', hint: 'Bug closes waiting for you · how many in the period' },
      { key: 'last', label: 'Last build', hint: 'Builds in the period · days since the last' },
    ];
    const list = projs.filter((s) => s.open > 0 || s.overdue.length || isEscalated(s.project) || s.deliv?.modules.length)
      .sort((a, b) => isEscalated(b.project) - isEscalated(a.project) || (a.risk?.rank ?? 9) - (b.risk?.rank ?? 9) || (b.deliv?.overdue.length || 0) - (a.deliv?.overdue.length || 0) || b.inQa * 100 + b.blocking - (a.inQa * 100 + a.blocking));
    const mx = { blocking: maxOf(list, 'blocking'), inQa: maxOf(list, 'inQa'), decisions: maxOf(list, 'decisions'), overdue: 0 };
    rows = list.map((s) => ({ id: s.id, label: s.project.name, meta: headLine(s), onOpen: () => nav.project(s.id), openTitle: 'Open the project', ref: s, cells: cols.map((c) => projectCell(s, c.key, mx, range)) }));
  }

  const support = ps.filter((r) => r.w?.status?.key === 'overloaded').map((r) => ({ label: r.name, detail: r.w.status.reason, onClick: () => nav.person(r.id) }));
  const free = ps.filter((r) => r.w?.status?.key === 'available');
  // Lead questions 13, 17, 18 (the 8 missing answers): completion rate, reopened bugs, no recent task update
  const teamEv = bugEventStats(d.events);
  const rates = ps.filter((r) => r.role !== 'QA' && r.doneP != null && (r.doneP + r.tasks) > 0)
    .map((r) => ({ id: r.id, name: r.name, done: r.doneP, open: r.tasks, rate: Math.round((r.doneP / (r.doneP + r.tasks)) * 100) }))
    .sort((a, b) => b.rate - a.rate || b.done - a.done);
  const topRate = rates.find((x) => x.done > 0) || null;
  const weekAgo = d.ctx.now - 7 * 86_400_000;
  const owners = ps.filter((r) => d.ctx.tasks.some((t) => t.kind === 'wbs' && ownsTask(t, r.id))).length;
  const stale = ps.filter((r) => {
    const mine = d.ctx.tasks.filter((t) => t.kind === 'wbs' && ownsTask(t, r.id));
    return mine.length && !mine.some((t) => t.updatedAt && new Date(t.updatedAt).getTime() >= weekAgo);
  });
  const well = [
    ...ps.filter((r) => r.role !== 'QA' && r.approvedP).sort((a, b) => b.approvedP - a.approvedP).slice(0, 2).map((r) => ({ label: r.name, detail: `${plural(r.approvedP, 'build')} approved${r.firstTimeP != null ? `, ${r.firstTimeP}% first time` : ''}`, onClick: () => nav.person(r.id) })),
    ...qa.filter((r) => r.testedP || r.verifiedP).sort((a, b) => b.verifiedP - a.verifiedP).slice(0, 2).map((r) => ({ label: r.name, detail: `${plural(r.testedP, 'build')} tested, ${plural(r.verifiedP, 'bug')} verified`, onClick: () => nav.person(r.id) })),
  ];
  const summary = (
    <>
      {range.label} · <b>{qTotal(qs('inQa'))}</b>{qTail(qs('inQa'))} builds in QA with {plural(qa.length, 'tester')} · <b>{qTotal(qs('blocking'))}</b>{qTail(qs('blocking'))} blocking bugs
      {' · '}{passed.length ? <St k="risk">{plural(qTotal(passedQ), 'date')} passed{qTail(passedQ)}</St> : 'no dates passed'} · {plural(ps.length, 'person', 'people')}, {plural(projs.length, 'project')}
    </>
  );
  return (
    <div className="anim-in hm">
      <HomeHead
        user={user}
        who={`Team Lead · ${team?.name || 'no team'}`}
        summary={summary}
        loading={loading}
        controls={<><ScopeFixed>{team?.name || 'My team'}</ScopeFixed><PeriodSeg {...periodCtl} /></>}
        actions={canSubmit ? <button type="button" style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 32 }} onClick={onSubmit}><IconUpload size={15} /> Submit a build</button> : null}
      />
      <AboveLine label="Needs you" chips={chips} />
      <Matrix
        head={mode === 'people' ? 'Person' : 'Project'}
        bar={(
          <>
            <span className="hm-seg2">
              <button type="button" aria-pressed={mode === 'people'} onClick={() => { setMode('people'); setCell(null); }}>People</button>
              <button type="button" aria-pressed={mode === 'projects'} onClick={() => { setMode('projects'); setCell(null); }}>Projects</button>
            </span>
            <span>{mode === 'people' ? 'Overloaded first, then Busy, Light and Available' : 'Escalated first, then by completion risk, then most in QA'}</span>
          </>
        )}
        cols={cols}
        rows={rows}
        compact={mode === 'projects'}
        loading={loading}
        active={cell && [cell.row, cell.col]}
        onCell={(row, col) => open(row, col, mode === 'people' ? personPanel(row.ref, nav, range, ctx, col.key) : projectPanel(row.ref, nav, { range, focus: col.key, canAct: true, nameOf: (id) => ctx.profileById[id]?.name }))}
        foot={`${mode === 'people'
          ? 'Committed work: modules overdue or due this week, bugs to fix and builds sent back (QA: builds to test and re-tests), on active projects. Overloaded: overdue work, 2+ deliveries this week on different projects, an escalated project plus other work, or over 1.5 × the normal. Busy: work on 2+ projects or 6h+ a day.'
          : `Delivery: completion risk against the escalation date first, then the project's target date, otherwise each module's date (set in the plan with Edit module). It compares tasks left with the project's pace over the last ${PACE_DAYS} working days, and checks owners, blocked tasks and time logged.`}${periodFoot(range)}`}
        empty={mode === 'people'
          ? { title: 'Nobody is on this team yet.', text: 'People appear here once an Admin adds them to your team.' }
          : { title: 'No projects with open work.', text: 'Projects appear here once they have a plan, a build or open bugs.' }}
      />
      <Strip loading={loading} groups={[
        { k: support.length ? 'risk' : 'good', title: 'Overloaded', items: support, empty: 'Nobody is overloaded.' },
        { k: 'good', title: 'Available', count: free.length, items: free.map((r) => ({ label: r.name, detail: `${r.role} · ${r.w.status.reason.toLowerCase()}`, onClick: () => nav.person(r.id) })), empty: 'Everyone has committed work.' },
        { k: 'good', title: `Doing well, ${range.lower}`, items: well, empty: `No builds approved or tested ${range.inThe}.` },
        { k: stale.length || teamEv.reopened ? 'warn' : 'neutral', title: `Team, ${range.lower}`, items: [
          { label: `${plural(teamEv.reopened, 'bug')} reopened`, detail: teamEv.reopened ? 'QA found the fix didn\'t hold' : 'every fix held', onClick: teamEv.reopened ? () => nav.go('/bugs?status=open') : undefined },
          topRate ? { label: `Best completion: ${topRate.name}`, detail: `${topRate.done} done of ${topRate.done + topRate.open} (${topRate.rate}%)`, onClick: () => nav.person(topRate.id) } : null,
          stale.length ? { label: `${plural(stale.length, 'person', 'people')} with no task update in 7 days`, detail: stale.slice(0, 3).map((r) => r.name).join(', '), onClick: () => nav.person(stale[0].id) } : { label: owners ? `${plural(owners, 'person', 'people')} with open tasks, all updated in the last 7 days` : 'Nobody on the team owns an open plan task' },
        ].filter(Boolean) },
      ]} />
      <CellPanel panel={cell?.panel} onClose={() => setCell(null)} />
    </div>
  );
}

/* ======================= Developer ======================= */
export function DevHome({ user, teams, profiles, projects, scopeProjectIds, canSubmit, onSubmit, nav }) {
  const { range, control: periodCtl } = usePeriod();
  const [cell, setCell] = useState(null);
  useEffect(() => { setCell(null); }, [range.key]); // an open panel was counted for the old period
  const d = useHomeData({ scopeProjectIds, projects, profiles, range });
  const { ctx, projStats, loading } = d;
  const hours = usePeriodHours([user.id], range);
  const me0 = useMemo(() => personStats(ctx, [user], { range, doneRows: d.done, hours: hours.data })[0], [ctx, user, range, d.done, hours.data]);
  // my own workload and next delivery, by the same rules the Team Lead sees (audit stage 4);
  // the "over 1.5 × team normal" rule needs the team, so it isn't applied here
  const daily = useDailyWork([user.id]);
  const me = useMemo(() => {
    const row = { ...me0, daily: dailyFor(user.id, daily, ctx) };
    const w = workloadFor([row], { ctx, modules: d.modules, now: ctx.now }).get(user.id);
    return { ...row, w, wNew: committedNew(w, range) };
  }, [me0, daily.data, daily.days, ctx, d.modules, user.id, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = teams.find((t) => t.id === user.teamId);

  const per = {};
  // q: each queue split by when its items arrived (the period); doneP: my tasks done in it
  const get = (pid) => (per[pid] = per[pid] || { id: pid, bugs: 0, blocking: 0, inQa: 0, sentBack: 0, tasks: 0, active: 0, overdue: 0, oldestBack: null, doneP: 0, q: { bugs: emptyQ(), blocking: emptyQ(), inQa: emptyQ(), sentBack: emptyQ() } });
  ctx.activeBugs.forEach((b) => {
    if (bugOwnerId(ctx, b) !== user.id || !['open', 'in_progress', 'disputed'].includes(b.status)) return;
    const r = ctx.releaseById[b.releaseId];
    const x = get(r.projectId);
    x.bugs += 1;
    bumpQ(x.q.bugs, range, ARRIVED.bug(b));
    if (isBlockingSeverity(b.severity)) { x.blocking += 1; bumpQ(x.q.blocking, range, ARRIVED.bug(b)); }
  });
  ctx.activeReleases.forEach((r) => {
    if (r.submittedById !== user.id) return;
    if (IN_QA.includes(r.status)) { const x = get(r.projectId); x.inQa += 1; bumpQ(x.q.inQa, range, ARRIVED.build(r)); }
    if (r.status === 'sent_back') { const x = get(r.projectId); x.sentBack += 1; x.oldestBack = x.oldestBack || r; bumpQ(x.q.sentBack, range, ARRIVED.sentBack(r)); }
  });
  ctx.tasks.forEach((t) => {
    if (!ownsTask(t, user.id)) return;
    const x = get(t.projectId);
    x.tasks += 1;
    if (t.state === 'doing' || t.state === 'blocked') x.active += 1;
    if (t.due && t.due.getTime() < ctx.now && t.state !== 'review') x.overdue += 1;
  });
  // my tasks done in the period, on the projects already listed (a finished project adds no row)
  (d.done || []).forEach((t) => { if (per[t.projectId] && (t.assignedTo === user.id || t.backendAssignedTo === user.id) && inPeriod(range, t.doneAt)) per[t.projectId].doneP += 1; });
  const list = Object.values(per).filter((x) => ctx.projectById[x.id]).sort((a, b) => b.sentBack * 1000 + b.blocking * 10 + b.bugs - (a.sentBack * 1000 + a.blocking * 10 + a.bugs));
  const cols = [
    { key: 'tasks', label: 'My tasks', hint: 'Open now · done in the period' },
    { key: 'bugs', label: 'Bugs to fix', hint: 'On my builds now · how many came in the period' },
    { key: 'qa', label: 'My builds in QA', hint: 'Waiting or being tested · how many in the period' },
    { key: 'back', label: 'Sent back', hint: 'Fix and submit again · how many in the period' },
  ];
  const mxBugs = maxOf(list, 'bugs');
  const cellFor = (x, k) => {
    const s = projStats[x.id];
    if (k === 'tasks') {
      // open tasks have no "assigned on" day: the figure is what is open now, the line adds what was done in the period
      const doneLine = d.done ? `${x.doneP} done ${range.lower}` : null;
      if (!x.tasks) return C('neutral', 'None', 0, 'tasks', doneLine && x.doneP ? doneLine : 'Nothing assigned here', 0);
      const sub = [doneLine, `${x.active} in progress`].filter(Boolean).join(' · ');
      return x.overdue ? C('warn', `${x.overdue} past the date`, x.tasks, 'open', sub, Math.min(100, x.tasks * 10)) : C(x.active ? 'good' : 'neutral', x.active ? 'In progress' : 'Not started', x.tasks, 'open', sub, Math.min(100, x.tasks * 10));
    }
    if (k === 'bugs') {
      if (!x.bugs) return C('good', 'Clear', 0, 'to fix', 'None on your builds', 0);
      return C(x.blocking ? (x.bugs === mxBugs ? 'risk' : 'warn') : 'neutral', x.blocking ? (x.bugs === mxBugs ? 'Do first' : 'Blocking') : 'Waiting', qTotal(x.q.bugs), 'to fix', withOutside(x.q.bugs, `${qTotal(x.q.blocking)} blocking · ${qTotal(s?.q.blocking) ?? 0} on the project`), meter(x.bugs, mxBugs));
    }
    if (k === 'qa') return x.inQa ? C('neutral', 'In QA', qTotal(x.q.inQa), qTotal(x.q.inQa) === 1 ? 'build' : 'builds', withOutside(x.q.inQa, `${qTotal(s?.q.inQa) ?? 0} in QA on the project`), Math.min(100, x.inQa * 34)) : C('neutral', 'Nothing in QA', 0, 'builds', 'None waiting', 0);
    if (!x.sentBack) return C('good', 'None', 0, 'sent back', 'Nothing returned', 0);
    // nothing left to fix on it → it's waiting for the new build, not for fixes
    const left = ctx.activeBugs.filter((b) => b.releaseId === x.oldestBack.id && ['open', 'in_progress', 'disputed'].includes(b.status)).length;
    return C(left ? 'risk' : 'warn', left ? 'Fix and resubmit' : 'Submit the fixed build', qTotal(x.q.sentBack), 'sent back', withOutside(x.q.sentBack, `${releaseLabel(ctx, x.oldestBack)} · ${left ? `${plural(left, 'bug')} to fix` : 'all bugs fixed'}`), Math.min(100, x.sentBack * 50));
  };
  const rows = list.map((x) => ({ id: x.id, label: ctx.projectById[x.id].name, meta: `${projStats[x.id] ? qShort(projStats[x.id].q.blocking) : 0} blocking on the project`, onOpen: () => nav.project(x.id), openTitle: 'Open the project', ref: x, cells: cols.map((c) => cellFor(x, c.key)) }));

  // next up: sent back first, then the project with the most blocking bugs on me, then tasks.
  // A sent-back build whose bugs are all fixed waits for a new build, not for more fixing.
  const back = list.find((x) => x.sentBack);
  const backLeft = back ? ctx.activeBugs.filter((b) => b.releaseId === back.oldestBack.id && ['open', 'in_progress', 'disputed'].includes(b.status)).length : 0;
  const bugsFirst = list.filter((x) => x.bugs).sort((a, b) => b.blocking - a.blocking || b.bugs - a.bugs)[0];
  const taskFirst = list.find((x) => x.active || x.tasks);
  let next = null;
  if (back && backLeft) next = { text: <>Fix {plural(backLeft, 'bug')} on <b>{releaseLabel(ctx, back.oldestBack)}</b>, then submit the fixed build. QA sent it back.</>, label: 'Open the build', onClick: () => nav.release(back.oldestBack.id) };
  else if (back) next = { text: <>Every bug on <b>{releaseLabel(ctx, back.oldestBack)}</b> is fixed. Submit the fixed build so QA can re-test.</>, label: 'Submit the fixed build', onClick: () => nav.go(`/releases/new?from=${back.oldestBack.id}`) };
  else if (bugsFirst) next = { text: <>Fix your bugs on <b>{ctx.projectById[bugsFirst.id].name}</b> first: {bugsFirst.bugs} to fix, {bugsFirst.blocking} blocking.</>, label: 'Open my bugs there', onClick: () => nav.go(`/bugs?project=${bugsFirst.id}&developer=${user.id}`) };
  else if (taskFirst) next = { text: <>Carry on with your tasks on <b>{ctx.projectById[taskFirst.id].name}</b>: {taskFirst.tasks} open.</>, label: 'Open plan', onClick: () => nav.page('wbs') };

  // "My work": one list in the order to work it (audit stage 5, Developer questions 1, 2, 3, 6, 10, 12, 13):
  // sent-back builds, then my bugs (most severe, oldest first), then my tasks (past the date first, then by date)
  const myWork = (() => {
    const backBuilds = ctx.activeReleases.filter((r) => r.submittedById === user.id && r.status === 'sent_back');
    const leftOn = (r) => ctx.activeBugs.filter((b) => b.releaseId === r.id && ['open', 'in_progress', 'disputed'].includes(b.status)).length;
    const bugs = ctx.activeBugs.filter((b) => bugOwnerId(ctx, b) === user.id && ['open', 'in_progress', 'disputed'].includes(b.status)).sort(byUrgency);
    const tasks = ctx.tasks.filter((t) => ownsTask(t, user.id) && t.state !== 'review')
      .map((t) => ({ t, late: !!t.due && t.due.getTime() < ctx.now }))
      .sort((a, b) => (b.late - a.late) || (a.t.state === 'blocked' ? -1 : 0) - (b.t.state === 'blocked' ? -1 : 0) || (a.t.due ? a.t.due.getTime() : Infinity) - (b.t.due ? b.t.due.getTime() : Infinity));
    return [
      ...backBuilds.map((r) => ({ key: `b-${r.id}`, label: `${releaseLabel(ctx, r)} sent back`, note: leftOn(r) ? `${plural(leftOn(r), 'bug')} to fix, then submit the fixed build` : 'all bugs fixed: submit the fixed build', tag: 'Sent back', tagK: 'risk', onClick: () => (leftOn(r) ? nav.release(r.id) : nav.go(`/releases/new?from=${r.id}`)) })),
      ...bugs.map((b) => ({ key: `g-${b.id}`, label: b.title, note: [releaseLabel(ctx, ctx.releaseById[b.releaseId]), BUG_STAGES.find((st) => st.key === bugStage(b))?.label, `reported ${ageText(ageDays(b.createdAt))} ago`].filter(Boolean).join(' · '), tag: cap(b.severity), tagK: SEV_K[b.severity] || 'neutral', onClick: () => nav.go(`/bugs/${b.id}`) })),
      ...tasks.map(({ t, late }) => ({ key: t.id, label: t.title, note: [ctx.projectById[t.projectId]?.name, t.module || null, t.statusLabel, t.due ? `due ${fmtDay(t.due)}` : 'no date', t.priority ? `${t.priority} priority` : null].filter(Boolean).join(' · '), tag: late ? 'Past the date' : t.state === 'blocked' ? 'Blocked' : t.state === 'doing' ? 'In progress' : null, tagK: late || t.state === 'blocked' ? 'risk' : 'good', onClick: () => (t.kind === 'wbs' ? nav.go(`/task/${t.id.slice(2)}`) : nav.project(t.projectId)) })),
    ];
  })();

  // the project panel from the Developer's side: my tasks, my bugs, my builds (audit stage 5)
  const devProjectPanel = (x, focus) => {
    const pid = x.id;
    const myTasks = ctx.tasks.filter((t) => t.projectId === pid && ownsTask(t, user.id))
      .sort((a, b) => (a.due ? a.due.getTime() : Infinity) - (b.due ? b.due.getTime() : Infinity));
    const myBugs = ctx.activeBugs.filter((b) => bugOwnerId(ctx, b) === user.id && ctx.releaseById[b.releaseId]?.projectId === pid);
    const myBuilds = ctx.activeReleases.filter((r) => r.submittedById === user.id && r.projectId === pid);
    const inQa = myBuilds.filter((r) => IN_QA.includes(r.status));
    const back = myBuilds.filter((r) => r.status === 'sent_back');
    const leftOn = (r) => ctx.activeBugs.filter((b) => b.releaseId === r.id && ['open', 'in_progress', 'disputed'].includes(b.status)).length;
    const taskRow = (t) => ({ key: t.id, label: t.title, note: [t.module || null, t.statusLabel, t.due ? `due ${fmtDay(t.due)}` : 'no date'].filter(Boolean).join(' · '), tag: t.due && t.due.getTime() < ctx.now && t.state !== 'review' ? 'Past the date' : t.state === 'blocked' ? 'Blocked' : null, tagK: 'risk', onClick: () => nav.go(`/task/${t.id.slice(2)}`) });
    const g = groupBugs(myBugs);
    // the same period as the cells: what arrived in it first, older work under its own heading
    const bugSp = splitQueue(myBugs, ARRIVED.bug, range);
    const pl = (list, dateOf, verb) => periodLine(countQueue(list, dateOf, range), verb, range);
    const answers = {
      tasks: { title: `My tasks here · ${myTasks.length}`, line: [myTasks.length ? `${myTasks.filter((t) => t.state === 'doing').length} in progress · soonest due first` : 'Nothing assigned to you here', d.done ? `${x.doneP} done ${range.lower}` : null].filter(Boolean).join(' · '), rows: myTasks.map(taskRow) },
      bugs: { title: `My bugs here · ${myBugs.length}`, line: myBugs.length ? [pl(myBugs, ARRIVED.bug, 'reported'), BUG_STAGES.filter((st) => g[st.key].length).map((st) => `${g[st.key].length} ${st.short}`).join(' · ')].filter(Boolean).join(' · ') : 'None on your builds', groups: [...bugGroupsRows(bugSp.inP, nav), ...outsideGroups(bugSp, (b) => bugItem(b, nav))] },
      qa: { title: `My builds in QA · ${inQa.length}`, line: inQa.length ? [pl(inQa, ARRIVED.build, 'submitted'), 'Who is testing each one'].filter(Boolean).join(' · ') : 'None waiting', ...queueAnswer(inQa, ARRIVED.build, range, (r) => buildItem(r, nav, { name: (y) => releaseLabel(ctx, y), extra: r.assignedQa ? `tester ${ctx.profileById[r.assignedQa]?.name || '—'}` : 'no tester yet' })) },
      back: { title: `Sent back to me · ${back.length}`, line: back.length ? [pl(back, ARRIVED.sentBack, 'sent back'), back.map((r) => `${releaseLabel(ctx, r)}: ${leftOn(r) ? `${plural(leftOn(r), 'bug')} to fix` : 'all bugs fixed'}`).join(' · ')].filter(Boolean).join(' · ') : 'Nothing sent back', ...queueAnswer(back, ARRIVED.sentBack, range, (r) => buildItem(r, nav, { name: (y) => releaseLabel(ctx, y) })) },
    };
    const needs = [
      ...back.map((r) => (leftOn(r)
        ? { k: 'risk', text: `Fix ${plural(leftOn(r), 'bug')} on ${releaseLabel(ctx, r)}`, label: 'Open the build', onClick: () => nav.release(r.id) }
        : { text: `${releaseLabel(ctx, r)}: all bugs fixed`, label: 'Submit the fixed build', onClick: () => nav.go(`/releases/new?from=${r.id}`) })),
      g.dev.length ? { text: `${plural(g.dev.length, 'bug')} to fix (${g.dev.filter((b) => isBlockingSeverity(b.severity)).length} blocking)`, label: 'Open my bugs', onClick: () => nav.go(`/bugs?project=${pid}&developer=${user.id}`) } : null,
      myTasks.some((t) => t.due && t.due.getTime() < ctx.now && t.state !== 'review') ? { k: 'risk', text: `${plural(myTasks.filter((t) => t.due && t.due.getTime() < ctx.now && t.state !== 'review').length, 'task')} past the date`, label: 'Open plan', onClick: () => openPlan(nav, pid) } : null,
    ];
    return projectPanel(projStats[pid], nav, { range, focus, answer: answers[focus], needs });
  };
  const decisionsMine = ctx.activeBugs.filter((b) => bugOwnerId(ctx, b) === user.id && b.status === 'pending_tl').length;
  const summary = (
    <>
      {range.label} · <b>{qTotal(me.q.bugs)}</b>{qTail(me.q.bugs)} bugs to fix{me.blocking ? <> ({qShort(me.q.blocking)} blocking)</> : ''} · <b>{me.tasksActive}</b> tasks in progress{me.doneP != null ? `, ${me.doneP} done` : ''}
      {' · '}{me.sentBack ? <St k="risk">{qShort(me.q.sentBack)} sent back</St> : 'nothing sent back'} · {qShort(me.q.inQa)} in QA
    </>
  );
  return (
    <div className="anim-in hm">
      <HomeHead
        user={user}
        who={`Developer · ${team?.name || 'no team'}`}
        summary={summary}
        loading={loading}
        controls={<><ScopeFixed>My work</ScopeFixed><PeriodSeg {...periodCtl} /></>}
        actions={canSubmit ? <button type="button" style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 32 }} onClick={onSubmit}><IconUpload size={15} /> Submit a build</button> : null}
      />
      {!loading && (
        <AboveLine
          label="Next up"
          text={next ? next.text : 'Nothing is waiting on you. Pick up your next task in the plan.'}
          action={next && <button type="button" style={{ ...primaryButton(false), minHeight: 30, padding: '0 12px', fontSize: 12 }} onClick={next.onClick}>{next.label}</button>}
        />
      )}
      {!loading && myWork.length > 1 && (
        <section className="hm-panel" style={{ padding: 16 }} aria-label="My work">
          <Items title="My work, in order" rows={myWork} limit={6} />
        </section>
      )}
      {!loading && <UnassignedTimeSection user={user} projects={projects} onOpen={(panel) => setCell({ row: null, col: null, panel })} />}
      <Matrix
        head="Project"
        cols={cols}
        rows={rows}
        compact
        loading={loading}
        active={cell && [cell.row, cell.col]}
        onCell={(row, col) => setCell({ row: row.id, col: col.key, panel: devProjectPanel(row.ref, col.key) })}
        foot={`Projects where something is assigned to you, sent back to you or waiting in QA from you.${periodFoot(range)}`}
        empty={{ title: 'Nothing is waiting on you.', text: 'Bugs, sent-back builds and tasks appear here when they are yours.', action: <button type="button" style={ghostButton} onClick={() => nav.page('wbs')}>Open plan</button> }}
      />
      <Strip loading={loading} groups={[
        { k: me.w?.status?.k || 'neutral', title: me.w?.status ? `My workload: ${me.w.status.label}` : 'My workload', items: [
          me.w?.status ? { label: me.w.status.reason, detail: me.w.count ? `${me.wNew} of ${plural(me.w.count, 'committed item')} new ${range.lower}` : null } : null,
          me.w?.next ? { label: `Next delivery ${whenLine(me.w.next.iso)}`, detail: me.w.next.items.map((x) => (x.kind === 'escalation' ? `escalation, ${x.project.name}` : `${x.label}, ${x.project.name}`)).slice(0, 2).join(' · '), onClick: () => openPlan(nav, me.w.next.items[0].projectId) } : null,
          me.daily ? { label: `Hours: ${daysLine(me.daily.list)}`, detail: 'day by day in My insights', onClick: () => nav.page('analytics') } : null,
          me.w?.modules.nodate.length ? { label: `${plural(me.w.modules.nodate.length, 'module')} of mine with no delivery date`, detail: 'ask your Team Lead to date them' } : null,
        ].filter(Boolean), empty: 'Nothing committed right now.' },
        { k: me.bugsToFix || me.sentBack ? 'risk' : 'good', title: 'Waiting on me', items: [
          me.sentBack ? { label: `${plural(qTotal(me.q.sentBack), 'build')} sent back`, detail: withOutside(me.q.sentBack, back && !backLeft ? 'all bugs fixed: submit the fixed build' : 'fix and submit again'), onClick: () => (back && !backLeft ? nav.go(`/releases/new?from=${back.oldestBack.id}`) : nav.go('/releases?status=sent_back&whose=mine')) } : null,
          me.bugsToFix ? { label: `${plural(qTotal(me.q.bugs), 'bug')} to fix`, detail: withOutside(me.q.bugs, `${qTotal(me.q.blocking)} blocking`), onClick: () => nav.go(`/bugs?developer=${user.id}`) } : null,
          list.some((x) => x.overdue) ? { label: `${plural(list.reduce((n, x) => n + x.overdue, 0), 'task')} past the date`, detail: 'in the plan', onClick: () => nav.page('wbs') } : null,
        ].filter(Boolean), empty: 'Nothing is waiting on you.' },
        { k: 'neutral', title: 'Waiting on others', items: [
          me.inQa ? { label: `${plural(qTotal(me.q.inQa), 'build')} in QA`, detail: withOutside(me.q.inQa, 'QA is testing or will start soon'), onClick: () => nav.go('/releases?status=qa_pending') } : null,
          decisionsMine ? { label: `${plural(decisionsMine, 'proposed close')}`, detail: 'waiting for the Team Lead', onClick: () => nav.go(`/bugs?developer=${user.id}&status=pending_tl`) } : null,
        ].filter(Boolean), empty: 'Nothing of yours is waiting on others.' },
        { k: 'good', title: range.label, items: [
          { label: `${plural(me.approvedP, 'build')} approved`, detail: me.firstTimeP != null ? `${me.firstTimeP}% first time` : 'none decided yet' },
          { label: `${plural(me.sentBackP, 'build')} sent back`, detail: 'returned by QA' },
          me.doneP != null ? { label: `${plural(me.doneP, 'task')} done`, detail: 'in the plan' } : null,
          me.hoursP ? { label: `${fmtH(me.hoursP.total)} logged`, detail: `on ${me.hoursP.logged} of ${plural(me.hoursP.workdays, 'working day')}` } : null,
        ].filter(Boolean) },
      ]} />
      <CellPanel panel={cell?.panel} onClose={() => setCell(null)} />
    </div>
  );
}

/* ======================= QA ======================= */
export function QaHome({ user, teams, profiles, projects, scopeProjectIds, nav }) {
  const { range, control: periodCtl } = usePeriod();
  const [cell, setCell] = useState(null);
  useEffect(() => { setCell(null); }, [range.key]); // an open panel was counted for the old period
  const d = useHomeData({ scopeProjectIds, projects, profiles, range, wantTasks: false });
  const { ctx, projStats, loading } = d;
  const team = teams.find((t) => t.id === user.teamId);
  const mates = useMemo(() => profiles.filter((p) => p.role === 'QA' && p.teamId === user.teamId), [profiles, user.teamId]);
  const qaStats = useMemo(() => personStats(ctx, mates.length ? mates : [user], { range }), [ctx, mates, user, range]);
  const me = qaStats.find((r) => r.id === user.id) || personStats(ctx, [user], { range })[0];

  const per = {};
  // q: each queue split by when its items arrived (the period)
  const get = (pid) => (per[pid] = per[pid] || { id: pid, toTest: 0, retests: 0, past: 0, waiting: 0, oldest: null, q: { toTest: emptyQ(), retests: emptyQ(), past: emptyQ(), waiting: emptyQ() } });
  const age = (r) => ctx.now - new Date(statusSince(r)).getTime();
  ctx.activeReleases.forEach((r) => {
    if (r.assignedQa === user.id && (r.status === 'qa_pending' || r.status === 'qa_in_progress')) {
      const x = get(r.projectId);
      x.toTest += 1;
      bumpQ(x.q.toTest, range, ARRIVED.toTest(r));
      if (slaLevel(r.status, statusSince(r)) === 'over') { x.past += 1; bumpQ(x.q.past, range, ARRIVED.toTest(r)); }
      if (!x.oldest || age(r) > age(x.oldest)) x.oldest = r;
    }
    if (r.status === 'qa_pending' && !r.assignedQa) { const x = get(r.projectId); x.waiting += 1; bumpQ(x.q.waiting, range, ARRIVED.build(r)); }
  });
  ctx.activeBugs.forEach((b) => {
    if (b.status !== 'fixed') return;
    const r = ctx.releaseById[b.releaseId];
    if (r?.assignedQa === user.id) { const x = get(r.projectId); x.retests += 1; bumpQ(x.q.retests, range, ARRIVED.bug(b)); }
  });
  const list = Object.values(per).filter((x) => ctx.projectById[x.id]).sort((a, b) => b.past * 1000 + b.toTest * 10 + b.retests - (a.past * 1000 + a.toTest * 10 + a.retests));
  const cols = [
    { key: 'test', label: 'To test', hint: 'Builds assigned to me now · how many in the period' },
    { key: 'retest', label: 'Re-tests', hint: 'Fixed bugs waiting for me · how many in the period' },
    { key: 'limit', label: 'Past limit', hint: `Over ${SLA_HOURS.qa_pending}h to start or ${SLA_HOURS.qa_in_progress}h in QA` },
    { key: 'waiting', label: 'No tester', hint: 'Builds nobody picked up · how many in the period' },
  ];
  const mx = { toTest: maxOf(list, 'toTest'), retests: maxOf(list, 'retests') };
  const cellFor = (x, k) => {
    const b = (n) => (n === 1 ? 'build' : 'builds');
    if (k === 'test') return x.toTest ? C(x.toTest === mx.toTest && x.toTest >= 3 ? 'warn' : 'neutral', x.toTest === mx.toTest && x.toTest >= 3 ? 'Test first' : 'In queue', qTotal(x.q.toTest), b(qTotal(x.q.toTest)), withOutside(x.q.toTest, x.oldest ? `oldest ${Math.floor(age(x.oldest) / DAY)} days` : ''), meter(x.toTest, mx.toTest)) : C('good', 'Clear', 0, 'builds', 'Nothing to test', 0);
    if (k === 'retest') return x.retests ? C(x.retests >= 20 ? 'risk' : 'warn', x.retests >= 20 ? 'Large backlog' : 'Waiting', qTotal(x.q.retests), 're-tests', withOutside(x.q.retests, 'Fixed by developers'), meter(x.retests, mx.retests)) : C('good', 'Clear', 0, 're-tests', 'None waiting', 0);
    if (k === 'limit') return x.past ? C('risk', 'Over the limit', qTotal(x.q.past), b(qTotal(x.q.past)), withOutside(x.q.past, 'Start or finish these first'), 100) : C('good', 'Within limit', 0, 'builds', 'Nothing over the limit', 0);
    return x.waiting ? C('warn', 'No tester yet', qTotal(x.q.waiting), b(qTotal(x.q.waiting)), withOutside(x.q.waiting, 'Ask your Team Lead or pick it up'), Math.min(100, x.waiting * 34)) : C('neutral', 'None', 0, 'builds', 'All builds have a tester', 0);
  };
  const rows = list.map((x) => ({ id: x.id, label: ctx.projectById[x.id].name, meta: `${projStats[x.id] ? qShort(projStats[x.id].q.blocking) : 0} blocking on the project`, onOpen: () => nav.project(x.id), openTitle: 'Open the project', ref: x, cells: cols.map((c) => cellFor(x, c.key)) }));

  // my decisions in the period (QA questions 9, 10, 18) and builds waiting for sign-off (15)
  const myDecided = ctx.releases.filter((r) => r.assignedQa === user.id && r.qaCompletedAt && inPeriod(range, r.qaCompletedAt));
  // approved = passed; sent back, or closed because a newer build replaced it, = sent back
  const qaPassed = myDecided.filter((r) => r.status === 'approved' || r.status === 'qa_done').length;
  const qaFailed = myDecided.filter((r) => r.status === 'sent_back' || r.status === 'closed').length;
  const signOff = ctx.activeReleases.filter((r) => r.assignedQa === user.id && r.status === 'qa_done').length;
  const myEv = bugEventStats(d.events, (e) => ctx.releaseById[e.releaseId]?.assignedQa === user.id);
  // the project panel from QA's side: my builds to test, my re-tests, builds with no tester (audit stage 5)
  const qaProjectPanel = (x, focus) => {
    const pid = x.id;
    const mine = ctx.activeReleases.filter((r) => r.projectId === pid && r.assignedQa === user.id && (r.status === 'qa_pending' || r.status === 'qa_in_progress')).sort((a, b) => age(b) - age(a));
    const retests = ctx.activeBugs.filter((b) => b.status === 'fixed' && ctx.releaseById[b.releaseId]?.assignedQa === user.id && ctx.releaseById[b.releaseId]?.projectId === pid).sort(byUrgency);
    const waiting = ctx.activeReleases.filter((r) => r.projectId === pid && r.status === 'qa_pending' && !r.assignedQa);
    const name = (y) => releaseLabel(ctx, y);
    const byBuild = {};
    retests.forEach((b) => { byBuild[b.releaseId] = (byBuild[b.releaseId] || 0) + 1; });
    // the same period as the cells: what arrived in it first, older work under its own heading
    const pl = (list, dateOf, verb) => periodLine(countQueue(list, dateOf, range), verb, range);
    const over = mine.filter((r) => slaLevel(r.status, statusSince(r)) === 'over');
    const buildRow = (r) => buildItem(r, nav, { name, extra: `by ${r.submittedBy || '—'}` });
    const answers = {
      test: { title: `Builds for me to test · ${mine.length}`, line: mine.length ? [pl(mine, ARRIVED.toTest, 'assigned'), 'Waited longest first'].filter(Boolean).join(' · ') : 'Nothing to test here', ...queueAnswer(mine, ARRIVED.toTest, range, buildRow) },
      limit: { title: `Past the QA limit · ${x.past}`, line: x.past ? [pl(over, ARRIVED.toTest, 'assigned'), `Over ${SLA_HOURS.qa_pending}h to start or ${SLA_HOURS.qa_in_progress}h in QA`].filter(Boolean).join(' · ') : 'Nothing over the limit', ...queueAnswer(over, ARRIVED.toTest, range, buildRow) },
      retest: { title: `Fixed bugs for me to re-test · ${retests.length}`, line: retests.length ? [pl(retests, ARRIVED.bug, 'reported'), Object.entries(byBuild).map(([rid, n]) => `${name(ctx.releaseById[rid])}: ${n}`).join(' · ')].filter(Boolean).join(' · ') : 'None waiting', ...queueAnswer(retests, ARRIVED.bug, range, (b) => bugItem(b, nav, { build: name, rel: ctx.releaseById[b.releaseId] })) },
      waiting: { title: `Builds with no tester · ${waiting.length}`, line: waiting.length ? [pl(waiting, ARRIVED.build, 'submitted'), 'Ask your Team Lead to assign them, or pick one up'].filter(Boolean).join(' · ') : 'All builds have a tester', ...queueAnswer(waiting, ARRIVED.build, range, buildRow) },
    };
    const needs = [
      mine[0] ? { k: slaLevel(mine[0].status, statusSince(mine[0])) === 'over' ? 'risk' : 'warn', text: `Test ${name(mine[0])} (waiting ${ageText(ageDays(statusSince(mine[0])))})`, label: 'Open the build', onClick: () => nav.release(mine[0].id) } : null,
      retests.length ? { text: `${plural(retests.length, 'fixed bug')} to re-test`, label: 'Open re-tests', onClick: () => nav.go(`/bugs?project=${pid}&qa=${user.id}&status=fixed`) } : null,
    ];
    return projectPanel(projStats[pid], nav, { range, focus, answer: answers[focus], needs });
  };
  const oldest = list.map((x) => x.oldest).filter(Boolean).sort((a, b) => age(b) - age(a))[0];
  const past = list.reduce((n, x) => n + x.past, 0);
  const pastQ = sumQ(list.map((x) => x.q.past));
  const normal = (() => { const s = qaStats.map((r) => r.load).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; })();
  const helpers = qaStats.filter((r) => r.id !== user.id && r.load <= normal).map((r) => ({ label: r.name, detail: `QA · ${r.load} items`, onClick: () => nav.person(r.id) }));
  const summary = (
    <>
      {range.label} · <b>{qTotal(me.q.toTest)}</b>{qTail(me.q.toTest)} builds to test · <b>{qTotal(me.q.retests)}</b>{qTail(me.q.retests)} bugs to re-test · {past ? <St k="risk">{qShort(pastQ)} past the QA limit</St> : 'none past the QA limit'}
      {' · '}QA limit: {SLA_HOURS.qa_pending}h to start
    </>
  );
  return (
    <div className="anim-in hm">
      <HomeHead user={user} who={`QA · ${team?.name || 'no team'}`} summary={summary} loading={loading} controls={<><ScopeFixed>My work</ScopeFixed><PeriodSeg {...periodCtl} /></>} />
      {!loading && (
        <AboveLine
          label="Next up"
          text={oldest ? <>Start with <b>{releaseLabel(ctx, oldest)}</b>: waiting {plural(Math.floor(age(oldest) / DAY), 'day')}{slaLevel(oldest.status, statusSince(oldest)) === 'over' ? ', past the QA limit' : ''}.</> : me.retests ? <>Re-test the <b>{me.retests}</b> fixed bugs waiting for you.</> : 'Your queue is clear.'}
          action={oldest ? <button type="button" style={{ ...primaryButton(false), minHeight: 30, padding: '0 12px', fontSize: 12 }} onClick={() => nav.release(oldest.id)}>Open the build</button>
            : me.retests ? <button type="button" style={{ ...primaryButton(false), minHeight: 30, padding: '0 12px', fontSize: 12 }} onClick={() => nav.go(`/bugs?qa=${user.id}&status=fixed`)}>Open re-tests</button> : null}
        />
      )}
      {!loading && <UnassignedTimeSection user={user} projects={projects} onOpen={(panel) => setCell({ row: null, col: null, panel })} />}
      <Matrix
        head="Project"
        cols={cols}
        rows={rows}
        compact
        loading={loading}
        active={cell && [cell.row, cell.col]}
        onCell={(row, col) => setCell({ row: row.id, col: col.key, panel: qaProjectPanel(row.ref, col.key) })}
        foot={`Projects with builds assigned to you, fixes for you to re-test or builds nobody has picked up.${periodFoot(range)}`}
        empty={{ title: 'No builds waiting.', text: 'Builds appear here when a developer submits one and it is assigned to you.', action: <button type="button" style={ghostButton} onClick={() => nav.page('releases')}>Open Builds</button> }}
      />
      <Strip loading={loading} groups={[
        { k: me.toTest || me.retests ? 'warn' : 'good', title: 'My queue', items: [
          me.toTest ? { label: `${plural(qTotal(me.q.toTest), 'build')} to test`, detail: withOutside(me.q.toTest, past ? `${past} past the limit` : 'all within the limit'), onClick: () => nav.go('/releases?status=qa_pending') } : null,
          me.retests ? { label: `${plural(qTotal(me.q.retests), 'bug')} to re-test`, detail: withOutside(me.q.retests, 'verify or reopen'), onClick: () => nav.go(`/bugs?qa=${user.id}&status=fixed`) } : null,
        ].filter(Boolean), empty: 'Your queue is clear.' },
        { k: 'neutral', title: 'Who could help', items: helpers, empty: 'No other tester on your team has room.' },
        { k: 'good', title: range.label, items: [
          { label: `${plural(me.testedP, 'build')} tested`, detail: `${qaPassed} passed, ${qaFailed} sent back` },
          { label: `${plural(me.verifiedP, 'bug')} verified` },
          { label: `${plural(me.foundP, 'bug')} reported` },
          signOff ? { label: `${plural(signOff, 'build')} waiting for sign-off`, detail: 'passed QA, the Team Lead approves', onClick: () => nav.go('/releases?status=qa_done') } : null,
          // QA questions 7 and 14: bugs I reopened, and how long fixes take on my builds
          { label: `${plural(myEv.reopened, 'bug')} reopened`, detail: fixLine(myEv) },
        ].filter(Boolean) },
      ]} />
      <CellPanel panel={cell?.panel} onClose={() => setCell(null)} />
    </div>
  );
}
