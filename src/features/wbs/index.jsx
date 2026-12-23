/* WBS feature — a flexible flat WBS Builder (fixes16). Items are independent
   rows; platform_type + module are free-text grouping tags shown as a visual
   Platform → Module → item tree. One status per item. Import (field-mapping) is
   a bulk-migration path only; the Builder is primary. */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import * as api from '@/api.js';
import { parseWbsFile, parseWbsBulk } from '@/wbs.js';
import { StartWorkButton, TIMER_EVENT, multiWork } from '@features/timer';
import { card, inputStyle, ghostButton, primaryButton, ModalShell, confirmAction } from '@/ui.jsx';
import { PageHeader, Empty, sideHead, filterSelect, filterInput, ActionMenu, pressable } from '@shared/ui-kit.jsx';
import { PageToolbar, CountChips, SummaryStrip, PageHead } from '@shared/layout-kit.jsx';
import { StatSmall, SubTabs, Pill, SkeletonList } from '@shared/dashboard-kit.jsx';
import { capPct, computeWorkCompletion, liveBugs, wbsQaStatus } from '@shared/wbsMetrics.js';
import { moduleDate, moduleState, moduleStateLine, MODULE_STATES, MODULE_STATE_ORDER } from '@shared/moduleDates.js';
import {
  WBS_STATUSES,
  WBS_STATUS_ORDER,
  WBS_QA_STATUSES,
  WBS_QA_STATUS_ORDER,
  WBS_TRACKS,
  WBS_TRACK_ORDER,
  wbsTrackLabel,
  isSqaTrack,
  wbsStatusChoices,
  WBS_PLATFORM_TYPES,
  WBS_PRIORITIES,
  WBS_PRESETS,
  normalizeWbsStatus,
  SEVERITIES,
  BUG_STATUSES, tint, formatDuration, partKey, snapPart } from '@/constants.js';
import { managesProject } from '@shared/permissions.js';
import { AssignPanel } from './AssignPanel.jsx';
import { CompletePanel } from './CompletePanel.jsx';

export function WbsBadge({ status }) {
  const s = WBS_STATUSES[status] || { label: status, color: 'var(--c-slate)' };
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600,
        color: s.color, background: tint(s.color, 10), border: `1px solid ${tint(s.color, 20)}`,
        padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap',
      }}
    >
      {s.label}
    </span>
  );
}

// a group's target date = the latest readable date of its items, as typed (kept
// as an export because the client portal reuses it); see @shared/moduleDates
export function latestEst(items) {
  return moduleDate(items).text;
}

const pctDone = (items) => {
  const work = items.filter((i) => i.type !== 'milestone');
  return capPct(work.filter((i) => i.status === 'completed').length, work.length);
};

function ProgressRow({ label, done, total, pct, strong }) {
  const complete = pct === 100;
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: strong ? 8 : 6 }}>
        <span style={{ fontSize: 13, fontWeight: strong ? 700 : 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap' }}>{done}/{total}</span>
        <span className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: strong ? 20 : 14, fontWeight: 700, color: complete ? 'var(--success)' : 'var(--brand)' }}>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        style={{ height: strong ? 10 : 6, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}
      >
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 999, background: complete ? 'var(--success)' : 'var(--brand)' }} />
      </div>
    </div>
  );
}

/* One bar per interface (Mobile App, Web App, …), reported bugs, then the
   overall bar they add up to. Also used by the client portal. */
export function ProjectProgress({ interfaces, bugs, overall }) {
  const parts = [...interfaces];
  if (bugs && bugs.total > 0) parts.push({ key: 'bugs', label: 'Reported bugs', done: bugs.resolved, total: bugs.total, pct: capPct(bugs.resolved, bugs.total) });
  return (
    <>
      {parts.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '14px 24px', paddingBottom: 16, marginBottom: 16, borderBottom: '1px solid var(--color-border-primary)' }}>
          {parts.map((r) => <ProgressRow key={r.key} label={r.label} done={r.done} total={r.total} pct={r.pct} />)}
        </div>
      )}
      <ProgressRow label="Overall project progress" done={overall.done} total={overall.total} pct={overall.pct} strong />
    </>
  );
}

/* Where the completion number comes from: one line per track with work in it,
   plus reported bugs. Also used by the client portal. */
export function TrackBreakdown({ byTrack, bugs }) {
  const rows = byTrack.filter((t) => t.total > 0);
  const item = (key, label, value) => (
    <span key={key} style={{ fontSize: 12, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
      {label} <strong className="tnum" style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{value}</strong>
    </span>
  );
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', marginTop: 12 }}>
      {rows.map((t) => item(t.track, wbsTrackLabel(t.track), `${t.done}/${t.total}`))}
      {bugs && bugs.total > 0 && item('bugs', 'Bugs resolved', `${bugs.resolved}/${bugs.total}`)}
    </div>
  );
}

/* The plan's progress in one strip: the overall number and bar, then each
   interface (Mobile App, Admin Panel, …) and reported bugs as compact chips. */
function WbsSummary({ completion, ongoingSupport }) {
  const parts = [...completion.byInterface];
  if (completion.bugs && completion.bugs.total > 0) parts.push({ key: 'bugs', label: 'Reported bugs', done: completion.bugs.resolved, total: completion.bugs.total, pct: capPct(completion.bugs.resolved, completion.bugs.total) });
  const full = completion.pct === 100;
  const lead = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <span className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: full ? 'var(--success)' : 'var(--text)' }}>{completion.pct}%</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div role="progressbar" aria-label="Overall project progress" aria-valuenow={completion.pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}>
          <div style={{ width: `${completion.pct}%`, height: '100%', background: full ? 'var(--success)' : 'var(--brand)' }} />
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
          <b className="tnum" style={{ color: 'var(--text)' }}>{completion.done}</b> of {completion.total} done
          {completion.open > 0 ? <> · <b className="tnum" style={{ color: 'var(--text)' }}>{completion.open}</b> open, across every tab and reported bugs</> : ongoingSupport ? ' · ongoing support stays open for new requests' : ' · all complete'}
        </div>
      </div>
    </div>
  );
  return (
    <SummaryStrip
      lead={lead}
      items={parts.map((r) => ({
        label: `${r.label} · ${r.done}/${r.total}`,
        value: `${r.pct}%`,
        tone: r.pct === 100 ? 'success' : undefined,
        title: `${r.label}: ${r.done} of ${r.total} done`,
      }))}
    >
      {ongoingSupport && <Pill label="Ongoing support" tone="info" />}
      {/* where the number comes from: done/total per tab, plus reported bugs */}
      <div style={{ flexBasis: '100%', marginTop: -8 }}><TrackBreakdown byTrack={completion.byTrack} bugs={completion.bugs} /></div>
    </SummaryStrip>
  );
}

// tiny control button
function Ctl({ label, title, onClick, disabled, danger }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        ...ghostButton, padding: '2px 8px', fontSize: 12, opacity: disabled ? 0.4 : 1,
        color: danger ? 'var(--c-red)' : 'var(--color-text-secondary)',
        borderColor: danger ? tint('var(--c-red)', 27) : undefined,
      }}
    >
      {label}
    </button>
  );
}

// priority badge — High=red, Medium=amber, Low=slate
const PRIORITY_TONE = {
  High: { color: 'var(--c-red)', bg: tint('var(--c-red)', 10), bd: tint('var(--c-red)', 20) },
  Medium: { color: 'var(--tone-warning-fg)', bg: tint('var(--c-amber)', 10), bd: tint('var(--c-amber)', 20) },
  Low: { color: 'var(--c-slate)', bg: tint('var(--c-slate)', 10), bd: tint('var(--c-slate)', 20) },
};
function PriorityTag({ value }) {
  if (!value) return null;
  const t = PRIORITY_TONE[value] || PRIORITY_TONE.Low;
  return (
    <span style={{ fontSize: 12, fontWeight: 700, color: t.color, background: t.bg, border: `1px solid ${t.bd}`, borderRadius: 6, padding: '1px 8px', whiteSpace: 'nowrap' }}>
      {value}
    </span>
  );
}

const FIELDS = [
  { key: 'title', label: 'Title', required: true },
  { key: 'module', label: 'Module' },
  { key: 'platform_type', label: 'Platform Type' },
  { key: 'description', label: 'Description' },
  { key: 'est', label: 'Estimated Date' },
  { key: 'priority', label: 'Priority' },
  { key: 'status', label: 'Status' },
];

/* Import wizard: upload → detect columns → map fields → preview → confirm.
   Does not depend on fixed column positions. */
function WbsImportModal({ headers, rows, trackLabel, onCancel, onConfirm, variant = 'modal' }) {
  // auto-guess a mapping from header names
  const guess = () => {
    const m = {};
    FIELDS.forEach((f) => {
      const hit = headers.findIndex((h) =>
        (h || '').toLowerCase().replace(/[^a-z]/g, '').includes(f.key.replace(/[^a-z]/g, ''))
      );
      m[f.key] = hit;
    });
    if (m.title < 0) {
      // fall back to the column with the most text
      const counts = headers.map((_, c) => rows.reduce((n, r) => n + (String(r[c] ?? '').trim() ? 1 : 0), 0));
      m.title = counts.indexOf(Math.max(...counts));
    }
    return m;
  };
  const [map, setMap] = useState(guess);
  const val = (r, key) => {
    const c = map[key];
    return c == null || c < 0 ? '' : String(r[c] ?? '').trim();
  };
  // indices of every non-empty cell in a raw row (across ALL columns)
  const filledCols = (r) => {
    const cols = [];
    for (let c = 0; c < r.length; c++) if (String(r[c] ?? '').trim()) cols.push(c);
    return cols;
  };
  // Every column that represents a status (Backend Status / Frontend Status / …).
  // A banner row has these all empty; a task row has at least one filled. Fall
  // back to the single mapped status column if no header says "status".
  const statusCols = (() => {
    const byHeader = headers.map((h, c) => c).filter((c) => (headers[c] || '').toLowerCase().includes('status'));
    if (byHeader.length) return byHeader;
    return map.status >= 0 ? [map.status] : [];
  })();
  const rowHasStatus = (r) => statusCols.some((c) => String(r[c] ?? '').trim());

  // Resolve each task's parent module while walking rows top-to-bottom. Modules
  // are declared TWO ways and both update the active module:
  //   1. Section banner in the TITLE column (Column A) with NO status values
  //      (blue merged banner "My Profile" / "Battle Ground") → new module header,
  //      not a task.
  //   2. Merged Module cell (Column C): value on any row → update the module,
  //      forward-filling down its block.
  // A row is a TASK when its title has text AND a status value exists.
  const buildItems = () => {
    const titleCol = map.title;
    let curModule = '';
    let curPlatform = '';
    const out = [];
    for (const r of rows) {
      const rowModule = val(r, 'module');
      const rowPlatform = val(r, 'platform_type');
      const title = val(r, 'title');
      // (1) Column-A banner: title present but every status column empty.
      // When we can't identify any status column, fall back to "only the title
      // cell is filled" so a status-less sheet doesn't flag every row a banner.
      const isBanner = title && (statusCols.length ? !rowHasStatus(r) : (rowModule === '' && filledCols(r).join() === String(titleCol)));
      if (isBanner) {
        curModule = title;                          // section transition
        continue;                                   // banner is not a task
      }
      if (rowModule) curModule = rowModule;          // (2) Column-C (merged) module
      if (rowPlatform) curPlatform = rowPlatform;
      if (!title) continue;                          // blank / separator row
      out.push({
        title,
        module: rowModule || curModule,              // inherit the active section
        platform_type: rowPlatform || curPlatform,
        description: val(r, 'description'),
        est: val(r, 'est'),
        priority: val(r, 'priority'),
        status: normalizeWbsStatus(val(r, 'status')), // 'Completed' → 'completed', etc.
      });
    }
    return out;
  };
  const items = buildItems();

  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: items.length ? 'var(--brand)' : 'var(--color-text-tertiary)' }}>
        {items.length ? `${items.length} item${items.length === 1 ? '' : 's'} ready` : 'Map a Title column to continue'}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={ghostButton} onClick={onCancel}>Cancel</button>
        <button style={primaryButton(!items.length)} disabled={!items.length} onClick={() => onConfirm(items)}>
          Import {items.length ? `${items.length} ` : ''}item{items.length === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );

  return (
    <ModalShell
      variant={variant}
      backLabel="Back to plan"
      onClose={onCancel}
      title="Import WBS from spreadsheet"
      subtitle={`Adds to the ${trackLabel} tab. Map each field to a column — only Title is required. This adds new items, never overwrites.`}
      maxWidth={720}
      footer={footer}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
        {FIELDS.map((f) => (
          <div key={f.key}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
              {f.label}{f.required ? ' *' : ''}
            </label>
            <select
              aria-label={`Column for ${f.label}`}
              style={{ ...inputStyle, marginTop: 4 }}
              value={map[f.key] ?? -1}
              onChange={(e) => setMap((m) => ({ ...m, [f.key]: Number(e.target.value) }))}
            >
              <option value={-1}>— none —</option>
              {headers.map((h, c) => (
                <option key={c} value={c}>{h || `Column ${c + 1}`}</option>
              ))}
            </select>
          </div>
        ))}
      </div>

      <div style={{ ...sideHead, marginBottom: 8 }}>Preview · {items.length} item{items.length === 1 ? '' : 's'}</div>
      <div style={{ ...card, padding: 0, maxHeight: 220, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr>
              {['Title', 'Platform', 'Module', 'Est', 'Status'].map((h) => (
                <th key={h} style={{ textAlign: 'left', padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)', color: 'var(--color-text-secondary)', fontSize: 12 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.slice(0, 50).map((i, idx) => (
              <tr key={idx}>
                <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)', fontWeight: 500 }}>{i.title}</td>
                <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)' }}>{i.platform_type || '—'}</td>
                <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)' }}>{i.module || '—'}</td>
                <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)' }}>{i.est || '—'}</td>
                <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)' }}><WbsBadge status={i.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ModalShell>
  );
}

/* Bulk Add: paste a list / outline (or drop in a preset pack) → many items at once.
   Reuses parseWbsBulk; the live preview shows exactly what will be created. */
function WbsBulkModal({ track: initialTrack = 'scope', ongoingSupport = false, onCancel, onConfirm, variant = 'modal' }) {
  const [toTrack, setToTrack] = useState(initialTrack);
  const [platform, setPlatform] = useState('');
  const [module, setModule] = useState('');
  const [text, setText] = useState('');

  const items = parseWbsBulk(text, { defaultPlatform: platform, defaultModule: module });

  // append a preset as a `## <name>` block the user can trim before importing
  const addPreset = (p) => {
    const block = `## ${p.name}\n${p.items.map((t) => `- ${t}`).join('\n')}`;
    setText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${block}\n` : `${block}\n`));
  };

  // group the preview for a compact summary
  const groups = {};
  items.forEach((i) => {
    const k = `${i.platform_type || 'Ungrouped'} › ${i.module}`;
    (groups[k] = groups[k] || []).push(i.title);
  });

  const lbl = { fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' };
  const code = { background: 'var(--color-background-secondary)', border: '1px solid var(--color-border-primary)', borderRadius: 5, padding: '1px 4px', fontSize: 12, fontFamily: 'var(--font-mono, monospace)' };

  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: items.length ? 'var(--brand)' : 'var(--color-text-tertiary)' }}>
        {items.length ? `${items.length} item${items.length === 1 ? '' : 's'} detected` : 'Paste a list or pick a preset to begin'}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={ghostButton} onClick={onCancel}>Cancel</button>
        <button style={primaryButton(!items.length)} disabled={!items.length} onClick={() => onConfirm(items, toTrack)}>
          Add {items.length ? `${items.length} ` : ''}item{items.length === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );

  return (
    <ModalShell
      variant={variant}
      backLabel="Back to plan"
      onClose={onCancel}
      title="Bulk add items"
      subtitle={`Adds to the ${wbsTrackLabel(toTrack)} tab. Paste raw feature lists or load a preset pack to create WBS items fast.`}
      maxWidth={720}
      footer={footer}
    >
      <div style={{ marginBottom: 16 }}>
        <label style={lbl} htmlFor="wbs-bulk-track">WBS tab</label>
        <select id="wbs-bulk-track" style={{ ...inputStyle, marginTop: 8 }} value={toTrack} onChange={(e) => setToTrack(e.target.value)}>
          {moveTargets(initialTrack, ongoingSupport).map((t) => <option key={t} value={t}>{wbsTrackLabel(t)}</option>)}
        </select>
        {!ongoingSupport && (
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4 }}>Turn on Ongoing support for this project to add to that tab.</div>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
        <div>
          <label style={lbl}>Default platform</label>
          <input style={{ ...inputStyle, marginTop: 8 }} list="wbs-platforms" value={platform} placeholder="e.g. Mobile App" onChange={(e) => setPlatform(e.target.value)} />
        </div>
        <div>
          <label style={lbl}>Default module</label>
          <input style={{ ...inputStyle, marginTop: 8 }} value={module} placeholder="e.g. Authentication" onChange={(e) => setModule(e.target.value)} />
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={lbl}>Preset packs</label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {WBS_PRESETS.map((p) => (
            <button key={p.key} style={{ ...ghostButton, padding: '4px 12px', fontSize: 12 }} onClick={() => addPreset(p)}>
              + {p.name}
            </button>
          ))}
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
          <label style={lbl}>Item list</label>
          <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            Use <code style={code}># Platform</code> and <code style={code}>## Module</code> to group
          </span>
        </div>
        <textarea
          style={{ ...inputStyle, resize: 'vertical', fontSize: 13, fontFamily: 'var(--font-mono, monospace)', lineHeight: 1.6, padding: 12 }}
          rows={9}
          value={text}
          placeholder={'Onboarding Screens\nSignup with Email\nOTP Verification\n\n## User Profile\n- View Profile\n- Edit Profile'}
          onChange={(e) => setText(e.target.value)}
        />
      </div>

      {items.length > 0 && (
        <div>
          <div style={{ ...sideHead, marginBottom: 8 }}>Preview</div>
          <div style={{ ...card, padding: 0, maxHeight: 200, overflow: 'auto' }}>
            {Object.entries(groups).map(([k, titles]) => (
              <div key={k} style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border-primary)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 4 }}>
                  {k} · {titles.length}
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{titles.join(' · ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </ModalShell>
  );
}

/* Small on/off pill switch (inline-style, matches the app's control language). */
function Toggle({ on, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      role="switch"
      aria-checked={on}
      style={{
        width: 38, height: 22, borderRadius: 999, border: 'none', cursor: disabled ? 'default' : 'pointer',
        background: on ? 'var(--brand)' : 'var(--color-border-tertiary)', padding: 2,
        display: 'inline-flex', alignItems: 'center', opacity: disabled ? 0.5 : 1, transition: 'background 0.15s',
        justifyContent: on ? 'flex-end' : 'flex-start',
      }}
    >
      <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,0.25)' }} />
    </button>
  );
}

/* Share modal — surfaces the per-project public link (client_links) on the WBS
   page. Reuses the existing client-link API + the ?client=<token> public route. */
function WbsShareModal({ project, onClose, showToast }) {
  const [link, setLink] = useState(undefined); // undefined=loading, null=none, obj=exists
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.fetchClientLink(project.id)
      .then((l) => !cancelled && setLink(l || null))
      .catch((e) => { if (!cancelled) { setLink(null); showToast(e.message, 'error'); } });
    return () => { cancelled = true; };
  }, [project.id, showToast]);

  const url = link ? `${window.location.origin}/?client=${link.token}` : '';

  const enable = async () => {
    setBusy(true);
    try {
      setLink(await api.createClientLink(project.id));
      showToast('Public link enabled');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const disable = async () => {
    if (!link || !await confirmAction('Turn off the public link? The shared URL will stop working immediately.')) return;
    setBusy(true);
    try {
      await api.deleteClientLink(link.id);
      setLink(null);
      showToast('Public link turned off');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const toggleBugs = async () => {
    if (!link) return;
    const v = !link.show_open_bugs;
    setLink({ ...link, show_open_bugs: v });
    try {
      await api.updateClientLink(link.id, { show_open_bugs: v });
    } catch (e) {
      setLink({ ...link, show_open_bugs: !v });
      showToast(e.message, 'error');
    }
  };
  const toggleReport = async () => {
    if (!link) return;
    const v = !link.show_bug_report;
    setLink({ ...link, show_bug_report: v });
    try {
      await api.updateClientLink(link.id, { show_bug_report: v });
    } catch (e) {
      setLink({ ...link, show_bug_report: !v });
      showToast(e.message, 'error');
    }
  };
  const copy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  // a direct link that opens the portal straight on the QA report tab
  const reportUrl = url ? `${url}&view=qa` : '';
  const copyReport = () => {
    navigator.clipboard.writeText(reportUrl);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 1600);
  };

  const on = !!link;
  const lbl = { fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)' };

  return (
    <ModalShell
      onClose={onClose}
      title="Share public WBS"
      subtitle={`${project.name} — read-only progress for stakeholders, no account needed.`}
      maxWidth={520}
    >
      {link === undefined ? (
        <SkeletonList rows={2} height={40} />
      ) : (
        <>
          <div
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
              padding: '12px 16px', borderRadius: 'var(--r-card, 10px)', border: '1px solid var(--color-border-primary)',
              background: 'var(--color-background-secondary)',
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>Enable public link</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                {on ? 'Anyone with the link can view live progress.' : 'Only team members can view this WBS.'}
              </div>
            </div>
            <Toggle on={on} disabled={busy} onClick={on ? disable : enable} />
          </div>

          {on && (
            <div style={{ marginTop: 16 }}>
              <label style={lbl}>Live public view link</label>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input
                  readOnly
                  value={url}
                  onFocus={(e) => e.target.select()}
                  style={{ ...inputStyle, flex: 1, fontSize: 12, fontFamily: 'var(--font-mono, monospace)' }}
                />
                <button style={{ ...primaryButton(false), padding: '0 16px' }} onClick={copy}>
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
              <div style={{ marginTop: 8 }}>
                <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--brand)', textDecoration: 'none' }}>
                  Open preview ↗
                </a>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16, cursor: 'pointer' }}>
                <Toggle on={link.show_open_bugs} onClick={toggleBugs} />
                <span style={{ fontSize: 13 }}>Show open bug count to viewers</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginTop: 12, cursor: 'pointer' }}>
                <Toggle on={!!link.show_bug_report} onClick={toggleReport} />
                <span style={{ fontSize: 13 }}>
                  Include full QA bug report
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
                    Every bug across all builds — title, severity, status & dates. No internal notes, screenshots or names.
                  </span>
                </span>
              </label>

              {link.show_bug_report && (
                <div style={{ marginTop: 16 }}>
                  <label style={lbl}>Direct QA report link (opens on the QA tab)</label>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <input
                      readOnly
                      value={reportUrl}
                      onFocus={(e) => e.target.select()}
                      style={{ ...inputStyle, flex: 1, fontSize: 12, fontFamily: 'var(--font-mono, monospace)' }}
                    />
                    <button style={{ ...primaryButton(false), padding: '0 16px' }} onClick={copyReport}>
                      {copiedReport ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 8 }}>
                    Same portal — this link just lands the client on the QA report. The main link shows both tabs.
                  </div>
                </div>
              )}

              {!project.wbsEnabled && (
                <div style={{ marginTop: 16, fontSize: 12, color: 'var(--tone-warning-fg)', background: tint('var(--c-amber)', 10), border: '1px solid color-mix(in srgb, var(--c-amber) 27%, transparent)', borderRadius: 8, padding: '8px 12px' }}>
                  This project has no WBS items yet — the public view will show the release list until you add items.
                </div>
              )}
            </div>
          )}
        </>
      )}
    </ModalShell>
  );
}

/* One editable item row (inline edit form when opened). */
const fmtQaDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });

/* The story point's QA status; hover for how it got there. SQA can approve an item
   that's already Completed but has nothing on record. */
function WbsQaCell({ qa, role, profiles, onApprove }) {
  if (!qa) return <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>—</span>;
  const s = WBS_QA_STATUSES[qa.key];
  const who = qa.by && profiles.find((p) => p.id === qa.by)?.name;
  const title = [qa.detail, who && `By ${who}.`, qa.at && `On ${fmtQaDate(qa.at)}.`].filter(Boolean).join(' ');
  if (qa.key === 'no_record' && role === 'QA') {
    return (
      <button
        title={`${title} Approve it to record your sign-off.`}
        onClick={onApprove}
        style={{ ...ghostButton, width: '100%', padding: '4px 8px', minHeight: 0, fontSize: 12 }}
      >
        Approve
      </button>
    );
  }
  return <span title={title} aria-label={`QA status: ${s.label}. ${title}`}><Pill label={s.label} tone={s.tone} /></span>;
}

/* Tabs a manager can move work onto (support only while ongoing support is on,
   unless the work is already there). */
function moveTargets(current, ongoingSupport) {
  return WBS_TRACK_ORDER.filter((t) => t !== 'support' || ongoingSupport || current === 'support');
}

function WbsItemRow({ item, qa, role, canManage, canEdit, profiles, bugs = [], modules = [], ongoingSupport, hours = 0, canTime = true, onSave, onDelete, onReorder, onApproveQa }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(item);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const [newModule, setNewModule] = useState(false);
  const [note, setNote] = useState(item.devComments);
  const [noteOpen, setNoteOpen] = useState(false);

  const statusOptions = wbsStatusChoices({ track: item.track, status: item.status, role, canManage });

  if (editing) {
    // task-level fields only — platform / target date / assignee are module-level
    return (
      <div style={{ padding: '12px 12px', borderTop: '1px solid var(--color-border-primary)', background: 'var(--color-background-secondary)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
          <input style={inputStyle} value={f.title} placeholder="Task title" onChange={(e) => set('title', e.target.value)} />
          <select aria-label="Priority" style={inputStyle} value={f.priority || ''} onChange={(e) => set('priority', e.target.value)}>
            <option value="">Priority…</option>
            {WBS_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <textarea style={{ ...inputStyle, marginTop: 8, resize: 'vertical', fontSize: 12 }} rows={2} value={f.description} placeholder="Description (optional)" onChange={(e) => set('description', e.target.value)} />
        {/* move the story point to another module or another WBS tab */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
          {/* the module is picked from the plan's modules, so a typo can't make a new one (audit stage 3) */}
          {newModule ? (
            <span style={{ display: 'flex', gap: 6 }}>
              <input style={{ ...inputStyle, flex: 1 }} value={f.module || ''} placeholder="New module name" aria-label="New module name" autoFocus onChange={(e) => set('module', e.target.value)} />
              <button type="button" style={ghostButton} onClick={() => { setNewModule(false); set('module', item.module || ''); }}>Pick</button>
            </span>
          ) : (
            <select aria-label="Module" style={inputStyle} value={f.module || ''} onChange={(e) => (e.target.value === '__new' ? (setNewModule(true), set('module', '')) : set('module', e.target.value))}>
              {[...new Set([item.module || '', ...modules])].map((m) => <option key={m} value={m}>{m || 'No module'}</option>)}
              <option value="__new">+ New module…</option>
            </select>
          )}
          <select aria-label="WBS tab" title="Move to another WBS tab" style={inputStyle} value={f.track} onChange={(e) => set('track', e.target.value)}>
            {moveTargets(item.track, ongoingSupport).map((t) => <option key={t} value={t}>{wbsTrackLabel(t)}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <button style={ghostButton} onClick={() => { setF(item); setNewModule(false); setEditing(false); }}>Cancel</button>
          <button
            style={primaryButton(!f.title.trim())}
            disabled={!f.title.trim()}
            onClick={() => {
              const patch = { title: f.title.trim(), description: f.description, priority: f.priority || null };
              if ((f.module || '').trim() !== (item.module || '')) patch.module = (f.module || '').trim();
              if (f.track !== item.track) patch.track = f.track;
              onSave(item, patch);
              setEditing(false);
            }}
          >
            Save
          </button>
        </div>
      </div>
    );
  }

  // note editor takes over the row when open
  if (noteOpen) {
    return (
      <div style={{ padding: '8px 12px', borderTop: '1px solid var(--color-border-primary)', background: 'var(--color-background-secondary)' }}>
        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>{item.title} · developer note</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <textarea style={{ ...inputStyle, resize: 'vertical', fontSize: 12 }} rows={2} value={note} placeholder="Developer comment (internal)…" onChange={(e) => setNote(e.target.value)} />
          <button style={ghostButton} onClick={() => { onSave(item, { dev_comments: note }); setNoteOpen(false); }}>Save</button>
          <button style={ghostButton} onClick={() => { setNote(item.devComments); setNoteOpen(false); }}>Cancel</button>
        </div>
      </div>
    );
  }

  const nameOf = (id) => (id ? profiles.find((p) => p.id === id)?.name || 'Someone' : null);
  const fe = nameOf(item.assignedTo);
  const be = nameOf(item.backendAssignedTo);
  // one name when one person does both; "A / B" when frontend and backend differ
  const owner = fe && be && fe !== be ? `${fe} / ${be}` : fe || (be ? `${be} (backend)` : null);
  const ownerTitle = fe || be ? `Frontend: ${fe || 'nobody'} · Backend: ${be || 'nobody'}` : 'Not assigned';
  const menu = [
    canEdit && { label: item.devComments ? 'Edit note' : 'Add note', onSelect: () => { setNote(item.devComments); setNoteOpen(true); } },
    canManage && { label: 'Edit task', onSelect: () => { setF(item); setEditing(true); } },
    canManage && { label: 'Move up', onSelect: () => onReorder(item, -1) },
    canManage && { label: 'Move down', onSelect: () => onReorder(item, 1) },
    canManage && { label: 'Delete task', onSelect: () => onDelete(item), danger: true },
  ].filter(Boolean);
  // one line per task, the same columns as the header above it (see .wbs-grid)
  return (
    <div className="wbs-grid wbs-row" role="row">
      <div role="cell" className="wbs-c-title">
        <span style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
          {item.type === 'milestone' ? <>{item.title} <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }} title="Milestone">◆</span></> : (
            <Link href={`/task/${item.id}`} className="task-link" title="Open the task: its time, builds, bugs and history">{item.title}</Link>
          )}
        </span>
        {item.devComments && <span title={item.devComments} aria-label="Has a developer note" style={{ marginLeft: 6, fontSize: 12, color: 'var(--color-text-tertiary)' }}>✎</span>}
        {bugs.length > 0 && (
          <span title={bugs.map((b) => `${b.title} (${(BUG_STATUSES[b.status] || {}).label || b.status})`).join('\n')} style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, color: 'var(--danger)', background: tint('var(--c-red)', 10), borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>
            {bugs.length} bug{bugs.length === 1 ? '' : 's'}
          </span>
        )}
        {bugs.length > 0 && (
          <div style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
            {bugs.map((b) => (
              <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, minWidth: 0 }}>
                <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: (SEVERITIES[b.severity] || {}).color || 'var(--danger)', flexShrink: 0 }} />
                <span style={{ color: 'var(--color-text-secondary)', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.title}</span>
                <span style={{ color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap' }}>· {b.severity ? `${b.severity} · ` : ''}{(BUG_STATUSES[b.status] || {}).label || b.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div role="cell" className="wbs-c-status">
        {/* no other status to choose: show it as text, not a dropdown that does nothing (audit stage 4) */}
        {statusOptions.filter((st) => st !== item.status).length === 0 ? (
          <WbsBadge status={item.status} />
        ) : (
          <select
            aria-label={`Status of ${item.title}`}
            value={item.status}
            onChange={(e) => onSave(item, { status: e.target.value })}
            className="wbs-status-select"
            style={{ ...inputStyle, width: '100%', padding: '3px 8px', fontSize: 12, minHeight: 30 }}
          >
            {statusOptions.map((s) => <option key={s} value={s}>{WBS_STATUSES[s].label}</option>)}
          </select>
        )}
      </div>
      <div role="cell" className="wbs-c-qa"><WbsQaCell qa={qa} role={role} profiles={profiles} onApprove={() => onApproveQa([item.id])} /></div>
      <div role="cell" className="wbs-c-owner" title={ownerTitle} style={{ fontSize: 12, color: owner ? 'var(--color-text-secondary)' : 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{owner || '—'}</div>
      <div role="cell" className="wbs-c-prio"><PriorityTag value={item.priority} /></div>
      <div role="cell" className="wbs-c-time" style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
        {hours > 0 && <span className="tnum" title={`${formatDuration(hours)} logged on this task`} style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{formatDuration(hours)}</span>}
        {item.type !== 'milestone' && item.status !== 'completed' && canTime && (
          <StartWorkButton compact projectId={item.projectId} work={{ type: 'wbs', itemId: item.id, title: item.title || 'Task' }} />
        )}
      </div>
      <div role="cell" className="wbs-c-menu">{menu.length > 0 && <ActionMenu label={`Actions for ${item.title}`} size={28} items={menu} />}</div>
    </div>
  );
}

// format an ISO date ('YYYY-MM-DD') for display without a TZ off-by-one
function fmtDate(d) {
  if (!d) return '—';
  const dt = new Date(`${d}T00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

/* Platform section header — shows the platform's milestone dates (Completion /
   Deployment). These are platform-level, independent of modules and tasks. */
function PlatformHeader({ platform, track, items, target, canManage, open, onToggle, onSaveTarget, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [comp, setComp] = useState(target?.completionDate || '');
  const [dep, setDep] = useState(target?.deploymentDate || '');
  useEffect(() => {
    if (!editing) {
      setComp(target?.completionDate || '');
      setDep(target?.deploymentDate || '');
    }
  }, [target, editing]);

  const label = platform || (track === 'scope' ? 'Ungrouped' : wbsTrackLabel(track));
  const done = pctDone(items);
  const showDates = track === 'scope'; // milestone dates belong to the original scope
  const dateInput = { ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: 12 };
  const meta = { fontSize: 12, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' };

  const linkBtn = { background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', padding: '4px 2px', whiteSpace: 'nowrap' };
  return (
    <div className="wbs-platform-band">
      <button className="wbs-toggle" onClick={onToggle} aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}>
        <span aria-hidden="true" style={{ display: 'inline-block', width: 12, color: 'var(--color-text-tertiary)' }}>{open ? '▾' : '▸'}</span>
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700 }}>{label}</span>
      </button>
      <span className="tnum" style={meta}>{items.length} task{items.length === 1 ? '' : 's'} · <b style={{ color: done === 100 ? 'var(--success)' : 'var(--color-text-primary)' }}>{done}% done</b></span>
      <span style={{ flex: 1 }} />
      {editing ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ ...meta, display: 'flex', alignItems: 'center', gap: 4 }}>Completion
            <input type="date" style={dateInput} value={comp} onChange={(e) => setComp(e.target.value)} />
          </label>
          <label style={{ ...meta, display: 'flex', alignItems: 'center', gap: 4 }}>Deployment
            <input type="date" style={dateInput} value={dep} onChange={(e) => setDep(e.target.value)} />
          </label>
          <button style={ghostButton} onClick={() => setEditing(false)}>Cancel</button>
          <button style={primaryButton(false)} onClick={async () => { await onSaveTarget(platform, { completionDate: comp, deploymentDate: dep }); setEditing(false); }}>Save</button>
        </div>
      ) : (
        <>
          {showDates && (
            <span style={meta}>
              Completion <b style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{fmtDate(target?.completionDate)}</b>
              {' · '}Deployment <b style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{fmtDate(target?.deploymentDate)}</b>
            </span>
          )}
          {showDates && canManage && <button onClick={() => setEditing(true)} style={{ ...linkBtn, color: 'var(--brand)' }}>Edit dates</button>}
          {canManage && onDelete && (
            <ActionMenu label={`More for ${label}`} size={28} items={[{ label: `Delete the ${label} WBS`, onSelect: onDelete, danger: true }]} />
          )}
        </>
      )}
    </div>
  );
}

/* the column titles, shared by every task row (.wbs-grid) */
function WbsColumns() {
  return (
    <div className="wbs-grid wbs-head" role="row">
      <span role="columnheader">Task</span>
      <span role="columnheader" className="wbs-c-status">Status</span>
      <span role="columnheader" className="wbs-c-qa">QA</span>
      <span role="columnheader" className="wbs-c-owner">Owner</span>
      <span role="columnheader" className="wbs-c-prio">Priority</span>
      <span role="columnheader" className="wbs-c-time" style={{ textAlign: 'right' }}>Time</span>
      <span role="columnheader" className="wbs-c-menu"><span className="sr-only">Actions</span></span>
    </div>
  );
}

/* One module = one (platform, module) group. Holds the shared metadata (target
   date, assignee) once in its header; tasks below only carry title/status/priority.
   A fast inline adder appends tasks that inherit the module's metadata. */
function ModuleCard({ group, state, bulk = [], timerTasks = [], canTime = null, qaByItem, role, canManage, canEdit, canCompleteAll, profiles, bugsByItem, hoursByItem = {}, modules = [], ongoingSupport, collapsed, onToggle, onAddTask, onSaveItem, onDeleteItem, onReorderItem, onSaveMeta, onDeleteModule, onCompleteAll, onApproveQa }) {
  const { platform, module, items } = group;
  // SQA's button approves what's only waiting on sign-off, not everything
  const sqaSignsOff = role === 'QA';
  const allDone = sqaSignsOff
    ? !items.some((i) => qaByItem[i.id]?.canBulkApprove)
    : items.length > 0 && items.every((i) => i.status === 'completed');
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [metaOpen, setMetaOpen] = useState(false);

  const platformLabel = platform || 'Ungrouped';
  const moduleLabel = module || 'General';
  const done = pctDone(items);
  const est = state?.date.iso || '';
  const slotIds = (k) => [...new Set(items.map((i) => i[k]).filter(Boolean))];
  const assigneeIds = slotIds('assignedTo');
  const backendIds = slotIds('backendAssignedTo');
  const slotLabel = (ids) => (ids.length === 1 ? profiles.find((p) => p.id === ids[0])?.name || 'Someone' : ids.length > 1 ? 'Mixed' : 'Unassigned');
  const assigneeLabel = slotLabel(assigneeIds);
  const backendLabel = slotLabel(backendIds);
  const slotNow = (ids) => (ids.length === 1 ? ids[0] : ids.length > 1 ? '__mixed' : '');

  const track = items[0]?.track || 'scope';
  const ownerNow = slotNow(assigneeIds);
  const backendNow = slotNow(backendIds);
  const [meta, setMeta] = useState({ module: moduleLabel === 'General' ? '' : module, platform, est: est || '', assignee: ownerNow, backend: backendNow, track });
  const openMeta = () => { setMeta({ module: module || '', platform: platform || '', est: est || '', assignee: ownerNow, backend: backendNow, track }); setMetaOpen(true); };

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    await onAddTask(group, t);
    setText(''); // keep the adder focused so you can type the next one
  };

  const linkBtn = { background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', padding: '4px 2px', whiteSpace: 'nowrap' };
  const metaItem = { fontSize: 12, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap' };
  const [adderOpen, setAdderOpen] = useState(false);

  return (
    <div className="wbs-module">
      {/* module band: name, progress and the module's shared details on one line */}
      <div className="wbs-module-band">
        <button className="wbs-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${moduleLabel}`}>
          <span aria-hidden="true" style={{ display: 'inline-block', width: 12, color: 'var(--color-text-tertiary)' }}>{collapsed ? '▸' : '▾'}</span>
          <span style={{ fontSize: 13, fontWeight: 700 }}>{moduleLabel}</span>
          <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{items.length}</span>
        </button>
        <span aria-hidden="true" style={{ width: 64, height: 4, borderRadius: 999, background: 'var(--color-border-primary)', overflow: 'hidden', flex: 'none' }}>
          <span style={{ display: 'block', width: `${done}%`, height: '100%', background: done === 100 ? 'var(--success)' : 'var(--brand)' }} />
        </span>
        <span className="tnum" style={{ fontSize: 12, fontWeight: 700, color: done === 100 ? 'var(--success)' : 'var(--color-text-secondary)' }}>{done}%</span>
        {state && (state.key === 'overdue' || state.key === 'week' || state.date.unreadable
          ? <span title={state.date.text ? `Delivery date as typed: ${state.date.text}` : undefined}><Pill label={moduleStateLine(state)} tone={state.date.unreadable && state.key !== 'done' ? 'warning' : MODULE_STATES[state.key].tone} /></span>
          : <span style={metaItem} title={state.date.text ? `Delivery date as typed: ${state.date.text}` : undefined}>{moduleStateLine(state)}</span>)}
        <span style={metaItem} title="Builds the screens of this module">Frontend <b style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>{assigneeLabel}</b></span>
        {(backendIds.length > 0 || assigneeIds.length > 0) && <span style={metaItem} title="Builds the API of this module">Backend <b style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>{backendLabel}</b></span>}
        <span style={{ flex: 1 }} />
        {!collapsed && canManage && !adderOpen && <button style={{ ...linkBtn, color: 'var(--brand)' }} onClick={() => setAdderOpen(true)}>+ Add task</button>}
        {timerTasks.length > 1 && <StartWorkButton label="Start timer on module" projectId={timerTasks[0].projectId} work={multiWork(timerTasks)} />}
        {canCompleteAll && !allDone && (
          <button onClick={() => onCompleteAll(group)} style={{ ...linkBtn, color: 'var(--tone-success-fg)' }}>
            {sqaSignsOff ? '✓ Approve all' : '✓ Complete all'}
          </button>
        )}
        {canManage && <button onClick={openMeta} style={{ ...linkBtn, color: 'var(--color-text-secondary)' }}>Edit module</button>}
      </div>

      {bulk.length > 0 && (
        <div style={{ padding: '4px 14px 6px 34px', fontSize: 12, color: 'var(--color-text-tertiary)', borderBottom: '1px solid var(--color-border-tertiary)' }}>
          {bulk.slice(0, 2).map((r) => (
            <div key={r.id} title={r.reason}>
              ✓ {r.count} task{r.count === 1 ? '' : 's'} completed together by {profiles.find((p) => p.id === r.byId)?.name || 'someone'} on {new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: “{r.reason}”
            </div>
          ))}
        </div>
      )}

      {metaOpen && (
        <div style={{ padding: '10px 14px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, alignItems: 'end', borderBottom: '1px solid var(--color-border-tertiary)', background: 'var(--color-background-secondary)' }}>
          <input aria-label="Module name" style={inputStyle} value={meta.module} placeholder="Module name" onChange={(e) => setMeta((m) => ({ ...m, module: e.target.value }))} />
          <input aria-label="Platform" style={inputStyle} list="wbs-platforms" value={meta.platform} placeholder="Platform" onChange={(e) => setMeta((m) => ({ ...m, platform: e.target.value }))} />
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            Delivery date
            <input type="date" aria-label="Delivery date" style={inputStyle} value={meta.est} onChange={(e) => setMeta((m) => ({ ...m, est: e.target.value }))} />
            {state?.date.unreadable && !meta.est && <span style={{ color: 'var(--tone-warning-fg)' }}>Typed as “{state.date.unreadable}”, which can’t be read. Pick the date.</span>}
          </label>
          <select aria-label="Frontend developer" title="Frontend developer" style={inputStyle} value={meta.assignee} onChange={(e) => setMeta((m) => ({ ...m, assignee: e.target.value }))}>
            {assigneeIds.length > 1 && <option value="__mixed">Frontend: mixed (keep)</option>}
            <option value="">Frontend: nobody</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>Frontend: {p.name}</option>)}
          </select>
          <select aria-label="Backend developer" title="Backend developer" style={inputStyle} value={meta.backend} onChange={(e) => setMeta((m) => ({ ...m, backend: e.target.value }))}>
            {backendIds.length > 1 && <option value="__mixed">Backend: mixed (keep)</option>}
            <option value="">Backend: nobody</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>Backend: {p.name}</option>)}
          </select>
          <select aria-label="WBS tab" style={inputStyle} value={meta.track} onChange={(e) => setMeta((m) => ({ ...m, track: e.target.value }))}>
            {moveTargets(track, ongoingSupport).map((t) => <option key={t} value={t}>{wbsTrackLabel(t)}</option>)}
          </select>
          <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, whiteSpace: 'nowrap' }}>
            {onDeleteModule && (
              <button
                style={{ ...ghostButton, color: 'var(--tone-danger-fg)', marginRight: 'auto' }}
                title={`Delete every task in ${moduleLabel}`}
                onClick={async () => { if (await onDeleteModule(group)) setMetaOpen(false); }}
              >
                Delete module
              </button>
            )}
            <button style={ghostButton} onClick={() => setMetaOpen(false)}>Cancel</button>
            <button
              style={primaryButton(false)}
              onClick={async () => {
                await onSaveMeta(group, {
                  module: meta.module.trim(),
                  platform_type: meta.platform.trim(),
                  ...(meta.est !== est ? { estimated_completion_date: meta.est } : {}),
                  ...(meta.assignee !== ownerNow && meta.assignee !== '__mixed' ? { assigned_to: meta.assignee || null } : {}),
                  ...(meta.backend !== backendNow && meta.backend !== '__mixed' ? { backend_assigned_to: meta.backend || null } : {}),
                  ...(meta.track !== track ? { track: meta.track } : {}),
                });
                setMetaOpen(false);
              }}
            >
              Save module
            </button>
          </div>
        </div>
      )}

      {!collapsed && (
        <div role="rowgroup">
          {canManage && adderOpen && (
            <div style={{ display: 'flex', gap: 8, padding: '6px 14px 6px 34px', borderBottom: '1px solid var(--color-border-tertiary)' }}>
              <input
                autoFocus
                aria-label={`New task in ${moduleLabel}`}
                style={{ ...inputStyle, flex: 1, fontSize: 13, padding: '6px 10px' }}
                value={text}
                placeholder="Task title, then Enter (Esc to close)"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); add(); }
                  if (e.key === 'Escape') { setText(''); setAdderOpen(false); }
                }}
                disabled={adding}
              />
              <button style={primaryButton(!text.trim())} disabled={!text.trim() || adding} onClick={() => { setAdding(true); add().finally(() => setAdding(false)); }}>Add</button>
              <button style={ghostButton} onClick={() => { setText(''); setAdderOpen(false); }}>Done</button>
            </div>
          )}
          {items.length === 0 ? (
            <div style={{ padding: '10px 34px', fontSize: 13, color: 'var(--color-text-tertiary)' }}>No tasks yet.</div>
          ) : items.map((it) => (
            <WbsItemRow
              key={it.id}
              item={it}
              canTime={!canTime || canTime(it)}
              qa={qaByItem[it.id]}
              onApproveQa={onApproveQa}
              role={role}
              canManage={canManage}
              canEdit={canEdit}
              profiles={profiles}
              bugs={bugsByItem[it.id] || []}
              hours={Number(hoursByItem[it.id] || 0)}
              modules={modules}
              ongoingSupport={ongoingSupport}
              onSave={onSaveItem}
              onDelete={onDeleteItem}
              onReorder={(item, dir) => onReorderItem(item, dir, items)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* releases / bugs: given by Project Hub (that project's) or, in legacy mode, the
   loaded lists. When they're not given, the selected project's are loaded here. */
const NO_ROWS = [];
/* sub / onSub: inside a project, Bulk add and Import are pages of the plan
   (/projecthub/<id>/plan/bulk, /plan/import); without them they are popups */
/* standalone: the /wbs page (its own header); inside a project the project page has one */
export function WbsPage({ user, projects, profiles = [], showToast, releases: releasesProp, bugs: bugsProp, onProjectsChanged, sub = null, onSub = null, standalone = false }) {
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const own = !releasesProp || !bugsProp;
  const relQ = useQuery({ queryKey: ['releases', 'project', projectId], queryFn: () => api.fetchProjectReleases(projectId), enabled: own && !!projectId });
  // hours logged per task (time_log_item_hours) — refreshed when a timer stops
  const hoursQ = useQuery({ queryKey: ['itemHours', projectId], queryFn: () => api.fetchItemHours(projectId), enabled: !!projectId, staleTime: 60000 });
  // modules completed together, with who and why (audit stage 3)
  const bulkQ = useQuery({ queryKey: ['wbsBulk', projectId], queryFn: () => api.fetchBulkCompletions(projectId), enabled: !!projectId, staleTime: 60000 });
  const bugQ = useQuery({ queryKey: ['bugs', 'project', projectId], queryFn: () => api.fetchProjectBugs(projectId), enabled: own && !!projectId });
  const releases = (own ? relQ.data : releasesProp) || NO_ROWS;
  const bugs = (own ? bugQ.data : bugsProp) || NO_ROWS;
  const [items, setItems] = useState([]);
  const [bugsByItem, setBugsByItem] = useState({});
  const [qaLinks, setQaLinks] = useState(null); // taskId → releases; null = couldn't load
  const [qaF, setQaF] = useState('all');
  const [platformTargets, setPlatformTargets] = useState({}); // platformType -> {completionDate, deploymentDate}
  const [loading, setLoading] = useState(false);
  const [statusF, setStatusF] = useState('all');
  const [deliveryF, setDeliveryF] = useState('all'); // module delivery state
  const [track, setTrack] = useState('scope');
  const [q, setQ] = useState('');
  const [importData, setImportDataState] = useState(null); // {headers, rows}
  const [localBulk, setLocalBulk] = useState(false);
  const routed = !!onSub;
  const bulkOpen = routed ? sub === 'bulk' : localBulk;
  const setBulkOpen = (v) => (routed ? onSub(v ? 'bulk' : null) : setLocalBulk(v));
  // the parsed file lives here; its page is /plan/import
  const setImportData = (d) => {
    setImportDataState(d);
    if (routed) onSub(d ? 'import' : null);
  };
  const importOpen = !!importData && (!routed || sub === 'import');
  // a refreshed /plan/import has no file any more: back to the plan
  useEffect(() => {
    if (routed && sub === 'import' && !importData) onSub(null);
  }, [routed, sub, importData]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shareOpen, setShareOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [completeGroup, setCompleteGroup] = useState(null); // "Complete all" side panel (audit stage 3)
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: '', platformType: '', module: '', est: '', priority: '' });
  const [collapsed, setCollapsed] = useState(() => new Set()); // accordion state (keys collapsed)
  const fileRef = useRef(null);

  const isCol = (key) => collapsed.has(key);
  const toggleCol = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  useEffect(() => {
    if (!projectId && projects[0]?.id) setProjectId(projects[0].id);
  }, [projects, projectId]);

  const project = projects.find((p) => p.id === projectId) || null;
  const canManage = managesProject(user, project);
  // a Team Lead added to another team's project works on it like a developer
  const canEdit = user.role === 'Developer' || user.role === 'Team Lead' || canManage;
  // ▶ timer only on your own work (same rule as the timer picker and the database):
  // a developer's tasks, or unassigned ones on a platform they build for
  const myPlatforms = useMemo(() => {
    const n = partKey; // a "Web Application" build counts for the WBS's "Web App" tasks
    return new Set([
      ...releases.filter((r) => r.submittedById === user.id && n(r.wbsPlatformType)).map((r) => n(r.wbsPlatformType)),
      ...items.filter((i) => i.assignedTo === user.id && n(i.platformType)).map((i) => n(i.platformType)),
    ]);
  }, [releases, items, user.id]);
  const canTimeTask = (i) => {
    if (canManage || user.role !== 'Developer' || i.assignedTo === user.id || i.backendAssignedTo === user.id) return true;
    if (i.assignedTo) return false;
    const pt = partKey(i.platformType);
    return !pt || !myPlatforms.size || myPlatforms.has(pt);
  };
  // Mark-all-complete follows the same sign-off rule as a single item's status
  const canCompleteAll = user.role === 'QA' || canManage;
  // who can own tasks: developers and team leads on the project's team or added to it
  const membersQ = useQuery({ queryKey: ['projectMemberIds', projectId], queryFn: () => api.fetchProjectMemberIds(projectId), enabled: canManage && !!projectId, staleTime: 60000 });
  const assignPeople = useMemo(() => {
    const added = new Set(membersQ.data || []);
    return profiles
      .filter((p) => !p.leftAt && (p.role === 'Developer' || p.role === 'Team Lead') && ((project?.teamId && p.teamId === project.teamId) || added.has(p.id)))
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'Developer' ? -1 : 1));
  }, [profiles, membersQ.data, project?.teamId]);
  const supportOff = track === 'support' && !project?.ongoingSupport;
  const canAdd = canManage && !supportOff;

  // whole-project completion: every track + this project's live bugs
  const completion = useMemo(() => {
    const releaseById = {};
    releases.forEach((r) => { if (r.projectId === projectId) releaseById[r.id] = r; });
    const projectBugs = bugs.filter((b) => releaseById[b.releaseId]);
    return computeWorkCompletion(items, liveBugs(projectBugs, releaseById));
  }, [items, bugs, releases, projectId]);
  const trackItems = items.filter((i) => i.track === track);
  const qaByItem = useMemo(() => {
    const out = {};
    if (qaLinks) items.forEach((i) => { out[i.id] = wbsQaStatus(i, qaLinks[i.id], bugsByItem[i.id]); });
    return out;
  }, [items, qaLinks, bugsByItem]);

  // silent data pull — no `spinner` flag flip, so callers can refresh without
  // blanking the whole board to "Loading…". Only the initial/project-switch load
  // shows the spinner.
  const refresh = useCallback(async ({ spinner = false } = {}) => {
    if (!projectId) return;
    if (spinner) setLoading(true);
    try {
      const list = await api.fetchWbsItems(projectId);
      setItems(list);
      try {
        const linked = await api.fetchBugsByTaskIds(list.map((i) => i.id));
        const m = {};
        linked.forEach((b) => (m[b.wbsTaskId] = m[b.wbsTaskId] || []).push(b));
        setBugsByItem(m);
      } catch {
        setBugsByItem({});
      }
      try {
        setQaLinks(await api.fetchWbsQaLinks(projectId));
      } catch {
        setQaLinks(null);
      }
      try {
        const targets = await api.fetchWbsPlatformTargets(projectId);
        const tm = {};
        targets.forEach((t) => { tm[t.platformType] = t; });
        setPlatformTargets(tm);
      } catch {
        setPlatformTargets({});
      }
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      if (spinner) setLoading(false);
    }
  }, [projectId, showToast]);

  // initial load / project switch shows the spinner; later refreshes are silent
  useEffect(() => { refresh({ spinner: true }); }, [refresh]);
  // a timer started on a task can move it to In progress
  useEffect(() => {
    const on = () => refresh();
    window.addEventListener(TIMER_EVENT, on);
    return () => window.removeEventListener(TIMER_EVENT, on);
  }, [refresh]);

  const run = async (fn, msg) => {
    try {
      await fn();
      if (msg) showToast(msg);
      await refresh();
    } catch (e) {
      showToast(e.message, 'error');
    }
  };

  // patch keys are DB columns; map the ones we render back to camelCase for the
  // optimistic local update
  const OPTIMISTIC_KEYS = { status: 'status', title: 'title', description: 'description', priority: 'priority', dev_comments: 'devComments', module: 'module', track: 'track' };
  // Moving Completed work onto an SQA-tested tab would claim SQA's sign-off, so
  // (unless SQA moves it) it lands In QA for SQA to approve — same rule as import.
  const holdsForSqa = (item, toTrack) =>
    toTrack && toTrack !== item.track && isSqaTrack(toTrack) && item.status === 'completed' && user.role !== 'QA' && !canManage;
  // single-item field edits (status / note / title / priority) update local state
  // immediately and persist in the background — no refetch, no page flash
  const save = async (item, patch) => {
    if (holdsForSqa(item, patch.track)) patch = { ...patch, status: 'in_qa' };
    const local = {};
    for (const [k, v] of Object.entries(patch)) if (k in OPTIMISTIC_KEYS) local[OPTIMISTIC_KEYS[k]] = v;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, ...local } : i)));
    try {
      await api.updateWbsItem(item.id, patch);
      if (patch.status || patch.track) refresh(); // the database may have stamped SQA's sign-off
      if (patch.track) showToast(`Moved to ${wbsTrackLabel(patch.track)}${patch.status === 'in_qa' ? ' · In QA until SQA approves it' : ''}`);
    } catch (e) {
      showToast(e.message, 'error');
      refresh(); // resync from server on failure
    }
  };
  const del = async (item) => {
    if (await confirmAction(`Delete "${item.title}"? Release history keeps its name.`)) run(() => api.deleteWbsItem(item.id), 'Item deleted');
  };
  // reorder: swap with the neighbour shown in the same module card (the flat
  // track order interleaves modules, so its neighbour is often in another card
  // and ▲/▼ appeared to do nothing)
  const reorder = (item, dir, siblings) => {
    const k = siblings.findIndex((x) => x.id === item.id);
    const other = siblings[k + dir];
    if (!other) return;
    const ids = items.filter((x) => x.track === item.track).sort((a, b) => a.position - b.position).map((x) => x.id);
    const a = ids.indexOf(item.id);
    const b = ids.indexOf(other.id);
    [ids[a], ids[b]] = [ids[b], ids[a]];
    run(() => api.reorderWbsItems(ids));
  };
  // a typed part snaps to the part it was meant to be ("Admin pannel" → "Admin Panel");
  // the database applies the same rule, this just shows it straight away
  const projectParts = items.map((i) => i.platformType);
  const fixPart = (name, fixes) => {
    const raw = String(name || '').trim();
    const out = snapPart(raw, projectParts);
    if (raw && out !== raw && fixes) fixes.add(`“${raw}” → “${out}”`);
    return out;
  };
  const fixNote = (fixes) => (fixes.size ? ` · part names fixed: ${[...fixes].join(', ')}` : '');
  const addItem = () => {
    // a new module needs its name and delivery date (audit stage 3)
    if (!form.title.trim() || !form.module.trim() || !form.est) return;
    const fixes = new Set();
    const platformType = fixPart(form.platformType, fixes);
    run(
      () => api.createWbsItem(projectId, {
        title: form.title.trim(), platformType, module: form.module,
        estimatedCompletionDate: form.est, priority: form.priority || null, position: items.length, track,
      }),
      `Item added${fixNote(fixes)}`
    );
    setForm({ title: '', platformType, module: form.module, est: '', priority: '' });
  };
  // every item of a module card's module, not just the rows a filter/search left
  // visible — module edits and "mark all" must not split a module in two
  const wholeModule = (group) =>
    items.filter((i) => i.track === track && (i.platformType || '') === group.platform && (i.module || '') === group.module);
  // add a task to an existing module — inherits the module's shared metadata
  const addTaskToGroup = (group, title) => {
    const all = wholeModule(group);
    const est = latestEst(all);
    const one = (k) => { const ids = [...new Set(all.map((i) => i[k]).filter(Boolean))]; return ids.length === 1 ? ids[0] : null; };
    return run(() => api.createWbsItem(projectId, {
      title,
      platformType: group.platform,
      module: group.module,
      estimatedCompletionDate: est || '',
      assignedTo: one('assignedTo'),
      backendAssignedTo: one('backendAssignedTo'),
      position: items.length,
      track,
    }));
  };
  // Assign panel: one update per new owner
  // changes: [{ ids, column: 'assigned_to' | 'backend_assigned_to', owner }]; one request per column + owner
  const saveAssignments = async (changes, { modules, tasks }) => {
    const groups = new Map();
    changes.forEach((c) => {
      const k = `${c.column}|${c.owner || ''}`;
      if (!groups.has(k)) groups.set(k, { column: c.column, owner: c.owner || null, ids: [] });
      groups.get(k).ids.push(...c.ids);
    });
    try {
      await Promise.all([...groups.values()].map((g) => api.updateWbsItems(g.ids, { [g.column]: g.owner })));
      showToast(`${tasks} task${tasks === 1 ? '' : 's'} in ${modules} module${modules === 1 ? '' : 's'} assigned`);
    } catch (e) {
      showToast(e.message, 'error');
      throw e;
    } finally {
      refresh();
    }
  };
  // edit module-level metadata → apply to every item in the group at once
  const saveModuleMeta = (group, patch0) => {
    const fixes = new Set();
    const patch = 'platform_type' in patch0 ? { ...patch0, platform_type: fixPart(patch0.platform_type, fixes) } : patch0;
    return run(async () => {
      const all = wholeModule(group);
      // a new owner takes every task, completed ones too (status untouched)
      const { assigned_to: owner, backend_assigned_to: backendOwner, ...rest0 } = patch;
      const held = all.filter((i) => holdsForSqa(i, patch.track)).map((i) => i.id);
      const rest = all.map((i) => i.id).filter((id) => !held.includes(id));
      await api.updateWbsItems(rest, rest0);
      if (held.length) await api.updateWbsItems(held, { ...rest0, status: 'in_qa', actual_completion_date: null });
      const owners = { ...(owner !== undefined ? { assigned_to: owner } : {}), ...(backendOwner !== undefined ? { backend_assigned_to: backendOwner } : {}) };
      if (Object.keys(owners).length) await api.updateWbsItems(all.map((i) => i.id), owners);
    }, `${patch.track ? `Module moved to ${wbsTrackLabel(patch.track)}` : 'Module updated'}${fixNote(fixes)}`);
  };
  // delete a whole module (every task in it, whatever the filters show)
  const deleteModule = async (group) => {
    const all = wholeModule(group);
    if (!all.length) return false;
    const name = group.module || 'General';
    const hours = all.reduce((n, i) => n + (Number((hoursQ.data || {})[i.id]) || 0), 0);
    const inBuilds = all.filter((i) => ['in_qa', 'completed'].includes(i.status)).length;
    const lines = [
      `Delete the "${name}" module and its ${all.length} task${all.length === 1 ? '' : 's'}?`,
      inBuilds ? `${inBuilds} of them ${inBuilds === 1 ? 'is' : 'are'} in QA or completed.` : '',
      hours > 0 ? `${formatDuration(hours)} logged on them stays in Time reports, no longer linked to a task.` : '',
      'Builds and bugs keep the task names. This cannot be undone.',
    ].filter(Boolean).join(' ');
    if (!await confirmAction(lines)) return false;
    await run(() => api.deleteWbsItems(all.map((i) => i.id)), `"${name}" module deleted`);
    return true;
  };
  // mark every task in a module completed — optimistic + background bulk update
  const completeModule = async (group) => {
    const isQa = user.role === 'QA';
    // managers: a side panel with the open tasks and a required reason (recorded)
    if (!isQa) { setCompleteGroup(group); return; }
    const all = wholeModule(group);
    const eligible = isQa ? all.filter((i) => qaByItem[i.id]?.canBulkApprove) : all;
    const open = eligible.filter((i) => i.status !== 'completed').map((i) => i.id);
    const unsigned = isQa ? eligible.filter((i) => i.status === 'completed').map((i) => i.id) : [];
    const n = open.length + unsigned.length;
    if (!n) return;
    const verb = isQa ? 'Approve' : 'Mark';
    const end = isQa ? ' that are waiting for sign-off' : ' as Completed';
    if (!await confirmAction(`${verb} ${n} task${n === 1 ? '' : 's'} in "${group.module || 'General'}"${end}?`)) return;
    const idSet = new Set(open);
    setItems((prev) => prev.map((i) => (idSet.has(i.id) ? { ...i, status: 'completed' } : i)));
    try {
      await api.setWbsItemStatus(open, 'completed');
      await api.approveWbsItemsQa(unsigned);
      refresh();
    } catch (e) {
      showToast(e.message, 'error');
      refresh();
    }
  };
  const completeWithReason = async (reason) => {
    const open = wholeModule(completeGroup).filter((i) => i.status !== 'completed');
    const n = await api.completeModuleTasks(projectId, open.map((i) => i.id), reason);
    showToast(`${n} task${n === 1 ? '' : 's'} completed · recorded with your reason`);
    refresh();
    bulkQ.refetch();
  };
  const approveQa = (ids) => run(() => api.approveWbsItemsQa(ids), 'QA approval recorded');
  // platform-level milestone dates — optimistic local update + background upsert
  const saveTarget = async (platform, patch) => {
    setPlatformTargets((prev) => ({ ...prev, [platform]: { ...(prev[platform] || {}), ...patch } }));
    try {
      const saved = await api.upsertWbsPlatformTarget(projectId, platform, patch);
      setPlatformTargets((prev) => ({ ...prev, [platform]: saved }));
    } catch (e) {
      showToast(e.message, 'error');
      refresh();
    }
  };
  const deleteWholeWbs = async () => {
    if (await confirmAction('Delete the ENTIRE WBS for this project, across every tab (scope, improvements, upsell, design, marketing and support)? Release history is preserved. This cannot be undone.'))
      run(() => api.deleteWbs(projectId), 'WBS deleted');
  };
  // delete just ONE platform group (e.g. only "Admin Panel"), not the whole WBS
  const deletePlatform = async (platform, count) => {
    const label = platform || (track === 'scope' ? 'Ungrouped' : wbsTrackLabel(track));
    if (await confirmAction(`Delete the entire "${label}" WBS (${count} item${count === 1 ? '' : 's'})? Release history is preserved. This cannot be undone.`))
      run(() => api.deleteWbsPlatform(projectId, platform, track), `${label} WBS deleted`);
  };

  async function onFile(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseWbsFile(file); // { headers, rows }
      if (!parsed.rows?.length) throw new Error('No rows detected in the spreadsheet.');
      setImportData(parsed);
    } catch (err) {
      showToast(err.message || 'Could not read the file', 'error');
    }
  }
  // Rows land on the open tab. A sheet can't claim SQA's sign-off: items it marks
  // Completed on an SQA-tracked tab arrive In QA, ready for SQA to approve.
  const importRows = async (rows, verb, toTrack = track) => {
    const holdForSqa = isSqaTrack(toTrack) && user.role !== 'QA' && !canManage;
    let held = 0;
    const fixes = new Set();
    const prepared = rows.map((r0) => {
      const r = { ...r0, platform_type: fixPart(r0.platform_type, fixes) };
      if (holdForSqa && normalizeWbsStatus(r.status) === 'completed') {
        held += 1;
        return { ...r, track: toTrack, status: 'in_qa' };
      }
      return { ...r, track: toTrack };
    });
    const res = await api.importWbs(projectId, prepared);
    showToast(`${verb} ${res.added} item${res.added === 1 ? '' : 's'}${toTrack !== track ? ` to ${wbsTrackLabel(toTrack)}` : ''}${held ? ` · ${held} marked Completed are In QA until SQA approves them` : ''}${fixNote(fixes)}`);
  };
  const confirmImport = async (mapped) => {
    setImportData(null);
    await run(() => importRows(mapped, 'Imported'));
  };
  // bulk add reuses the additive importer (fresh import_keys → all inserted, appended)
  const confirmBulk = async (parsed, toTrack = track) => {
    setBulkOpen(false);
    let ok = false;
    await run(async () => { await importRows(parsed, 'Added', toTrack); ok = true; });
    // show the tab the items went to
    if (ok && toTrack !== track) { setTrack(toTrack); setAdding(false); setStatusF('all'); setQaF('all'); }
  };
  const setOngoingSupport = (on) =>
    run(async () => {
      await api.updateProject(projectId, { ongoing_support: on });
      onProjectsChanged?.();
    }, on ? 'Ongoing support turned on' : 'Ongoing support turned off');

  // filter + group into a flat list of module cards (one per platform+module),
  // preserving the REAL platform/module values so new tasks inherit them.
  const filtered = trackItems.filter(
    (i) => (statusF === 'all' || i.status === statusF) && (qaF === 'all' || qaByItem[i.id]?.key === qaF) && (!q.trim() || i.title.toLowerCase().includes(q.trim().toLowerCase()))
  );
  const groupMap = new Map();
  const groupList = [];
  filtered.forEach((i) => {
    const platform = i.platformType || '';
    const module = i.module || '';
    const key = `${platform}\u0000${module}`;
    if (!groupMap.has(key)) {
      const g = { key, platform, module, items: [] };
      groupMap.set(key, g);
      groupList.push(g);
    }
    groupMap.get(key).items.push(i);
  });
  // each module's delivery state, from all its tasks (not just the filtered rows)
  const stateOf = new Map();
  trackItems.forEach((i) => {
    const key = `${i.platformType || ''}\u0000${i.module || ''}`;
    if (!stateOf.has(key)) stateOf.set(key, []);
    stateOf.get(key).push(i);
  });
  stateOf.forEach((list, key) => stateOf.set(key, moduleState(list)));
  const allStates = [...stateOf.values()];
  const unreadable = [...stateOf.entries()].filter(([, st]) => st.date.unreadable && st.key !== 'done');
  const deliveryCount = (k) => (k === 'unreadable' ? unreadable.length : allStates.filter((st) => st.key === k).length);
  const shownGroups = deliveryF === 'all' ? groupList
    : groupList.filter((g) => (deliveryF === 'unreadable' ? stateOf.get(g.key)?.date.unreadable && stateOf.get(g.key)?.key !== 'done' : stateOf.get(g.key)?.key === deliveryF));
  // group the module cards by platform, preserving first-seen order
  const platformOrder = [];
  const platformMap = new Map();
  shownGroups.forEach((g) => {
    if (!platformMap.has(g.platform)) { platformMap.set(g.platform, []); platformOrder.push(g.platform); }
    platformMap.get(g.platform).push(g);
  });

  const byStatus = (s) => trackItems.filter((i) => i.status === s).length;
  const trackModules = [...new Set(trackItems.map((i) => i.module).filter(Boolean))];
  const trackPlatforms = [...new Set(items.map((i) => i.platformType).filter(Boolean))];
  const fSel = filterSelect;

  // collapse-all operates on the platform sections
  const allGroupKeys = platformOrder.map((p) => `plat:${p}`);
  const allCollapsed = allGroupKeys.length > 0 && allGroupKeys.every((k) => collapsed.has(k));

  // as pages of the project's plan
  if (routed && importOpen) {
    return <WbsImportModal variant="page" headers={importData.headers} rows={importData.rows} trackLabel={wbsTrackLabel(track)} onCancel={() => setImportData(null)} onConfirm={confirmImport} />;
  }
  if (routed && bulkOpen) {
    return <WbsBulkModal variant="page" track={track} ongoingSupport={!!project?.ongoingSupport} onCancel={() => setBulkOpen(false)} onConfirm={confirmBulk} />;
  }

  const headActions = canManage && (
          <>
            {canAdd && (
              <>
                {/* one primary action (add a module); the bulk tools, sharing and
                    the destructive delete sit in the ⋯ menu */}
                <button style={adding ? ghostButton : primaryButton(false)} onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : '+ New module'}</button>
                <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={onFile} />
              </>
            )}
            {trackItems.length > 0 && <button style={ghostButton} onClick={() => setAssignOpen(true)}>Assign developers</button>}
            <ActionMenu
              label="More WBS actions"
              size={36}
              items={[
                canAdd && { label: 'Bulk add tasks', onSelect: () => setBulkOpen(true), hint: 'Paste many tasks at once' },
                canAdd && { label: 'Import a spreadsheet', onSelect: () => fileRef.current?.click(), hint: '.xlsx, .xls or .csv' },
                project && { label: 'Share with client', onSelect: () => setShareOpen(true), hint: 'A read-only public link' },
                items.length > 0 && { label: 'Delete WBS', onSelect: deleteWholeWbs, danger: true },
              ]}
            />
          </>
        );

  return (
    <>
      {canManage && (
        <AssignPanel
          key={`${projectId}-${track}`}
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          items={items}
          track={track}
          trackLabel={wbsTrackLabel(track)}
          people={assignPeople}
          profiles={profiles}
          onSave={saveAssignments}
        />
      )}
      {canManage && (
        <CompletePanel
          open={!!completeGroup}
          group={completeGroup}
          tasks={completeGroup ? wholeModule(completeGroup).filter((i) => i.status !== 'completed') : []}
          nameOf={(id) => (id ? profiles.find((p) => p.id === id)?.name || '' : '')}
          onClose={() => setCompleteGroup(null)}
          onConfirm={completeWithReason}
        />
      )}
      <datalist id="wbs-platforms">{[...new Set([...trackPlatforms, ...WBS_PLATFORM_TYPES])].map((p) => <option key={p} value={p} />)}</datalist>
      {own && (relQ.isError || bugQ.isError) && (
        <div role="alert" style={{ ...card, padding: '12px 16px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: 13 }}>
          <span style={{ flex: 1, minWidth: 200 }}>Couldn’t load this project’s {relQ.isError ? 'builds' : 'bugs'}, so completion below leaves bugs out.</span>
          <button style={ghostButton} onClick={() => { relQ.refetch(); bugQ.refetch(); }}>Retry</button>
        </div>
      )}

      {standalone && (
        <PageHead
          title="WBS"
          context={project ? (
            <>
              {project.name}
              {completion.total > 0 && <> · <strong className="tnum">{completion.pct}%</strong> done · {completion.open} open</>}
            </>
          ) : 'No project with a WBS yet'}
          actions={headActions}
        />
      )}
      <PageToolbar
        actions={!standalone && headActions}
      >
        <select style={fSel} aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name} {p.wbsEnabled ? '• WBS' : ''}</option>
          ))}
        </select>
        {qaLinks && (
          <select style={fSel} value={qaF} aria-label="QA status" onChange={(e) => setQaF(e.target.value)}>
            <option value="all">All QA statuses</option>
            {WBS_QA_STATUS_ORDER.map((s) => <option key={s} value={s}>{WBS_QA_STATUSES[s].label}</option>)}
          </select>
        )}
        <input type="search" className="filter-search" style={filterInput} value={q} aria-label="Search WBS items" placeholder="Search items…" onChange={(e) => setQ(e.target.value)} />
        {allGroupKeys.length > 1 && (
          <button style={ghostButton} onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(allGroupKeys))}>
            {allCollapsed ? 'Expand all' : 'Collapse all'}
          </button>
        )}
      </PageToolbar>

      {completion.total > 0 && <WbsSummary completion={completion} ongoingSupport={!!project?.ongoingSupport} />}

      <SubTabs
        tabs={WBS_TRACK_ORDER.map((t) => {
          const n = items.filter((i) => i.track === t && i.type !== 'milestone').length;
          return [t, n ? `${wbsTrackLabel(t)} (${n})` : wbsTrackLabel(t)];
        })}
        active={track}
        onChange={(t) => { setTrack(t); setAdding(false); setStatusF('all'); setQaF('all'); setDeliveryF('all'); }}
      />
      {(WBS_TRACKS[track].hint || track === 'support') && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
          <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            {WBS_TRACKS[track].hint}
            {isSqaTrack(track) && track !== 'scope' ? ' Completed by SQA approval, or by the project’s managers.' : ''}
          </span>
          {track === 'support' && canManage && project?.ongoingSupport && (
            <button style={ghostButton} onClick={() => setOngoingSupport(false)}>Turn off ongoing support</button>
          )}
        </div>
      )}

      {adding && canAdd && (
        <div style={{ ...card, padding: 12, marginBottom: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, alignItems: 'end' }}>
          <input style={inputStyle} value={form.module} placeholder="Module name *" onChange={(e) => setForm((f) => ({ ...f, module: e.target.value }))} />
          <input style={inputStyle} list="wbs-platforms" value={form.platformType} placeholder="Platform" onChange={(e) => setForm((f) => ({ ...f, platformType: e.target.value }))} />
          <input type="date" aria-label="Delivery date" title="Delivery date" style={inputStyle} value={form.est} onChange={(e) => setForm((f) => ({ ...f, est: e.target.value }))} />
          <input style={inputStyle} value={form.title} placeholder="First task title *" onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addItem()} />
          <button style={primaryButton(!form.title.trim() || !form.module.trim() || !form.est)} disabled={!form.title.trim() || !form.module.trim() || !form.est} onClick={addItem}>Create module</button>
          <div style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            Adding to <strong style={{ color: 'var(--color-text-secondary)' }}>{wbsTrackLabel(track)}</strong>.
            {!form.est && <strong style={{ color: 'var(--tone-warning-fg)' }}> A new module needs its delivery date.</strong>}
            {form.module.trim() && trackItems.some((i) => (i.module || '').trim().toLowerCase() === form.module.trim().toLowerCase()) && <strong style={{ color: 'var(--tone-warning-fg)' }}> A module with this name already exists; add the task there instead.</strong>}
            {isSqaTrack(track) && !form.platformType.trim() && ' Set a platform so developers can link this work when they submit that platform’s build' + (track === 'scope' ? '.' : ' (without one it is offered on every build).')}
          </div>
        </div>
      )}

      {trackItems.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <CountChips
            label="Filter by status"
            value={statusF}
            onChange={setStatusF}
            options={[{ key: 'all', label: 'All', count: trackItems.length }, ...WBS_STATUS_ORDER.map((k) => ({ key: k, label: WBS_STATUSES[k].label, count: byStatus(k), color: WBS_STATUSES[k].color }))]}
          />
          <div style={{ marginTop: 8 }}>
            <CountChips
              label="Filter modules by delivery"
              value={deliveryF}
              onChange={setDeliveryF}
              options={[
                { key: 'all', label: 'All modules', count: allStates.length },
                ...MODULE_STATE_ORDER.map((k) => ({ key: k, label: MODULE_STATES[k].label, count: deliveryCount(k), color: `var(--tone-${MODULE_STATES[k].tone}-fg)` })),
                { key: 'unreadable', label: 'Date not readable', count: deliveryCount('unreadable'), color: 'var(--tone-warning-fg)' },
              ]}
            />
          </div>
          {unreadable.length > 0 && deliveryF !== 'unreadable' && (
            <div role="status" style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--tone-warning-bg)', color: 'var(--tone-warning-fg)', fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>
                {unreadable.length === 1 ? '1 module has a delivery date' : `${unreadable.length} modules have delivery dates`} that can’t be read, so {unreadable.length === 1 ? 'it doesn’t' : 'they don’t'} count as deliveries. Fix with Edit module.
              </span>
              <button type="button" className="chip" onClick={() => setDeliveryF('unreadable')}>Show them</button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonList rows={2} height={40} />
      ) : supportOff && trackItems.length === 0 ? (
        <Empty>
          <div>Ongoing support is off for this project.</div>
          {canManage && (
            <button style={{ ...primaryButton(false), marginTop: 12 }} onClick={() => setOngoingSupport(true)}>Turn on ongoing support</button>
          )}
        </Empty>
      ) : trackItems.length === 0 ? (
        <Empty>
          <div>{canAdd ? `Nothing under ${wbsTrackLabel(track)} yet — add a module, or use Bulk add or Import in the ⋯ menu.` : `Nothing under ${wbsTrackLabel(track)} yet.`}</div>
          {canAdd && !adding && (
            <button style={{ ...primaryButton(false), marginTop: 12 }} onClick={() => setAdding(true)}>+ New module</button>
          )}
        </Empty>
      ) : filtered.length === 0 || shownGroups.length === 0 ? (
        <Empty>No items match the filter.</Empty>
      ) : (
        // one table per platform (its dates in the band), modules as row groups
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {platformOrder.map((platform) => {
            const mods = platformMap.get(platform);
            const platItems = mods.flatMap((m) => m.items);
            const pKey = `plat:${platform}`;
            const pOpen = !isCol(pKey);
            return (
              <section key={platform} className="wbs-platform">
                <PlatformHeader
                  platform={platform}
                  track={track}
                  items={platItems}
                  target={platformTargets[platform]}
                  canManage={canManage}
                  open={pOpen}
                  onToggle={() => toggleCol(pKey)}
                  onSaveTarget={saveTarget}
                  onDelete={() => deletePlatform(platform, platItems.length)}
                />
                {pOpen && (
                  <div role="table" aria-label={`${platform || 'Ungrouped'} tasks`}>
                    <WbsColumns />
                    {mods.map((g) => (
                      <div key={g.key}>
                        <ModuleCard
                          group={g}
                          state={stateOf.get(g.key)}
                          bulk={(bulkQ.data || []).filter((r) => r.track === track && r.platformType === g.platform && r.module === g.module)}
                          timerTasks={wholeModule(g).filter((i) => i.type !== 'milestone' && i.status !== 'completed' && canTimeTask(i))}
                          canTime={canTimeTask}
                          role={user.role}
                          canManage={canManage}
                          canEdit={canEdit}
                          canCompleteAll={canCompleteAll}
                          profiles={profiles}
                          bugsByItem={bugsByItem}
                          hoursByItem={hoursQ.data || {}}
                          modules={trackModules}
                          ongoingSupport={!!project?.ongoingSupport}
                          collapsed={isCol(g.key)}
                          onToggle={() => toggleCol(g.key)}
                          onAddTask={addTaskToGroup}
                          onSaveItem={save}
                          onDeleteItem={del}
                          onReorderItem={reorder}
                          onSaveMeta={saveModuleMeta}
                          onDeleteModule={deleteModule}
                          onCompleteAll={completeModule}
                          qaByItem={qaByItem}
                          onApproveQa={approveQa}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {importOpen && !routed && (
        <WbsImportModal
          headers={importData.headers}
          rows={importData.rows}
          trackLabel={wbsTrackLabel(track)}
          onCancel={() => setImportData(null)}
          onConfirm={confirmImport}
        />
      )}

      {bulkOpen && !routed && <WbsBulkModal track={track} ongoingSupport={!!project?.ongoingSupport} onCancel={() => setBulkOpen(false)} onConfirm={confirmBulk} />}

      {shareOpen && project && <WbsShareModal project={project} onClose={() => setShareOpen(false)} showToast={showToast} />}
    </>
  );
}
