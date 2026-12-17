/* Time reports (design-plans/time-log-reports-plan.md §5): how many hours were
   logged, by whom and on what, for a month or picked dates.
     header   month (or custom dates) · team · member · project, where the role allows
              one line: this period against the one before
     cards    total · people who logged · average per person · members with no
              logs · time not on a WBS task
     trend    hours per month, last 6 months
     tables   Teams | Members | Projects; a row opens its side panel, and the
              panels go down Team → Member → Project → Module → WBS task
   Who sees what is decided in the database (in_time_report_scope):
     Admin, Manager, Project Manager   everyone
     Team Lead                         their team's people and their team's projects
     Developer, QA                     their own time only */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { hasOrgScope } from '@shared/permissions.js';
import { DataTable, KpiTile, SkeletonList } from '@shared/dashboard-kit.jsx';
import { plural } from '@features/dashboard/home/model.js';
import { St, HomeHead, ScopeFixed, Facts, Bars, Items, Note, CellPanel } from '@features/dashboard/home/matrix.jsx';
import { unassignedPanel } from '@features/dashboard/home/unassigned.jsx';
import { ghostButton } from '@/ui.jsx';
import { IconDownload } from '@/icons.jsx';
import { exportTimeReport } from './time-report-export.js';
import {
  thisMonth, lastMonths, monthName, resolvePeriod, customError, weeksOf, weekOf, kindWord, fmtHours,
  changeWord, pctChange, sumHours, groupBy, people, projectsOf, unassignedOf, otherWorkOf,
} from './time-report-model.js';

const STAFF = ['Developer', 'QA', 'Team Lead'];
const NO_TEAM = 'none';
const MODES = { teams: 'Teams', members: 'Members', projects: 'Projects' };

/* ======================= controls ======================= */
function Select({ label, value, onChange, children, width }) {
  return (
    <label className="hm-ctl">
      <small>{label}</small>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={width ? { maxWidth: width } : undefined}>{children}</select>
    </label>
  );
}
function PeriodPick({ period, onChange }) {
  const [draft, setDraft] = useState(null);
  const isCustom = period.kind === 'custom';
  const d = draft || (isCustom ? period : null);
  const error = isCustom && d ? customError(d.from, d.to) : null;
  const pick = (v) => {
    if (v !== 'custom') { setDraft(null); onChange({ kind: 'month', ym: v }); return; }
    const r = resolvePeriod(period);
    const next = { kind: 'custom', from: r.from, to: r.to };
    setDraft(next);
    onChange(next);
  };
  const edit = (k, v) => {
    const next = { ...d, [k]: v };
    setDraft(next);
    if (!customError(next.from, next.to)) onChange(next);
  };
  return (
    <>
      <Select label="Month" value={isCustom ? 'custom' : period.ym} onChange={pick}>
        {lastMonths(12).map((ym) => <option key={ym} value={ym}>{monthName(ym)}</option>)}
        <option value="custom">Custom dates</option>
      </Select>
      {isCustom && d && (
        <span className={`hm-ctl hm-ctl-dates${error ? ' bad' : ''}`} role="group" aria-label="Custom dates">
          <label><small>From</small><input type="date" aria-label="From" value={d.from} max={d.to || undefined} aria-invalid={!!error} onChange={(e) => edit('from', e.target.value)} /></label>
          <label><small>To</small><input type="date" aria-label="To" value={d.to} min={d.from || undefined} aria-invalid={!!error} onChange={(e) => edit('to', e.target.value)} /></label>
          {error && <small className="hm-ctl-err" role="alert">{error}</small>}
        </span>
      )}
    </>
  );
}

/* ======================= trend ======================= */
/* hours per month as bars, one measure on one axis; the picked month is dark */
function MonthTrend({ months, loading, current }) {
  if (loading) return <section className="hm-panel tr-trend" aria-busy="true"><span className="hm-skl" style={{ width: '40%' }} /></section>;
  const max = Math.max(1, ...months.map((m) => m.hours));
  return (
    <section className="hm-panel tr-trend" aria-label="Hours per month">
      <div className="tr-trend-hd"><span>Hours per month</span><span className="hm-muted">last {months.length} months</span></div>
      <div className="tr-bars" role="list">
        {months.map((m) => {
          const ym = m.month.slice(0, 7);
          return (
            <div key={m.month} className="tr-bar-col" role="listitem" title={`${monthName(ym)}: ${fmtHours(m.hours)} · ${plural(m.people, 'person', 'people')}`}>
              <span className="tr-bar-v tnum">{m.hours ? fmtHours(m.hours) : '—'}</span>
              <span className="tr-bar-track"><b className={ym === current ? 'now' : ''} style={{ height: `${(m.hours / max) * 100}%` }} /></span>
              <span className="tr-bar-l">{monthName(ym, { month: 'short' })}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ======================= page ======================= */
export function TimeReportsPage({ user, teams, profiles, projects, scopeProjects, nav }) {
  const exec = hasOrgScope(user);
  const lead = user.role === 'Team Lead';
  const self = !exec && !lead;
  const [period, setPeriod] = useState({ kind: 'month', ym: thisMonth() });
  const [teamF, setTeamF] = useState('all');
  const [userF, setUserF] = useState('all');
  const [projectF, setProjectF] = useState('all');
  const [modeSel, setMode] = useState(null);
  const [stack, setStack] = useState([]); // side panels, newest last
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const per = resolvePeriod(period);
  const filters = {
    team: exec && teamF !== 'all' && teamF !== NO_TEAM ? teamF : null,
    user: userF !== 'all' ? userF : null,
    project: projectF !== 'all' ? projectF : null,
  };
  const fk = [filters.team, filters.user, filters.project];
  const curQ = useQuery({ queryKey: ['timeReport', per.from, per.to, ...fk], queryFn: () => api.fetchTimeReport(per.from, per.to, filters), staleTime: 60000 });
  const prevQ = useQuery({ queryKey: ['timeReport', per.prev.from, per.prev.to, ...fk], queryFn: () => api.fetchTimeReport(per.prev.from, per.prev.to, filters), staleTime: 60000 });
  const monthsQ = useQuery({ queryKey: ['timeReportMonths', per.to, ...fk], queryFn: () => api.fetchTimeReportMonths(per.to, 6, filters), staleTime: 60000 });
  const peopleQ = useQuery({ queryKey: ['timeReportPeople', ...fk], queryFn: () => api.fetchTimeReportPeople(filters), enabled: !self, staleTime: 60000 });
  const loading = curQ.isLoading || prevQ.isLoading;
  const error = curQ.error || prevQ.error;

  // "No team" is a filter the database can't take as an id: narrow here
  const narrow = (rows) => (exec && teamF === NO_TEAM ? rows.filter((r) => !r.teamId) : rows);
  const rows = useMemo(() => narrow(curQ.data || []), [curQ.data, teamF]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => narrow(prevQ.data || []), [prevQ.data, teamF]); // eslint-disable-line react-hooks/exhaustive-deps

  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const teamById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t])), [teams]);
  const projectById = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p])), [projects]);
  const personName = (id) => profileById[id]?.name || 'Someone';
  const teamName = (id) => (id ? teamById[id]?.name || 'Team' : 'No team');
  const projectName = (id) => projectById[id]?.name || 'Project';

  /* ---- filter choices ---- */
  const teamChoices = exec ? [...teams].sort((a, b) => a.name.localeCompare(b.name)) : [];
  const memberChoices = profiles
    .filter((p) => STAFF.includes(p.role) && !p.leftAt)
    .filter((p) => (exec ? teamF === 'all' || (teamF === NO_TEAM ? !p.teamId : p.teamId === teamF) : p.teamId === user.teamId))
    .sort((a, b) => a.name.localeCompare(b.name));
  const projectChoices = [...scopeProjects].sort((a, b) => a.name.localeCompare(b.name));

  /* ---- totals ---- */
  const total = sumHours(rows);
  const prevTotal = sumHours(prev);
  const who = people(rows);
  const avg = who ? total / who : 0;
  const unassigned = unassignedOf(rows);
  const unassignedH = sumHours(unassigned);
  const loggers = new Set(rows.map((r) => r.userId));
  const noLogs = (peopleQ.data || []).filter((p) => !loggers.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  const weeks = weeksOf(per.from, per.to);

  /* ---- panels ---- */
  const open = (panel) => setStack((s) => [...s, panel]);
  const openFresh = (panel) => setStack([panel]);
  const back = () => setStack((s) => s.slice(0, -1));
  const top = stack[stack.length - 1];
  const below = stack[stack.length - 2];
  const shown = top && {
    ...top,
    body: (
      <>
        {below && <button type="button" className="hm-lk tr-back" onClick={back}>← {below.title}</button>}
        {top.body}
      </>
    ),
  };

  const weekBars = (list) => weeks.map((w) => {
    const h = sumHours(list.filter((r) => weekOf(per.from, r.logDate) === w.i));
    return { key: `w${w.i}`, label: w.label, value: h, show: fmtHours(h) };
  });
  const kindBars = (list) => groupBy(list, (r) => (r.unassigned ? 'unassigned' : kindWord(r)))
    .map((g) => ({ key: g.key, label: g.key === 'unassigned' ? 'Not on a WBS task' : g.key, value: g.hours, show: fmtHours(g.hours) }));

  function unassignedBody(list) {
    const byPerson = groupBy(list, (r) => r.userId);
    return (
      <>
        <Facts items={[['Not on a WBS task', fmtHours(sumHours(list))], ['People', String(byPerson.length)]]} />
        <Items title="By person" count={false} limit={12} rows={byPerson.map((g) => ({
          key: g.key,
          label: `${personName(g.key)} · ${fmtHours(g.hours)}`,
          note: groupBy(g.rows, (r) => r.projectId).map((p) => `${projectName(p.key)} ${fmtHours(p.hours)}`).join(' · '),
          onClick: self ? null : () => open(memberPanel(g.key)),
        }))} empty="None in this period." />
        <Note>Alpha development, Backend development and Beta integration time, logged before its task was in the WBS. Each person moves their own time from their Home once the task is added.</Note>
      </>
    );
  }

  function teamPanel(teamId) {
    const list = rows.filter((r) => (teamId === NO_TEAM ? !r.teamId : r.teamId === teamId));
    const pl = prev.filter((r) => (teamId === NO_TEAM ? !r.teamId : r.teamId === teamId));
    const n = people(list);
    return {
      title: teamName(teamId === NO_TEAM ? null : teamId),
      sub: `Team · ${per.label}`,
      body: (
        <>
          <Facts items={[
            ['Hours', fmtHours(sumHours(list))],
            [per.prev.label[0].toUpperCase() + per.prev.label.slice(1), fmtHours(sumHours(pl))],
            ['People who logged', String(n)],
            ['Average per person', n ? fmtHours(sumHours(list) / n) : '—'],
            unassignedOf(list).length ? ['Not on a WBS task', fmtHours(sumHours(unassignedOf(list)))] : null,
          ]} />
          <Bars title="Members" rows={groupBy(list, (r) => r.userId).map((g) => ({ key: g.key, label: personName(g.key), value: g.hours, show: fmtHours(g.hours), onClick: () => open(memberPanel(g.key)) }))} empty="No time logged in this period." />
          <Bars title="Projects" rows={groupBy(list, (r) => r.projectId).map((g) => ({ key: g.key, label: projectName(g.key), value: g.hours, show: fmtHours(g.hours), onClick: () => open(projectPanel(g.key, { teamId })) }))} empty="No time logged in this period." />
        </>
      ),
    };
  }

  function memberPanel(userId) {
    const list = rows.filter((r) => r.userId === userId);
    const p = profileById[userId];
    const un = unassignedOf(list);
    return {
      title: personName(userId),
      sub: `${[p?.role, teamName(p?.teamId || list[0]?.teamId)].filter(Boolean).join(' · ')} · ${per.label}`,
      body: (
        <>
          <Facts items={[
            ['Hours', fmtHours(sumHours(list))],
            [per.prev.label[0].toUpperCase() + per.prev.label.slice(1), fmtHours(sumHours(prev.filter((r) => r.userId === userId)))],
            ['Projects', String(projectsOf(list))],
            un.length ? ['Not on a WBS task', fmtHours(sumHours(un))] : null,
          ]} />
          <Bars title="By week" rows={weekBars(list)} />
          <Bars title="Projects" rows={groupBy(list, (r) => r.projectId).map((g) => ({ key: g.key, label: projectName(g.key), value: g.hours, show: fmtHours(g.hours), onClick: () => open(projectPanel(g.key, { userId })) }))} empty="No time logged in this period." />
          <Bars title="Kind of work" rows={kindBars(list)} empty="No time logged in this period." />
        </>
      ),
    };
  }

  /* scope: { userId } or { teamId } narrows a project to one person or team */
  function projectPanel(projectId, scope = {}) {
    const list = rows.filter((r) => r.projectId === projectId
      && (!scope.userId || r.userId === scope.userId)
      && (!scope.teamId || (scope.teamId === NO_TEAM ? !r.teamId : r.teamId === scope.teamId)));
    const wbs = list.filter((r) => r.kind === 'wbs');
    const other = otherWorkOf(list);
    const un = unassignedOf(list);
    const modules = groupBy(wbs, (r) => r.module || 'No module');
    const narrowed = scope.userId === user.id ? 'Your' : scope.userId ? personName(scope.userId) : scope.teamId ? teamName(scope.teamId === NO_TEAM ? null : scope.teamId) : null;
    return {
      title: projectName(projectId),
      sub: `${narrowed ? `${narrowed === 'Your' ? 'Your' : `${narrowed}’s`} time · ` : ''}${per.label}`,
      body: (
        <>
          <Facts items={[
            ['Hours', fmtHours(sumHours(list))],
            ['On WBS tasks', fmtHours(sumHours(wbs))],
            ['Other work', fmtHours(sumHours(other))],
            ['Not on a WBS task', fmtHours(sumHours(un))],
          ]} />
          {!scope.userId && <Bars title="Members" rows={groupBy(list, (r) => r.userId).map((g) => ({ key: g.key, label: personName(g.key), value: g.hours, show: fmtHours(g.hours), onClick: self ? null : () => open(memberPanel(g.key)) }))} empty="No time logged in this period." />}
          <Bars title="Modules" rows={modules.map((g) => ({ key: g.key, label: g.key, note: plural(new Set(g.rows.map((r) => r.itemId)).size, 'task'), value: g.hours, show: fmtHours(g.hours), onClick: () => open(modulePanel(projectId, g.key, g.rows, narrowed)) }))} empty="No time on WBS tasks in this period." />
          {other.length > 0 && <Bars title="Other work" rows={kindBars(other)} />}
          {un.length > 0 && (
            <Items title={`Not on a WBS task · ${fmtHours(sumHours(un))}`} count={false} rows={groupBy(un, (r) => r.userId).map((g) => ({
              key: g.key, label: `${personName(g.key)} · ${fmtHours(g.hours)}`,
              note: groupBy(g.rows, (r) => kindWord(r)).map((k) => `${k.key} ${fmtHours(k.hours)}`).join(' · '),
            }))} />
          )}
        </>
      ),
      actions: [{ label: 'Open the project', onClick: () => nav.project(projectId) }],
    };
  }

  function modulePanel(projectId, module, list, narrowed) {
    return {
      title: module,
      sub: `${projectName(projectId)} · ${narrowed ? `${narrowed === 'Your' ? 'Your' : `${narrowed}’s`} time · ` : ''}${per.label}`,
      body: <ModuleTasks projectId={projectId} list={list} />,
    };
  }

  /* ---- tables ---- */
  const modes = self ? ['projects'] : exec ? ['teams', 'members', 'projects'] : ['members', 'projects'];
  const mode = modes.includes(modeSel) ? modeSel : modes[0];
  const tables = useMemo(() => {
    const byTeam = groupBy(rows, (r) => r.teamId || NO_TEAM).map((g) => {
      const pl = prev.filter((r) => (r.teamId || NO_TEAM) === g.key);
      const n = people(g.rows);
      return { id: g.key, name: teamName(g.key === NO_TEAM ? null : g.key), people: n, hours: g.hours, avg: n ? g.hours / n : 0, change: pctChange(g.hours, sumHours(pl)), prevH: sumHours(pl) };
    });
    const byUser = groupBy(rows, (r) => r.userId).map((g) => ({
      id: g.key, name: personName(g.key), role: profileById[g.key]?.role || '', team: teamName(g.rows[0].teamId),
      hours: g.hours, weeks: weeks.map((w) => sumHours(g.rows.filter((r) => weekOf(per.from, r.logDate) === w.i))),
      projects: projectsOf(g.rows), unassigned: sumHours(unassignedOf(g.rows)),
    }));
    const byProject = groupBy(rows, (r) => r.projectId).map((g) => ({
      id: g.key, name: projectName(g.key), hours: g.hours, people: people(g.rows),
      wbs: sumHours(g.rows.filter((r) => r.kind === 'wbs')), other: sumHours(otherWorkOf(g.rows)), unassigned: sumHours(unassignedOf(g.rows)),
    }));
    return { teams: byTeam, members: byUser, projects: byProject };
  }, [rows, prev, profiles, teams, projects, per.from, per.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const H = (h) => <span className="tnum">{h ? fmtHours(h) : <span className="hm-muted">—</span>}</span>;
  const columns = {
    teams: [
      { label: 'Team', sort: (r) => r.name, render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> },
      { label: 'People', align: 'right', sort: (r) => r.people, render: (r) => <span className="tnum">{r.people}</span> },
      { label: 'Hours', align: 'right', sort: (r) => r.hours, render: (r) => <b className="tnum">{fmtHours(r.hours)}</b> },
      { label: 'Average per person', align: 'right', sort: (r) => r.avg, render: (r) => H(r.avg) },
      { label: `On ${per.prev.label}`, align: 'right', sort: (r) => r.change, render: (r) => <span className="tnum" title={`${fmtHours(r.prevH)} in ${per.prev.label}`}>{r.change == null ? <span className="hm-muted">new</span> : `${r.change > 0 ? '▲' : r.change < 0 ? '▼' : ''} ${Math.abs(r.change)}%`}</span> },
    ],
    members: [
      { label: 'Member', sort: (r) => r.name, render: (r) => <span className="ps-cell-2"><span>{r.name}</span><span>{r.role}</span></span> },
      { label: 'Team', sort: (r) => r.team, render: (r) => r.team, hide: 'phone' },
      { label: 'Hours', align: 'right', sort: (r) => r.hours, render: (r) => <b className="tnum">{fmtHours(r.hours)}</b> },
      { label: 'By week', render: (r) => <WeekCells weeks={weeks} values={r.weeks} />, hide: 'phone' },
      { label: 'Projects', align: 'right', sort: (r) => r.projects, render: (r) => <span className="tnum">{r.projects}</span> },
      { label: 'Not on a WBS task', align: 'right', sort: (r) => r.unassigned, render: (r) => (r.unassigned ? <St k="warn">{fmtHours(r.unassigned)}</St> : H(0)) },
    ],
    projects: [
      { label: 'Project', sort: (r) => r.name, render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> },
      { label: 'Hours', align: 'right', sort: (r) => r.hours, render: (r) => <b className="tnum">{fmtHours(r.hours)}</b> },
      ...(self ? [] : [{ label: 'People', align: 'right', sort: (r) => r.people, render: (r) => <span className="tnum">{r.people}</span> }]),
      { label: 'On WBS tasks', align: 'right', sort: (r) => r.wbs, render: (r) => H(r.wbs) },
      { label: 'Other work', align: 'right', sort: (r) => r.other, render: (r) => H(r.other) },
      { label: 'Not on a WBS task', align: 'right', sort: (r) => r.unassigned, render: (r) => (r.unassigned ? <St k="warn">{fmtHours(r.unassigned)}</St> : H(0)) },
    ],
  };
  const onRow = {
    teams: (r) => openFresh(teamPanel(r.id)),
    members: (r) => openFresh(memberPanel(r.id)),
    projects: (r) => openFresh(projectPanel(r.id, self ? { userId: user.id } : {})),
  };

  /* ---- header ---- */
  const summary = error ? <span style={{ color: 'var(--danger)' }}>Couldn’t load the time logs. Reload the page to try again.</span> : (
    <>
      {per.label}: <b>{fmtHours(total)}</b>{!self && <> by <b>{plural(who, 'person', 'people')}</b></>}
      {' · '}{changeWord(total, prevTotal, per.prev.label)}
      {unassignedH > 0 && <>{' · '}<St k="warn">{fmtHours(unassignedH)} not on a WBS task</St></>}
    </>
  );
  const whoLine = self ? `${user.role} · your own time` : exec ? `${user.role} · All teams` : `Team Lead · ${teamName(user.teamId)}`;
  const resetPanels = (fn) => (v) => { fn(v); setStack([]); };
  const controls = (
    <>
      <PeriodPick period={period} onChange={resetPanels(setPeriod)} />
      {exec && (
        <Select label="Team" value={teamF} onChange={(v) => { setTeamF(v); setUserF('all'); setStack([]); }}>
          <option value="all">All teams</option>
          {teamChoices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          <option value={NO_TEAM}>No team</option>
        </Select>
      )}
      {lead && <ScopeFixed>{teamName(user.teamId)}</ScopeFixed>}
      {!self && (
        <Select label="Member" value={userF} onChange={resetPanels(setUserF)} width={180}>
          <option value="all">Everyone</option>
          {memberChoices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      )}
      <Select label="Project" value={projectF} onChange={resetPanels(setProjectF)} width={200}>
        <option value="all">All projects</option>
        {projectChoices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </>
  );

  /* ---- cards ---- */
  const unassignedCard = (
    <KpiTile
      key="un"
      label="Not on a WBS task"
      value={fmtHours(unassignedH)}
      tone={unassignedH ? 'warning' : 'neutral'}
      caption={!unassignedH ? 'All time is on a WBS task or other work' : self ? 'Open to move it to its WBS task' : `${plural(people(unassigned), 'person', 'people')} · open for the names`}
      loading={loading}
      onClick={unassignedH ? () => openFresh(self
        ? unassignedPanel({ user, projects })
        : { title: 'Not on a WBS task', sub: `Alpha development, Backend development and Beta integration · ${per.label}`, body: unassignedBody(unassigned) }) : undefined}
    />
  );
  const cards = self ? [
    <KpiTile key="t" label="Hours logged" value={fmtHours(total)} caption={changeWord(total, prevTotal, per.prev.label)} loading={loading} />,
    <KpiTile key="d" label="Days with time logged" value={String(new Set(rows.map((r) => r.logDate)).size)} caption={per.label} loading={loading} />,
    <KpiTile key="p" label="Projects" value={String(projectsOf(rows))} caption="with time logged" loading={loading} />,
    unassignedCard,
  ] : [
    <KpiTile key="t" label="Hours logged" value={fmtHours(total)} caption={changeWord(total, prevTotal, per.prev.label)} loading={loading} />,
    <KpiTile key="p" label="People who logged time" value={String(who)} caption={`${people(prev)} in ${per.prev.label}`} loading={loading} />,
    <KpiTile key="a" label="Average per person" value={who ? fmtHours(avg) : '—'} caption="hours per person who logged" loading={loading} />,
    <KpiTile
      key="n"
      label="No time logs"
      value={peopleQ.isLoading ? '…' : String(noLogs.length)}
      tone={noLogs.length ? 'warning' : 'neutral'}
      caption={noLogs.length ? 'Developers and QA · open for the names' : 'Every Developer and QA logged time'}
      loading={loading}
      onClick={noLogs.length ? () => openFresh({
        title: 'No time logs',
        sub: `Developers and QA · ${per.label}`,
        body: (
          <>
            <Items title="People" limit={20} rows={noLogs.map((p) => ({ key: p.id, label: p.name, note: `${p.role} · ${teamName(p.teamId)}` }))} />
            <Note>Counts current Developers and QA in your view with no finished time log in this period. People who have left are not counted.</Note>
          </>
        ),
      }) : undefined}
    />,
    unassignedCard,
  ];

  /* ---- Excel (Admin, Manager, PM, Team Lead; their own scope) ---- */
  const filtersText = [
    exec ? 'Whole department' : `Team ${teamName(user.teamId)}`,
    exec && teamF !== 'all' ? `Team: ${teamF === NO_TEAM ? 'No team' : teamName(teamF)}` : null,
    userF !== 'all' ? `Member: ${personName(userF)}` : null,
    projectF !== 'all' ? `Project: ${projectName(projectF)}` : null,
  ].filter(Boolean).join(' · ');
  const runExport = async () => {
    setExporting(true); setExportError('');
    try {
      await exportTimeReport({
        rows, prev, per, weeks, noLogs, filtersText, personName, teamName, projectName,
        roleOf: (id) => profileById[id]?.role || '',
      });
    } catch (e) {
      setExportError(e?.message || 'Couldn’t make the file. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const actions = self ? null : (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {exportError && <small role="alert" style={{ color: 'var(--danger)' }}>{exportError}</small>}
      <button type="button" style={{ ...ghostButton, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32 }} disabled={loading || exporting || !!error} onClick={runExport} title="Download this view as an Excel workbook">
        <IconDownload size={15} /> {exporting ? 'Preparing…' : 'Export .xlsx'}
      </button>
    </span>
  );

  const emptyText = `No time logged in ${per.label}.`;
  return (
    <div className="anim-in hm tr-page">
      <HomeHead user={user} title="Time reports" who={whoLine} summary={summary} controls={controls} actions={actions} loading={loading} />
      <div className="home-kpis">{cards}</div>
      <MonthTrend months={monthsQ.data || []} loading={monthsQ.isLoading} current={period.kind === 'month' ? period.ym : per.to.slice(0, 7)} />
      {self && !loading && (
        <section className="hm-panel tr-weeks" aria-label="By week">
          <Bars title={`By week · ${per.label}`} rows={weekBars(rows)} />
        </section>
      )}
      <section className="hm-panel" aria-label="Report">
        <div className="hm-bar">
          {modes.length > 1 ? (
            <span className="hm-seg2">
              {modes.map((k) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{MODES[k]}</button>)}
            </span>
          ) : <b style={{ color: 'var(--color-text-secondary)' }}>{self ? 'My projects' : MODES[mode]}</b>}
          <span>Most hours first · click a row for the detail</span>
        </div>
        {loading ? <div style={{ padding: 16 }}><SkeletonList rows={4} height={36} /></div> : (
          <DataTable
            key={mode}
            bare
            rows={tables[mode]}
            rowKey={(r) => r.id}
            columns={columns[mode]}
            onRowClick={onRow[mode]}
            pageSize={25}
            searchText={tables[mode].length > 10 ? (r) => r.name : undefined}
            searchPlaceholder={`Search ${MODES[mode].toLowerCase()}`}
            empty={emptyText}
          />
        )}
      </section>
      <CellPanel panel={shown} onClose={() => setStack([])} />
    </div>
  );
}

/* hours per week as small figures, e.g. 9 · 12 · 8 · 10 · 2 */
function WeekCells({ weeks, values }) {
  return (
    <span className="tr-weekcells tnum">
      {weeks.map((w, i) => (
        <span key={w.i} title={`${w.label}: ${fmtHours(values[i])}`} className={values[i] ? '' : 'hm-muted'}>
          {!values[i] ? '·' : values[i] < 0.1 ? '<0.1' : Math.round(values[i] * 10) / 10}
        </span>
      ))}
    </span>
  );
}

/* a module's WBS tasks with hours; task names come from the project's WBS */
function ModuleTasks({ projectId, list }) {
  const wbsQ = useQuery({ queryKey: ['workWbs', projectId], queryFn: () => api.fetchWbsItems(projectId), staleTime: 60000 });
  const titleOf = useMemo(() => Object.fromEntries((wbsQ.data || []).map((w) => [w.id, w.title])), [wbsQ.data]);
  const tasks = groupBy(list, (r) => r.itemId || 'none');
  return (
    <>
      <Facts items={[['Hours', fmtHours(sumHours(list))], ['Tasks', String(tasks.length)]]} />
      {wbsQ.isLoading ? <span className="hm-muted">Loading tasks…</span> : (
        <Bars title="WBS tasks" rows={tasks.map((g) => ({
          key: g.key,
          label: titleOf[g.key] || 'Task no longer in the WBS',
          note: g.rows.some((r) => r.moved) ? 'includes moved time' : null,
          value: g.hours,
          show: fmtHours(g.hours),
        }))} />
      )}
      <Note>A log on several tasks shares its hours evenly between them.</Note>
    </>
  );
}

