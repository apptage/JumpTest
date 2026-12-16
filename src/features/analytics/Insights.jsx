/* Insights: how we did over time, on the same Team matrix as the homes.
     header   where you are (Department › Team › Project or Person) · team and period controls
              one line: this period against the one before
     trend    four small charts, week by week, for the whole scope
     matrix   rows one level down (teams, projects or people), columns the five
              things judged: delivered, first-time pass, speed, bugs found, bugs fixed;
              a row name goes one level down, a cell opens the side panel
     strip    improving · slipping · best results
   Home answers "what is happening now"; Insights answers "are we getting better".
   Who starts where:
     Manager, Admin, Project Manager  the department, then any team, project or person
     Team Lead                        their team, its projects and people
     Developer, QA                    their own builds and bugs, by project */
import { useMemo, useState } from 'react';
import { useMetricsData, daysAgo } from '@shared/useMetricsData.js';
import { hasOrgScope } from '@shared/permissions.js';
import { projectInTeam, formatVersion } from '@/constants.js';
import { StatusBadge, SeverityBadge } from '@/ui.jsx';
import { DataTable } from '@shared/dashboard-kit.jsx';
import { Section } from '@shared/layout-kit.jsx';
import { buildContext } from '@features/dashboard/home/metrics.js';
import { useDailyWork, dailyFor, DaysSections } from '@features/dashboard/home/daily.jsx';
import { dayKey } from '@shared/dailyWork.js';
import { filterInput } from '@shared/ui-kit.jsx';
import { plural, N, fmtDay } from '@features/dashboard/home/model.js';
import {
  St, C, HomeHead, TeamSelect, ScopeFixed, PeriodSeg, Matrix, Strip, Facts, Bars, Note, CellPanel, meter,
} from '@features/dashboard/home/matrix.jsx';
import { lens, compare, quiet, trend, METRICS, DAY } from './insights-model.js';

const PERIODS = [30, 90, 180];
const STAFF = ['Developer', 'QA', 'Team Lead'];
const NO_TEAM = 'none';
const COLS = ['delivered', 'pass', 'speed', 'found', 'fixed'];
const MODE_LABEL = { teams: 'Teams', projects: 'Projects', people: 'People' };
const BUG_WORD = { open: 'Open', in_progress: 'Being fixed', fixed: 'Fixed, awaiting QA', disputed: 'Needs clarification', pending_tl: 'Close requested', verified: 'Confirmed fixed' };

const isQaPerson = (p) => p?.role === 'QA';
const personLens = (p, projectIds = null) => lens(isQaPerson(p) ? { projectIds, qa: p.id } : { projectIds, dev: p.id });
const round1 = (n) => Math.round(n * 10) / 10;

/* "▲ 4 vs before" — for numbers where the direction itself is the news */
function change(cur, prev, { unit = '', lowerBetter = false, points = false } = {}) {
  if (cur == null) return prev == null ? 'none before either' : `was ${prev}${points ? '%' : unit}`;
  if (prev == null) return 'none the period before';
  const d = round1(cur - prev);
  if (!d) return 'same as before';
  const better = lowerBetter ? d < 0 : d > 0;
  const word = points ? (Math.abs(d) === 1 ? ' point' : ' points') : unit;
  return `${d > 0 ? '▲' : '▼'} ${N(Math.abs(d))}${word} vs before${lowerBetter ? (better ? ', faster' : ', slower') : ''}`;
}

/* ======================= cells ======================= */
function cell(key, { cur, prev }, qa, mx) {
  if (key === 'delivered') {
    const v = qa ? cur.tested : cur.approved;
    const p = qa ? prev.tested : prev.approved;
    const unit = qa ? 'tested' : 'approved';
    const sub = `${change(v, p)} · ${N(cur.submitted)} submitted`;
    if (!v && !p) return C('neutral', 'None', '0', unit, qa ? 'No builds tested in either period' : `None in either period · ${N(cur.submitted)} submitted`, 0);
    if (v > p) return C('good', 'Up', N(v), unit, sub, meter(v, mx.delivered));
    if (v < p) return C(!v && p >= 3 ? 'risk' : 'warn', 'Down', N(v), unit, sub, meter(v, mx.delivered));
    return C('neutral', 'Steady', N(v), unit, sub, meter(v, mx.delivered));
  }
  if (key === 'pass') {
    const { pct, decided } = cur.pass;
    if (pct == null) return C('neutral', 'No decisions', '—', '', prev.pass.pct == null ? 'No builds decided in either period' : `None decided · was ${prev.pass.pct}%`, 0);
    const k = pct >= 75 ? 'good' : pct >= 55 ? 'warn' : 'risk';
    const word = { good: 'On target', warn: 'Below target', risk: 'Low' }[k];
    return C(k, word, `${pct}%`, `of ${N(decided)}`, `${change(pct, prev.pass.pct, { points: true })} · target 75%`, pct);
  }
  if (key === 'speed') {
    const v = cur.speed;
    if (v == null) return C('neutral', 'No decisions', '—', '', prev.speed == null ? 'No QA decisions in either period' : `None decided · was ${prev.speed} days`, 0);
    const k = v <= 3 ? 'good' : v <= 5 ? 'warn' : 'risk';
    const word = { good: 'Fast', warn: 'Slow', risk: 'Very slow' }[k];
    return C(k, word, N(v), v === 1 ? 'day' : 'days', `${change(v, prev.speed, { unit: ' days', lowerBetter: true })}`, meter(v, mx.speed));
  }
  if (key === 'found') {
    const v = cur.found; const p = prev.found;
    const sub = `${N(cur.blocking)} critical or major · ${change(v, p)}`;
    if (qa) return C(v ? 'neutral' : 'neutral', v ? 'Reported' : 'None', N(v), 'reported', sub, meter(v, mx.found));
    if (!v && !p) return C('neutral', 'None', '0', 'found', 'No bugs reported in either period', 0);
    if (!v && !cur.submitted && !cur.decidedN) return C('neutral', 'None', '0', 'found', `No builds tested · ${N(p)} the period before`, 0);
    if (v > p) return C('warn', 'More', N(v), 'found', sub, meter(v, mx.found));
    // fewer bugs only counts as good when about as much was tested (audit stage 8)
    if (v < p && (prev.decidedN || 0) > 0 && (cur.decidedN || 0) < prev.decidedN / 2) {
      return C('neutral', 'Less tested', N(v), 'found', `${N(cur.decidedN || 0)} builds decided vs ${N(prev.decidedN)} before · ${change(v, p)}`, meter(v, mx.found));
    }
    if (v < p) return C('good', 'Fewer', N(v), 'found', sub, meter(v, mx.found));
    return C('neutral', 'Steady', N(v), 'found', sub, meter(v, mx.found));
  }
  // fixed
  const v = cur.fixed; const p = prev.fixed;
  const sub = `${change(v, p)} · ${N(cur.found)} found`;
  if (!v && !p) return C('neutral', 'None', '0', 'fixed', 'No fixes confirmed in either period', 0);
  if (v > p) return C('good', 'Up', N(v), 'fixed', sub, meter(v, mx.fixed));
  if (v < p) return C('warn', 'Down', N(v), 'fixed', sub, meter(v, mx.fixed));
  return C('neutral', 'Steady', N(v), 'fixed', sub, meter(v, mx.fixed));
}

/* ======================= small charts ======================= */
function fmtRange(b) {
  return `${fmtDay(new Date(b.from).toISOString())} – ${fmtDay(new Date(b.to - DAY).toISOString())}`;
}
/* one series of bars, oldest left; a missing week is a short grey tick */
function MiniChart({ title, value, note, points, fmt = (v) => N(v), unit = '' }) {
  const vals = points.map((p) => p.v);
  const max = Math.max(1, ...vals.filter((v) => v != null));
  const W = 100; const H = 40; const gap = 1.2;
  const bw = (W - gap * (points.length - 1)) / points.length;
  return (
    <div className="ins-chart">
      <div className="ins-chart-hd"><span>{title}</span><b className="tnum">{value}</b></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}, week by week`}>
        {points.map((p, i) => {
          const x = i * (bw + gap);
          const h = p.v == null ? 1 : Math.max(1, (p.v / max) * (H - 2));
          return (
            <g key={i}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent"><title>{`${fmtRange(p.b)}: ${p.v == null ? 'no data' : `${fmt(p.v)}${unit}`}`}</title></rect>
              <rect x={x} y={H - h} width={bw} height={h} rx={0.8} className={p.v == null ? 'ins-bar-none' : i === points.length - 1 ? 'ins-bar-now' : 'ins-bar'} pointerEvents="none" />
            </g>
          );
        })}
      </svg>
      <div className="ins-chart-ft"><span>{points.length ? fmtDay(new Date(points[0].b.from).toISOString()) : ''}</span><span>{note}</span><span>now</span></div>
    </div>
  );
}
const seriesOf = (tr, key, qa) => tr.map((t) => ({ b: t, v: METRICS[key].get(t.s, qa) }));

function TrendPanel({ tr, cmp, qa, period, loading }) {
  if (loading) return <section className="hm-panel ins-trend" aria-busy="true"><span className="hm-skl" style={{ width: '40%' }} /></section>;
  const step = tr[0]?.step === 14 ? 'two weeks' : 'week';
  const { cur, prev } = cmp;
  return (
    <section className="hm-panel ins-trend" aria-label="Trend">
      <MiniChart title={qa ? 'Builds tested' : 'Builds approved'} value={N(qa ? cur.tested : cur.approved)} note={change(qa ? cur.tested : cur.approved, qa ? prev.tested : prev.approved)} points={seriesOf(tr, 'delivered', qa)} />
      <MiniChart title="First-time pass" value={cur.pass.pct == null ? '—' : `${cur.pass.pct}%`} note={change(cur.pass.pct, prev.pass.pct, { points: true })} points={seriesOf(tr, 'pass', qa)} unit="%" />
      <MiniChart title="Days to QA decision" value={cur.speed == null ? '—' : N(cur.speed)} note={change(cur.speed, prev.speed, { unit: ' days', lowerBetter: true })} points={seriesOf(tr, 'speed', qa)} unit=" days" />
      <MiniChart title={qa ? 'Bugs reported' : 'Bugs found'} value={N(cur.found)} note={`${N(cur.fixed)} fixed`} points={seriesOf(tr, 'found', qa)} />
      <p className="ins-trend-ft">Each bar is one {step} of the last {period} days; the dark bar is the latest. Hover a bar for its dates.</p>
    </section>
  );
}

/* ======================= side panel ======================= */
function metricFacts(key, { cur, prev }, qa) {
  if (key === 'delivered') {
    return [
      [qa ? 'Builds tested' : 'Builds approved', N(qa ? cur.tested : cur.approved)],
      ['The period before', N(qa ? prev.tested : prev.approved)],
      ['Builds submitted', N(cur.submitted)],
      ['Sent back', N(cur.pass.rejected)],
    ];
  }
  if (key === 'pass') {
    return [
      ['First-time pass', cur.pass.pct == null ? '—' : `${cur.pass.pct}%`],
      ['The period before', prev.pass.pct == null ? '—' : `${prev.pass.pct}%`],
      ['Builds decided', N(cur.pass.decided)],
      ['Approved first time', N(cur.pass.approved)],
      ['Sent back, or approved with a blocking bug', N(cur.pass.rejected)],
      ['Target', '75%'],
    ];
  }
  if (key === 'speed') {
    return [
      ['Days to QA decision', cur.speed == null ? '—' : N(cur.speed)],
      ['The period before', prev.speed == null ? '—' : N(prev.speed)],
      ['Waiting before testing started', cur.wait == null ? '—' : `${N(cur.wait)} days`],
      ['Time spent testing', cur.test == null ? '—' : `${N(cur.test)} days`],
      ['Builds decided', N(cur.decidedN)],
    ];
  }
  if (key === 'found') {
    return [
      [qa ? 'Bugs reported' : 'Bugs found', N(cur.found)],
      ['The period before', N(prev.found)],
      ['Critical · major · minor', `${N(cur.bySev.critical)} · ${N(cur.bySev.major)} · ${N(cur.bySev.minor)}`],
      ['On live (production) builds', N(cur.prod)],
      ['Closed without a code change', N(cur.invalid)],
      ['Left over from a previous build', N(cur.carried)],
      cur.rounds ? ['Rounds to confirm a fix', cur.rounds] : null,
    ];
  }
  return [
    [qa ? 'Fixes they confirmed' : 'Fixes QA confirmed', N(cur.fixed)],
    ['The period before', N(prev.fixed)],
    [qa ? 'Bugs they reported' : 'Bugs found', N(cur.found)],
  ];
}
const PERIOD_WORD = (d) => `Last ${d} days, against the ${d} days before`;

/* ======================= page ======================= */
export function InsightsPage({ user, teams, profiles, projects, scopeProjectIds = null, level = 'home', id = null, nav }) {
  const [period, setPeriod] = useState(90);
  const [modeSel, setMode] = useState(null);
  const [cellSel, setCell] = useState(null);
  const exec = hasOrgScope(user);
  const self = !exec && user.role !== 'Team Lead';

  const data = useMetricsData({ scopeProjectIds, since: daysAgo(period * 2 + 1) });
  const ctx = useMemo(() => buildContext({ releases: data.releases, bugs: data.bugs, projects, profiles }), [data.releases, data.bugs, projects, profiles]);
  const loading = data.loading;
  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const teamById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t])), [teams]);
  const teamProjects = (tid) => (tid === NO_TEAM ? projects.filter((p) => !p.teamId && !p.cmsTeamId) : projects.filter((p) => projectInTeam(p, tid)));
  const ids = (list) => new Set(list.map((p) => p.id));

  /* ---- where we are ---- */
  const scope = useMemo(() => {
    const dept = { kind: 'dept', name: 'Department', projectIds: null };
    const teamScope = (tid) => {
      const t = tid === NO_TEAM ? { id: NO_TEAM, name: 'No team' } : teamById[tid];
      return t ? { kind: 'team', team: t, name: t.name, projectIds: ids(teamProjects(t.id)) } : null;
    };
    if (self) {
      const me = { ...(profileById[user.id] || user), role: user.role };
      return { kind: 'person', person: me, name: 'My insights', projectIds: null };
    }
    const ownTeam = user.teamId ? teamScope(user.teamId) : null;
    if (level === 'project') {
      const p = projects.find((x) => x.id === id);
      if (p) return { kind: 'project', project: p, name: p.name, projectIds: new Set([p.id]), team: teamById[p.teamId] || teamById[p.cmsTeamId] || null };
    }
    if (level === 'person') {
      const p = profileById[id];
      if (p) return { kind: 'person', person: p, name: p.name, projectIds: exec ? null : ownTeam?.projectIds || null, team: teamById[p.teamId] || null };
    }
    if (level === 'team' && exec) return teamScope(id) || dept;
    if (!exec) return ownTeam || { ...dept, name: 'My team' };
    return dept;
  }, [self, exec, level, id, user, projects, profileById, teamById]); // eslint-disable-line react-hooks/exhaustive-deps

  const modes = { dept: ['teams', 'projects', 'people'], team: ['projects', 'people'], project: ['people'], person: ['projects'] }[scope.kind];
  const mode = modes.includes(modeSel) ? modeSel : modes[0];
  const scopeLens = scope.kind === 'person' ? personLens(scope.person, scope.projectIds) : lens({ projectIds: scope.projectIds });
  const qaScope = scope.kind === 'person' && isQaPerson(scope.person);

  /* ---- drill and page links ---- */
  const drill = {
    team: exec ? (tid) => nav.go(`/analytics/team/${tid}`) : null,
    project: self ? null : (pid) => nav.go(`/analytics/project/${pid}`),
    person: self ? null : (pid) => nav.go(`/analytics/person/${pid}`),
  };

  /* ---- rows ---- */
  const rows = useMemo(() => {
    if (loading) return [];
    const build = (list) => {
      const withCmp = list.map((r) => ({ ...r, cmp: compare(ctx, r.lens, period) })).filter((r) => r.keep || !quiet(r.cmp));
      const mx = {
        delivered: Math.max(0, ...withCmp.map((r) => (r.qa ? r.cmp.cur.tested : r.cmp.cur.approved) || 0)),
        speed: Math.max(0, ...withCmp.map((r) => r.cmp.cur.speed || 0)),
        found: Math.max(0, ...withCmp.map((r) => r.cmp.cur.found || 0)),
        fixed: Math.max(0, ...withCmp.map((r) => r.cmp.cur.fixed || 0)),
      };
      return { list: withCmp.map((r) => ({ ...r, cells: COLS.map((k) => cell(k, r.cmp, r.qa, mx)) })), hidden: list.length - withCmp.length };
    };
    if (mode === 'teams') {
      const list = [...teams].sort((a, b) => a.name.localeCompare(b.name)).map((t) => {
        const ps = teamProjects(t.id);
        const lead = profiles.find((p) => p.teamId === t.id && p.role === 'Team Lead');
        return { id: t.id, label: t.name, kind: 'team', lens: lens({ projectIds: ids(ps) }), keep: true, meta: `${plural(ps.length, 'project')}`, lead: lead ? `Lead ${lead.name}` : null, onOpen: drill.team && (() => drill.team(t.id)), openTitle: 'Open this team in Insights' };
      });
      const orphans = teamProjects(NO_TEAM);
      if (orphans.length) list.push({ id: NO_TEAM, label: 'No team', kind: 'team', lens: lens({ projectIds: ids(orphans) }), meta: `${plural(orphans.length, 'project')} on no team`, onOpen: drill.team && (() => drill.team(NO_TEAM)), openTitle: 'Open in Insights' });
      return build(list);
    }
    if (mode === 'projects') {
      const pool = scope.kind === 'person'
        ? projects.filter((p) => ctx.releases.some((r) => r.projectId === p.id && (isQaPerson(scope.person) ? r.assignedQa === scope.person.id : r.submittedById === scope.person.id)))
        : scope.projectIds ? projects.filter((p) => scope.projectIds.has(p.id)) : projects;
      const list = pool.map((p) => ({
        id: p.id, label: p.name, kind: 'project', qa: qaScope,
        lens: scope.kind === 'person' ? personLens(scope.person, new Set([p.id])) : lens({ projectIds: new Set([p.id]) }),
        meta: exec && scope.kind === 'dept' ? (teamById[p.teamId] || teamById[p.cmsTeamId])?.name || 'No team' : null,
        onOpen: drill.project ? () => drill.project(p.id) : () => nav.project(p.id),
        openTitle: drill.project ? 'Open this project in Insights' : 'Open the project',
      }));
      return build(list);
    }
    // people
    let pool;
    if (scope.kind === 'project') {
      const rel = ctx.releases.filter((r) => r.projectId === scope.project.id);
      const seen = new Set([...rel.map((r) => r.submittedById), ...rel.map((r) => r.assignedQa)].filter(Boolean));
      pool = [...seen].map((pid) => profileById[pid]).filter(Boolean);
    } else if (scope.kind === 'team') {
      pool = scope.team.id === NO_TEAM ? [] : profiles.filter((p) => p.teamId === scope.team.id && STAFF.includes(p.role));
    } else {
      pool = profiles.filter((p) => STAFF.includes(p.role));
    }
    const list = pool.map((p) => ({
      id: p.id, label: p.name, kind: 'person', qa: isQaPerson(p), lens: personLens(p, scope.projectIds),
      meta: `${p.role}${scope.kind === 'dept' ? ` · ${teamById[p.teamId]?.name || 'no team'}` : ''}`,
      onOpen: drill.person && (() => drill.person(p.id)), openTitle: 'Open this person in Insights',
    }));
    return build(list);
  }, [loading, ctx, period, mode, scope, teams, projects, profiles, profileById, teamById, qaScope]); // eslint-disable-line react-hooks/exhaustive-deps

  const order = (list) => list.slice().sort((a, b) => {
    const d = (r) => (r.qa ? r.cmp.cur.tested : r.cmp.cur.approved) || 0;
    return mode === 'teams' ? a.label.localeCompare(b.label) : d(b) - d(a) || (b.cmp.cur.found - a.cmp.cur.found) || a.label.localeCompare(b.label);
  });
  const shownRows = rows.list ? order(rows.list) : [];

  const cmpAll = useMemo(() => compare(ctx, scopeLens, period), [ctx, period, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const tr = useMemo(() => trend(ctx, scopeLens, period), [ctx, period, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- side panel ---- */
  const openCell = (row, col) => {
    const key = col.key;
    const below = (() => {
      // one level down from the row, on this column's figure
      let list = [];
      if (row.kind === 'team') list = teamProjects(row.id).map((p) => ({ key: p.id, label: p.name, lens: lens({ projectIds: new Set([p.id]) }), onClick: drill.project ? () => drill.project(p.id) : null }));
      else if (row.kind === 'project' && scope.kind !== 'person') {
        const rel = ctx.releases.filter((r) => r.projectId === row.id);
        const seen = [...new Set([...rel.map((r) => r.submittedById), ...rel.map((r) => r.assignedQa)].filter(Boolean))];
        list = seen.map((pid) => profileById[pid]).filter(Boolean).map((p) => ({ key: p.id, label: p.name, note: p.role, qa: isQaPerson(p), lens: personLens(p, new Set([row.id])), onClick: drill.person ? () => drill.person(p.id) : null }));
      } else if (row.kind === 'person') {
        const p = profileById[row.id];
        list = projects.filter((x) => !scope.projectIds || scope.projectIds.has(x.id))
          .map((x) => ({ key: x.id, label: x.name, qa: isQaPerson(p), lens: personLens(p, new Set([x.id])), onClick: drill.project ? () => drill.project(x.id) : null }));
      }
      return list.map((x) => {
        const s = compare(ctx, x.lens, period).cur;
        const v = METRICS[key].get(s, x.qa);
        return { ...x, value: v, show: v == null ? '—' : key === 'pass' ? `${v}%` : key === 'speed' ? `${v} d` : N(v) };
      }).filter((x) => x.value).sort((a, b) => (METRICS[key].up === false ? a.value - b.value : b.value - a.value)).slice(0, 8);
    })();
    const rowTrend = trend(ctx, row.lens, period);
    const m = METRICS[key];
    const belowTitle = row.kind === 'team' ? 'By project' : row.kind === 'project' ? 'By person' : 'By project';
    const actions = [
      row.onOpen && { label: row.kind === 'team' ? 'Open team in Insights' : row.kind === 'project' ? (drill.project ? 'Open project in Insights' : 'Open the project') : 'Open person in Insights', onClick: row.onOpen },
      row.kind === 'team' && row.id !== NO_TEAM && { label: 'Team page', onClick: () => nav.team(row.id) },
      row.kind === 'project' && drill.project && { label: 'Project page', onClick: () => nav.project(row.id) },
      (key === 'found' || key === 'fixed') && row.kind === 'project' && { label: 'See bugs', onClick: () => nav.go(`/bugs?project=${row.id}`) },
    ].filter(Boolean);
    setCell({
      row: row.id,
      col: key,
      panel: {
        title: `${row.label} · ${m.label}`,
        sub: PERIOD_WORD(period),
        body: (
          <>
            <Facts items={metricFacts(key, row.cmp, row.qa)} />
            <MiniChart title={`${m.label}, week by week`} value={row.cells[COLS.indexOf(key)].fig} note={row.cells[COLS.indexOf(key)].word} points={seriesOf(rowTrend, key, row.qa)} unit={key === 'pass' ? '%' : key === 'speed' ? ' days' : ''} />
            {row.kind !== 'project' || scope.kind !== 'person' ? <Bars title={belowTitle} rows={below} empty="Nothing in this period." /> : null}
            {key === 'pass' && <Note>A build counts once QA decides it. Approved with a critical or major bug still open counts as not passed.</Note>}
            {key === 'found' && row.qa && <Note>For QA: the bugs this person reported. More is not worse here.</Note>}
          </>
        ),
        actions,
      },
    });
  };

  /* ---- strip: improving · slipping · best ---- */
  const strip = (() => {
    const list = shownRows;
    const pc = (r) => r.cmp.cur.pass; const pp = (r) => r.cmp.prev.pass;
    const both = list.filter((r) => pc(r).decided >= 3 && pp(r).decided >= 3);
    const dPass = (r) => pc(r).pct - pp(r).pct;
    const up = both.filter((r) => dPass(r) >= 10).sort((a, b) => dPass(b) - dPass(a))
      .map((r) => ({ label: r.label, detail: `first-time pass ${pp(r).pct}% → ${pc(r).pct}%`, onClick: r.onOpen }));
    const faster = list.filter((r) => r.cmp.cur.speed != null && r.cmp.prev.speed != null && r.cmp.prev.speed - r.cmp.cur.speed >= 1.5)
      .map((r) => ({ label: r.label, detail: `QA decision ${r.cmp.prev.speed} → ${r.cmp.cur.speed} days`, onClick: r.onOpen }));
    const down = both.filter((r) => dPass(r) <= -10).sort((a, b) => dPass(a) - dPass(b))
      .map((r) => ({ label: r.label, detail: `first-time pass ${pp(r).pct}% → ${pc(r).pct}%`, onClick: r.onOpen }));
    const slower = list.filter((r) => r.cmp.cur.speed != null && r.cmp.prev.speed != null && r.cmp.cur.speed - r.cmp.prev.speed >= 1.5)
      .map((r) => ({ label: r.label, detail: `QA decision ${r.cmp.prev.speed} → ${r.cmp.cur.speed} days`, onClick: r.onOpen }));
    const stopped = list.filter((r) => !r.qa && !r.cmp.cur.approved && r.cmp.prev.approved >= 3)
      .map((r) => ({ label: r.label, detail: `no approvals, ${r.cmp.prev.approved} the period before`, onClick: r.onOpen }));
    const best = list.filter((r) => pc(r).decided >= 3).sort((a, b) => pc(b).pct - pc(a).pct || pc(b).decided - pc(a).decided).slice(0, 4)
      .map((r) => ({ label: r.label, detail: `${pc(r).pct}% first time of ${pc(r).decided} decided · ${plural(r.cmp.cur.approved, 'build')} approved`, onClick: r.onOpen }));
    const improving = [...up, ...faster];
    const slipping = [...down, ...slower, ...stopped];
    return (
      <Strip loading={loading} groups={[
        { k: improving.length ? 'good' : 'neutral', title: 'Improving', items: improving, empty: 'No clear gains against the period before.' },
        { k: slipping.length ? 'warn' : 'good', title: 'Slipping', items: slipping, empty: 'Nothing got clearly worse.' },
        { k: 'good', title: 'Best first-time pass', items: best, empty: 'Needs at least 3 decided builds.' },
      ]} />
    );
  })();

  /* ---- header ---- */
  const { cur, prev } = cmpAll;
  const summary = (
    <>
      Last {period} days against the {period} before: <b>{N(qaScope ? cur.tested : cur.approved)}</b> {qaScope ? 'builds tested' : 'builds approved'} ({change(qaScope ? cur.tested : cur.approved, qaScope ? prev.tested : prev.approved)})
      {' · '}first-time pass <St k={cur.pass.pct == null ? 'neutral' : cur.pass.pct >= 75 ? 'good' : cur.pass.pct >= 55 ? 'warn' : 'risk'}>{cur.pass.pct == null ? 'none decided' : `${cur.pass.pct}% of ${N(cur.pass.decided)}`}</St>, target 75%
      {' · '}<b>{cur.speed == null ? '—' : N(cur.speed)}</b> days to a QA decision
      {' · '}<b>{N(cur.found)}</b> bugs {qaScope ? 'reported' : 'found'}, <b>{N(cur.fixed)}</b> fixed
    </>
  );
  const crumbs = (() => {
    if (self) return null;
    const top = exec ? { label: 'Department', onClick: () => nav.go('/analytics') } : null;
    const teamCrumb = (t) => t && (exec ? { label: t.name, onClick: () => nav.go(`/analytics/team/${t.id}`) } : { label: t.name, onClick: () => nav.go('/analytics') });
    if (scope.kind === 'team') return [top, { label: scope.name }].filter(Boolean);
    if (scope.kind === 'project' || scope.kind === 'person') return [top, teamCrumb(scope.team), { label: scope.name }].filter(Boolean);
    return null;
  })();
  const who = self
    ? `${user.role} · ${isQaPerson(scope.person) ? 'builds you tested, bugs you reported' : 'builds you submitted'}`
    : scope.kind === 'dept' ? `${user.role} · All teams`
      : scope.kind === 'team' ? `Team · ${plural(scope.projectIds.size, 'project')}`
        : scope.kind === 'project' ? `Project${scope.team ? ` · ${scope.team.name}` : ''}`
          : `${scope.person.role}${scope.team ? ` · ${scope.team.name}` : ''} · ${isQaPerson(scope.person) ? 'builds tested, bugs reported' : 'builds submitted'}`;
  const controls = (
    <>
      {exec && teams.length > 1 && (scope.kind === 'dept' || scope.kind === 'team') && (
        <TeamSelect teams={teams} value={scope.kind === 'team' ? scope.team.id : 'all'} onChange={(v) => nav.go(v === 'all' ? '/analytics' : `/analytics/team/${v}`)} />
      )}
      {!exec && <ScopeFixed>{self ? 'Me' : scope.kind === 'team' ? scope.name : (teamById[user.teamId]?.name || 'My team')}</ScopeFixed>}
      <PeriodSeg value={period} onChange={(d) => { setPeriod(d); setCell(null); }} options={PERIODS} title="Every figure compares this period with the same length of time before it." />
    </>
  );

  const head = { teams: 'Team', projects: 'Project', people: 'Person' }[mode];
  const hidden = rows.hidden || 0;
  const foot = `Status words compare each row with the ${period} days before (first-time pass and speed with the target). Meters share one scale per column. ${hidden ? `${plural(hidden, mode === 'people' ? 'person' : 'project', mode === 'people' ? 'people' : 'projects')} with no builds or bugs in either period ${hidden === 1 ? 'is' : 'are'} not shown. ` : ''}${scope.kind === 'person' ? '' : 'Click a name to go one level down.'}`;

  return (
    <div className="anim-in hm">
      <HomeHead user={user} title={scope.kind === 'dept' ? 'Insights' : scope.name} crumbs={crumbs} who={who} summary={summary} controls={controls} loading={loading} />
      <TrendPanel tr={tr} cmp={cmpAll} qa={qaScope} period={period} loading={loading} />
      <Matrix
        head={head}
        cols={COLS.map((k) => ({ key: k, label: METRICS[k].label, hint: k === 'delivered' && qaScope ? 'Builds tested' : METRICS[k].hint }))}
        rows={shownRows}
        compact={mode !== 'teams'}
        loading={loading}
        active={cellSel && [cellSel.row, cellSel.col]}
        onCell={openCell}
        bar={modes.length > 1 ? (
          <>
            <span className="hm-seg2">
              {modes.map((k) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => { setMode(k); setCell(null); }}>{MODE_LABEL[k]}</button>)}
            </span>
            <span>{mode === 'teams' ? 'Every team' : 'Most delivered first'}</span>
          </>
        ) : null}
        foot={foot}
        empty={{ title: 'Nothing in this period.', text: `No builds or bugs in the last ${period * 2} days. Try a longer period.` }}
      />
      {strip}
      {scope.kind === 'person' && <PersonDaily person={scope.person} ctx={ctx} nav={nav} />}
      {scope.kind === 'person' && <PersonWork person={scope.person} ctx={ctx} period={period} nav={nav} loading={loading} />}
      <CellPanel panel={cellSel?.panel} onClose={() => setCell(null)} />
    </div>
  );
}

/* a person's last three working days up to a picked day: hours by project and
   kind, and what they finished (same sections as the Home panels) */
function PersonDaily({ person, ctx, nav }) {
  const [end, setEnd] = useState('');
  const daily = useDailyWork([person.id], end || null);
  const mine = dailyFor(person.id, daily, ctx);
  const picker = (
    <input
      type="date"
      aria-label="Up to this day"
      title="Show the three working days up to this day"
      style={{ ...filterInput, width: 'auto' }}
      value={end || dayKey(Date.now())}
      max={dayKey(Date.now())}
      onChange={(e) => setEnd(e.target.value === dayKey(Date.now()) ? '' : e.target.value)}
    />
  );
  return (
    <Section title="Daily work" actions={picker}>
      {daily.error ? <span className="hm-muted">Could not load time logs.</span>
        : !mine ? <span className="hm-muted">Loading…</span>
        : <div className="hm-panel-body"><DaysSections list={mine.list} ctx={ctx} nav={nav} /></div>}
    </Section>
  );
}

/* a person's builds and bugs in the period (what the old person page listed) */
function PersonWork({ person, ctx, period, nav, loading }) {
  const qa = isQaPerson(person);
  const since = ctx.now - period * DAY;
  const t = (iso) => (iso ? new Date(iso).getTime() : 0);
  const builds = ctx.releases.filter((r) => (qa ? r.assignedQa === person.id : r.submittedById === person.id) && (t(r.createdAt) >= since || t(r.qaCompletedAt) >= since));
  const ids = new Set(builds.map((r) => r.id));
  const bugs = (qa ? ctx.bugs.filter((b) => b.createdById === person.id) : ctx.bugs.filter((b) => ids.has(b.releaseId))).filter((b) => t(b.createdAt) >= since);
  const proj = (r) => ctx.projectById[r?.projectId]?.name || '—';
  return (
    <div className="ins-work">
      <Section title={qa ? 'Builds they tested' : 'Builds they submitted'} count={loading ? null : builds.length} flush>
        <DataTable bare rows={builds} rowKey={(r) => r.id} pageSize={8} onRowClick={(r) => nav.release(r.id)} empty={`None in the last ${period} days.`}
          columns={[
            { label: 'Build', sort: (r) => proj(r), render: (r) => <span className="ps-cell-2"><span>{proj(r)}</span><span>{formatVersion(r.version)}</span></span> },
            { label: 'Status', sort: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> },
            { label: 'Submitted', sort: (r) => r.createdAt || '', render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{fmtDay(r.createdAt)}</span> },
          ]} />
      </Section>
      <Section title={qa ? 'Bugs they reported' : 'Bugs on their builds'} count={loading ? null : bugs.length} flush>
        <DataTable bare rows={bugs} rowKey={(b) => b.id} pageSize={8} onRowClick={(b) => nav.release(b.releaseId)} empty={`None in the last ${period} days.`}
          columns={[
            { label: 'Bug', sort: (b) => b.title || '', render: (b) => <span className="ps-cell-2" style={{ maxWidth: 360 }}><span title={b.title}>{b.title}</span><span>{proj(ctx.releaseById[b.releaseId])}</span></span> },
            { label: 'Severity', render: (b) => <SeverityBadge severity={b.severity} /> },
            { label: 'Status', sort: (b) => b.status, render: (b) => <span style={{ whiteSpace: 'nowrap' }}>{BUG_WORD[b.status] || b.status}</span> },
          ]} />
      </Section>
    </div>
  );
}
