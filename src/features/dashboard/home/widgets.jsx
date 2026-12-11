/* Dashboard building blocks: each one answers a single question in plain words. */
import { HEALTH_RULES_TEXT } from '@shared/projectHealth.js';
import { useState, createContext, useContext } from 'react';
import { card, ghostButton, Avatar } from '@/ui.jsx';
import { Pill, TONES, AlertIcon, Segmented, SkeletonList, Skeleton, DataTable } from '@shared/dashboard-kit.jsx';
import { formatDuration } from '@/constants.js';
import { ageText } from './metrics.js';

export const panel = { ...card, padding: 24, minWidth: 0 };

/* Panel: every home card, in the layout-kit look. It grows with what it holds
   (no fixed heights or inner scroll boxes); long lists page or "Show all".
   flush: the body has no padding, for tables. */
export function Panel({ head, footer, children, flush = false, size: _size, ...rest }) {
  return (
    <section className="lk-panel home-panel" {...rest}>
      {head}
      <div style={{ padding: flush ? 0 : '0 16px 16px' }}>{children}</div>
      {footer && <div style={{ padding: '8px 16px 12px', borderTop: '1px solid var(--color-border-tertiary)' }}>{footer}</div>}
    </section>
  );
}
const head = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, letterSpacing: 'var(--tracking-tight)', margin: 0 };
const sub = { fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4, lineHeight: 1.45 };
const muted = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const TONE_COLOR = { danger: 'var(--danger)', warning: 'var(--warning)', success: 'var(--success)', info: 'var(--c-indigo)', neutral: 'var(--color-text-tertiary)' };

export function PanelHead({ title, subtitle, right, count }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '12px 16px', flexWrap: 'wrap' }}>
      <div style={{ minWidth: 0 }}>
        <h2 style={head}>{title}{count != null && <span className="tnum" style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-tertiary)', marginLeft: 8 }}>{count}</span>}</h2>
        {subtitle && <div style={sub}>{subtitle}</div>}
      </div>
      {right}
    </div>
  );
}

function LinkButton({ children, onClick }) {
  return (
    <button onClick={onClick} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, color: 'var(--brand)' }}>
      {children}
    </button>
  );
}

/* ---- KPI tile: number, what it means, and whether that's good ---- */
// the shared primary KPI tile (dashboard-kit). While the page's numbers load,
// tiles show a skeleton instead of a misleading 0.
export const HomeLoading = createContext(false);
/* one number in the home strip: value, what it is, and a short line on whether
   that's good. tone colours the number. */
export function Kpi({ label, value, caption, tone = 'neutral', onClick, title }) {
  const loading = useContext(HomeLoading);
  const Tag = onClick ? 'button' : 'div';
  const color = loading || tone === 'neutral' || tone === 'success' ? 'var(--text)' : TONE_COLOR[tone];
  return (
    <Tag className={`home-kpi${onClick ? ' clickable' : ''}`} onClick={onClick} title={title} type={onClick ? 'button' : undefined}>
      <span className="home-kpi-top">
        {loading ? <Skeleton width={40} height={22} /> : <b className="tnum" style={{ color }}>{value}</b>}
        <span className="home-kpi-label">{label}</span>
      </span>
      {caption && <span className="home-kpi-cap" style={{ color: !loading && tone === 'danger' ? 'var(--danger)' : undefined }}>{loading ? ' ' : caption}</span>}
    </Tag>
  );
}
export function KpiRow({ children }) {
  return <div className="home-strip">{children}</div>;
}

/* ---- Needs attention: a to-do list, most urgent first ---- */
function AttentionListView({ items, onAction, emptyText = 'Nothing needs your attention right now.' }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 6);
  return (
    <Panel
      aria-label="Needs attention"
      head={<PanelHead
        title="Needs your attention"
        subtitle={items.length ? 'Most urgent first. Each item says what to do next.' : null}
        right={items.length ? <Pill label={`${items.length} item${items.length === 1 ? '' : 's'}`} tone={items[0].level === 'over' ? 'danger' : 'warning'} /> : null}
      />}
      footer={items.length > 6 && <LinkButton onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</LinkButton>}
    >
      {items.length === 0 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 0' }}>
          <AlertIcon level="ok" size={20} />
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{emptyText}</span>
        </div>
      ) : (
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {shown.map((it) => {
            const c = it.level === 'over' ? 'var(--danger)' : it.level === 'warn' ? 'var(--warning)' : 'var(--c-indigo)';
            return (
              <li key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 12px', borderRadius: 10, background: 'var(--color-background-secondary)', borderLeft: `3px solid ${c}` }}>
                <span className="tnum" style={{ minWidth: 30, height: 30, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, color: c, background: 'var(--color-background-primary)', flexShrink: 0 }}>
                  {it.count}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{it.title}</span>
                  <span className="clamp-2" title={it.detail} style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2, lineHeight: 1.45 }}>{it.detail}</span>
                </span>
                {it.action && (
                  <button style={{ ...ghostButton, padding: '8px 12px', minHeight: 0, fontSize: 12, flexShrink: 0, whiteSpace: 'nowrap' }} onClick={() => onAction(it.action)}>
                    {it.action.label}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/* ---- Where work is waiting: stage → who must act → how long ---- */
function FlowStage({ s, last }) {
  const c = TONE_COLOR[s.tone];
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, minWidth: 0 }}>
      <div style={{ flex: 1, minWidth: 0, minHeight: 128, padding: '12px 12px', borderRadius: 10, background: 'var(--color-background-secondary)', borderTop: `3px solid ${s.count ? c : 'var(--color-border-tertiary)'}` }}>
        <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: s.count ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)' }}>{s.count}</div>
        <div className="clamp-2" title={s.label} style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', marginTop: 2, lineHeight: 1.3 }}>{s.label}</div>
        <div style={{ ...muted, fontSize: 12, marginTop: 4 }}>Next: {s.owner}</div>
        {s.count > 0 && (
          <div style={{ fontSize: 12, marginTop: 4, color: s.overdue ? 'var(--danger)' : 'var(--color-text-tertiary)', fontWeight: s.overdue ? 600 : 400 }}>
            {s.overdue ? `${s.overdue} overdue · ` : ''}oldest {ageText(s.oldestDays)}
          </div>
        )}
      </div>
      {!last && <span aria-hidden style={{ alignSelf: 'center', color: 'var(--color-text-tertiary)', fontSize: 14 }}>›</span>}
    </div>
  );
}
export function FlowRow({ title, flow, onOpen }) {
  const waiting = flow.stages.reduce((n, s) => n + s.count, 0);
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>{title} <span style={{ ...muted, fontWeight: 400 }}>· {waiting} waiting</span></span>
        {onOpen && <LinkButton onClick={onOpen}>View all</LinkButton>}
      </div>
      <div className="home-flow">
        {flow.stages.map((s, i) => <FlowStage key={s.key} s={s} last={i === flow.stages.length - 1} />)}
      </div>
      <div style={{ ...muted, marginTop: 8 }}>
        <span style={{ color: 'var(--tone-success-fg)', fontWeight: 600 }}>✓ {flow.done.count}</span> {flow.done.label.toLowerCase()}
      </div>
    </div>
  );
}
function WhereWorkWaitsView({ releaseFlow, bugFlow, onNavigate, subtitle }) {
  return (
    <Panel head={<PanelHead title="Where work is waiting" subtitle={subtitle || 'Items at each step, who acts next, and the longest wait.'} />}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {releaseFlow && <FlowRow title="Builds" flow={releaseFlow} onOpen={() => onNavigate('releases')} />}
        {bugFlow && <FlowRow title="Bugs" flow={bugFlow} onOpen={() => onNavigate('bugs')} />}
      </div>
    </Panel>
  );
}

/* ---- Weekly paired bars with a one-line verdict ---- */
function WeeklyBarsView({ trend, mode, onMode }) {
  const [a, b] = trend.series;
  const max = Math.max(1, ...a.data, ...b.data);
  const W = 640; const H = 170; const top = 18; const bottom = 22; const gap = W / a.data.length;
  const bw = Math.min(18, gap / 3.2);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const colors = mode === 'bugs' ? ['var(--danger)', 'var(--success)'] : ['var(--c-indigo)', 'var(--success)'];
  const t = TONES[trend.sentence.tone] || TONES.neutral;
  return (
    <Panel
      head={<PanelHead
        title={mode === 'bugs' ? 'Are we keeping up with bugs?' : 'Are builds getting through QA?'}
        subtitle="Per week, last 8 weeks"
        right={onMode && <Segmented options={[['bugs', 'Bugs'], ['builds', 'Builds']]} value={mode} onChange={onMode} />}
      />}
    >
      <div style={{ fontSize: 13, fontWeight: 600, padding: '8px 12px', borderRadius: 8, background: t.bg, color: t.fg, marginBottom: 12, lineHeight: 1.45 }}>
        {trend.sentence.text}
      </div>
      <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
        {[a, b].map((s, i) => (
          <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: colors[i] }} /> {s.name}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${a.name} and ${b.name} per week`} style={{ display: 'block', overflow: 'visible' }}>
        <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="var(--color-border-primary)" />
        {a.data.map((_, i) => {
          const cx = gap * i + gap / 2;
          return (
            <g key={i}>
              {[a.data[i], b.data[i]].map((v, k) => {
                const x = cx + (k === 0 ? -bw - 1 : 1);
                return (
                  <g key={k}>
                    <rect x={x} y={y(v)} width={bw} height={Math.max(0, H - bottom - y(v))} rx="3" fill={colors[k]} opacity={k === 0 && mode === 'bugs' ? 0.75 : 1}>
                      <title>{`${trend.labels[i]}: ${v} ${[a, b][k].name.toLowerCase()}`}</title>
                    </rect>
                    {v > 0 && <text x={x + bw / 2} y={y(v) - 4} textAnchor="middle" fontSize="10" fill="var(--color-text-secondary)">{v}</text>}
                  </g>
                );
              })}
              <text x={cx} y={H - 6} textAnchor="middle" fontSize="10.5" fill="var(--color-text-tertiary)">{trend.labels[i]}</text>
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

/* ---- Project health: worst first, with the reason ---- */
// the one health rule's levels first; the rest only show until it's available
const HEALTH_ORDER = [['At risk', 'danger'], ['Needs attention', 'warning'], ['Needs fixes', 'warning'], ['In QA', 'info'], ['On track', 'success'], ['Not active', 'neutral'], ['No builds', 'neutral']];
function ProjectHealthView({ health, onOpenProject, onNavigate, title = 'Project health' }) {
  const total = health.rows.length;
  return (
    <Panel
      flush
      head={<PanelHead title={title} count={total} subtitle="Projects that need help first, with the reason." right={<LinkButton onClick={() => onNavigate('projecthub')}>Open projects</LinkButton>} />}
    >
      {total > 0 && (
        <div style={{ padding: '0 16px 12px' }}>
          <div style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--color-background-secondary)', marginBottom: 8 }}>
            {HEALTH_ORDER.map(([label, tone]) => health.tally[label] ? (
              <span key={label} title={`${label}: ${health.tally[label]}`} style={{ width: `${(health.tally[label] / total) * 100}%`, background: tone === 'neutral' ? 'var(--c-slate)' : TONE_COLOR[tone], opacity: label === 'No builds' ? 0.4 : 1 }} />
            ) : null)}
          </div>
          <div title={HEALTH_RULES_TEXT} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
            {HEALTH_ORDER.map(([label, tone]) => health.tally[label] ? (
              <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: tone === 'neutral' ? 'var(--c-slate)' : TONE_COLOR[tone], opacity: label === 'No builds' ? 0.4 : 1 }} />
                <b className="tnum" style={{ color: 'var(--color-text-primary)' }}>{health.tally[label]}</b> {label.toLowerCase()}
              </span>
            ) : null)}
          </div>
        </div>
      )}
      <DataTable
        bare
        rows={health.rows}
        rowKey={(r) => r.project.id}
        pageSize={10}
        onRowClick={(r) => onOpenProject(r.project.id)}
        empty="No projects yet."
        columns={[
          { label: 'Project', sort: (r) => r.project.name.toLowerCase(), render: (r) => <b style={{ fontWeight: 600 }}>{r.project.name}</b> },
          { label: 'Health', sort: (r) => HEALTH_ORDER.findIndex(([l]) => l === r.status.label), render: (r) => <Pill label={r.status.label} tone={r.status.tone} /> },
          { label: 'Why', render: (r) => <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{r.reason}</span> },
        ]}
      />
    </Panel>
  );
}

/* ---- People and workload ---- */
function PeopleWorkloadView({ rows, title = 'Team workload', subtitle, teamsById, onNavigate, hoursById = null }) {
  const n = (v, bad) => <span className="tnum" style={{ color: v ? (bad ? 'var(--danger)' : 'var(--color-text-primary)') : 'var(--color-text-tertiary)', fontWeight: v && bad ? 600 : 400 }}>{v || '–'}</span>;
  const rank = { overloaded: 0, heavy: 1, normal: 2, light: 3, available: 4 };
  return (
    <Panel
      flush
      head={<PanelHead
        title={title}
        count={rows.length}
        subtitle={subtitle || 'Pending work per person, compared with the typical person on the team.'}
        right={onNavigate && <LinkButton onClick={() => onNavigate('users')}>All people</LinkButton>}
      />}
    >
      <DataTable
        bare
        rows={rows}
        rowKey={(w) => w.person.id}
        pageSize={12}
        empty="No team members with work yet."
        columns={[
          { label: 'Person', sort: (w) => w.person.name.toLowerCase(), render: (w) => (
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <Avatar name={w.person.name} size={26} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 200 }}>{w.person.name}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                  {w.person.role}{teamsById && w.person.teamId && teamsById[w.person.teamId] ? ` · ${teamsById[w.person.teamId].name}` : ''}
                </span>
              </span>
            </span>
          ) },
          { label: 'Tasks', align: 'right', sort: (w) => w.tasksActive, render: (w) => n(w.tasksActive), thStyle: { whiteSpace: 'nowrap' } },
          { label: 'Overdue', align: 'right', sort: (w) => w.overdue, render: (w) => n(w.overdue, true) },
          { label: 'Builds in QA', align: 'right', hide: 'phone', sort: (w) => w.inQa, render: (w) => <span style={{ whiteSpace: 'nowrap' }}>{w.sentBack && !w.inQa ? <span className="tnum">0</span> : n(w.inQa)}{w.sentBack ? <span style={{ fontSize: 12, color: 'var(--danger)' }}> +{w.sentBack} sent back</span> : null}</span>, thStyle: { whiteSpace: 'nowrap' } },
          { label: 'Bugs to fix', align: 'right', sort: (w) => w.bugsToFix, render: (w) => <span style={{ whiteSpace: 'nowrap' }}>{n(w.bugsToFix, w.blocking > 0)}{w.blocking ? <span style={{ fontSize: 12, color: 'var(--danger)' }}> ({w.blocking} blocking)</span> : null}</span>, thStyle: { whiteSpace: 'nowrap' } },
          { label: 'To test', align: 'right', sort: (w) => w.reviews + w.retests, render: (w) => <span title={`${w.reviews} builds · ${w.retests} re-tests`}>{n(w.reviews + w.retests)}</span>, thStyle: { whiteSpace: 'nowrap' } },
          ...(hoursById ? [{ label: 'This week', align: 'right', sort: (w) => hoursById[w.person.id] || 0, render: (w) => (hoursById[w.person.id] ? <b className="tnum">{formatDuration(hoursById[w.person.id])}</b> : <span style={{ color: 'var(--warning)', fontSize: 12 }}>nothing logged</span>), thStyle: { whiteSpace: 'nowrap' } }] : []),
          { label: 'Pending work', sort: (w) => rank[w.level.key] ?? 9, render: (w) => <Pill label={w.level.label} tone={w.level.tone} /> },
        ]}
      />
    </Panel>
  );
}

/* ---- Simple item list (tasks, bugs, builds) ---- */
function ItemListView({ title, subtitle, items, empty, onMore, moreLabel, columns = null }) {
  return (
    <Panel
      flush
      head={<PanelHead title={title} count={items.length} subtitle={subtitle} right={onMore && <LinkButton onClick={onMore}>{moreLabel || 'View all'}</LinkButton>} />}
    >
      {items.length === 0 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 16px 16px' }}>
          <AlertIcon level="ok" size={18} /><span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{empty}</span>
        </div>
      ) : (
        <DataTable
          bare
          rows={items}
          rowKey={(it) => it.key}
          pageSize={10}
          onRowClick={(it) => it.onClick && it.onClick()}
          columns={columns || [
            { label: 'Item', render: (it) => (
              <span style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                {it.dot && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: it.dot, flexShrink: 0, marginTop: 5 }} />}
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 600 }}>{it.title}</span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 1 }}>{it.meta}</span>
                </span>
              </span>
            ) },
            { label: 'When', render: (it) => (it.flag ? <span style={{ fontSize: 12, fontWeight: 600, color: it.flag === 'Overdue' ? 'var(--danger)' : 'var(--warning)', whiteSpace: 'nowrap' }}>{it.flag}</span> : <span style={muted}>—</span>) },
            { label: 'Status', render: (it) => (it.pill ? <Pill label={it.pill.label} tone={it.pill.tone} /> : null) },
          ]}
        />
      )}
    </Panel>
  );
}

/* While the page's numbers load, each panel shows its title over a skeleton
   instead of an empty state ("Nothing needs your attention") that isn't true yet. */
function LoadingPanel({ title, size }) {
  return (
    <Panel aria-busy="true" head={<PanelHead title={title} />}>
      <SkeletonList rows={size === 'sm' ? 3 : 5} height={40} />
    </Panel>
  );
}
const withLoading = (View, titleOf, size = 'lg') => function LoadingAware(props) {
  return useContext(HomeLoading) ? <LoadingPanel title={titleOf(props)} size={size} /> : <View {...props} />;
};
export const AttentionList = withLoading(AttentionListView, () => 'Needs your attention');
export const WhereWorkWaits = withLoading(WhereWorkWaitsView, () => 'Where work is waiting');
export const WeeklyBars = withLoading(WeeklyBarsView, (p) => (p.mode === 'bugs' ? 'Are we keeping up with bugs?' : 'Are builds getting through QA?'), 'sm');
export const ProjectHealth = withLoading(ProjectHealthView, (p) => p.title || 'Project health');
export const PeopleWorkload = withLoading(PeopleWorkloadView, (p) => p.title || 'Team workload');
export const ItemList = withLoading(ItemListView, (p) => p.title, 'md');
