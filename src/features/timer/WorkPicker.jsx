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
import { IconSearch } from '@/icons.jsx';
import { managesProject } from '@shared/permissions.js';
import { isActiveBug, formatVersion, wbsTrackLabel, hasCms, hasWbs, SEVERITIES, BUG_STATUSES, partKey } from '@/constants.js';

export const OTHER_WORK = [
  ['alpha_development', 'Alpha development'],
  ['backend_development', 'Backend development'],
  ['beta_integration', 'Beta integration'],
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
  !w ? '' : w.itemIds?.length > 1 ? `${w.type}*:${[...w.itemIds].sort().join(',')}` : `${w.type}:${w.type === 'other' ? w.label : w.itemId}`;

/* several bugs as one work choice ("Crash on login + 2 more", like the database) */
export function multiBugs(bugs) {
  if (!bugs.length) return null;
  if (bugs.length === 1) return { type: 'bug', itemId: bugs[0].id, title: bugs[0].title || 'Bug' };
  const first = bugs.map((b) => b.title || 'Bug').sort()[0];
  return { type: 'bug', itemId: null, itemIds: bugs.map((b) => b.id), title: `${first} + ${bugs.length - 1} more` };
}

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
const SEV_RANK = { critical: 0, major: 1, minor: 2 };
const relName = (r) => `${r.component ? `${r.component} ` : ''}${formatVersion(r.version) || r.version || ''}`.trim();

/* the same rules for a ▶ button on a bug or build row (the database checks them too) */
export function canTimeBug(user, rel, project) {
  if (!user || !rel) return false;
  if (project && managesProject(user, project)) return true;
  return isQaRole(user) ? rel.assignedQa === user.id || !rel.assignedQa : rel.submittedById === user.id;
}
export function canTimeBuild(user, rel, project) {
  if (!user || !rel) return false;
  if (project && managesProject(user, project)) return true;
  return rel.assignedQa === user.id || (!rel.assignedQa && isQaRole(user));
}

/* everything someone could log time on in one project, sorted mine-first */
/* Which WBS tasks a person may log time on (the database checks the same rule:
   can_time_wbs, 202612110001). Developers: tasks they own (Frontend or Backend),
   or unowned ones on a part they build (or with no part). Everyone else, and the
   project's managers: every task. Returns (item) => boolean. */
export function wbsTaskRule({ user, project, wbs = [], releases = [] }) {
  const me = user?.id;
  if ((project && managesProject(user, project)) || user?.role !== 'Developer') return () => true;
  const norm = (x) => String(x || '').trim().toLowerCase();
  // same part by partKey(): "Web Application" builds count for "Web App" tasks
  const myPlatforms = new Set([
    ...(releases || []).filter((r) => r.submittedById === me && norm(r.wbsPlatformType)).map((r) => partKey(r.wbsPlatformType)),
    ...(wbs || []).filter((i) => i.assignedTo === me && norm(i.platformType)).map((i) => partKey(i.platformType)),
  ]);
  return (i) => i.assignedTo === me || i.backendAssignedTo === me
    || (!i.assignedTo && (!norm(i.platformType) || !myPlatforms.size || myPlatforms.has(partKey(i.platformType))));
}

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

  return useMemo(() => {
    const me = user?.id;
    const relById = Object.fromEntries((relQ.data || []).map((r) => [r.id, r]));
    /* Only your own work (the database checks the same rules, 202612110001):
       developers — tasks assigned to them, or unassigned ones on a platform they
       build for (or with no platform); bugs on builds they submitted.
       QA — bugs and builds assigned to them, or not yet assigned.
       The project's managers see everything. */
    const manager = !!project && managesProject(user, project);
    const isDev = user?.role === 'Developer';
    const norm = (x) => String(x || '').trim().toLowerCase();
    const myPlatformNames = [...new Set([
      ...(relQ.data || []).filter((r) => r.submittedById === me && norm(r.wbsPlatformType)).map((r) => r.wbsPlatformType.trim()),
    ])];
    const taskOk = wbsTaskRule({ user, project, wbs: wbsQ.data, releases: relQ.data });
    const bugOk = (r) => manager || (isQaRole(user) ? !r || r.assignedQa === me || !r.assignedQa : r?.submittedById === me);
    const buildOk = (r) => manager || r.assignedQa === me || (!r.assignedQa && isQaRole(user));
    const tasks = !withWbs ? [] : (wbsQ.data || [])
      .filter((i) => i.type !== 'milestone' && i.status !== 'completed' && taskOk(i))
      .map((i) => ({
        type: 'wbs', itemId: i.id, title: i.title || 'Task', module: i.module || '', mine: i.assignedTo === me || i.backendAssignedTo === me,
        group: [i.track && i.track !== 'scope' ? wbsTrackLabel(i.track) : '', i.platformType, i.module || 'No module'].filter(Boolean).join(' · '),
      }));
    const cms = !withCms ? [] : (cmsQ.data || [])
      .filter((t) => t.status !== 'done')
      .map((t) => ({ type: 'cms', itemId: t.id, title: t.title, mine: t.assignedTo === me, group: 'CMS tasks' }));
    const bugs = (bugQ.data || []).filter((b) => isActiveBug(b) && bugOk(relById[b.releaseId])).map((b) => {
      const r = relById[b.releaseId];
      const mine = isQaRole(user)
        ? b.status === 'fixed' && r?.assignedQa === me
        : r?.submittedById === me && b.status !== 'fixed';
      return {
        type: 'bug', itemId: b.id, title: b.title, mine, severity: b.severity,
        meta: [r ? relName(r) : '', BUG_STATUSES[b.status]?.label || ''].filter(Boolean).join(' · '),
        group: mine ? (isQaRole(user) ? 'Waiting for my retest' : 'My bugs to fix') : manager ? 'Other open bugs' : isQaRole(user) ? 'On builds not yet picked up' : 'Fixed, waiting for QA',
      };
    }).sort((a, b) => Number(b.mine) - Number(a.mine) || (SEV_RANK[a.severity] ?? 3) - (SEV_RANK[b.severity] ?? 3));
    const builds = !testsBuilds(user) ? [] : (relQ.data || []).filter((r) => QA_OPEN.includes(r.status) && buildOk(r)).map((r) => ({
      type: 'qa', itemId: r.id, title: `Testing ${relName(r)}`, mine: r.assignedQa === me,
      meta: r.platform || '', group: r.assignedQa === me ? 'Builds I’m testing' : 'Other builds in QA',
    })).sort((a, b) => Number(b.mine) - Number(a.mine));
    const other = OTHER_WORK.map(([k, v]) => ({ type: 'other', label: k, title: v, group: 'Other work' }));
    // modules with my tasks first, then by name
    const taskGroups = new Map();
    tasks.forEach((t) => { if (!taskGroups.has(t.group)) taskGroups.set(t.group, []); taskGroups.get(t.group).push(t); });
    const sortedTasks = [...taskGroups.entries()]
      .sort(([a, x], [b, y]) => Number(y.some((t) => t.mine)) - Number(x.some((t) => t.mine)) || a.localeCompare(b))
      .flatMap(([, items]) => items.sort((a, b) => Number(b.mine) - Number(a.mine)));
    // what the list is limited to, in words (shown under the kind tabs)
    const scope = manager ? null
      : isDev ? `Your work only: ${myPlatformNames.length ? `${myPlatformNames.join(', ')} tasks` : 'your tasks'} and bugs on builds you submitted.`
      : isQaRole(user) ? 'Your work only: builds and bugs assigned to you, or not yet picked up.'
      : null;
    return { loading, scope, tasks: [...sortedTasks, ...cms.sort((a, b) => Number(b.mine) - Number(a.mine))], bugs, builds, other, wbsTasks: wbsQ.data || [] };
  }, [loading, withWbs, withCms, user, project, wbsQ.data, cmsQ.data, relQ.data, bugQ.data]);
}

const keyOf = (o) => (o.type === 'other' ? `other:${o.label}` : `${o.type}:${o.itemId}`);
const MULTI = { wbs: true, bug: true }; // several of these can share one timer

/* "What are you working on?" — kind tabs, search, and one scrolling list.
   Tasks and bugs take checkboxes (one timer on several), builds and other
   work a single choice. value: a work choice or null; onChange(choice | null). */
export function WorkPicker({ project, user, value, onChange, id = 'work-picker', autoFocus = false, allowMulti = true }) {
  const work = useProjectWork(project, user);
  const [kind, setKind] = useState(() => KIND_OF[value?.type] || null);
  const [q, setQ] = useState('');

  const kinds = [
    ['tasks', 'Tasks', work.tasks.length],
    ['bugs', 'Bugs', work.bugs.length],
    ...(testsBuilds(user) ? [['builds', 'Builds', work.builds.length]] : []),
    ['other', 'Other', null],
  ];
  // open on what the person most likely needs: their bugs, else tasks
  const firstKind = work.bugs.some((b) => b.mine) && !work.tasks.some((t) => t.mine) ? 'bugs' : work.tasks.length ? 'tasks' : work.bugs.length ? 'bugs' : 'other';
  const active = kind || firstKind;
  const term = q.trim().toLowerCase();
  // a search looks across every kind
  const pool = term ? [...work.tasks, ...work.bugs, ...work.builds, ...work.other] : work[active] || [];
  const items = term ? pool.filter((o) => `${o.title} ${o.group} ${o.meta || ''}`.toLowerCase().includes(term)) : pool;
  const groups = [];
  items.forEach((o) => {
    const g = term ? `${{ wbs: 'Tasks', cms: 'CMS tasks', bug: 'Bugs', qa: 'Builds', other: 'Other work' }[o.type]} · ${o.group}` : o.group;
    const last = groups[groups.length - 1];
    if (last && last.label === g) last.items.push(o); else groups.push({ label: g, items: [o] });
  });

  const selected = !value ? [] : value.itemIds?.length ? value.itemIds.map((i) => `${value.type}:${i}`) : [keyOf(value)];
  const sel = new Set(selected);
  const all = [...work.tasks, ...work.bugs, ...work.builds, ...work.other];
  const byKey = Object.fromEntries(all.map((o) => [keyOf(o), o]));
  const emit = (keys) => {
    const picked = keys.map((k) => byKey[k]).filter(Boolean);
    if (!picked.length) return onChange(null);
    const t = picked[0].type;
    if (t === 'wbs' && picked.length > 1) return onChange(multiWork(picked.map((o) => ({ id: o.itemId, title: o.title, module: o.module }))));
    if (t === 'bug' && picked.length > 1) return onChange(multiBugs(picked.map((o) => ({ id: o.itemId, title: o.title }))));
    const o = picked[0];
    return onChange({ type: o.type, itemId: o.itemId, label: o.label, title: o.title });
  };
  const canMany = (o) => allowMulti && MULTI[o.type] && (!value || value.type === o.type);
  const toggle = (o, on) => {
    const k = keyOf(o);
    if (!canMany(o)) return emit(on ? [k] : []);              // single choice, or a different kind replaces it
    emit(on ? [...selected, k] : selected.filter((x) => x !== k));
  };
  const toggleGroup = (g, on) => {
    const keys = g.items.map(keyOf);
    const base = value && value.type === g.items[0].type ? selected : [];
    emit(on ? [...new Set([...base, ...keys])] : base.filter((k) => !keys.includes(k)));
  };

  if (!project) return <div style={{ ...inputStyle, color: 'var(--color-text-tertiary)' }}>Choose a project first</div>;

  const chip = (on) => ({
    border: `1px solid ${on ? 'var(--color-text-primary)' : 'var(--color-border-tertiary)'}`,
    background: on ? 'var(--color-text-primary)' : 'transparent',
    color: on ? 'var(--color-background-primary)' : 'var(--color-text-secondary)',
    borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
  });
  const EMPTY = { tasks: 'No open tasks for you on this project.', bugs: 'No open bugs on your builds.', builds: 'No builds waiting for you in QA.' };
  const nSel = selected.length;
  const selType = value?.type;
  const noun = { wbs: 'task', cms: 'CMS task', bug: 'bug', qa: 'build', other: '' }[selType] || '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div role="tablist" aria-label="Kind of work" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {kinds.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={!term && active === k} onClick={() => { setKind(k); setQ(''); }} style={chip(!term && active === k)}>
            {label}{n != null && <span className="tnum" style={{ opacity: 0.75, fontWeight: 500 }}>{n}</span>}
          </button>
        ))}
      </div>

      {work.scope && !work.loading && <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{work.scope}</div>}
      {/* most "Other" hours on production are real project work missing from the plan (audit stage 7) */}
      {!term && active === 'other' && (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', padding: '6px 10px', borderRadius: 8, background: 'var(--color-background-secondary)' }}>
          Building a feature that isn’t in the plan? Ask your Team Lead to add it as a task, so your hours count towards it.
        </div>
      )}
      <div style={{ border: '1px solid var(--color-border-tertiary)', borderRadius: 10, overflow: 'hidden', background: 'var(--color-background-primary)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', borderBottom: '1px solid var(--color-border-tertiary)' }}>
          <IconSearch size={14} />
          <input
            id={id}
            autoFocus={autoFocus}
            aria-label="Search tasks, bugs and builds"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={work.loading ? 'Loading…' : 'Search tasks, bugs, builds…'}
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 13, padding: '9px 0', color: 'inherit', minWidth: 0 }}
          />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--color-text-tertiary)', fontSize: 14 }}>×</button>}
        </label>
        <div role="listbox" aria-multiselectable="true" aria-label="Work" style={{ maxHeight: 248, overflowY: 'auto' }}>
          {work.loading ? (
            <div style={{ padding: 12, fontSize: 12, color: 'var(--color-text-tertiary)' }}>Loading…</div>
          ) : !items.length ? (
            <div style={{ padding: 12, fontSize: 12, color: 'var(--color-text-tertiary)' }}>{term ? `Nothing matches “${q.trim()}”.` : EMPTY[active] || 'Nothing here.'}</div>
          ) : groups.map((g) => {
            const multiGroup = allowMulti && MULTI[g.items[0].type] && g.items.length > 1;
            const n = g.items.filter((o) => sel.has(keyOf(o))).length;
            return (
              <div key={g.label}>
                <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', background: 'var(--color-background-secondary)' }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label}</span>
                  {multiGroup && (
                    <button type="button" onClick={() => toggleGroup(g, n < g.items.length)} style={{ border: 'none', background: 'none', padding: 0, fontSize: 11, fontWeight: 600, textTransform: 'none', letterSpacing: 0, color: 'var(--brand)', cursor: 'pointer' }}>
                      {n === g.items.length ? 'Clear' : `Select all ${g.items.length}`}
                    </button>
                  )}
                </div>
                {g.items.map((o) => {
                  const on = sel.has(keyOf(o));
                  const box = allowMulti && MULTI[o.type] ? 'checkbox' : 'radio';
                  return (
                    <label key={keyOf(o)} role="option" aria-selected={on} className="mgr-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', fontSize: 13, cursor: 'pointer', background: on ? 'var(--color-background-secondary)' : undefined }}>
                      <input type={box} name={`${id}-pick`} checked={on} onChange={(e) => toggle(o, box === 'radio' ? true : e.target.checked)} style={{ margin: 0, flexShrink: 0 }} />
                      {o.type === 'bug' && <span title={SEVERITIES[o.severity]?.label} style={{ width: 8, height: 8, borderRadius: 999, background: SEVERITIES[o.severity]?.color || 'var(--color-border-secondary)', flexShrink: 0 }} />}
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: on ? 600 : 400 }}>{o.title}</span>
                      {o.meta && <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap', flexShrink: 0 }}>{o.meta}</span>}
                      {o.mine && o.type !== 'bug' && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--brand)', flexShrink: 0 }}>Mine</span>}
                    </label>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <div aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minHeight: 18, color: nSel ? 'var(--color-text-secondary)' : 'var(--color-text-tertiary)' }}>
        {nSel ? (
          <>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <strong>{nSel > 1 ? `${nSel} ${noun}s` : 'Selected'}</strong> · {value.title}
            </span>
            <button type="button" onClick={() => onChange(null)} style={{ border: 'none', background: 'none', padding: 0, fontSize: 12, fontWeight: 600, color: 'var(--brand)', cursor: 'pointer' }}>Clear</button>
          </>
        ) : (
          <span>{active === 'bugs' ? 'Tick every bug you are fixing — one timer covers them all.' : active === 'tasks' ? 'Tick one task, or several (or a whole module) for one timer.' : 'Pick one.'}</span>
        )}
      </div>
    </div>
  );
}
