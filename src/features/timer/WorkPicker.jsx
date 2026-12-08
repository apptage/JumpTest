/* "What are you working on?" — one picker for the timer, Switch task and the
   manual Log time form. Lists the person's own work first:
     My tasks            WBS and/or CMS tasks assigned to me, not completed
     My bugs             developers: open bugs on builds I submitted
                         QA: fixed bugs waiting for my retest
     Builds I'm testing  QA / leads: builds in QA assigned to me
     Other tasks / bugs / builds on the project
     Other work          meeting, code review, research… (a note is required)
   A choice is { type: 'wbs'|'cms'|'bug'|'qa'|'other', itemId, label, title }.
   The database checks the item belongs to the project (time_logs_check_work). */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { inputStyle } from '@/ui.jsx';
import { isActiveBug, formatVersion, wbsTrackLabel, hasCms, hasWbs } from '@/constants.js';

export const OTHER_WORK = [
  ['meeting', 'Meeting'],
  ['code_review', 'Code review'],
  ['research', 'Research / R&D'],
  ['planning', 'Planning'],
  ['deployment', 'Deployment'],
  ['support', 'Support'],
  ['documentation', 'Documentation'],
  ['general', 'General'],
];
const otherTitle = (label) => (OTHER_WORK.find(([k]) => k === label) || [null, 'General'])[1];
export const WORK_TYPE_LABEL = { wbs: 'WBS task', cms: 'CMS task', bug: 'Bug', qa: 'QA testing', other: 'Other work' };

export const encodeWork = (w) =>
  !w ? '' : w.itemIds?.length > 1 ? `wbs*:${[...w.itemIds].sort().join(',')}` : `${w.type}:${w.type === 'other' ? w.label : w.itemId}`;

/* several WBS tasks as one work choice; the title follows the database's rule
   ("Authentication · 5 tasks" when they share a module, else "Login + 4 more") */
export function multiWork(tasks) {
  if (!tasks.length) return null;
  if (tasks.length === 1) return { type: 'wbs', itemId: tasks[0].id, title: tasks[0].title || 'Task' };
  const mods = new Set(tasks.map((t) => t.module || ''));
  const mod = [...mods][0];
  const first = [...tasks].map((t) => t.title || 'Task').sort()[0];
  return {
    type: 'wbs',
    itemId: null,
    itemIds: tasks.map((t) => t.id),
    title: mods.size === 1 && mod ? `${mod} · ${tasks.length} tasks` : `${first} + ${tasks.length - 1} more`,
  };
}

/* what a time log was spent on, for display */
export function workText(log) {
  if (!log) return '';
  const t = log.workTitle || (log.workType === 'other' ? otherTitle(log.workLabel) : '');
  if (log.workType === 'bug') return `Bug: ${t || 'removed bug'}`;
  if (log.workType === 'qa') return t || 'QA testing';
  if (log.workType === 'other') return t || 'General';
  return t || 'Removed task';
}

const isQaRole = (u) => u?.role === 'QA';
const testsBuilds = (u) => u && u.role !== 'Developer';
const QA_OPEN = ['qa_pending', 'qa_in_progress'];
const KIND_OF = { wbs: 'tasks', cms: 'tasks', bug: 'bugs', qa: 'builds', other: 'other' };
const relName = (r) => `${r.component ? `${r.component} ` : ''}${formatVersion(r.version) || r.version || ''}`.trim();

/* everything someone could log time on in one project, grouped and ordered */
export function useProjectWork(project, user) {
  const pid = project?.id;
  // a project can have WBS work (Web / Mobile), CMS work, or both
  const withWbs = !!project && hasWbs(project);
  const withCms = !!project && hasCms(project);
  const wbsQ = useQuery({ queryKey: ['workWbs', pid], queryFn: () => api.fetchWbsItems(pid), enabled: !!pid && withWbs, staleTime: 60000 });
  const cmsQ = useQuery({ queryKey: ['workCms', pid], queryFn: () => api.fetchCmsTasks(pid), enabled: !!pid && withCms, staleTime: 60000 });
  const relQ = useQuery({ queryKey: ['workRel', pid], queryFn: () => api.fetchProjectReleases(pid), enabled: !!pid, staleTime: 60000 });
  const bugQ = useQuery({ queryKey: ['workBugs', pid], queryFn: () => api.fetchProjectBugs(pid), enabled: !!pid, staleTime: 60000 });
  const loading = !!pid && ((withCms && cmsQ.isPending) || (withWbs && wbsQ.isPending) || relQ.isPending || bugQ.isPending);
  // open WBS tasks for the "several tasks" checklist, by module
  const wbsTasks = useMemo(
    () => (!withWbs ? [] : (wbsQ.data || []).filter((i) => i.type !== 'milestone' && i.status !== 'completed')),
    [withWbs, wbsQ.data],
  );

  const groups = useMemo(() => {
    if (!pid) return [];
    const me = user?.id;
    const relById = Object.fromEntries((relQ.data || []).map((r) => [r.id, r]));
    const g = { myTasks: [], myBugs: [], myBuilds: [], tasks: [], myCms: [], cms: [], bugs: [], builds: [] };

    if (withCms) {
      (cmsQ.data || []).filter((t) => t.status !== 'done').forEach((t) => {
        (t.assignedTo === me ? g.myCms : g.cms).push({ type: 'cms', itemId: t.id, title: t.title, text: t.title });
      });
    }
    if (withWbs) {
      (wbsQ.data || []).filter((i) => i.type !== 'milestone' && i.status !== 'completed').forEach((i) => {
        const where = [i.track && i.track !== 'scope' ? wbsTrackLabel(i.track) : '', i.module].filter(Boolean).join(' · ');
        const o = { type: 'wbs', itemId: i.id, title: i.title || 'Task', text: `${where ? `${where} · ` : ''}${i.title || 'Task'}` };
        (i.assignedTo === me ? g.myTasks : g.tasks).push(o);
      });
    }

    (bugQ.data || []).filter(isActiveBug).forEach((b) => {
      const r = relById[b.releaseId];
      const o = { type: 'bug', itemId: b.id, title: b.title, text: `${b.title}${r ? ` (${relName(r)})` : ''}` };
      const mine = isQaRole(user)
        ? b.status === 'fixed' && r?.assignedQa === me
        : r?.submittedById === me && b.status !== 'fixed';
      (mine ? g.myBugs : g.bugs).push(o);
    });

    if (testsBuilds(user)) {
      (relQ.data || []).filter((r) => QA_OPEN.includes(r.status)).forEach((r) => {
        const o = { type: 'qa', itemId: r.id, title: `Testing ${relName(r)}`, text: `Testing ${relName(r)}` };
        (r.assignedQa === me ? g.myBuilds : g.builds).push(o);
      });
    }

    return [
      { kind: 'tasks', label: 'My WBS tasks', items: g.myTasks },
      { kind: 'tasks', label: 'My CMS tasks', items: g.myCms },
      { kind: 'bugs', label: isQaRole(user) ? 'Bugs waiting for my retest' : 'My bugs to fix', items: g.myBugs },
      { kind: 'builds', label: 'Builds I’m testing', items: g.myBuilds },
      { kind: 'tasks', label: 'Other WBS tasks', items: g.tasks },
      { kind: 'tasks', label: 'Other CMS tasks', items: g.cms },
      { kind: 'bugs', label: isQaRole(user) ? 'Other open bugs' : 'Other open bugs on this project', items: g.bugs },
      { kind: 'builds', label: 'Other builds in QA', items: g.builds },
      { kind: 'other', label: 'Other work', items: OTHER_WORK.map(([k, v]) => ({ type: 'other', label: k, title: v, text: v })) },
    ].filter((x) => x.items.length);
  }, [pid, withWbs, withCms, user, wbsQ.data, cmsQ.data, relQ.data, bugQ.data]);

  return { groups, loading, wbsTasks };
}

/* checklist of a project's open WBS tasks, grouped by tab + module; ticking a
   module ticks every open task in it */
function TaskChecklist({ tasks, user, selected, onChange }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const groups = useMemo(() => {
    const m = new Map();
    tasks.forEach((t) => {
      const key = `${t.track || 'scope'}\u0000${t.module || ''}`;
      if (!m.has(key)) m.set(key, { key, track: t.track || 'scope', module: t.module || 'No module', items: [] });
      m.get(key).items.push(t);
    });
    const mine = (g) => g.items.some((t) => t.assignedTo === user?.id);
    return [...m.values()].sort((a, b) => Number(mine(b)) - Number(mine(a)));
  }, [tasks, user?.id]);
  const sel = new Set(selected);
  const toggle = (ids, on) => {
    const next = new Set(sel);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onChange([...next]);
  };
  const shown = groups
    .map((g) => ({ ...g, items: term ? g.items.filter((t) => `${g.module} ${t.title}`.toLowerCase().includes(term)) : g.items }))
    .filter((g) => g.items.length);
  const row = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', minWidth: 0 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <input aria-label="Filter tasks" style={{ ...inputStyle, fontSize: 12, padding: '6px 10px' }} value={q} placeholder="Filter modules and tasks…" onChange={(e) => setQ(e.target.value)} />
      <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--color-border-tertiary)', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {shown.length === 0 && <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>No open tasks{term ? ' match' : ''}.</div>}
        {shown.map((g) => {
          const ids = g.items.map((t) => t.id);
          const n = ids.filter((id) => sel.has(id)).length;
          return (
            <div key={g.key}>
              <label style={{ ...row, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={n === ids.length}
                  ref={(el) => { if (el) el.indeterminate = n > 0 && n < ids.length; }}
                  onChange={(e) => toggle(ids, e.target.checked)}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {g.track !== 'scope' ? `${wbsTrackLabel(g.track)} · ` : ''}{g.module}
                </span>
                <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--color-text-tertiary)', flexShrink: 0 }}>{n ? `${n}/` : ''}{ids.length}</span>
              </label>
              <div style={{ paddingLeft: 24, display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                {g.items.map((t) => (
                  <label key={t.id} style={row}>
                    <input type="checkbox" checked={sel.has(t.id)} onChange={(e) => toggle([t.id], e.target.checked)} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title || 'Task'}</span>
                    {t.assignedTo === user?.id && <span style={{ fontSize: 11, color: 'var(--brand)', flexShrink: 0 }}>mine</span>}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* value: a work choice or null; onChange(choice | null) */
export function WorkPicker({ project, user, value, onChange, id = 'work-picker', autoFocus = false, allowMulti = true }) {
  const { groups, loading, wbsTasks } = useProjectWork(project, user);
  const [q, setQ] = useState('');
  // Tasks / Bugs / Builds / Other: narrows the list so a bug fix is one click away
  const [kind, setKind] = useState(() => KIND_OF[value?.type] || 'all');
  const [multi, setMulti] = useState(() => (value?.itemIds?.length || 0) > 1);
  const canMulti = allowMulti && wbsTasks.length > 1;
  const selectedIds = value?.type === 'wbs' ? (value.itemIds?.length ? value.itemIds : value.itemId ? [value.itemId] : []) : [];
  const multiLink = canMulti && (
    <button
      type="button"
      onClick={() => {
        if (multi) { setMulti(false); onChange(null); return; }
        setMulti(true);
        onChange(selectedIds.length ? multiWork(wbsTasks.filter((t) => selectedIds.includes(t.id))) : null);
      }}
      style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, fontSize: 12, fontWeight: 600, color: 'var(--brand)', cursor: 'pointer' }}
    >
      {multi ? 'Pick one item instead' : 'Several tasks or a whole module…'}
    </button>
  );
  if (project && multi && canMulti) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <TaskChecklist
          tasks={wbsTasks}
          user={user}
          selected={selectedIds}
          onChange={(ids) => onChange(multiWork(wbsTasks.filter((t) => ids.includes(t.id))))}
        />
        <div style={{ fontSize: 12, color: value ? 'var(--color-text-secondary)' : 'var(--color-text-tertiary)' }}>
          {value ? `${selectedIds.length} task${selectedIds.length === 1 ? '' : 's'} · ${value.title}` : 'Tick a module to take all of its open tasks, or pick tasks one by one.'}
        </div>
        {multiLink}
      </div>
    );
  }
  const count = (k) => groups.filter((g) => g.kind === k).reduce((n, g) => n + g.items.length, 0);
  const kinds = [
    ['all', 'All'],
    ['tasks', 'Tasks', count('tasks')],
    ['bugs', 'Bugs', count('bugs')],
    ...(testsBuilds(user) ? [['builds', 'Builds', count('builds')]] : []),
    ['other', 'Other'],
  ];
  const inKind = kind === 'all' ? groups : groups.filter((g) => g.kind === kind);
  const total = inKind.reduce((n, g) => n + g.items.length, 0);
  const term = q.trim().toLowerCase();
  const shown = term
    ? inKind.map((g) => ({ ...g, items: g.items.filter((o) => o.text.toLowerCase().includes(term)) })).filter((g) => g.items.length)
    : inKind;
  const all = groups.flatMap((g) => g.items);
  const cur = encodeWork(value);
  // keep the current choice selectable even when the filter hides it
  const curMissing = cur && !shown.some((g) => g.items.some((o) => encodeWork(o) === cur));
  const EMPTY = { tasks: 'No open tasks on this project', bugs: 'No open bugs on this project', builds: 'No builds waiting for QA' };
  const placeholder = loading ? 'Loading…'
    : !total && EMPTY[kind] ? EMPTY[kind]
    : { tasks: 'Choose a task…', bugs: 'Choose the bug you are fixing…', builds: 'Choose the build you are testing…', other: 'Choose the kind of work…' }[kind] || 'Choose what you’re working on…';
  const chip = (on) => ({
    border: `1px solid ${on ? 'var(--color-text-primary)' : 'var(--color-border-tertiary)'}`,
    background: on ? 'var(--color-text-primary)' : 'transparent',
    color: on ? 'var(--color-background-primary)' : 'var(--color-text-secondary)',
    borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
  });

  if (!project) return <select id={id} style={inputStyle} disabled><option>Choose a project first</option></select>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {project && !loading && (
        <div role="tablist" aria-label="Kind of work" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {kinds.map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => { setKind(k); setQ(''); }}
              style={chip(kind === k)}
            >
              {label}
              {n != null && <span className="tnum" style={{ opacity: kind === k ? 0.8 : 0.7, fontWeight: 500 }}>{n}</span>}
            </button>
          ))}
        </div>
      )}
      {total > 15 && (
        <input aria-label="Filter work" style={{ ...inputStyle, fontSize: 12, padding: '6px 10px' }} value={q} placeholder={kind === 'bugs' ? 'Filter bugs…' : kind === 'tasks' ? 'Filter tasks…' : 'Filter tasks, bugs, builds…'} onChange={(e) => setQ(e.target.value)} />
      )}
      <select
        id={id}
        style={inputStyle}
        autoFocus={autoFocus}
        value={cur}
        disabled={loading}
        onChange={(e) => onChange(all.find((o) => encodeWork(o) === e.target.value) || null)}
      >
        <option value="">{placeholder}</option>
        {curMissing && value && <option value={cur}>{value.title || value.text}</option>}
        {shown.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.items.map((o) => <option key={encodeWork(o)} value={encodeWork(o)}>{o.text}</option>)}
          </optgroup>
        ))}
      </select>
      {(kind === 'all' || kind === 'tasks') && multiLink}
    </div>
  );
}
