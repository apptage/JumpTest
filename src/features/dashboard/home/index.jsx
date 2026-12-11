/* DashboardHome — one page per role, built to answer in seconds:
   what is happening, what needs attention, and what to do next.
     Admin      → organisation health, bottlenecks, risks, team workload
     Team Lead  → the team's progress, each member's load, decisions waiting on them
     Project Manager → the Admin view (they manage every project)
     Developer  → my bugs, my tasks, my builds
     QA         → my test queue and re-tests */
import { useMetricsData, daysAgo } from '@shared/useMetricsData.js';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { ghostButton, primaryButton } from '@/ui.jsx';
import { PageToolbar } from '@shared/layout-kit.jsx';
import { greeting, statusSince } from '@shared/ui-kit.jsx';
import { SEVERITIES, BUG_STATUSES, slaLevel, isBlockingSeverity, hasCms, formatDuration } from '@/constants.js';
import { IconPackage, IconUpload } from '@/icons.jsx';
import {
  buildContext, normaliseTasks, sortTasks, isOverdue, dueSoon, releaseFlow, bugFlow, weeklyTrend,
  passRate30, turnaround30, projectHealth, peopleWorkload, bugOwnerId, releaseLabel, ageDays, ageText,
  attentionForAdmin, attentionForLead, attentionForDeveloper, attentionForQa, STATUS_LABEL,
} from './metrics.js';
import { Kpi, KpiRow, AttentionList, WhereWorkWaits, WeeklyBars, ProjectHealth, PeopleWorkload, ItemList, HomeLoading } from './widgets.jsx';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const RELEASE_TONE = { qa_pending: 'warning', qa_in_progress: 'info', qa_done: 'info', approved: 'success', sent_back: 'danger', closed: 'neutral' };
const BUG_TONE = { open: 'danger', in_progress: 'info', disputed: 'warning', fixed: 'info', pending_tl: 'info', verified: 'success' };
const ROLE_LABEL = { Admin: 'Admin', Manager: 'Manager', 'Team Lead': 'Team Lead', 'Project Manager': 'Project Manager', Developer: 'Developer', QA: 'QA' };

function passCaption(p) {
  if (p.pct == null) return 'No builds decided in the last 30 days';
  const vs = p.change == null ? '' : ` · ${p.change >= 0 ? '▲' : '▼'} ${Math.abs(p.change)} pts vs previous 30 days`;
  return `Target 75%${vs}`;
}
const PASS_TIP = 'Builds approved first time (without being sent back), last 30 days. Target 75%.';
const passTone = (p) => (p.pct == null ? 'neutral' : p.pct >= 75 ? 'success' : p.pct >= 55 ? 'warning' : 'danger');

/* ---------- list item builders ---------- */
function bugItems(ctx, bugs, onOpenRelease) {
  const rank = { critical: 0, major: 1, minor: 2 };
  return bugs
    .slice()
    .sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3) || new Date(a.createdAt) - new Date(b.createdAt))
    .map((b) => {
      const r = ctx.releaseById[b.releaseId];
      const age = ageDays(b.createdAt, ctx.now);
      return {
        key: b.id,
        title: b.title,
        meta: `${r ? releaseLabel(ctx, r) : 'Release'} · ${SEVERITIES[b.severity]?.label || b.severity} · reported ${ageText(age)} ago`,
        dot: SEVERITIES[b.severity]?.color,
        pill: { label: BUG_STATUSES[b.status]?.label || b.status, tone: BUG_TONE[b.status] || 'neutral' },
        flag: age >= 5 ? 'Overdue' : null,
        onClick: () => onOpenRelease(b.releaseId),
      };
    });
}
function taskItems(ctx, tasks, onNavigate, onOpenTask) {
  return sortTasks(tasks, ctx.now).map((t) => {
    const project = ctx.projectById[t.projectId]?.name || 'Project';
    const dueTxt = t.due ? `due ${t.due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'no due date';
    const late = isOverdue(t, ctx.now);
    const days = t.due ? Math.ceil((t.due.getTime() - ctx.now) / 86_400_000) : null;
    return {
      key: t.id,
      title: t.title,
      meta: [project, t.kind === 'cms' ? 'CMS task' : 'WBS', t.priority && `${t.priority} priority`, dueTxt].filter(Boolean).join(' · '),
      dot: t.priority === 'High' ? 'var(--danger)' : t.priority === 'Medium' ? 'var(--warning)' : 'var(--color-border-primary)',
      pill: { label: t.statusLabel, tone: t.state === 'blocked' ? 'danger' : t.state === 'doing' ? 'warning' : t.state === 'review' ? 'info' : 'neutral' },
      flag: late ? 'Overdue' : dueSoon(t, ctx.now) ? (days <= 1 ? 'Due tomorrow' : `Due in ${days} days`) : null,
      onClick: () => (t.kind === 'wbs' && onOpenTask ? onOpenTask(t.id.slice(2)) : onNavigate(t.kind === 'cms' ? 'projecthub' : 'wbs')),
    };
  });
}
function releaseItems(ctx, releases, onOpenRelease, { showQa = true } = {}) {
  const rank = { sent_back: 0, qa_pending: 1, qa_in_progress: 2, qa_done: 3, approved: 4 };
  return releases
    .slice()
    .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || new Date(statusSince(a)) - new Date(statusSince(b)))
    .map((r) => {
      const qa = r.assignedQa ? ctx.profileById[r.assignedQa]?.name : null;
      const since = ageText(ageDays(statusSince(r), ctx.now));
      return {
        key: r.id,
        title: releaseLabel(ctx, r),
        meta: [`${STATUS_LABEL(r.status)} for ${since}`, showQa && (qa ? `tester: ${qa}` : r.status === 'qa_pending' ? 'no tester yet' : null), r.platform].filter(Boolean).join(' · '),
        pill: { label: STATUS_LABEL(r.status), tone: RELEASE_TONE[r.status] || 'neutral' },
        flag: slaLevel(r.status, statusSince(r)) === 'over' ? 'Overdue' : null,
        onClick: () => onOpenRelease(r.id),
      };
    });
}

/* time logged in the last 7 days for these people: { [id]: hours } (null = not available) */
function useWeekHours(ids) {
  const key = [...ids].sort().join(',');
  const q = useQuery({ queryKey: ['metrics', 'teamTime', key], queryFn: () => api.fetchUserTimeTotals(ids), enabled: ids.length > 0, staleTime: 60_000 });
  return useMemo(() => {
    if (!q.data) return { ready: !ids.length || q.isError || q.data === null, byId: null, total: null };
    const byId = Object.fromEntries(ids.map((id) => [id, q.data[id]?.hoursWeek || 0]));
    return { ready: true, byId, total: Object.values(byId).reduce((a, b) => a + b, 0) };
  }, [q.data, q.isError]); // eslint-disable-line react-hooks/exhaustive-deps
}
const hoursText = (h) => (!h.ready ? '…' : h.total == null ? '—' : formatDuration(h.total));

/* ---------- role views ---------- */
function LeadView({ header, ctx, me, go, onOpenRelease, onOpenProject, onNavigate }) {
  const team = useMemo(() => ctx.profiles.filter((p) => p.teamId && p.teamId === me.teamId), [ctx, me.teamId]);
  const people = useMemo(() => peopleWorkload(ctx, team), [ctx, team]);
  const attention = useMemo(() => attentionForLead(ctx, { me, people }), [ctx, me, people]);
  const healthQ = useProjectHealth(useMemo(() => ctx.projects.map((p) => p.id), [ctx.projects]));
  const health = useMemo(() => projectHealth(ctx, ctx.projects, healthQ.byId), [ctx, healthQ.byId]);
  const rf = useMemo(() => releaseFlow(ctx), [ctx]);
  const bf = useMemo(() => bugFlow(ctx), [ctx]);
  const trend = useMemo(() => weeklyTrend(ctx, 'bugs'), [ctx]);
  const trendBuilds = useMemo(() => weeklyTrend(ctx, 'builds'), [ctx]);
  const pass = passRate30(ctx);
  const decisions = ctx.activeBugs.filter((b) => b.status === 'pending_tl');
  const waiting = rf.stages[0].count + rf.stages[1].count + rf.stages[2].count;
  const overdueQa = rf.stages.reduce((n, s) => n + s.overdue, 0);
  const blocking = ctx.activeBugs.filter((b) => isBlockingSeverity(b.severity)).length;
  const overdueTasks = ctx.tasks.filter((t) => isOverdue(t, ctx.now)).length;
  const activeTasks = ctx.tasks.filter((t) => t.state === 'doing').length;
  const blockedTasks = ctx.tasks.filter((t) => t.state === 'blocked').length;
  const sentBack = ctx.activeReleases.filter((r) => r.status === 'sent_back').length;
  const retests = ctx.activeBugs.filter((b) => b.status === 'fixed').length;
  const hours = useWeekHours(useMemo(() => team.map((p) => p.id), [team]));
  const quiet = hours.byId ? team.filter((p) => !hours.byId[p.id]).length : null;
  return (
    <>
      {header(attention)}
      <>
        {/* the team's plan and time first, then what waits on QA */}
        <KpiRow>
          <Kpi label="tasks in progress" value={activeTasks} caption={blockedTasks ? `${blockedTasks} blocked` : 'None blocked'} tone={blockedTasks ? 'warning' : 'neutral'} onClick={() => onNavigate('wbs')} />
          <Kpi label="overdue tasks" value={overdueTasks} caption={overdueTasks ? 'Past their estimated date' : 'Everything on schedule'} tone={overdueTasks ? 'warning' : 'success'} onClick={() => onNavigate('wbs')} />
          <Kpi label="logged this week" value={hoursText(hours)} caption={quiet == null ? 'By your team, last 7 days' : quiet ? `${plural(quiet, 'person', 'people')} logged nothing` : 'Everyone logged time'} tone={quiet ? 'warning' : 'neutral'} />
          <Kpi label="decisions for you" value={decisions.length} caption={decisions.length ? 'Bug closures to approve or reject' : 'You are all caught up'} tone={decisions.length ? 'danger' : 'success'} onClick={() => onNavigate('bugs')} />
          <Kpi label="builds in QA" value={waiting} caption={[overdueQa ? `${overdueQa} past the QA time limit` : 'All within the time limit', sentBack && `${sentBack} sent back`].filter(Boolean).join(' · ')} tone={overdueQa || sentBack ? 'warning' : 'success'} onClick={() => onNavigate('releases')} />
          <Kpi label="open bugs" value={ctx.activeBugs.length} caption={[blocking ? `${blocking} blocking approval` : 'None blocking', retests && `${retests} to re-test`].filter(Boolean).join(' · ')} tone={blocking ? 'danger' : 'success'} onClick={() => onNavigate('bugs')} />
          <Kpi label="first-time pass" value={pass.pct == null ? '–' : `${pass.pct}%`} caption={passCaption(pass)} title={PASS_TIP} tone={passTone(pass)} onClick={() => onNavigate('analytics')} />
        </KpiRow>
        <div className="home-2col">
          <ProjectHealth health={health} onOpenProject={onOpenProject} onNavigate={onNavigate} title="Your team's projects" />
          <AttentionList items={attention} onAction={go} />
        </div>
        <PeopleWorkload rows={people} title="Your team" hoursById={hours.byId} subtitle="Pending work per person against the typical person on your team, and the time each logged in the last 7 days." />
        <WhereWorkWaits releaseFlow={rf} bugFlow={bf} onNavigate={onNavigate} />
        <div className="home-2col">
          <WeeklyBars trend={trend} mode="bugs" />
          <WeeklyBars trend={trendBuilds} mode="builds" />
        </div>
      </>
    </>
  );
}

function DeveloperView({ header, ctx, me, go, onOpenRelease, onNavigate, onOpenTask }) {
  const attention = useMemo(() => attentionForDeveloper(ctx, { me }), [ctx, me]);
  const myBugs = ctx.activeBugs.filter((b) => bugOwnerId(ctx, b) === me.id && ['open', 'in_progress', 'disputed'].includes(b.status));
  const blocking = myBugs.filter((b) => isBlockingSeverity(b.severity)).length;
  const myTasks = ctx.tasks.filter((t) => t.assignedTo === me.id);
  const overdue = myTasks.filter((t) => isOverdue(t, ctx.now)).length;
  const myBuilds = ctx.activeReleases.filter((r) => r.submittedById === me.id && r.status !== 'approved');
  const recentApproved = ctx.activeReleases.filter((r) => r.submittedById === me.id && r.status === 'approved' && ageDays(r.qaCompletedAt || r.statusChangedAt, ctx.now) <= 14);
  const inQa = myBuilds.filter((r) => ['qa_pending', 'qa_in_progress', 'qa_done'].includes(r.status));
  const sentBack = myBuilds.filter((r) => r.status === 'sent_back').length;
  const pass = passRate30(ctx, ctx.releases.filter((r) => r.submittedById === me.id));
  const doing = myTasks.filter((t) => t.state === 'doing').length;
  const blockedTasks = myTasks.filter((t) => t.state === 'blocked').length;
  const hours = useWeekHours(useMemo(() => [me.id], [me.id]));
  return (
    <>
      {header(attention)}
      <>
        {/* my tasks and my time first, then bugs and builds */}
        <KpiRow>
          <Kpi label="my open tasks" value={myTasks.length} caption={[overdue ? `${overdue} overdue` : myTasks.length ? 'None overdue' : 'Nothing assigned to you', doing && `${doing} in progress`, blockedTasks && `${blockedTasks} blocked`].filter(Boolean).join(' · ')} tone={overdue ? 'danger' : 'neutral'} onClick={() => onNavigate('wbs')} />
          <Kpi label="logged this week" value={hoursText(hours)} caption="Your time, last 7 days" />
          <Kpi label="bugs to fix" value={myBugs.length} caption={blocking ? `${blocking} blocking your builds` : myBugs.length ? 'None blocking approval' : 'No bugs on your builds'} tone={blocking ? 'danger' : myBugs.length ? 'warning' : 'success'} onClick={() => onNavigate('bugs')} />
          <Kpi label="builds in QA" value={inQa.length} caption={inQa.length ? 'Waiting on QA' : 'Nothing in QA'} onClick={() => onNavigate('releases')} />
          <Kpi label="sent back to you" value={sentBack} caption={sentBack ? 'Fix and submit again' : 'Nothing sent back'} tone={sentBack ? 'danger' : 'success'} onClick={() => onNavigate('releases')} />
          <Kpi label="first-time pass" value={pass.pct == null ? '–' : `${pass.pct}%`} caption={passCaption(pass)} title={PASS_TIP} tone={passTone(pass)} />
        </KpiRow>
        <ItemList title="My tasks" subtitle="Overdue and high priority first." items={taskItems(ctx, myTasks, onNavigate, onOpenTask)} empty="No tasks assigned to you." onMore={() => onNavigate('wbs')} moreLabel="Open WBS" />
        <div className="home-2col">
          <ItemList title="Bugs to fix" subtitle="On builds you submitted. Most severe first." items={bugItems(ctx, myBugs, onOpenRelease)} empty="No open bugs on your builds." onMore={() => onNavigate('bugs')} moreLabel="All bugs" />
          <AttentionList items={attention} onAction={go} emptyText="You have no urgent work. Pick up your next task above." />
        </div>
        <ItemList
          title="My builds"
          subtitle={recentApproved.length ? `${plural(recentApproved.length, 'build')} approved in the last 2 weeks.` : 'Builds you submitted that are not approved yet.'}
          items={releaseItems(ctx, myBuilds, onOpenRelease)}
          empty="All your builds are approved."
          onMore={() => onNavigate('releases')}
          moreLabel="All builds"
        />
      </>
    </>
  );
}

function QaView({ header, ctx, me, go, onOpenRelease, onNavigate }) {
  const attention = useMemo(() => attentionForQa(ctx, { me }), [ctx, me]);
  const mine = ctx.activeReleases.filter((r) => r.assignedQa === me.id && ['qa_pending', 'qa_in_progress', 'qa_done'].includes(r.status));
  const unassigned = ctx.activeReleases.filter((r) => r.status === 'qa_pending' && !r.assignedQa);
  const retest = ctx.activeBugs.filter((b) => b.status === 'fixed' && (ctx.releaseById[b.releaseId]?.assignedQa === me.id || b.createdById === me.id));
  // same rule as the attention list: sign-off waits are listed separately
  const overdue = mine.filter((r) => r.status !== 'qa_done' && slaLevel(r.status, statusSince(r)) === 'over').length;
  const tested7 = ctx.releases.filter((r) => r.assignedQa === me.id && r.qaCompletedAt && ageDays(r.qaCompletedAt, ctx.now) < 7).length;
  const bf = bugFlow(ctx);
  const rf = releaseFlow(ctx);
  const sentBack7 = ctx.releases.filter((r) => r.assignedQa === me.id && r.status === 'sent_back' && r.qaCompletedAt && ageDays(r.qaCompletedAt, ctx.now) < 7).length;
  const blocking = ctx.activeBugs.filter((b) => isBlockingSeverity(b.severity) && ctx.releaseById[b.releaseId]?.assignedQa === me.id).length;
  const hours = useWeekHours(useMemo(() => [me.id], [me.id]));
  return (
    <>
      {header(attention)}
      <>
        <KpiRow>
          <Kpi label="assigned to me" value={mine.length} caption={overdue ? `${overdue} past the QA time limit` : mine.length ? 'All within the time limit' : 'Nothing assigned'} tone={overdue ? 'danger' : 'neutral'} onClick={() => onNavigate('releases')} />
          <Kpi label="fixes to re-test" value={retest.length} caption="Developers say these are fixed" tone={retest.length ? 'warning' : 'success'} onClick={() => onNavigate('bugs')} />
          <Kpi label="waiting for a tester" value={unassigned.length} caption="Builds nobody has picked up" tone={unassigned.length ? 'warning' : 'success'} onClick={() => onNavigate('releases')} />
          <Kpi label="blocking bugs" value={blocking} caption="Open on builds you test" tone={blocking ? 'danger' : 'success'} onClick={() => onNavigate('bugs')} />
          <Kpi label="tested this week" value={tested7} caption={sentBack7 ? `${sentBack7} sent back` : 'Builds you finished, last 7 days'} />
          <Kpi label="logged this week" value={hoursText(hours)} caption="Your time, last 7 days" />
        </KpiRow>
        <div className="home-2col">
          <ItemList title="My test queue" subtitle="Oldest first." items={releaseItems(ctx, [...mine, ...unassigned], onOpenRelease)} empty="No builds waiting for testing." onMore={() => onNavigate('releases')} />
          <ItemList title="Bugs to re-test" subtitle="Verify the fix or reopen the bug." items={bugItems(ctx, retest, onOpenRelease)} empty="No fixes waiting for re-test." onMore={() => onNavigate('bugs')} />
        </div>
        <div className="home-2col">
          <AttentionList items={attention} onAction={go} emptyText="Your queue is clear." />
          <WhereWorkWaits releaseFlow={rf} bugFlow={bf} onNavigate={onNavigate} />
        </div>
      </>
    </>
  );
}

/* ---------- page ---------- */
/* The 30-day rates compare with the 30 days before, and the trend covers 8
   weeks, so the page loads 63 days of releases and bugs plus all live work.
   releases / bugs: the lists loaded at sign-in, used until that load is back. */
const HOME_WINDOW_DAYS = 63;
export function DashboardHome({
  scopeProjectIds = null, releases, bugs, projects, profiles, teams = [], user, teamName, canSubmit,
  onSubmit, onOpenRelease, onOpenProject, onNavigate, onOpenTask = null,
}) {
  const fallback = useMemo(() => (releases || bugs ? { releases: releases || [], bugs: bugs || [] } : null), [releases, bugs]);
  const data = useMetricsData({ scopeProjectIds, since: daysAgo(HOME_WINDOW_DAYS), fallback });
  const role = user?.role || 'Developer';
  const projectIds = useMemo(() => projects.map((p) => p.id).sort(), [projects]);
  const wantsTasks = role !== 'QA' && projectIds.length > 0;
  const idsKey = projectIds.join(',');
  const wbsQ = useQuery({ queryKey: ['dashboardWbs', 'open', user?.id, idsKey], queryFn: () => api.fetchOpenWbsItemsForProjects(projectIds.filter((id) => projects.find((p) => p.id === id)?.type !== 'cms')), enabled: wantsTasks, staleTime: 60_000 });
  const cmsQ = useQuery({ queryKey: ['dashboardCms', 'open', user?.id, idsKey], queryFn: () => api.fetchOpenCmsTasksForProjects(projectIds.filter((id) => hasCms(projects.find((p) => p.id === id)))), enabled: wantsTasks, staleTime: 60_000 });
  const tasks = useMemo(() => normaliseTasks(wbsQ.data || [], cmsQ.data || []), [wbsQ.data, cmsQ.data]);
  const ctx = useMemo(() => buildContext({ releases: data.releases, bugs: data.bugs, projects, profiles, tasks }), [data.releases, data.bugs, projects, profiles, tasks]);

  const go = (action) => {
    if (action.release) onOpenRelease(action.release);
    else if (action.page) onNavigate(action.page);
  };
  const props = { ctx, me: user, teams, go, onOpenRelease, onOpenProject, onNavigate, onOpenTask };
  const tasksLoading = data.loading || (wantsTasks && (wbsQ.isLoading || cmsQ.isLoading));
  const header = (attention) => (
    <HomeHeader user={user} teamName={teamName} canSubmit={canSubmit} onSubmit={onSubmit} onNavigate={onNavigate} attention={attention} loading={tasksLoading} />
  );
  // Admins, Managers and Project Managers get the Company home instead (drilldown.jsx)
  const View = role === 'Team Lead' ? LeadView : role === 'QA' ? QaView : DeveloperView;
  return (
    <div className="anim-in home">
      <HomeLoading.Provider value={!!data.loading}>
        <View {...props} header={header} />
      </HomeLoading.Provider>
    </div>
  );
}

function HomeHeader({ user, teamName, canSubmit, onSubmit, onNavigate, attention, loading }) {
  const firstName = (user?.name || '').split(/[\s_]+/)[0] || 'there';
  const urgent = attention.filter((a) => a.level === 'over').length;
  const total = attention.length;
  const summary = total === 0
    ? 'Nothing needs your attention right now.'
    : urgent
      ? `${plural(urgent, 'urgent item')}${total - urgent ? ` and ${plural(total - urgent, 'other item')}` : ''} ${total === 1 ? 'needs' : 'need'} your attention.`
      : `${plural(total, 'item')} ${total === 1 ? 'needs' : 'need'} your attention. Nothing urgent.`;
  return (
    <div>
      <PageToolbar
        actions={<>
          <button style={{ ...ghostButton, display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={() => onNavigate('releases')}>
            <IconPackage size={15} /> All builds
          </button>
          {canSubmit && (
            <button style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={onSubmit}>
              <IconUpload size={15} /> Submit a build
            </button>
          )}
        </>}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px 12px', flexWrap: 'wrap' }}>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, margin: 0, lineHeight: 1.3 }}>
              {greeting()}, {firstName}
            </h1>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
              {ROLE_LABEL[user?.role] || user?.role}{teamName ? ` · ${teamName}` : ''}
            </span>
          </div>
          <p style={{ fontSize: 13, margin: '2px 0 0', color: urgent ? 'var(--danger)' : 'var(--color-text-secondary)', fontWeight: urgent ? 600 : 400 }}>
            {/* no "nothing needs your attention" until the numbers are in */}
            {loading ? <span style={{ color: 'var(--color-text-tertiary)', fontWeight: 400 }}>Checking what needs your attention…</span> : summary}
          </p>
        </div>
      </PageToolbar>
    </div>
  );
}
