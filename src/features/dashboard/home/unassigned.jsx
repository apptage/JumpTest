/* Unassigned time (design-plans/time-log-reports-plan.md, stage 2).

   Time logged as Alpha development, Backend development or Beta integration
   because the right WBS task wasn't in the plan yet. The person who logged it
   moves it to the task once it's there (and can move it back). Hours, dates and
   times never change; the original category is kept (202612310009).

   Developer and QA Home: a "Time to move to WBS tasks" section, shown only when
   there is unassigned time, opening this side panel.
   Team Lead, PM, Manager and Admin Home (stage 4): one chip with the hours and
   how many people have them, opening who has it (and, for the department, on
   which projects). They can't move anyone's time; they ask, or add the task. */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/api.js';
import { primaryButton, ghostButton } from '@/ui.jsx';
import { hasWbs, formatDuration as fmtH } from '@/constants.js';
import { TaskGroups } from '@shared/TaskGroups.jsx';
import { OTHER_WORK, wbsTaskRule } from '@features/timer/WorkPicker.jsx';
import { Items, Note, St, Facts, Bars, AboveLine } from './matrix.jsx';
import { fmtHours } from '@features/analytics/time-report-model.js';
import { plural } from './model.js';

const labelText = (k) => (OTHER_WORK.find(([x]) => x === k) || [null, 'Other work'])[1];
const dayText = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const sumH = (list) => list.reduce((n, l) => n + l.hours, 0);

// the person's own unassigned logs, plus the ones they moved (to move back)
export function useUnassignedTime(user) {
  return useQuery({
    queryKey: ['unassignedTime', user?.id, 'mine'],
    queryFn: () => api.fetchUnassignedTime({ includeMoved: true }),
    enabled: !!user?.id,
    staleTime: 60000,
    select: (rows) => rows.filter((r) => r.userId === user.id),
  });
}

/* The Home section: one line, only when there's unassigned time */
export function UnassignedTimeSection({ user, projects, onOpen }) {
  const q = useUnassignedTime(user);
  const open = (q.data || []).filter((l) => !l.moved);
  if (!open.length) return null;
  const nProj = new Set(open.map((l) => l.projectId)).size;
  const row = {
    key: 'unassigned',
    label: `${fmtH(sumH(open))} – Not assigned to any WBS task`,
    note: `${plural(open.length, 'time log')} on ${plural(nProj, 'project')} · move them to their tasks once the tasks are in the WBS`,
    tag: 'Move to tasks',
    tagK: 'warn',
    onClick: () => onOpen(unassignedPanel({ user, projects })),
  };
  return (
    <section className="hm-panel" style={{ padding: 16 }} aria-label="Time to move to WBS tasks">
      <Items title="Time to move to WBS tasks" rows={[row]} count={false} />
    </section>
  );
}

export const unassignedPanel = ({ user, projects }) => ({
  title: 'Time not on a WBS task',
  sub: 'Alpha development, Backend development and Beta integration',
  body: <UnassignedTimeBody user={user} projects={projects} />,
});

function UnassignedTimeBody({ user, projects }) {
  const q = useUnassignedTime(user);
  const [moving, setMoving] = useState(null); // log id with the task list open
  const projectById = useMemo(() => Object.fromEntries((projects || []).map((p) => [p.id, p])), [projects]);
  const rows = q.data || [];
  const open = rows.filter((l) => !l.moved);
  const moved = rows.filter((l) => l.moved);
  const byProject = [];
  open.forEach((l) => {
    const g = byProject.find((x) => x.id === l.projectId);
    if (g) g.logs.push(l); else byProject.push({ id: l.projectId, logs: [l] });
  });

  if (q.isPending) return <span className="hm-muted">Loading…</span>;
  if (q.isError) return <Note>Couldn’t load your time logs. Close this panel and try again.</Note>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>
        You logged this time before its task was in the WBS. When the task is there, move the time to it so it counts towards the task.
        Hours and dates stay the same. If the task isn’t there yet, ask your Team Lead or PM to add it.
      </Note>
      {!open.length && <span className="hm-muted">Nothing left to move. All your time is on its tasks.</span>}
      {byProject.map((g) => (
        <div key={g.id} className="hm-items">
          <p className="hm-sec-t">{projectById[g.id]?.name || 'Project'}<span className="hm-muted"> · {fmtH(sumH(g.logs))}</span></p>
          {g.logs.map((l) => (
            <div key={l.id} style={{ borderTop: '1px solid var(--color-border-tertiary)' }}>
              <div className="hm-item-row" style={{ borderTop: 0 }}>
                <span className="hm-item-main">
                  <span className="hm-lk-static">{labelText(l.label)} · {fmtH(l.hours)}</span>
                  <span className="hm-item-note">{[dayText(l.logDate), l.startedAt && l.endedAt ? `${clock(l.startedAt)}–${clock(l.endedAt)}` : null, l.note || null].filter(Boolean).join(' · ')}</span>
                </span>
                {moving !== l.id && (
                  <button type="button" style={{ ...ghostButton, minHeight: 30, padding: '0 12px', fontSize: 12, flexShrink: 0 }} onClick={() => setMoving(l.id)}>
                    Move to WBS task
                  </button>
                )}
              </div>
              {moving === l.id && <MovePicker log={l} user={user} project={projectById[l.projectId]} onDone={() => setMoving(null)} />}
            </div>
          ))}
        </div>
      ))}
      {moved.length > 0 && (
        <div className="hm-items">
          <p className="hm-sec-t">Moved to WBS tasks<span className="hm-muted"> · {moved.length}</span></p>
          {moved.map((l) => <MovedRow key={l.id} log={l} project={projectById[l.projectId]} />)}
        </div>
      )}
    </div>
  );
}

const refresh = (qc) => ['unassignedTime', 'timeLogs', 'timeTotals', 'itemHours', 'daily', 'timeReport', 'timeReportMonths'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

function MovePicker({ log, user, project, onDone }) {
  const qc = useQueryClient();
  const pid = log.projectId;
  const withWbs = !project || hasWbs(project);
  const wbsQ = useQuery({ queryKey: ['workWbs', pid], queryFn: () => api.fetchWbsItems(pid), enabled: withWbs, staleTime: 60000 });
  const relQ = useQuery({ queryKey: ['workRel', pid], queryFn: () => api.fetchProjectReleases(pid), staleTime: 60000 });
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // the tasks the timer would let them log on, done ones too (the work may be finished)
  const tasks = useMemo(() => {
    const all = wbsQ.data || [];
    const ok = wbsTaskRule({ user, project, wbs: all, releases: relQ.data });
    const parts = new Set(all.map((i) => i.platformType || ''));
    return all
      .filter((i) => i.type !== 'milestone' && ok(i))
      .map((i) => ({
        id: i.id, title: i.title || 'Task', track: i.track,
        module: [parts.size > 1 ? i.platformType : '', i.module || 'No module'].filter(Boolean).join(' · '),
        meta: [i.assignedTo === user.id || i.backendAssignedTo === user.id ? 'Mine' : '', i.status === 'completed' ? 'Done' : ''].filter(Boolean).join(' · '),
      }));
  }, [wbsQ.data, relQ.data, user, project]);

  const move = async () => {
    setBusy(true); setError('');
    try {
      await api.moveTimeToWbs(log.id, picked);
      refresh(qc);
      onDone();
    } catch (e) {
      setError(e?.message || 'Couldn’t move this time. Try again.');
      setBusy(false);
    }
  };
  const loading = (withWbs && wbsQ.isPending) || relQ.isPending;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 0 12px' }}>
      {loading ? <span className="hm-muted">Loading tasks…</span>
        : !tasks.length ? <Note>No WBS task you can log time on is in this project’s plan yet. Ask your Team Lead or PM to add it, then move this time.</Note>
        : (
          <>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              Tick the task this time was for. Several tasks share the {fmtH(log.hours)} evenly.
            </span>
            <TaskGroups tasks={tasks} selected={picked} maxHeight={260} onSet={setPicked} onToggle={(id) => setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} />
          </>
        )}
      {error && <span role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</span>}
      <div style={{ display: 'flex', gap: 8 }}>
        {tasks.length > 0 && (
          <button type="button" disabled={!picked.length || busy} style={{ ...primaryButton(!picked.length || busy), minHeight: 30, padding: '0 12px', fontSize: 12 }} onClick={move}>
            {busy ? 'Moving…' : picked.length > 1 ? `Move ${fmtH(log.hours)} to ${picked.length} tasks` : `Move ${fmtH(log.hours)}`}
          </button>
        )}
        <button type="button" style={{ ...ghostButton, minHeight: 30, padding: '0 12px', fontSize: 12 }} onClick={onDone} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

function MovedRow({ log, project }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const back = async () => {
    setBusy(true); setError('');
    try {
      await api.moveTimeBack(log.id);
      refresh(qc);
    } catch (e) {
      setError(e?.message || 'Couldn’t move this time back. Try again.');
      setBusy(false);
    }
  };
  return (
    <div className="hm-item-row">
      <span className="hm-item-main">
        <span className="hm-lk-static">On {log.workTitle || 'WBS task'}</span>
        <span className="hm-item-note">{[`Was ${labelText(log.label)}`, project?.name, dayText(log.logDate), fmtH(log.hours)].filter(Boolean).join(' · ')}</span>
        {error && <span role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</span>}
      </span>
      {busy ? <St k="neutral">Moving back…</St> : (
        <button type="button" style={{ ...ghostButton, minHeight: 30, padding: '0 12px', fontSize: 12, flexShrink: 0 }} onClick={back}>Move back</button>
      )}
    </div>
  );
}

/* ======================= leaders (stage 4) ======================= */
// every unassigned log the viewer can see (scoped in the database)
export function useScopeUnassigned(user) {
  return useQuery({
    queryKey: ['unassignedTime', user?.id, 'scope'],
    queryFn: () => api.fetchUnassignedTime({ includeMoved: false }),
    enabled: !!user?.id,
    staleTime: 60000,
  });
}

/* the chip for a "Needs you" line: "61h not on a WBS task · 3 people" (null when none) */
export function unassignedChip({ logs, onOpen }) {
  if (!logs?.length) return null;
  const n = new Set(logs.map((l) => l.userId)).size;
  return { n: fmtHours(sumH(logs)), show: true, label: `not on a WBS task · ${plural(n, 'person', 'people')}`, k: 'warn', onClick: onOpen };
}

/* who has unassigned time; byProject adds where (for the department view) */
export function leaderUnassignedPanel({ user, logs, nameOf, projects, byProject = false }) {
  const projectById = Object.fromEntries((projects || []).map((p) => [p.id, p]));
  const pName = (id) => projectById[id]?.name || 'Project';
  const group = (key) => {
    const m = new Map();
    logs.forEach((l) => { const k = key(l); if (!m.has(k)) m.set(k, []); m.get(k).push(l); });
    return [...m.entries()].map(([k, list]) => ({ key: k, list, hours: sumH(list) })).sort((a, b) => b.hours - a.hours);
  };
  const people = group((l) => l.userId);
  const oldest = (list) => list.reduce((a, l) => (!a || l.logDate < a ? l.logDate : a), null);
  return {
    title: 'Time not on a WBS task',
    sub: 'Alpha development, Backend development and Beta integration, all dates',
    body: (
      <>
        <Facts items={[
          ['Hours', fmtHours(sumH(logs))],
          ['People', String(people.length)],
          ['Time logs', String(logs.length)],
          ['Oldest', dayText(oldest(logs))],
        ]} />
        <Items title="By person" count={false} limit={10} rows={people.map((g) => ({
          key: g.key,
          label: `${g.key === user.id ? 'You' : nameOf(g.key) || 'Someone'} · ${fmtHours(g.hours)}`,
          note: [
            ...[...new Set(g.list.map((l) => l.projectId))].map((pid) => `${pName(pid)} ${fmtHours(sumH(g.list.filter((l) => l.projectId === pid)))}`).slice(0, 3),
            `since ${dayText(oldest(g.list))}`,
          ].join(' · '),
        }))} />
        {byProject && (
          <Bars title="By project" rows={group((l) => l.projectId).map((g) => ({
            key: g.key, label: pName(g.key), note: plural(new Set(g.list.map((l) => l.userId)).size, 'person', 'people'), value: g.hours, show: fmtHours(g.hours),
          }))} />
        )}
        <Note>This time was logged before its task was in the WBS. Ask them to move it from their Home, or add the missing task to the WBS so they can.</Note>
      </>
    ),
  };
}

/* the department's line on the PM, Manager and Admin Home (hidden when none) */
export function UnassignedLine({ user, nameOf, projects, onOpen }) {
  const q = useScopeUnassigned(user);
  const chip = unassignedChip({ logs: q.data, onOpen: () => onOpen(leaderUnassignedPanel({ user, logs: q.data, nameOf, projects, byProject: true })) });
  if (!chip) return null;
  return <AboveLine label="Time logs" chips={[chip]} />;
}
