/* Insights, the drill-down way: Company → Team → Project → Person.
   Every level answers the same three questions for its scope, in the same
   three cards, and lists what is one level below with the same numbers:
     Are we delivering?  builds approved in the last 30 days, vs the 30 before
     Is quality OK?      first-time pass rate, critical + major bugs open now
     Are we fast?        days from submit to QA decision, builds waiting in QA now
   The full analytics page (filters, charts, tabs) stays one click away.
   Numbers come from the same helpers as the Home dashboard, so they agree. */
import { useMemo } from 'react';
import { card, ghostButton } from '@/ui.jsx';
import { Pill } from '@shared/dashboard-kit.jsx';
import { useMetricsData, daysAgo } from '@shared/useMetricsData.js';
import { buildContext, passRate30, turnaround30 } from '@features/dashboard/home/metrics.js';
import { Breadcrumb, teamProjects } from '@features/dashboard/home/drilldown.jsx';
import { isBlockingSeverity } from '@/constants.js';

const DAY = 86_400_000;
const NO_TEAM = 'none';
const h1 = { fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 };
const h2 = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, margin: 0 };
const sub = { fontSize: 14, color: 'var(--color-text-secondary)', margin: '6px 0 0' };
const muted = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const plainBtn = { border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', textAlign: 'left', color: 'inherit' };
const th = { textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--color-text-tertiary)', padding: '10px 12px', borderBottom: '1px solid var(--color-border-tertiary)', whiteSpace: 'nowrap' };
const td = { fontSize: 14, padding: '12px', borderBottom: '1px solid var(--color-border-tertiary)', whiteSpace: 'nowrap' };
const QA_STATES = ['qa_pending', 'qa_in_progress', 'qa_done'];

/* the 63 days the three questions need (30 + the 30 before, with margin), plus live work */
function useInsightCtx({ scopeProjectIds, projects, profiles, releases, bugs }) {
  const fallback = useMemo(() => (releases ? { releases, bugs: bugs || [] } : null), [releases, bugs]);
  const data = useMetricsData({ scopeProjectIds, since: daysAgo(63), fallback });
  const ctx = useMemo(() => buildContext({ releases: data.releases, bugs: data.bugs, projects, profiles }), [data.releases, data.bugs, projects, profiles]);
  return { ctx, loading: data.loading };
}

/* the three answers for a set of projects (or for one person's builds) */
function stats(ctx, { projectIds = null, submitterId = null, qaId = null } = {}) {
  const inScope = (r) => (!projectIds || projectIds.has(r.projectId)) && (!submitterId || r.submittedById === submitterId) && (!qaId || r.assignedQa === qaId);
  const rel = ctx.releases.filter(inScope);
  const relIds = new Set(rel.map((r) => r.id));
  const approvedIn = (from, to) => rel.filter((r) => r.status === 'approved' && r.qaCompletedAt && new Date(r.qaCompletedAt).getTime() >= ctx.now - from * DAY && new Date(r.qaCompletedAt).getTime() < ctx.now - to * DAY).length;
  const open = ctx.activeBugs.filter((b) => relIds.has(b.releaseId));
  return {
    builds: rel.length,
    approved: approvedIn(30, 0),
    approvedPrev: approvedIn(60, 30),
    pass: passRate30(ctx, rel),
    turnaround: turnaround30(ctx, rel),
    waiting: rel.filter((r) => QA_STATES.includes(r.status)).length,
    blocking: open.filter((b) => isBlockingSeverity(b.severity)).length,
    open: open.length,
  };
}

const passTone = (p) => (p == null ? 'neutral' : p >= 75 ? 'success' : p >= 55 ? 'warning' : 'danger');
const TONE = { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', neutral: 'var(--color-text-primary)' };

function QuestionCards({ s, loading }) {
  const diff = s.approved - s.approvedPrev;
  const cards = [
    {
      q: 'Are we delivering?',
      big: loading ? '…' : String(s.approved),
      unit: s.approved === 1 ? 'build approved' : 'builds approved',
      line: loading ? '' : `in the last 30 days · ${diff === 0 ? 'same as' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)} vs`} the 30 days before`,
      tone: 'neutral',
    },
    {
      q: 'Is quality OK?',
      big: loading ? '…' : s.pass.pct == null ? '–' : `${s.pass.pct}%`,
      unit: 'passed QA first time',
      line: loading ? '' : `${s.blocking} critical or major ${s.blocking === 1 ? 'bug' : 'bugs'} open · target 75%`,
      tone: s.blocking ? 'danger' : passTone(s.pass.pct),
    },
    {
      q: 'Are we fast?',
      big: loading ? '…' : s.turnaround == null ? '–' : `${s.turnaround}`,
      unit: s.turnaround == null ? 'no QA decisions in 30 days' : 'days from submit to QA decision',
      line: loading ? '' : `${s.waiting} ${s.waiting === 1 ? 'build' : 'builds'} waiting in QA now`,
      tone: s.turnaround == null ? 'neutral' : s.turnaround <= 3 ? 'success' : s.turnaround <= 5 ? 'warning' : 'danger',
    },
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
      {cards.map((c) => (
        <section key={c.q} style={{ ...card, padding: 20 }} aria-label={c.q}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{c.q}</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <span className="tnum" style={{ fontSize: 34, fontWeight: 800, color: TONE[c.tone] }}>{c.big}</span>
            <span style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{c.unit}</span>
          </div>
          <div style={{ ...muted, fontSize: 13, marginTop: 6 }}>{c.line}</div>
        </section>
      ))}
    </div>
  );
}

/* one row per thing one level down, the same three answers, the row opens it */
function Breakdown({ title, nameLabel, rows, loading, empty, footnote }) {
  return (
    <section aria-label={title} style={{ ...card, padding: '20px 0 8px' }}>
      <h2 style={{ ...h2, padding: '0 20px 8px' }}>{title}</h2>
      {!loading && rows.length === 0 ? (
        <p style={{ ...sub, fontSize: 13, padding: '0 20px 12px' }}>{empty}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 640 }}>
            <thead>
              <tr>
                <th scope="col" style={{ ...th, paddingLeft: 20, width: '34%' }}>{nameLabel}</th>
                <th scope="col" style={th}>Approved (30 days)</th>
                <th scope="col" style={th}>Passed first time</th>
                <th scope="col" style={th}>Days to QA decision</th>
                <th scope="col" style={th}>Waiting in QA</th>
                <th scope="col" style={{ ...th, paddingRight: 20 }}>Critical / major open</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="drill-row" style={{ cursor: r.onOpen ? 'pointer' : 'default' }} onClick={r.onOpen}>
                  <th scope="row" style={{ ...td, paddingLeft: 20, textAlign: 'left', fontWeight: 600, whiteSpace: 'normal' }}>
                    {r.onOpen ? <button style={{ ...plainBtn, fontWeight: 600 }} onClick={(e) => { e.stopPropagation(); r.onOpen(); }}>{r.name}</button> : r.name}
                    {r.note && <div style={{ ...muted, fontWeight: 400 }}>{r.note}</div>}
                  </th>
                  <td style={td} className="tnum">{loading ? '…' : r.s.approved}</td>
                  <td style={td}>{loading ? '…' : r.s.pass.pct == null ? <span style={muted}>–</span> : <Pill label={`${r.s.pass.pct}%`} tone={passTone(r.s.pass.pct)} />}</td>
                  <td style={td} className="tnum">{loading ? '…' : r.s.turnaround == null ? <span style={muted}>–</span> : r.s.turnaround}</td>
                  <td style={td} className="tnum">{loading ? '…' : r.s.waiting}</td>
                  <td style={{ ...td, paddingRight: 20, color: r.s.blocking ? 'var(--danger)' : undefined, fontWeight: r.s.blocking ? 700 : 400 }} className="tnum">{loading ? '…' : r.s.blocking}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {footnote && <p style={{ ...muted, padding: '10px 20px 4px', margin: 0 }}>{footnote}</p>}
    </section>
  );
}

function Header({ crumbs, title, line, onFull }) {
  return (
    <>
      {crumbs && <Breadcrumb items={crumbs} />}
      <header style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 style={h1}>{title}</h1>
          <p style={sub}>{line}</p>
        </div>
        <button style={ghostButton} onClick={onFull} title="Every chart and filter: delivery, quality, speed, people, projects">Full analytics</button>
      </header>
    </>
  );
}
const LINE = 'Last 30 days, compared with the 30 days before. Click a row to go one level down.';
// busiest first: what is waiting or broken, then what shipped
const byActivity = (a, b) => (b.s.blocking - a.s.blocking) || (b.s.waiting - a.s.waiting) || (b.s.approved - a.s.approved) || a.name.localeCompare(b.name);

/* ======================= Level 1 · Company ======================= */
export function InsightsHome(props) {
  const { projects, teams, onOpenTeam, onFull } = props;
  const { ctx, loading } = useInsightCtx(props);
  const all = useMemo(() => stats(ctx), [ctx]);
  const rows = useMemo(() => {
    const list = [...teams].sort((a, b) => a.name.localeCompare(b.name)).map((t) => {
      const ps = teamProjects(projects, t.id);
      return { key: t.id, name: t.name, note: `${ps.length} ${ps.length === 1 ? 'project' : 'projects'}`, s: stats(ctx, { projectIds: new Set(ps.map((p) => p.id)) }), onOpen: () => onOpenTeam(t.id) };
    });
    const orphans = teamProjects(projects, NO_TEAM);
    if (orphans.length) list.push({ key: NO_TEAM, name: 'No team', note: `${orphans.length} projects not on any team`, s: stats(ctx, { projectIds: new Set(orphans.map((p) => p.id)) }), onOpen: () => onOpenTeam(NO_TEAM) });
    return list;
  }, [ctx, teams, projects, onOpenTeam]);
  return (
    <div className="anim-in" style={{ maxWidth: 1560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Header title="Insights" line={LINE} onFull={onFull} />
      <QuestionCards s={all} loading={loading} />
      <Breakdown title="By team" nameLabel="Team" rows={rows} loading={loading} empty="No teams yet." />
    </div>
  );
}

/* ======================= Level 2 · Team ======================= */
export function InsightsTeam(props) {
  const { teamId, projects, teams, profiles, canGoUp, onUp, onOpenProject, onOpenPerson, onFull } = props;
  const { ctx, loading } = useInsightCtx(props);
  const team = teamId === NO_TEAM ? { id: NO_TEAM, name: 'No team' } : teams.find((t) => t.id === teamId);
  const list = useMemo(() => (team ? teamProjects(projects, team.id) : []), [projects, team]);
  const ids = useMemo(() => new Set(list.map((p) => p.id)), [list]);
  const s = useMemo(() => stats(ctx, { projectIds: ids }), [ctx, ids]);
  const projectRows = useMemo(() => list
    .map((p) => ({ key: p.id, name: p.name, s: stats(ctx, { projectIds: new Set([p.id]) }), onOpen: () => onOpenProject(p.id) }))
    .filter((r) => r.s.builds > 0 || r.s.open > 0)
    .sort(byActivity), [ctx, list, onOpenProject]);
  const people = useMemo(() => (team ? profiles.filter((p) => p.teamId === team.id && ['Developer', 'QA', 'Team Lead'].includes(p.role)) : []), [profiles, team]);
  const personRows = useMemo(() => people.map((p) => ({
    key: p.id, name: p.name, note: p.role,
    s: stats(ctx, p.role === 'QA' ? { projectIds: ids, qaId: p.id } : { projectIds: ids, submitterId: p.id }),
    onOpen: () => onOpenPerson(p.id),
  })).sort(byActivity), [ctx, people, ids, onOpenPerson]);
  if (!team) return <p style={sub}>This team was not found.</p>;
  const quiet = list.length - projectRows.length;
  return (
    <div className="anim-in" style={{ maxWidth: 1560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Header crumbs={canGoUp ? [{ label: 'Insights', onClick: onUp }, { label: team.name }] : null} title={canGoUp ? team.name : `Insights · ${team.name}`} line={LINE} onFull={onFull} />
      <QuestionCards s={s} loading={loading} />
      <Breakdown title="By project" nameLabel="Project" rows={projectRows} loading={loading}
        empty="No builds or open bugs on this team's projects in the last 60 days."
        footnote={quiet > 0 ? `${quiet} other ${quiet === 1 ? 'project has' : 'projects have'} no builds or open bugs in this period.` : null} />
      {team.id !== NO_TEAM && (
        <Breakdown title="By person" nameLabel="Person" rows={personRows} loading={loading}
          empty="Nobody on this team yet."
          footnote="Developers and leads: the builds they submitted. QA: the builds they tested." />
      )}
    </div>
  );
}

/* ======================= Level 3 · Project ======================= */
export function InsightsProject(props) {
  const { projectId, projectsById, teams, profilesById, isExecutive, onUp, onOpenTeam, onOpenPerson, onOpenProjectPage, onFull } = props;
  const { ctx, loading } = useInsightCtx(props);
  const project = projectsById[projectId];
  const ids = useMemo(() => new Set([projectId]), [projectId]);
  const s = useMemo(() => stats(ctx, { projectIds: ids }), [ctx, ids]);
  const personRows = useMemo(() => {
    const rel = ctx.releases.filter((r) => r.projectId === projectId);
    const devs = [...new Set(rel.map((r) => r.submittedById).filter(Boolean))];
    const qas = [...new Set(rel.map((r) => r.assignedQa).filter(Boolean))];
    return [
      ...devs.map((id) => ({ key: `d${id}`, name: profilesById[id]?.name || 'Someone', note: 'Submitted builds', s: stats(ctx, { projectIds: ids, submitterId: id }), onOpen: () => onOpenPerson(id) })),
      ...qas.map((id) => ({ key: `q${id}`, name: profilesById[id]?.name || 'Someone', note: 'Tested builds', s: stats(ctx, { projectIds: ids, qaId: id }), onOpen: () => onOpenPerson(id) })),
    ].sort(byActivity);
  }, [ctx, projectId, ids, profilesById, onOpenPerson]);
  if (!project) return <p style={sub}>This project was not found.</p>;
  const team = teams.find((t) => t.id === project.teamId) || teams.find((t) => t.id === project.cmsTeamId);
  const crumbs = [
    isExecutive && { label: 'Insights', onClick: onUp },
    team && { label: team.name, onClick: () => onOpenTeam(team.id) },
    { label: project.name },
  ].filter(Boolean);
  return (
    <div className="anim-in" style={{ maxWidth: 1560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Header crumbs={crumbs} title={project.name} line={LINE} onFull={onFull} />
      <QuestionCards s={s} loading={loading} />
      <Breakdown title="By person" nameLabel="Person" rows={personRows} loading={loading} empty="No builds on this project in the last 60 days." />
      <p style={{ ...muted, fontSize: 13, margin: 0 }}>
        Tasks, builds, bugs and time for this project are on its{' '}
        <button style={{ ...plainBtn, color: 'var(--brand)', fontWeight: 600 }} onClick={() => onOpenProjectPage(projectId)}>project page</button>.
      </p>
    </div>
  );
}
