/* Level 4 of the drill-down: one WBS task with everything connected to it.
   /task/<id> → the task, the time logged on it (and on fixing its bugs), the
   builds that carried it, its bugs, and what happened, in one place. */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { card, ghostButton, Avatar, StatusBadge, SeverityBadge, BugStatusBadge } from '@/ui.jsx';
import { Pill, SkeletonList } from '@shared/dashboard-kit.jsx';
import { WBS_STATUSES, formatDuration, isActiveBug } from '@/constants.js';
import { StartWorkButton } from '@features/timer';
import { Breadcrumb } from './drilldown.jsx';

const h1 = { fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: 0, overflowWrap: 'anywhere' };
const h2 = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, margin: 0 };
const muted = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const panel = { ...card, padding: '20px 24px', minWidth: 0 };
const rowBtn = { border: 'none', background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 6px', borderTop: '1px solid var(--color-border-tertiary)', width: '100%', borderRadius: 8 };
const rowDiv = { display: 'flex', alignItems: 'center', gap: 12, padding: '10px 6px', borderTop: '1px solid var(--color-border-tertiary)' };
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
      recent: all.sort((a, b) => new Date(b.log.startedAt || b.log.logDate) - new Date(a.log.startedAt || a.log.logDate)).slice(0, 8),
    };
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <div style={{ maxWidth: 1240, margin: '0 auto' }}><SkeletonList rows={6} /></div>;
  if (q.error || !d) {
    return (
      <div style={{ maxWidth: 1240, margin: '0 auto' }}>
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
  ].filter((e) => e && e.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 14);

  return (
    <div className="anim-in" style={{ maxWidth: 1240, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Breadcrumb items={crumbs} />

      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <h1 style={h1}>{item.title}</h1>
          <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
            {[item.platformType, item.module, item.priority && `${item.priority} priority`].filter(Boolean).join(' · ')}
            {(item.platformType || item.module || item.priority) && ' · '}
            {item.assignedTo ? <>Assigned to <b style={{ color: 'var(--color-text-primary)' }}>{name(item.assignedTo)}</b></> : 'Not assigned'}
            {item.estimatedCompletionDate && ` · due ${item.estimatedCompletionDate}`}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Pill label={status.label} tone={STATUS_TONE[item.status] || 'neutral'} />
          {item.qaApprovedAt && <Pill label="QA signed off" tone="success" />}
          {canTime && <StartWorkButton projectId={item.projectId} work={{ type: 'wbs', itemId: item.id, title: item.title }} label="Start timer" />}
          <button style={ghostButton} onClick={() => onOpenPlan(item.projectId)}>Open in plan</button>
        </div>
      </header>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>

          <section aria-labelledby="task-time" style={panel}>
            <h2 id="task-time" style={h2}>Time</h2>
            <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap', marginTop: 14 }}>
              <div><div style={muted}>On the task</div><div className="tnum" style={{ fontSize: 26, fontWeight: 800 }}>{formatDuration(0, { ms: time.task })}</div></div>
              <div><div style={muted}>Fixing its bugs</div><div className="tnum" style={{ fontSize: 26, fontWeight: 800 }}>{formatDuration(0, { ms: time.bugs })}</div></div>
              <div><div style={muted}>Total</div><div className="tnum" style={{ fontSize: 26, fontWeight: 800 }}>{formatDuration(0, { ms: time.task + time.bugs })}</div></div>
            </div>
            {time.people.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '14px 0 0' }}>No time logged on this task yet.</p>
            ) : (
              <div style={{ marginTop: 12 }}>
                {time.people.map(([id, ms]) => (
                  <div key={id} style={rowDiv}>
                    <Avatar name={name(id)} size={28} />
                    <span style={{ flex: 1, fontSize: 14 }}>{name(id)}</span>
                    <b className="tnum" style={{ fontSize: 14 }}>{formatDuration(0, { ms })}</b>
                  </div>
                ))}
                <details style={{ marginTop: 10 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Latest entries</summary>
                  {time.recent.map(({ log, ms, kind }) => (
                    <div key={log.id + kind} style={{ ...rowDiv, fontSize: 13 }}>
                      <span style={{ width: 96, color: 'var(--color-text-secondary)' }}>{fmtDate(log.startedAt || log.logDate)}</span>
                      <span style={{ flex: 1, minWidth: 0 }}>{name(log.userId)} · {kind}{log.note ? <span style={{ color: 'var(--color-text-tertiary)' }}> · {log.note}</span> : null}{log.status !== 'completed' ? <span style={{ color: 'var(--success)' }}> · running</span> : null}</span>
                      <b className="tnum">{formatDuration(0, { ms })}</b>
                    </div>
                  ))}
                </details>
              </div>
            )}
          </section>

          <section aria-labelledby="task-builds" style={panel}>
            <h2 id="task-builds" style={h2}>Builds with this task · {releases.length}</h2>
            {releases.length === 0 && <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '10px 0 0' }}>No build has included this task yet.</p>}
            <div style={{ marginTop: 8 }}>
              {releases.map((r) => (
                <button key={r.id} className="drill-row" style={rowBtn} onClick={() => onOpenRelease(r.id)}>
                  <b style={{ width: 80, flex: 'none' }}>v{r.version}</b>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>{r.platform} · submitted by {r.submittedById ? name(r.submittedById) : r.submittedBy} · {fmtDate(r.createdAt)}</span>
                  <StatusBadge status={r.status} />
                </button>
              ))}
            </div>
          </section>

          <section aria-labelledby="task-bugs" style={panel}>
            <h2 id="task-bugs" style={h2}>Bugs on this task · {openBugs.length} open of {bugs.length}</h2>
            {bugs.length === 0 && <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '10px 0 0' }}>No bugs reported on this task.</p>}
            <div style={{ marginTop: 8 }}>
              {bugs.map((b) => (
                <button key={b.id} className="drill-row" style={rowBtn} onClick={() => onOpenBug(b.id)}>
                  <SeverityBadge severity={b.severity} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>{b.title}<span style={{ ...muted, marginLeft: 8 }}>{fmtDate(b.createdAt)}</span></span>
                  <BugStatusBadge status={b.status} />
                </button>
              ))}
            </div>
          </section>

          {(item.description || item.devComments) && (
            <section aria-labelledby="task-notes" style={panel}>
              <h2 id="task-notes" style={h2}>Notes</h2>
              {item.description && <p style={{ fontSize: 14, whiteSpace: 'pre-wrap', margin: '10px 0 0' }}>{item.description}</p>}
              {item.devComments && <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', margin: '10px 0 0', color: 'var(--color-text-secondary)' }}><b>Developer note:</b> {item.devComments}</p>}
            </section>
          )}
        </div>

        <aside aria-labelledby="task-history" style={{ ...panel, flex: '1 1 260px' }}>
          <h2 id="task-history" style={h2}>What happened</h2>
          {history.length === 0 && <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '10px 0 0' }}>Nothing yet.</p>}
          <ol style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
            {history.map((e, i) => (
              <li key={i} style={{ fontSize: 13 }}>
                <b style={{ overflowWrap: 'anywhere' }}>{e.text}</b>
                <div style={muted}>{[e.who, fmtDate(e.at)].filter(Boolean).join(' · ')}</div>
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
