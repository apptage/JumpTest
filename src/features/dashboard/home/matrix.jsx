/* The Team matrix: the one home layout for every role (plan §5, "B · Team matrix").
     header       greeting · role and scope · one-line summary · team and period controls
     above line   optional "Needs you" chips (Team Lead) or "Next up" (Developer, QA)
     matrix       rows are what the role is responsible for, columns what it judges;
                  each cell is a status word with an icon, one figure, one line and a meter
     strip        three short lists under the matrix
   A cell opens the side panel with the detail and that role's action. */
import { useState, useEffect, Fragment } from 'react';
import { SidePanel } from '@shared/layout-kit.jsx';
import { ghostButton, primaryButton } from '@/ui.jsx';
import { greeting } from '@shared/ui-kit.jsx';
import { Breadcrumb } from '@shared/layout-kit.jsx';
import { dayStr, dayBefore, customError, splitQueue } from './period.js';

const GLYPH = { risk: '▲', warn: '!', good: '✓', neutral: '○' };
export const PERIODS = [7, 30, 90];

/* a status word: icon + word, never colour alone */
export function St({ k = 'neutral', children }) {
  return (
    <span className={`hm-st hm-st-${k}`}>
      <i aria-hidden="true">{GLYPH[k]}</i>
      {children}
    </span>
  );
}

/* one cell: { k, word, fig, unit, sub, meter (0–100) } */
export const C = (k, word, fig, unit, sub, meter = 0) => ({ k, word, fig, unit, sub, meter });

/* title: a page name instead of the greeting (Insights); crumbs: where you are */
export function HomeHead({ user, title, crumbs, who, summary, controls, actions, loading }) {
  const first = (user?.name || '').split(/[\s_]+/)[0] || 'there';
  return (
    <header className="hm-head">
      <div className="hm-head-main">
        {crumbs?.length > 1 && <Breadcrumb items={crumbs} />}
        <div className="hm-head-row">
          <h1>{title || `${greeting()}, ${first}`}</h1>
          <span className="hm-who">{who}</span>
        </div>
        <p className="hm-sum">{loading ? <span className="hm-muted">Counting…</span> : summary}</p>
      </div>
      <div className="hm-head-ctl">
        {controls}
        {actions}
      </div>
    </header>
  );
}

export function TeamSelect({ teams, value, onChange }) {
  return (
    <label className="hm-ctl">
      <small>Team</small>
      <select aria-label="Team" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">All teams</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    </label>
  );
}
export function ScopeFixed({ children }) {
  return <span className="hm-ctl hm-ctl-fixed" title="Your scope is set by your role"><small>Scope</small>{children}</span>;
}
/* The period switch. With onCustom it gets a fourth choice, "Custom", which shows
   From / To beside it (same row). value: a number of days, or 'custom';
   custom: { from, to } ('YYYY-MM-DD') when chosen; seed: the dates Custom starts from.
   Dates are only passed up once they are valid (From ≤ To ≤ today). */
export function PeriodSeg({ value, onChange, options = PERIODS, custom = null, onCustom, seed, title = 'The period applies to every column. Activity counts what happened in it; queues show what arrived in it, with older work marked.' }) {
  const today = dayStr();
  const isCustom = value === 'custom';
  const [draft, setDraft] = useState(custom);
  useEffect(() => { setDraft(custom); }, [custom?.from, custom?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = draft || custom || { from: '', to: '' };
  const error = isCustom ? customError(d.from, d.to, today) : null;
  const startCustom = () => {
    if (isCustom) return;
    const days = typeof value === 'number' ? value : 30;
    const next = seed && !customError(seed.from, seed.to, today) ? seed : { from: dayBefore(today, days), to: today };
    setDraft(next);
    onCustom(next);
  };
  const edit = (k, v) => {
    const next = { ...d, [k]: v };
    setDraft(next);
    if (!customError(next.from, next.to, today)) onCustom(next);
  };
  return (
    <>
      <span className="hm-seg" role="group" aria-label="Period" title={title}>
        {options.map((n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => onChange(n)}>{n} days</button>
        ))}
        {onCustom && <button type="button" aria-pressed={isCustom} onClick={startCustom}>Custom</button>}
      </span>
      {onCustom && isCustom && (
        <span className={`hm-ctl hm-ctl-dates${error ? ' bad' : ''}`} role="group" aria-label="Custom dates">
          <label><small>From</small><input type="date" aria-label="From" value={d.from} max={d.to && d.to <= today ? d.to : today} aria-invalid={!!error} onChange={(e) => edit('from', e.target.value)} /></label>
          <label><small>To</small><input type="date" aria-label="To" value={d.to} min={d.from || undefined} max={today} aria-invalid={!!error} onChange={(e) => edit('to', e.target.value)} /></label>
          {error && <small className="hm-ctl-err" role="alert">{error}</small>}
        </span>
      )}
    </>
  );
}

/* the line above the matrix: chips that each open their list */
export function AboveLine({ label, chips, text, action }) {
  return (
    <section className="hm-above" aria-label={label}>
      <span className="hm-above-lbl">{label}</span>
      {text && <span className="hm-above-text">{text}</span>}
      {chips?.map((c) => (
        <button key={c.label} type="button" className="hm-chip" onClick={c.onClick} disabled={!c.onClick}>
          {c.k && c.k !== 'neutral' && <St k={c.k} />}
          <b>{c.n}</b>{c.label}{c.onClick && <span className="hm-go" aria-hidden="true">→</span>}
        </button>
      ))}
      {action}
    </section>
  );
}

function Cell({ d, on, onClick, label, col }) {
  if (!d) return <div className="hm-cell hm-cell-skel" data-col={col}><span /><span /><span /></div>;
  return (
    <button type="button" className={`hm-cell t-${d.k}${on ? ' on' : ''}`} onClick={onClick} aria-label={label} data-col={col}>
      <St k={d.k}>{d.word}</St>
      <span className="hm-fig">{d.fig}{d.unit && <small>{d.unit}</small>}</span>
      <span className="hm-sb" title={typeof d.sub === 'string' ? d.sub : undefined}>{d.sub}</span>
      <span className="hm-mb"><b style={{ width: `${Math.max(0, Math.min(100, d.meter || 0))}%` }} /></span>
    </button>
  );
}

function RowHead({ row, open, onToggle, indent }) {
  return (
    <div className={`hm-rh${indent ? ' ind' : ''}`}>
      <div className="hm-rh-nm">
        {row.expand && (
          <button type="button" className="hm-tg" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} ${row.label}`} onClick={onToggle}>
            {open ? '▾' : '▸'}
          </button>
        )}
        {row.onOpen ? (
          <button type="button" className="hm-lk" onClick={row.onOpen} title={row.openTitle}>{row.label}</button>
        ) : (
          <span className="hm-lk-static">{row.label}</span>
        )}
      </div>
      {row.lead && <div className="hm-rh-ld">{row.lead}</div>}
      {row.meta && <div className="hm-rh-mt">{row.meta}</div>}
    </div>
  );
}

/* cols: [{ key, label, hint }] · rows: [{ id, label, onOpen, lead, meta, cells: [cell], expand?: () => node }]
   groups (instead of rows): [{ id, head: node, rows }] · onCell(row, col) · active: [rowId, colKey] */
export function Matrix({ head, cols, rows, groups, compact, onCell, active, foot, bar, loading, empty }) {
  const [open, setOpen] = useState({});
  const [shut, setShut] = useState({});
  const toggle = (id) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const renderRow = (row, indent) => (
    <Fragment key={row.id}>
      <RowHead row={row} open={!!open[row.id]} onToggle={() => toggle(row.id)} indent={indent} />
      {cols.map((c, i) => (
        <Cell
          key={c.key}
          d={loading ? null : row.cells[i]}
          col={c.label} /* shown above the cell on a phone, where the column headers are hidden (audit stage 12) */
          on={active && active[0] === row.id && active[1] === c.key}
          label={`${row.label}, ${c.label}: ${row.cells[i]?.word || ''} ${row.cells[i]?.fig ?? ''} ${row.cells[i]?.unit || ''}. Opens the detail.`}
          onClick={() => onCell?.(row, c)}
        />
      ))}
      {row.expand && open[row.id] && <div className="hm-sub">{row.expand()}</div>}
    </Fragment>
  );
  const nothing = !loading && !(rows?.length || groups?.some((g) => g.rows.length));
  return (
    <section className="hm-panel" aria-label="Matrix" aria-busy={!!loading}>
      {bar && <div className="hm-bar">{bar}</div>}
      <div className="hm-scroll">
        <div className={`hm-mx${compact ? ' compact' : ''}`} style={{ '--cols': cols.length }}>
          <div className="hm-hd">{head}</div>
          {cols.map((c) => (
            <div key={c.key} className="hm-hd">{c.label}{c.hint && <small>{c.hint}</small>}</div>
          ))}
          {nothing ? (
            <div className="hm-empty">
              <b>{empty?.title || 'Nothing here yet.'}</b>
              {empty?.text && <span>{empty.text}</span>}
              {empty?.action}
            </div>
          ) : groups ? (
            groups.map((g) => (
              <Fragment key={g.id}>
                <div className="hm-grp">
                  <button type="button" className="hm-tg" aria-expanded={!shut[g.id]} aria-label={`${shut[g.id] ? 'Show' : 'Hide'} ${g.name}`} onClick={() => setShut((s) => ({ ...s, [g.id]: !s[g.id] }))}>
                    {shut[g.id] ? '▸' : '▾'}
                  </button>
                  {g.head}
                </div>
                {!shut[g.id] && g.rows.map((r) => renderRow(r, true))}
              </Fragment>
            ))
          ) : (
            rows.map((r) => renderRow(r, false))
          )}
        </div>
      </div>
      {foot && <div className="hm-foot">{foot}</div>}
    </section>
  );
}

/* the three short lists under the matrix: [{ k, title, items: [{ label, detail, onClick }], empty }] */
export function Strip({ groups, loading }) {
  return (
    <section className="hm-panel hm-strip" aria-label="Lists">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="hm-strip-hd"><St k={g.k}>{g.title}</St>{!loading && <span className="hm-muted">{g.count ?? g.items.length}</span>}</div>
          {loading ? (
            <><span className="hm-skl" style={{ width: '70%' }} /><span className="hm-skl" style={{ width: '50%' }} /></>
          ) : g.items.length ? (
            g.items.slice(0, 4).map((it, i) => (
              <div key={i} className="hm-ln">
                {it.onClick ? <button type="button" className="hm-lk" onClick={it.onClick}>{it.label}</button> : <b>{it.label}</b>}
                {it.detail && <span> · {it.detail}</span>}
              </div>
            ))
          ) : (
            <div className="hm-ln hm-muted">{g.empty || 'Nothing to show.'}</div>
          )}
        </div>
      ))}
    </section>
  );
}

/* ---------- side panel parts ---------- */
export function Facts({ items }) {
  return (
    <dl className="ps-facts">
      {items.filter(Boolean).map(([dt, dd]) => <Fragment key={dt}><dt>{dt}</dt><dd>{dd}</dd></Fragment>)}
    </dl>
  );
}
/* rows: [{ key, label, note, value, show, onClick }]; the bar is value / largest */
export function Bars({ title, rows, empty = 'Nothing to show.' }) {
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  return (
    <div className="hm-bars">
      {title && <p className="hm-sec-t">{title}</p>}
      {rows.length ? rows.map((r) => (
        <div key={r.key} className="hm-bar-row">
          <span className="hm-bar-lbl">
            {r.onClick ? <button type="button" className="hm-lk" onClick={r.onClick}>{r.label}</button> : r.label}
            {r.note && <span className="hm-muted"> {r.note}</span>}
          </span>
          <span className="hm-meter"><b style={{ width: `${((r.value || 0) / max) * 100}%` }} /></span>
          <span className="hm-bar-v">{r.show ?? r.value}</span>
        </div>
      )) : <span className="hm-muted">{empty}</span>}
    </div>
  );
}
/* The items behind a number, each one openable.
   rows: [{ key, label, note, tag, tagK, onClick }]; long lists show the first few */
export function Items({ title, rows, empty = 'None', limit = 6, count = true }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, limit);
  return (
    <div className="hm-items">
      <p className="hm-sec-t">{title}{count && <span className="hm-muted"> · {rows.length}</span>}</p>
      {rows.length ? shown.map((r) => (
        <div key={r.key} className="hm-item-row">
          <span className="hm-item-main">
            {r.onClick
              ? <button type="button" className="hm-lk" title={r.label} onClick={r.onClick}>{r.label}</button>
              : <span className="hm-lk-static">{r.label}</span>}
            {r.note && <span className="hm-item-note">{r.note}</span>}
          </span>
          {r.tag && <St k={r.tagK}>{r.tag}</St>}
        </div>
      )) : empty ? <span className="hm-muted">{empty}</span> : null}
      {rows.length > limit && (
        <button type="button" className="hm-lk hm-item-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
/* A queue in a side panel, following the period: what arrived in it first, and the
   older work under its own heading right below (never hidden, never mixed in).
   list: the items · dateOf(item): when it arrived · toRow(item): an Items row */
export function QueueItems({ title, list, dateOf, toRow, range, empty = 'None', limit = 6, olderLimit = 3 }) {
  const q = splitQueue(list || [], dateOf, range);
  if (!q.older.length && !q.newer.length) return <Items title={title} rows={q.inP.map(toRow)} empty={empty} limit={limit} />;
  return (
    <>
      {/* nothing arrived in the period: say so in the older list's title instead of an empty section */}
      {q.inP.length > 0 && <Items title={`${title} · ${range.lower}`} rows={q.inP.map(toRow)} limit={limit} />}
      {q.newer.length > 0 && <Items title={`${title} · newer than this period`} rows={q.newer.map(toRow)} limit={olderLimit} />}
      {q.older.length > 0 && <Items title={q.inP.length ? `${title} · older than this period` : `${title} · none ${range.inThe}, all from before`} rows={q.older.map(toRow)} limit={q.inP.length ? olderLimit : limit} />}
    </>
  );
}
export function Note({ children }) {
  return <div className="hm-note">{children}</div>;
}

/* ---- side panel building blocks (audit stage 5): every panel, every role ----
   NeedsAction: at most 3 things this person can act on, each with its button
   KeyNumbers:  at most 4 small figures, zeros left out
   MoreDetails: everything else, closed until asked for */
export function NeedsAction({ items }) {
  const list = (items || []).filter(Boolean).slice(0, 3);
  if (!list.length) return null;
  return (
    <div className="hm-needs">
      <p className="hm-sec-t">Needs action</p>
      {list.map((a) => (
        <div key={a.text} className="hm-needs-row">
          <span><St k={a.k || 'warn'}>{a.text}</St></span>
          {a.label && <button type="button" style={{ ...primaryButton(false), minHeight: 28, padding: '0 10px', fontSize: 12 }} onClick={a.onClick}>{a.label}</button>}
        </div>
      ))}
    </div>
  );
}
export function KeyNumbers({ items }) {
  const list = (items || []).filter((x) => x && x[1] !== 0 && x[1] !== '0' && x[1] != null && x[1] !== '').slice(0, 4);
  if (!list.length) return null;
  return (
    <div className="hm-keys">
      {list.map(([label, value, hint]) => (
        <div key={label} className="hm-key" title={hint || undefined}>
          <span className="hm-key-v tnum">{value}</span>
          <span className="hm-key-l">{label}</span>
        </div>
      ))}
    </div>
  );
}
export function MoreDetails({ children, label = 'More details' }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hm-more">
      <button type="button" className="hm-lk" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? '▾' : '▸'} {label}
      </button>
      {open && <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>}
    </div>
  );
}

/* panel: { title, sub, body, actions: [{ label, onClick, primary }] } */
export function CellPanel({ panel, onClose }) {
  return (
    <SidePanel
      open={!!panel}
      title={panel?.title}
      subtitle={panel?.sub}
      onClose={onClose}
      footer={panel?.actions?.length ? (
        <>
          {panel.actions.map((a, i) => (
            <button key={a.label} type="button" style={a.primary || i === 0 ? primaryButton(false) : ghostButton} onClick={() => { a.onClick(); onClose(); }}>
              {a.label}
            </button>
          ))}
        </>
      ) : null}
    >
      {panel && <div className="hm-panel-body">{panel.body}</div>}
    </SidePanel>
  );
}

/* tone for "bigger is worse" against the largest row: highest and large = risk */
export function worse(n, max, { high = 20 } = {}) {
  if (!n) return 'good';
  if (n >= high && n === max) return 'risk';
  if (n >= high) return 'warn';
  return 'neutral';
}
export const meter = (n, max) => (max ? Math.round(((n || 0) / max) * 100) : 0);
