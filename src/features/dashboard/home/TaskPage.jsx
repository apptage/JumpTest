/* Level 4 of the drill-down: one WBS task with everything connected to it.
   /task/<id> → the task, the time logged on it (and on fixing its bugs), the
   builds that carried it, its bugs, and what happened, in one place. */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { ghostButton, Avatar, StatusBadge, SeverityBadge, BugStatusBadge } from '@/ui.jsx';
import { Pill, SkeletonList, DataTable } from '@shared/dashboard-kit.jsx';
import { PageToolbar, SummaryStrip, Section } from '@shared/layout-kit.jsx';
import { SEVERITY_ORDER, BUG_STATUS_ORDER } from '@/constants.js';
import { WBS_STATUSES, formatDuration, isActiveBug } from '@/constants.js';
import { StartWorkButton } from '@features/timer';

const h1 = { fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, lineHeight: 1.3, margin: 0, overflowWrap: 'anywhere' };
const muted = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const sub = { fontSize: 12, color: 'var(--color-text-secondary)' };
const smallBtn = { ...ghostButton, padding: '4px 12px', minHeight: 0, fontSize: 12 };
const HISTORY_FIRST = 14;
const DAY = 86_400_000;
const STATUS_TONE = { not_started: 'neutral', in_progress: 'warning', in_qa: 'info', completed: 'success', blocked: 'danger' };

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
// this log's share of the task: its time split evenly over the tasks (or bugs) it covers
function share(log, count, now) {
  const ms = log.status === 'completed' && log.hours != null ? log.hours * 3_600_000 : api.elapsedMs(log, now);
  return ms / Math.max(1, count);
}

export function TaskPage({ taskId, user, projectsById, profilesById, teams, isExecutive, isLead, canManageProject, onOpenCompany, onOpenTeam, onOpenProject, onOpenPlan, onOpenRelease, onOpenBug }) {
  const q = useQuery({ queryKey: ['metrics', 'task', taskId], queryFn: () => api.fetchTaskDetail(taskId), enabled: !!taskId, staleTime: 30_000 });
  const d = q.data;
  const now = Date.now();
  const name = (id) => profilesById[id]?.name || 'Someone';

  const time = useMemo(() => {
    if (!d) return null;
    const onTask = d.logs.map((l) => ({ log: l, ms: share(l, l.itemIds.length || 1, now) }));
    const onBugs = d.bugLogs.map((l) => ({ log: l, ms: share(l, l.bugIds.length || 1, now) * (l.bugIds.filter((b) => d.bugs.some((x) => x.id === b)).length || 1) }));
    const all = [...onTask.map((x) => ({ ...x, kind: 'Working on the task' })), ...onBugs.map((x) => ({ ...x, kind: 'Fixing its bugs' }))];
    const byPerson = {};
    all.forEach((x) => { byPerson[x.log.userId] = (byPerson[x.log.userId] || 0) + x.ms; });
    return {
      task: onTask.reduce((n, x) => n + x.ms, 0),
      bugs: onBugs.reduce((n, x) => n + x.ms, 0),
      people: Object.entries(byPerson).sort((a, b) => b[1] - a[1]),
      entries: all.sort((a, b) => new Date(b.log.startedAt || b.log.logDate) - new Date(a.log.startedAt || a.log.logDate)),
    };
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const [allHistory, setAllHistory] = useState(false);

  if (q.isLoading) return <div><SkeletonList rows={6} /></div>;
  if (q.error || !d) {
    return (
      <div>
        <p style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{q.error ? `Could not load this task: ${q.error.message}` : 'This task was not found, or you do not have access to it.'}</p>
      </div>
    );
  }

  const { item, releases, bugs } = d;
  const project = projectsById[item.projectId];
  const team = project && (teams.find((t) => t.id === project.teamId) || teams.find((t) => t.id === project.cmsTeamId));
  const crumbs = [
    isExecutive && { label: 'Company', onClick: onOpenCompany },
    (isExecutive || isLead) && team && { label: team.name, onClick: () => onOpenTeam(team.id) },
    project && { label: project.name, onClick: () => onOpenProject(project.id) },
    { label: item.title },
  ].filter(Boolean);
  const status = WBS_STATUSES[item.status] || { label: item.status };
  const canTime = item.type !== 'milestone' && item.status !== 'completed'
    && (canManageProject || user.role !== 'Developer' || item.assignedTo === user.id || !item.assignedTo);
  const openBugs = bugs.filter(isActiveBug);

  const history = [
    ...releases.map((r) => ({ at: r.createdAt, text: `v${r.version} submitted`, who: r.submittedById ? name(r.submittedById) : r.submittedBy })),
    ...releases.filter((r) => r.qaCompletedAt && ['approved', 'sent_back'].includes(r.status)).map((r) => ({ at: r.qaCompletedAt, text: `v${r.version} ${r.status === 'approved' ? 'approved by QA' : 'sent back by QA'}`, who: r.assignedQa ? name(r.assignedQa) : '' })),
    ...bugs.map((b) => ({ at: b.createdAt, text: `Bug reported: ${b.title}`, who: b.createdById ? name(b.createdById) : b.createdBy })),
    ...bugs.filter((b) => b.verifiedAt).map((b) => ({ at: b.verifiedAt, text: `Bug fix verified: ${b.title}`, who: b.verifiedById ? name(b.verifiedById) : '' })),
    ...(time && d.logs.length ? [(() => { const first = [...d.logs].sort((a, b) => new Date(a.startedAt || a.logDate) - new Date(b.startedAt || b.logDate))[0]; return { at: first.startedAt || first.logDate, text: 'First time logged', who: name(first.userId) }; })()] : []),
    item.actualCompletionDate && { at: item.actualCompletionDate, text: 'Marked completed', who: '' },
    item.qaApprovedAt && { at: item.qaApprovedAt, text: 'QA signed off', who: item.qaApprovedBy ? name(item.qaApprovedBy) : '' },
  ].filter((e) => e && e.at).sort((a, b) => new Date(b.at) - new Date(a.at));
  const shownHistory = allHistory ? history : history.slice(0, HISTORY_FIRST);

  // the plan's date against what happened: done on time, late, or still open past it
  const due = item.estimatedCompletionDate || null;
  const doneAt = item.actualCompletionDate || null;
  const dayDiff = (a, b) => Math.round((new Date(`${String(a).slice(0, 10)}T00:00`) - new Date(`${String(b).slice(0, 10)}T00:00`)) / DAY);
  const dateCheck = !due ? { value: '—', label: 'no due date set' }
    : doneAt ? (() => { const n = dayDiff(doneAt, due); return n > 0 ? { value: `${n}d late`, tone: 'warning', label: `done ${fmtDate(doneAt)}, due ${fmtDate(due)}` } : { value: n < 0 ? `${-n}d early` : 'On time', tone: 'success', label: `done ${fmtDate(doneAt)}, due ${fmtDate(due)}` }; })()
    : (() => { const n = dayDiff(new Date().toISOString(), due); return n > 0 ? { value: `${n}d over`, tone: 'danger', label: `due ${fmtDate(due)}, not done yet` } : { value: n === 0 ? 'Today' : `${-n}d left`, label: `due ${fmtDate(due)}` }; })();
  const sevRank = (b) => { const i = SEVERITY_ORDER.indexOf(b.severity); return i < 0 ? 9 : i; };

  return (
    <div className="anim-in" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageToolbar
        breadcrumb={crumbs}
        actions={<>
          <button style={ghostButton} onClick={() => onOpenPlan(item.projectId)}>Open in plan</button>
          {canTime && <StartWorkButton projectId={item.projectId} work={{ type: 'wbs', itemId: item.id, title: item.title }} label="Start timer" />}
        </>}
      />

      <header style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px 12px', flexWrap: 'wrap' }}>
          <h1 style={h1}>{item.title}</h1>
          <Pill label={status.label} tone={STATUS_TONE[item.status] || 'neutral'} />
          {item.qaApprovedAt && <Pill label="QA signed off" tone="success" />}
        </div>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          {[item.platformType, item.module, item.priority && `${item.priority} priority`].filter(Boolean).join(' · ')}
          {(item.platformType || item.module || item.priority) && ' · '}
          {item.assignedTo ? <>Assigned to <b style={{ color: 'var(--text)', fontWeight: 600 }}>{name(item.assignedTo)}</b></> : 'Not assigned'}
        </div>
        {item.description && <p style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap', margin: '6px 0 0', maxWidth: 900 }}>{item.description}</p>}
        {item.devComments && <p style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', margin: 0, maxWidth: 900, color: 'var(--color-text-secondary)' }}><b style={{ color: 'var(--text)' }}>Developer note:</b> {item.devComments}</p>}
      </header>

      <SummaryStrip
        items={[
          { label: 'on the task', value: formatDuration(0, { ms: time.task }) },
          { label: 'fixing its bugs', value: formatDuration(0, { ms: time.bugs }) },
          { label: 'total time', value: formatDuration(0, { ms: time.task + time.bugs }) },
          { label: `people · ${time.entries.length} entries`, value: time.people.length },
          { label: dateCheck.label, value: dateCheck.value, tone: dateCheck.tone, title: 'The task’s estimated completion date against when it was done' },
          { label: `open bugs of ${bugs.length}`, value: openBugs.length, tone: openBugs.length ? 'danger' : undefined },
          { label: 'builds', value: releases.length },
        ]}
      />

      <div className="lk-detail-grid">
        <div className="lk-detail-main">
          <Section title="Bugs on this task" count={bugs.length} flush>
            <DataTable
              bare
              rows={bugs}
              rowKey={(b) => b.id}
              defaultSort={{ label: 'Severity', dir: 1 }}
              onRowClick={(b) => onOpenBug(b.id)}
              empty="No bugs reported on this task."
              columns={[
                { label: 'Bug', sort: (b) => b.title || '', render: (b) => <span style={{ fontWeight: 500 }}>{b.title}</span> },
                { label: 'Severity', sort: sevRank, render: (b) => <SeverityBadge severity={b.severity} /> },
                { label: 'Status', sort: (b) => BUG_STATUS_ORDER.indexOf(b.status), render: (b) => <BugStatusBadge status={b.status} /> },
                { label: 'Reported', hide: 'phone', sort: (b) => -new Date(b.createdAt).getTime(), render: (b) => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(b.createdAt)}<span style={{ ...sub, display: 'block' }}>{b.createdById ? name(b.createdById) : b.createdBy}</span></span> },
                { label: 'Verified', hide: 'laptop', sort: (b) => (b.verifiedAt ? -new Date(b.verifiedAt).getTime() : 1), render: (b) => (b.verifiedAt ? <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(b.verifiedAt)}</span> : <span style={muted}>—</span>) },
              ]}
            />
          </Section>

          <Section title="Builds with this task" count={releases.length} flush>
            <DataTable
              bare
              rows={releases}
              rowKey={(r) => r.id}
              defaultSort={{ label: 'Submitted', dir: 1 }}
              onRowClick={(r) => onOpenRelease(r.id)}
              empty="No build has included this task yet."
              columns={[
                { label: 'Version', sort: (r) => r.version || '', render: (r) => <b style={{ fontWeight: 600 }}>v{r.version}</b> },
                { label: 'Platform', hide: 'phone', sort: (r) => r.platform || '', render: (r) => r.platform || <span style={muted}>—</span> },
                { label: 'Status', sort: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> },
                { label: 'Submitted', sort: (r) => -new Date(r.createdAt).getTime(), render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt)}<span style={{ ...sub, display: 'block' }}>{r.submittedById ? name(r.submittedById) : r.submittedBy}</span></span> },
                { label: 'QA', hide: 'laptop', render: (r) => (r.assignedQa ? name(r.assignedQa) : <span style={muted}>Unassigned</span>) },
              ]}
            />
          </Section>

          <Section title="Time entries" count={time.entries.length} flush>
            <DataTable
              bare
              rows={time.entries}
              rowKey={(x) => x.log.id + x.kind}
              pageSize={10}
              defaultSort={{ label: 'Date', dir: 1 }}
              empty="No time logged on this task yet."
              columns={[
                { label: 'Date', sort: (x) => -new Date(x.log.startedAt || x.log.logDate).getTime(), render: (x) => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(x.log.startedAt || x.log.logDate)}</span> },
                { label: 'Who', sort: (x) => name(x.log.userId), render: (x) => name(x.log.userId) },
                { label: 'On', sort: (x) => x.kind, render: (x) => <span style={{ whiteSpace: 'nowrap' }}>{x.kind}{x.log.status !== 'completed' ? <span style={{ color: 'var(--success)' }}> · running</span> : null}</span> },
                { label: 'Note', hide: 'laptop', render: (x) => (x.log.note ? <span style={{ ...sub, whiteSpace: 'pre-wrap' }}>{x.log.note}</span> : <span style={muted}>—</span>) },
                { label: 'Time', align: 'right', sort: (x) => x.ms, render: (x) => <b className="tnum">{formatDuration(0, { ms: x.ms })}</b> },
              ]}
            />
          </Section>
        </div>

        <aside className="lk-detail-side">
          <Section title="Who worked on it" count={time.people.length} flush>
            {time.people.length === 0 ? (
              <div style={{ padding: '0 16px 16px', fontSize: 13, color: 'var(--color-text-secondary)' }}>No time logged yet.</div>
            ) : (
              <DataTable
                bare
                rows={time.people}
                rowKey={([id]) => id}
                columns={[
                  { label: 'Person', render: ([id]) => <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Avatar name={name(id)} size={24} />{name(id)}</span> },
                  { label: 'Time', align: 'right', render: ([, ms]) => <b className="tnum">{formatDuration(0, { ms })}</b> },
                ]}
              />
            )}
          </Section>

          <Section title="What happened" count={history.length}>
            {history.length === 0 && <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Nothing yet.</div>}
            <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {shownHistory.map((e, i) => (
                <li key={i} style={{ fontSize: 13 }}>
                  <b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{e.text}</b>
                  <div style={muted}>{[e.who, fmtDate(e.at)].filter(Boolean).join(' · ')}</div>
                </li>
              ))}
            </ol>
            {history.length > HISTORY_FIRST && (
              <button style={{ ...smallBtn, marginTop: 12 }} onClick={() => setAllHistory((v) => !v)}>{allHistory ? 'Show fewer' : `Show all ${history.length}`}</button>
            )}
          </Section>
        </aside>
      </div>
    </div>
  );
}
