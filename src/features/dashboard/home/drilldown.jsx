/* The drill-down: Company → Team → Project → Detail. Each level answers one
   question with a handful of numbers, and every card goes one level down.
     CompanyHome  Admin / PM home: which team needs me?
     TeamPage     /team/<id>: which project in this team needs me, and who is busy?
   Health is the one project health rule (@shared/projectHealth.js). */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { card, ghostButton, primaryButton, Avatar } from '@/ui.jsx';
import { Pill } from '@shared/dashboard-kit.jsx';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { HEALTH_RULES_TEXT } from '@shared/projectHealth.js';
import { projectInTeam } from '@/constants.js';
import { IconUpload } from '@/icons.jsx';

const NO_TEAM = 'none';
const LEVELS = [
  { key: 'at_risk', label: 'At risk', short: 'at risk', tone: 'danger', color: 'var(--danger)' },
  { key: 'attention', label: 'Needs attention', short: 'attention', tone: 'warning', color: 'var(--warning)' },
  { key: 'on_track', label: 'On track', short: 'on track', tone: 'success', color: 'var(--success)' },
  { key: 'idle', label: 'Not active', short: 'not active', tone: 'neutral', color: 'var(--color-border-primary)' },
];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const h1 = { fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 };
const h2 = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, margin: 0 };
const sub = { fontSize: 14, color: 'var(--color-text-secondary)', margin: '6px 0 0' };
const muted = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const plainBtn = { border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', textAlign: 'left', color: 'inherit' };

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
// worst first, then by name
const byHealth = (byId) => (a, b) => (byId[a.id]?.rank ?? 9) - (byId[b.id]?.rank ?? 9) || a.name.localeCompare(b.name);

export function Breadcrumb({ items }) {
  return (
    <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: 'var(--color-text-tertiary)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {items.map((it, i) => (
        <span key={i} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          {i > 0 && <span aria-hidden="true">›</span>}
          {it.onClick ? (
            <button style={{ ...plainBtn, color: 'var(--color-text-secondary)', textDecoration: 'underline', textUnderlineOffset: 3 }} onClick={it.onClick}>{it.label}</button>
          ) : (
            <span aria-current="page" style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function HealthBar({ t, total }) {
  if (!total) return <div style={{ height: 10, borderRadius: 999, background: 'var(--color-background-secondary)' }} />;
  return (
    <div aria-hidden="true" style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--color-background-secondary)' }}>
      {LEVELS.map((l) => (t[l.key] ? <span key={l.key} style={{ width: `${(t[l.key] / total) * 100}%`, background: l.color }} /> : null))}
    </div>
  );
}

function ProjectRow({ p, h, team, onOpen }) {
  return (
    <button className="drill-row" style={{ ...plainBtn, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 8px', borderTop: '1px solid var(--color-border-tertiary)', width: '100%', borderRadius: 8 }} onClick={onOpen}>
      <span style={{ width: 128, flex: 'none' }}><Pill label={h.label} tone={h.tone} /></span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
        <b>{p.name}</b>
        {h.reason && <span style={{ color: 'var(--color-text-secondary)' }}> · {h.reason}</span>}
      </span>
      {team && <span style={{ ...muted, flex: 'none' }}>{team}</span>}
    </button>
  );
}

/* ======================= Level 1 · Company ======================= */
export function CompanyHome({ projects, teams, profiles, canSubmit, onSubmit, onOpenTeam, onOpenProject, onNavigate }) {
  const ids = useMemo(() => projects.map((p) => p.id), [projects]);
  const healthQ = useProjectHealth(ids);
  const byId = healthQ.byId;
  const known = !healthQ.loading && Object.keys(byId).length > 0;
  const [showAll, setShowAll] = useState(false);

  const all = tally(projects, byId);
  const active = projects.length - all.idle - all.unknown;
  const teamName = (p) => teams.find((t) => t.id === p.teamId)?.name || teams.find((t) => t.id === p.cmsTeamId)?.name || 'No team';
  const needs = projects.filter((p) => ['at_risk', 'attention'].includes(byId[p.id]?.key)).sort(byHealth(byId));
  const shown = showAll ? needs : needs.slice(0, 5);

  const cards = [...teams]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ id: t.id, name: t.name, lead: leadOf(profiles, t.id), people: profiles.filter((p) => p.teamId === t.id).length, list: teamProjects(projects, t.id) }));
  const orphans = teamProjects(projects, NO_TEAM);
  if (orphans.length) cards.push({ id: NO_TEAM, name: 'No team', lead: null, people: 0, list: orphans });

  return (
    <div className="anim-in" style={{ maxWidth: 1560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <header style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 style={h1}>Company</h1>
          <p style={sub}>
            {plural(teams.length, 'team')} · {plural(projects.length, 'project')}
            {known && <> · <b style={{ color: 'var(--color-text-primary)' }}>{active} active</b> · {all.idle} not active</>}
          </p>
        </div>
        {canSubmit && (
          <button style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={onSubmit}>
            <IconUpload size={15} /> Submit release
          </button>
        )}
      </header>

      <section aria-labelledby="needs-you" style={{ ...card, padding: '20px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
          <h2 id="needs-you" style={h2}>Needs you</h2>
          <span style={muted} title={HEALTH_RULES_TEXT}>
            {known ? (needs.length ? `Worst first · ${showAll ? needs.length : Math.min(5, needs.length)} of ${needs.length}` : '') : 'Checking projects…'}
          </span>
        </div>
        {known && needs.length === 0 && <p style={{ ...sub, margin: '8px 0 4px' }}>No project is at risk or needs attention.</p>}
        {shown.map((p) => <ProjectRow key={p.id} p={p} h={byId[p.id]} team={teamName(p)} onOpen={() => onOpenProject(p.id)} />)}
        {needs.length > 5 && (
          <button style={{ ...ghostButton, marginTop: 12 }} onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all ${needs.length}`}
          </button>
        )}
      </section>

      <section aria-labelledby="teams-h">
        <h2 id="teams-h" style={{ ...h2, marginBottom: 12 }}>Teams</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 16 }}>
          {cards.map((c) => {
            const t = tally(c.list, byId);
            return (
              <button key={c.id} className="drill-card" style={{ ...card, ...plainBtn, padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }} onClick={() => onOpenTeam(c.id)}>
                <div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700 }}>{c.name}</div>
                  <div style={{ ...muted, marginTop: 4 }}>
                    {c.id === NO_TEAM ? 'Projects not on any team' : `${c.lead ? `Lead: ${c.lead.name}` : 'No team lead'} · ${plural(c.people, 'person', 'people')}`}
                  </div>
                </div>
                <div style={{ fontSize: 28, fontWeight: 800 }} className="tnum">
                  {c.list.length} <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--color-text-secondary)' }}>{c.list.length === 1 ? 'project' : 'projects'}</span>
                </div>
                <HealthBar t={t} total={known ? c.list.length : 0} />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 13, color: 'var(--color-text-secondary)' }}>
                  {known ? LEVELS.map((l) => (
                    <span key={l.key}><b className="tnum" style={{ color: t[l.key] && l.tone !== 'neutral' ? l.color : 'var(--color-text-primary)' }}>{t[l.key]}</b> {l.short}</span>
                  )) : <span>Checking…</span>}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <p style={{ ...muted, fontSize: 13, margin: 0 }}>
        Charts, trends and exports are in{' '}
        <button style={{ ...plainBtn, color: 'var(--brand)', fontWeight: 600 }} onClick={() => onNavigate('analytics')}>Insights</button>.
      </p>
    </div>
  );
}

/* ======================= Level 2 · Team ======================= */
const SHOW_FIRST = 6;
function ProjectGroup({ level, list, byId, onOpenProject }) {
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  const shown = open ? list : list.slice(0, SHOW_FIRST);
  return (
    <section aria-label={level.label}>
      <h2 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 10px', color: level.tone === 'neutral' ? 'var(--color-text-secondary)' : level.color }}>
        {level.label} · {list.length}
      </h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
        {shown.map((p) => (
          <button key={p.id} className="drill-card" style={{ ...card, ...plainBtn, padding: 16 }} onClick={() => onOpenProject(p.id)}>
            <b style={{ fontSize: 15 }}>{p.name}</b>
            <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 6, lineHeight: 1.45 }}>{byId[p.id]?.reason || '—'}</div>
          </button>
        ))}
        {list.length > SHOW_FIRST && (
          <button style={{ ...ghostButton, minHeight: 72, borderStyle: 'dashed' }} onClick={() => setOpen((v) => !v)}>
            {open ? 'Show fewer' : `Show ${list.length - SHOW_FIRST} more`}
          </button>
        )}
      </div>
    </section>
  );
}

const fmtHours = (h) => {
  if (!h) return '0m';
  const m = Math.round(h * 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}m` : ''}`;
};

export function TeamPage({ teamId, teams, projects, profiles, isAdmin, canGoUp, onUp, onOpenProject, onOpenPerson, onNavigate }) {
  const team = teamId === NO_TEAM ? { id: NO_TEAM, name: 'No team' } : teams.find((t) => t.id === teamId);
  const list = useMemo(() => (team ? teamProjects(projects, team.id) : []), [projects, team]);
  const healthQ = useProjectHealth(useMemo(() => list.map((p) => p.id), [list]));
  const byId = healthQ.byId;
  const known = !healthQ.loading && Object.keys(byId).length > 0;
  const [showIdle, setShowIdle] = useState(false);

  const people = useMemo(() => (team ? profiles.filter((p) => p.teamId === team.id) : []), [profiles, team]);
  const peopleIds = useMemo(() => people.map((p) => p.id).sort(), [people]);
  const timeQ = useQuery({
    queryKey: ['metrics', 'teamTime', peopleIds.join(',')],
    queryFn: () => api.fetchUserTimeTotals(peopleIds),
    enabled: peopleIds.length > 0,
    staleTime: 60_000,
  });
  const week = (id) => timeQ.data?.[id]?.hoursWeek || 0;
  const rows = [...people].sort((a, b) => week(b.id) - week(a.id) || a.name.localeCompare(b.name));

  if (!team) {
    return (
      <div style={{ maxWidth: 1560, margin: '0 auto' }}>
        <p style={sub}>This team was not found.</p>
        {canGoUp && <button style={{ ...ghostButton, marginTop: 12 }} onClick={onUp}>Back to Company</button>}
      </div>
    );
  }
  const lead = leadOf(profiles, team.id);
  const t = tally(list, byId);
  const groups = Object.fromEntries(LEVELS.map((l) => [l.key, list.filter((p) => byId[p.id]?.key === l.key).sort(byHealth(byId))]));

  return (
    <div className="anim-in" style={{ maxWidth: 1560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      {canGoUp && <Breadcrumb items={[{ label: 'Company', onClick: onUp }, { label: team.name }]} />}
      <header style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 style={h1}>{team.name}</h1>
          <p style={sub}>
            {team.id !== NO_TEAM && <>{lead ? `Lead: ${lead.name}` : 'No team lead'} · {plural(people.length, 'person', 'people')} · </>}
            {plural(list.length, 'project')}
            {known && <> · <b style={{ color: 'var(--color-text-primary)' }}>{list.length - t.idle - t.unknown} active</b> · {t.idle} not active</>}
          </p>
        </div>
        {isAdmin && team.id !== NO_TEAM && <button style={ghostButton} onClick={() => onNavigate('teams')}>Team settings</button>}
      </header>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 22 }}>
          {!known && list.length > 0 && <p style={sub}>Checking project health…</p>}
          {known && list.length === 0 && <p style={sub}>This team has no projects yet.</p>}
          {known && LEVELS.slice(0, 3).map((l) => <ProjectGroup key={l.key} level={l} list={groups[l.key]} byId={byId} onOpenProject={onOpenProject} />)}
          {known && groups.idle.length > 0 && (showIdle
            ? <ProjectGroup level={LEVELS[3]} list={groups.idle} byId={byId} onOpenProject={onOpenProject} />
            : <button style={{ ...ghostButton, alignSelf: 'flex-start' }} onClick={() => setShowIdle(true)}>Not active · {plural(groups.idle.length, 'project')} ›</button>)}
        </div>

        {team.id !== NO_TEAM && (
          <aside aria-labelledby="team-people" style={{ ...card, flex: '1 1 280px', padding: 20 }}>
            <h2 id="team-people" style={h2}>People</h2>
            <p style={{ ...muted, margin: '4px 0 10px' }}>Time logged in the last 7 days</p>
            {rows.length === 0 && <p style={{ ...sub, fontSize: 13 }}>Nobody is on this team yet.</p>}
            {rows.map((p) => {
              const hrs = week(p.id);
              const none = timeQ.data && !hrs;
              const body = (
                <>
                  <Avatar name={p.name} size={34} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: 14 }}>{p.name}</b>
                    <div style={{ fontSize: 12, color: none ? 'var(--danger)' : 'var(--color-text-tertiary)' }}>{p.role}{none ? ' · nothing logged' : ''}</div>
                  </span>
                  <b className="tnum" style={{ fontSize: 14 }}>{timeQ.data ? fmtHours(hrs) : '…'}</b>
                </>
              );
              const rowStyle = { display: 'flex', alignItems: 'center', gap: 12, padding: '10px 6px', borderTop: '1px solid var(--color-border-tertiary)', width: '100%', borderRadius: 8 };
              return onOpenPerson
                ? <button key={p.id} className="drill-row" style={{ ...plainBtn, ...rowStyle }} onClick={() => onOpenPerson(p.id)}>{body}</button>
                : <div key={p.id} style={rowStyle}>{body}</div>;
            })}
          </aside>
        )}
      </div>
    </div>
  );
}
