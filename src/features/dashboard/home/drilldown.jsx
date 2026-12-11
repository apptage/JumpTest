/* The drill-down: Company → Team → Project → Detail. Each level is a strip of
   counts and a table you can sort; every row goes one level down.
     CompanyHome  Admin / PM home: which team, and which project, needs me?
     TeamPage     /team/<id>: which project in this team needs me, and who is busy?
   Health is the one project health rule (@shared/projectHealth.js); the facts
   behind it (open critical / major bugs, builds in QA, tasks in progress, dates
   close or passed, last activity) are shown next to it, not hidden. */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { ghostButton, Avatar } from '@/ui.jsx';
import { Pill, DataTable, Skeleton } from '@shared/dashboard-kit.jsx';
import { Breadcrumb, PageToolbar, SummaryStrip, CountChips, Section } from '@shared/layout-kit.jsx';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { HEALTH_RULES_TEXT } from '@shared/projectHealth.js';
import { workItems } from '@shared/wbsMetrics.js';
import { projectInTeam, formatDuration } from '@/constants.js';
import { relativeTime } from '@shared/ui-kit.jsx';
import { IconUpload } from '@/icons.jsx';

const NO_TEAM = 'none';
const LEVELS = [
  { key: 'at_risk', label: 'At risk', short: 'at risk', tone: 'danger', color: 'var(--danger)' },
  { key: 'attention', label: 'Needs attention', short: 'attention', tone: 'warning', color: 'var(--warning)' },
  { key: 'on_track', label: 'On track', short: 'on track', tone: 'success', color: 'var(--success)' },
  { key: 'idle', label: 'Not active', short: 'not active', tone: 'neutral', color: 'var(--c-slate)' },
];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sub = { fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 };
const muted = { color: 'var(--color-text-tertiary)' };
const smallBtn = { ...ghostButton, padding: '4px 12px', minHeight: 0, fontSize: 12 };
const titleRow = { display: 'flex', alignItems: 'baseline', gap: '4px 12px', flexWrap: 'wrap', margin: '0 0 12px' };
const h1 = { margin: 0, fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, lineHeight: 1.3 };

/* projects of a team (a CMS team also owns the projects it runs CMS for) */
export function teamProjects(projects, teamId) {
  if (teamId === NO_TEAM) return projects.filter((p) => !p.teamId && !p.cmsTeamId);
  return projects.filter((p) => projectInTeam(p, teamId));
}
const leadOf = (profiles, teamId) => profiles.find((p) => p.teamId === teamId && p.role === 'Team Lead') || null;

function tally(list, byId) {
  const t = { at_risk: 0, attention: 0, on_track: 0, idle: 0, unknown: 0 };
  list.forEach((p) => { const h = byId[p.id]; t[h ? h.key : 'unknown'] += 1; });
  return t;
}
const rankOf = (byId, id) => byId[id]?.rank ?? 9;

export { Breadcrumb };

function HealthBar({ t, total }) {
  if (!total) return <div style={{ height: 8, borderRadius: 999, background: 'var(--color-background-secondary)', minWidth: 80 }} />;
  return (
    <div role="img" aria-label={LEVELS.map((l) => `${t[l.key]} ${l.short}`).join(', ')} style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--color-background-secondary)', minWidth: 80 }}>
      {LEVELS.map((l) => (t[l.key] ? <span key={l.key} style={{ width: `${(t[l.key] / total) * 100}%`, background: l.color }} /> : null))}
    </div>
  );
}

function HealthCell({ h }) {
  if (h === undefined) return <Skeleton width={80} height={18} />;
  if (!h) return <span style={muted}>—</span>;
  return <span title={HEALTH_RULES_TEXT}><Pill label={h.label} tone={h.tone} /></span>;
}

const fmtDay = (iso) => {
  if (!iso) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00` : iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const today = () => new Date().toISOString().slice(0, 10);

/* time logged in the last 7 days, per person (null = not available) */
function useWeekHours(people) {
  const ids = useMemo(() => people.map((p) => p.id).sort(), [people]);
  const q = useQuery({
    queryKey: ['metrics', 'teamTime', ids.join(',')],
    queryFn: () => api.fetchUserTimeTotals(ids),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const ready = !ids.length || q.data !== undefined;
  return { ready, missing: q.data === null || q.isError, week: (id) => q.data?.[id]?.hoursWeek || 0 };
}

/* ======================= Level 1 · Company ======================= */
export function CompanyHome({ projects, teams, profiles, canSubmit, onSubmit, onOpenTeam, onOpenProject, onNavigate }) {
  const ids = useMemo(() => projects.map((p) => p.id), [projects]);
  const healthQ = useProjectHealth(ids);
  const byId = healthQ.byId;
  const facts = healthQ.facts;
  const known = !healthQ.loading && Object.keys(byId).length > 0;
  const hours = useWeekHours(useMemo(() => profiles.filter((p) => p.teamId), [profiles]));

  const all = tally(projects, byId);
  const teamName = (p) => teams.find((t) => t.id === p.teamId)?.name || teams.find((t) => t.id === p.cmsTeamId)?.name || 'No team';
  const needs = projects.filter((p) => ['at_risk', 'attention'].includes(byId[p.id]?.key));

  const teamRows = [...teams].map((t) => {
    const people = profiles.filter((p) => p.teamId === t.id);
    const list = teamProjects(projects, t.id);
    return { id: t.id, name: t.name, lead: leadOf(profiles, t.id), people, list, t: tally(list, byId), hours: people.reduce((a, p) => a + hours.week(p.id), 0) };
  });
  const orphans = teamProjects(projects, NO_TEAM);
  if (orphans.length) teamRows.push({ id: NO_TEAM, name: 'No team', lead: null, people: [], list: orphans, t: tally(orphans, byId), hours: null });
  const weekTotal = teamRows.reduce((a, r) => a + (r.hours || 0), 0);
  const people = profiles.filter((p) => p.teamId).length;
  const num = (v) => (known ? v : '…');

  return (
    <div className="anim-in" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageToolbar
        actions={<>
          <button style={ghostButton} onClick={() => onNavigate('analytics')}>Insights</button>
          {canSubmit && <button style={{ ...ghostButton, display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={onSubmit}><IconUpload size={15} /> Submit a build</button>}
        </>}
      />

      <SummaryStrip
        items={[
          { label: 'teams', value: teams.length },
          { label: 'people', value: people },
          { label: 'projects', value: projects.length, onClick: () => onNavigate('projecthub') },
          { label: 'at risk', value: num(all.at_risk), tone: all.at_risk ? 'danger' : undefined, title: HEALTH_RULES_TEXT },
          { label: 'need attention', value: num(all.attention), tone: all.attention ? 'warning' : undefined, title: HEALTH_RULES_TEXT },
          { label: 'on track', value: num(all.on_track), tone: all.on_track ? 'success' : undefined },
          { label: 'not active', value: num(all.idle), title: 'No build in QA, no task in progress and nothing done for 30 days' },
          { label: 'logged this week', value: !hours.ready ? '…' : hours.missing ? '—' : formatDuration(weekTotal), title: 'Time logged by team members in the last 7 days' },
        ]}
      />

      <Section title="Needs you" count={known ? needs.length : null} flush>
        {!known ? (
          <div style={{ padding: 16 }}><Skeleton width="60%" height={14} /></div>
        ) : needs.length === 0 ? (
          <div style={{ padding: '4px 16px 16px', fontSize: 13, color: 'var(--color-text-secondary)' }}>No project is at risk or needs attention.</div>
        ) : (
          <DataTable
            bare
            rows={needs}
            rowKey={(p) => p.id}
            pageSize={10}
            defaultSort={{ label: 'Health', dir: 1 }}
            onRowClick={(p) => onOpenProject(p.id)}
            columns={[
              { label: 'Health', sort: (p) => rankOf(byId, p.id), render: (p) => <HealthCell h={byId[p.id]} /> },
              { label: 'Project', sort: (p) => p.name, render: (p) => <b style={{ fontWeight: 600 }}>{p.name}</b> },
              { label: 'Why', render: (p) => <span style={{ color: 'var(--color-text-secondary)' }}>{byId[p.id]?.reason || '—'}</span> },
              { label: 'Critical / major bugs', align: 'right', hide: 'phone', sort: (p) => (facts[p.id]?.criticalOpen || 0) * 100 + (facts[p.id]?.majorOpen || 0), render: (p) => <BugPair f={facts[p.id]} /> },
              { label: 'Team', hide: 'phone', sort: teamName, render: (p) => <span style={{ color: 'var(--color-text-secondary)' }}>{teamName(p)}</span> },
            ]}
          />
        )}
      </Section>

      <Section title="Teams" count={teamRows.length} flush>
        <DataTable
          bare
          rows={teamRows}
          rowKey={(r) => r.id}
          defaultSort={{ label: 'Team', dir: 1 }}
          onRowClick={(r) => onOpenTeam(r.id)}
          columns={[
            { label: 'Team', sort: (r) => (r.id === NO_TEAM ? '~' : r.name.toLowerCase()), render: (r) => (
              <span>
                <b style={{ fontWeight: 600 }}>{r.name}</b>
                <div style={sub}>{r.id === NO_TEAM ? 'Projects not on any team' : r.lead ? `Lead ${r.lead.name}` : 'No team lead'}</div>
              </span>
            ) },
            { label: 'People', align: 'right', hide: 'phone', sort: (r) => r.people.length, render: (r) => (r.id === NO_TEAM ? <span style={muted}>—</span> : r.people.length) },
            { label: 'Projects', align: 'right', sort: (r) => r.list.length, render: (r) => r.list.length },
            ...LEVELS.map((l) => ({
              label: l.label, align: 'right', hide: l.key === 'idle' || l.key === 'on_track' ? 'laptop' : undefined, sort: (r) => r.t[l.key],
              render: (r) => (!known ? '…' : <b className="tnum" style={{ fontWeight: r.t[l.key] ? 700 : 500, color: r.t[l.key] && l.tone !== 'neutral' ? l.color : r.t[l.key] ? 'var(--text)' : 'var(--color-text-tertiary)' }}>{r.t[l.key]}</b>),
            })),
            { label: 'Health mix', hide: 'phone', render: (r) => <HealthBar t={r.t} total={known ? r.list.length : 0} />, tdStyle: { minWidth: 120 } },
            { label: 'This week', align: 'right', sort: (r) => r.hours ?? -1, render: (r) => (r.hours == null ? <span style={muted}>—</span> : !hours.ready ? '…' : hours.missing ? '—' : formatDuration(r.hours)), thStyle: { whiteSpace: 'nowrap' } },
          ]}
        />
      </Section>
    </div>
  );
}

function BugPair({ f }) {
  if (!f) return <span style={muted}>—</span>;
  const c = f.criticalOpen || 0;
  const m = f.majorOpen || 0;
  return (
    <span className="tnum" title={`${c} critical · ${m} major open`}>
      <b style={{ color: c ? 'var(--danger)' : 'var(--color-text-tertiary)', fontWeight: c ? 700 : 500 }}>{c}</b>
      <span style={muted}> / </span>
      <b style={{ color: m ? 'var(--warning)' : 'var(--color-text-tertiary)', fontWeight: m ? 700 : 500 }}>{m}</b>
    </span>
  );
}

/* ======================= Level 2 · Team ======================= */
export function TeamPage({ teamId, teams, projects, profiles, isAdmin, canGoUp, onUp, onOpenProject, onOpenPerson, onNavigate }) {
  const team = teamId === NO_TEAM ? { id: NO_TEAM, name: 'No team' } : teams.find((t) => t.id === teamId);
  const list = useMemo(() => (team ? teamProjects(projects, team.id) : []), [projects, team]);
  const ids = useMemo(() => list.map((p) => p.id), [list]);
  const idsKey = [...ids].sort().join(',');
  const healthQ = useProjectHealth(ids);
  const byId = healthQ.byId;
  const facts = healthQ.facts;
  const known = !healthQ.loading && Object.keys(byId).length > 0;
  const [healthF, setHealthF] = useState('all');

  // plan % (story points + bugs, as on the project page) and the next WBS date
  const planIds = useMemo(() => list.filter((p) => p.type !== 'cms').map((p) => p.id), [list]);
  const summariesQ = useQuery({ queryKey: ['releases', 'projectSummaries', idsKey], queryFn: () => api.fetchProjectSummaries(ids), enabled: ids.length > 0, staleTime: 30_000 });
  const wbsQ = useQuery({ queryKey: ['projectsWbs', `team:${idsKey}`], queryFn: () => api.fetchWbsItemsForProjects(planIds), enabled: planIds.length > 0, staleTime: 30_000 });
  const targetsQ = useQuery({ queryKey: ['projectsWbsTargets', `team:${idsKey}`], queryFn: () => api.fetchWbsPlatformTargetsForProjects(planIds), enabled: planIds.length > 0, staleTime: 30_000 });
  const plan = useMemo(() => {
    const out = {};
    const work = {};
    (wbsQ.data || []).forEach((i) => (work[i.projectId] = work[i.projectId] || []).push(i));
    const now = today();
    list.forEach((p) => {
      const w = workItems(work[p.id] || []);
      const s = summariesQ.data?.[p.id];
      const open = s?.openBugs || 0;
      const resolved = s?.resolvedBugs || 0;
      const total = w.length + open + resolved;
      const done = w.filter((i) => i.status === 'completed').length + resolved;
      const dates = (targetsQ.data || []).filter((t) => t.projectId === p.id).flatMap((t) => [
        t.completionDate && { date: t.completionDate, label: `${t.platformType} completion` },
        t.deploymentDate && { date: t.deploymentDate, label: `${t.platformType} deployment` },
      ]).filter(Boolean);
      if (p.targetCompletionDate) dates.push({ date: p.targetCompletionDate, label: 'Project target' });
      const next = dates.filter((d) => d.date >= now).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
      const passed = dates.filter((d) => d.date < now).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
      out[p.id] = { hasWbs: w.length > 0, pct: total ? Math.round((done / total) * 100) : null, openWork: total - done, openBugs: s ? open : null, builds: s?.builds ?? null, next, passed };
    });
    return out;
  }, [list, wbsQ.data, targetsQ.data, summariesQ.data]);
  const planLoading = (planIds.length > 0 && (wbsQ.isPending || targetsQ.isPending)) || (ids.length > 0 && summariesQ.isPending);

  const people = useMemo(() => (team ? profiles.filter((p) => p.teamId === team.id) : []), [profiles, team]);
  const hours = useWeekHours(people);

  if (!team) {
    return (
      <div>
        <p style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>This team was not found.</p>
        {canGoUp && <button style={{ ...ghostButton, marginTop: 12 }} onClick={onUp}>Back to Company</button>}
      </div>
    );
  }
  const lead = leadOf(profiles, team.id);
  const t = tally(list, byId);
  const shown = healthF === 'all' ? list : list.filter((p) => byId[p.id]?.key === healthF);
  const weekTotal = people.reduce((a, p) => a + hours.week(p.id), 0);
  const quiet = hours.ready && !hours.missing ? people.filter((p) => !hours.week(p.id)).length : null;
  const num = (v) => (known ? v : '…');

  return (
    <div className="anim-in" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageToolbar
        breadcrumb={canGoUp ? [{ label: 'Company', onClick: onUp }, { label: team.name }] : null}
        actions={isAdmin && team.id !== NO_TEAM && <button style={ghostButton} onClick={() => onNavigate('teams')}>Team settings</button>}
      />
      <header style={titleRow}>
        <h1 style={h1}>{team.name}</h1>
        {team.id !== NO_TEAM && <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{lead ? `Lead ${lead.name}` : 'No team lead'}</span>}
      </header>

      <SummaryStrip
        items={[
          { label: 'projects', value: list.length },
          { label: 'at risk', value: num(t.at_risk), tone: t.at_risk ? 'danger' : undefined, onClick: () => setHealthF('at_risk') },
          { label: 'need attention', value: num(t.attention), tone: t.attention ? 'warning' : undefined, onClick: () => setHealthF('attention') },
          { label: 'on track', value: num(t.on_track), tone: t.on_track ? 'success' : undefined, onClick: () => setHealthF('on_track') },
          { label: 'not active', value: num(t.idle), onClick: () => setHealthF('idle') },
          ...(team.id !== NO_TEAM ? [
            { label: 'people', value: people.length },
            { label: 'logged this week', value: !hours.ready ? '…' : hours.missing ? '—' : formatDuration(weekTotal) },
            { label: 'logged nothing', value: quiet == null ? '—' : quiet, tone: quiet ? 'warning' : undefined, title: 'Team members with no time logged in the last 7 days' },
          ] : []),
        ]}
      />

      <div className={team.id !== NO_TEAM ? 'lk-detail-grid roomy' : undefined}>
        <div className="lk-detail-main">
          <CountChips
            label="Filter projects by health"
            value={healthF}
            onChange={setHealthF}
            keepEmpty
            options={[
              { key: 'all', label: 'All projects', count: list.length },
              ...LEVELS.map((l) => ({ key: l.key, label: l.label, count: known ? t[l.key] : null, color: l.key === 'idle' ? 'var(--c-slate)' : l.color })),
            ]}
          />
          <Section title="Projects" count={shown.length} flush>
            <DataTable
              bare
              rows={shown}
              rowKey={(p) => p.id}
              defaultSort={{ label: 'Health', dir: 1 }}
              onRowClick={(p) => onOpenProject(p.id)}
              empty={list.length ? 'No project with this health.' : 'This team has no projects yet.'}
              columns={[
                { label: 'Project', sort: (p) => p.name.toLowerCase(), render: (p) => <b style={{ fontWeight: 600 }}>{p.name}</b>, tdStyle: { minWidth: 180 } },
                { label: 'Health', sort: (p) => rankOf(byId, p.id), render: (p) => (
                  <span style={{ display: 'block', minWidth: 220, maxWidth: 320 }}>
                    <HealthCell h={known ? byId[p.id] ?? null : undefined} />
                    {byId[p.id]?.reason && <span style={{ ...sub, display: 'block' }}>{byId[p.id].reason}</span>}
                  </span>
                ) },
                { label: 'Plan', sort: (p) => plan[p.id]?.pct ?? -1, render: (p) => {
                  const x = plan[p.id];
                  if (planLoading) return <span style={muted}>…</span>;
                  if (p.type === 'cms') return <span style={muted}>CMS</span>;
                  if (!x?.hasWbs) return <span style={{ ...muted, whiteSpace: 'nowrap' }}>No WBS yet</span>;
                  return (
                    <span style={{ display: 'block', minWidth: 110 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <b className="tnum" style={{ minWidth: 34, color: x.pct === 100 ? 'var(--success)' : 'var(--text)' }}>{x.pct}%</b>
                        <span aria-hidden="true" style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${x.pct}%`, background: x.pct === 100 ? 'var(--success)' : 'var(--brand)' }} /></span>
                      </span>
                      <span style={sub}>{x.openWork} still open</span>
                    </span>
                  );
                } },
                { label: 'Open bugs', align: 'right', sort: (p) => plan[p.id]?.openBugs ?? -1, render: (p) => (
                  <span style={{ whiteSpace: 'nowrap' }}>
                    {planLoading ? '…' : plan[p.id]?.openBugs ?? '—'}
                    {facts[p.id] && <span style={{ ...sub, display: 'block' }}><BugPair f={facts[p.id]} /> critical / major</span>}
                  </span>
                ) },
                { label: 'Activity', hide: 'laptop', render: (p) => {
                  const f = facts[p.id];
                  if (!f) return <span style={muted}>—</span>;
                  const bits = [f.inQa && plural(f.inQa, 'build') + ' in QA', f.tasksInProgress && plural(f.tasksInProgress, 'task') + ' in progress'].filter(Boolean);
                  return (
                    <span style={{ display: 'block', minWidth: 160 }}>
                      <span>{bits.join(' · ') || <span style={muted}>Nothing in progress</span>}</span>
                      <span style={{ ...sub, display: 'block' }}>{f.lastActivity ? `Last activity ${relativeTime(f.lastActivity)}` : 'No activity yet'}</span>
                    </span>
                  );
                } },
                { label: 'Next date', hide: 'phone', sort: (p) => plan[p.id]?.next?.date || '9999', render: (p) => {
                  const x = plan[p.id];
                  if (planLoading) return <span style={muted}>…</span>;
                  if (!x?.next && !x?.passed) return <span style={muted}>No dates set</span>;
                  return (
                    <span style={{ whiteSpace: 'nowrap' }}>
                      {x.next ? <span className="tnum">{fmtDay(x.next.date)}</span> : <span style={muted}>None ahead</span>}
                      <span style={{ ...sub, display: 'block' }}>{x.next ? x.next.label : `Last: ${x.passed.label} ${fmtDay(x.passed.date)}`}</span>
                    </span>
                  );
                } },
              ]}
            />
          </Section>
        </div>

        {team.id !== NO_TEAM && (
          <aside className="lk-detail-side">
            <Section title="People" count={people.length} flush>
              <div style={{ padding: '0 16px 8px', fontSize: 12, color: 'var(--color-text-secondary)' }}>Time logged in the last 7 days</div>
              {people.length === 0 ? (
                <div style={{ padding: '0 16px 16px', fontSize: 13, color: 'var(--color-text-secondary)' }}>Nobody is on this team yet.</div>
              ) : (
                <DataTable
                  bare
                  rows={people}
                  rowKey={(p) => p.id}
                  defaultSort={{ label: 'This week', dir: -1 }}
                  onRowClick={onOpenPerson ? (p) => onOpenPerson(p.id) : undefined}
                  columns={[
                    { label: 'Person', sort: (p) => p.name.toLowerCase(), render: (p) => {
                      const none = hours.ready && !hours.missing && !hours.week(p.id);
                      return (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <Avatar name={p.name} size={26} />
                          <span style={{ minWidth: 0 }}>
                            <b style={{ fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</b>
                            <span style={{ ...sub, display: 'block', color: none ? 'var(--warning)' : sub.color }}>{p.role}{none ? ' · nothing logged' : ''}</span>
                          </span>
                        </span>
                      );
                    } },
                    { label: 'This week', align: 'right', sort: (p) => hours.week(p.id), render: (p) => (!hours.ready ? '…' : hours.missing ? '—' : <b className="tnum">{formatDuration(hours.week(p.id))}</b>), thStyle: { whiteSpace: 'nowrap' } },
                  ]}
                />
              )}
            </Section>
          </aside>
        )}
      </div>
    </div>
  );
}
