import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
/* The page layout every screen uses (design-plans/ui-revamp-plan.md):
     PageToolbar  — the top row: breadcrumb or filters on the left, actions right.
                    No title card: the app header names the page (on phones too).
     SummaryStrip — a page's key numbers on one line, not rows of big tiles.
     CountChips   — short status lists as clickable counts that filter.
     Section      — a titled section (card) with optional count and actions.
     DetailPage   — one thing (a task, build, bug, person): full width, breadcrumb,
                    title row, main column + side panel.
     Breadcrumb   — Company › Team › Project › …
   Lists use DataTable (dashboard-kit) or the .wbs-grid rows; row actions use
   ActionMenu (ui-kit). Styles live in app/globals.css under "Layout kit". */

const plainBtn = { background: 'none', border: 'none', padding: 0, font: 'inherit', cursor: 'pointer' };

export function Breadcrumb({ items }) {
  return (
    <nav aria-label="Breadcrumb" className="lk-crumbs">
      {items.map((it, i) => (
        <span key={i} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
          {i > 0 && <span aria-hidden="true" className="lk-crumb-sep">›</span>}
          {it.onClick ? (
            <button style={plainBtn} className="lk-crumb-link" onClick={it.onClick}>{it.label}</button>
          ) : (
            <span aria-current="page" className="lk-crumb-here">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

/* left: breadcrumb and/or children (filters, search); right: actions */
export function PageToolbar({ breadcrumb, children, actions }) {
  return (
    <div className="lk-toolbar">
      {breadcrumb && <Breadcrumb items={breadcrumb} />}
      {children && <div className="lk-toolbar-main">{children}</div>}
      {actions && <div className="lk-toolbar-actions">{actions}</div>}
    </div>
  );
}

/* items: [{ label, value, tone?: 'danger'|'warning'|'success'|'brand', title?, onClick? }]
   lead: optional element shown first (e.g. a big % with a progress bar) */
const TONE = { danger: 'var(--danger)', warning: 'var(--tone-warning-fg)', success: 'var(--success)', brand: 'var(--brand)' };
export function SummaryStrip({ lead, items = [], children }) {
  return (
    <div className="lk-strip">
      {lead && <div className="lk-strip-lead">{lead}</div>}
      {items.length > 0 && (
        <dl className="lk-strip-items">
          {items.filter(Boolean).map((it) => {
            const body = (
              <>
                <dd className="tnum" style={{ color: it.tone ? TONE[it.tone] : undefined }}>{it.value}</dd>
                <dt>{it.label}</dt>
              </>
            );
            return it.onClick ? (
              <button key={it.label} type="button" className="lk-strip-item lk-strip-btn" title={it.title} onClick={it.onClick}>{body}</button>
            ) : (
              <div key={it.label} className="lk-strip-item" title={it.title}>{body}</div>
            );
          })}
        </dl>
      )}
      {children}
    </div>
  );
}

/* options: [{ key, label, count?, color? }]; zero-count options hide unless active
   (keepEmpty shows them anyway) */
export function CountChips({ label, options, value, onChange, keepEmpty = false }) {
  return (
    <div role="group" aria-label={label} className="lk-chips">
      {options
        .filter((o) => keepEmpty || o.count == null || o.count > 0 || o.key === value || o.key === 'all')
        .map((o) => (
          <button key={o.key} type="button" className={`chip${value === o.key ? ' on' : ''}`} aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
            {o.color && <span aria-hidden="true" className="chip-dot" style={{ background: o.color }} />}
            {o.label}
            {o.count != null && <b className="tnum">{o.count}</b>}
          </button>
        ))}
    </div>
  );
}

/* a titled section; flush = no inner padding (tables run edge to edge) */
export function Section({ title, count, actions, flush = false, children, id }) {
  return (
    <section className={`lk-panel${flush ? ' flush' : ''}`} aria-labelledby={id && title ? `${id}-h` : undefined}>
      {(title || actions) && (
        <header className="lk-panel-head">
          {title && <h2 id={id ? `${id}-h` : undefined}>{title}{count != null && <span className="tnum lk-panel-count">{count}</span>}</h2>}
          {actions && <div className="lk-panel-actions">{actions}</div>}
        </header>
      )}
      <div className="lk-panel-body">{children}</div>
    </section>
  );
}

/* one record on its own page */
export function DetailPage({ breadcrumb, title, badges, meta, actions, side, children }) {
  return (
    <div className="lk-detail anim-in">
      {breadcrumb && <Breadcrumb items={breadcrumb} />}
      <header className="lk-detail-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1>{title}{badges && <span className="lk-detail-badges">{badges}</span>}</h1>
          {meta && <div className="lk-detail-meta">{meta}</div>}
        </div>
        {actions && <div className="lk-toolbar-actions">{actions}</div>}
      </header>
      <div className={side ? 'lk-detail-grid' : undefined}>
        <div className="lk-detail-main">{children}</div>
        {side && <aside className="lk-detail-side">{side}</aside>}
      </div>
    </div>
  );
}

/* The header of a record page (a build, a bug, a task, a project, a team):
   breadcrumb · title with its status · one context line · actions. The same
   markup as ModalShell variant="page". */
export function RecordHead({ breadcrumb, title, badges, context, actions }) {
  return (
    <header className="ps-head rec-head">
      <div className="ps-head-main">
        {breadcrumb && <Breadcrumb items={breadcrumb} />}
        <h1 className="rec-title"><span style={{ overflowWrap: 'anywhere' }}>{title}</span>{badges}</h1>
        {context && <div className="rec-ctx">{context}</div>}
      </div>
      {actions && <div className="ps-head-actions">{actions}</div>}
    </header>
  );
}

/* ===== Page system (design-plans/dashboard-redesign-plan.md §13) =====
   PageHead    — one compact header on every page: title · context · actions
   StatusTabs  — counts that split a list (never big number boxes)
   ListPanel   — the list card: tabs row, filter row, then the table
   FilterRow   — search, 2–3 filters, result count, in one row
   SidePanel   — a 480px panel on the right for a quick look or edit (no modals) */

export function PageHead({ breadcrumb, title, context, actions }) {
  return (
    <header className="ps-head">
      <div className="ps-head-main">
        {breadcrumb && <Breadcrumb items={breadcrumb} />}
        <div className="ps-head-row">
          <h1>{title}</h1>
          {context && <div className="ps-head-ctx">{context}</div>}
        </div>
      </div>
      {actions && <div className="ps-head-actions">{actions}</div>}
    </header>
  );
}

/* options: [{ key, label, count?, sep? }]; sep draws a divider before a tab
   whose list cuts across the ones before it (e.g. Overdue) */
export function StatusTabs({ label, options, value, onChange }) {
  return (
    <div role="tablist" aria-label={label} className="ps-tabs">
      {options.map((o) => [
        o.sep && <span key={`${o.key}-sep`} aria-hidden="true" className="ps-tab-sep" />,
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          className="ps-tab"
          onClick={() => onChange(o.key)}
        >
          {o.label}
          {o.count != null && <span className="ps-tab-n tnum">{typeof o.count === 'number' ? o.count.toLocaleString() : o.count}</span>}
        </button>,
      ])}
    </div>
  );
}

export function FilterRow({ search, children, count }) {
  return (
    <div className="ps-filters">
      {search && (
        <label className="ps-search">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input type="search" value={search.value} placeholder={search.placeholder || 'Search…'} aria-label={search.placeholder || 'Search'} onChange={(e) => search.onChange(e.target.value)} />
        </label>
      )}
      {children}
      {count != null && <span className="ps-count tnum">{count}</span>}
    </div>
  );
}

export function ListPanel({ tabs, filters, children, footer }) {
  return (
    <section className="ps-list">
      {tabs}
      {filters}
      <div className="ps-list-body">{children}</div>
      {footer && <div className="ps-list-foot">{footer}</div>}
    </section>
  );
}

/* The side panel (house pattern, no modals). It opens on the right and can be
   widened to the left: drag its left edge, or press Expand in its header.
   The width is remembered on this computer (audit stage 5). */
const SIDE_KEY = 'miaro.sidePanelWidth';
const SIDE_MIN = 380;
const SIDE_DEFAULT = 480;
const sideMax = () => (typeof window === 'undefined' ? 1200 : Math.round(window.innerWidth * 0.78));
const sideWide = () => (typeof window === 'undefined' ? 960 : Math.min(1100, Math.round(window.innerWidth * 0.66)));
const readSideWidth = () => {
  if (typeof window === 'undefined') return SIDE_DEFAULT;
  const n = Number(window.localStorage.getItem(SIDE_KEY));
  return Number.isFinite(n) && n >= SIDE_MIN ? n : SIDE_DEFAULT;
};

export function SidePanel({ open, title, subtitle, onClose, footer, children }) {
  const [width, setWidth] = useState(readSideWidth);
  const dragging = useRef(false);
  useEffect(() => {
    if (!open) return undefined;
    setWidth(readSideWidth());
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const save = (w) => {
    const v = Math.max(SIDE_MIN, Math.min(sideMax(), Math.round(w)));
    setWidth(v);
    try { window.localStorage.setItem(SIDE_KEY, String(v)); } catch { /* private mode */ }
  };
  const wide = width >= 720;
  const toggle = () => save(wide ? SIDE_DEFAULT : sideWide());
  const onDown = (e) => {
    e.preventDefault();
    dragging.current = true;
    const move = (ev) => { if (dragging.current) setWidth(Math.max(SIDE_MIN, Math.min(sideMax(), window.innerWidth - ev.clientX))); };
    const up = (ev) => {
      dragging.current = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      save(window.innerWidth - ev.clientX);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  if (!open || typeof document === 'undefined') return null;
  // in a portal: page containers animate with transform, which would trap a fixed panel
  return createPortal(
    <aside className={`ps-side${wide ? ' is-wide' : ''}`} style={{ width }} aria-label={typeof title === 'string' ? title : 'Details'}>
      <div
        className="ps-side-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to widen the panel"
        title="Drag to widen"
        onPointerDown={onDown}
        onDoubleClick={toggle}
      />
      <header className="ps-side-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <h2>{title}</h2>
          {subtitle && <div className="ps-side-sub">{subtitle}</div>}
        </div>
        <button type="button" className="ps-side-x ps-side-expand" aria-label={wide ? 'Make the panel narrower' : 'Widen the panel'} title={wide ? 'Narrower' : 'Widen'} onClick={toggle}>
          {wide ? '⇥' : '⇤'}
        </button>
        <button type="button" className="ps-side-x" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <div className="ps-side-body">{children}</div>
      {footer && <footer className="ps-side-foot">{footer}</footer>}
    </aside>,
    document.body,
  );
}
