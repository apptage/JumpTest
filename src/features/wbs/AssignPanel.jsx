'use client';
/* Assign developers to modules, many at once.
   One section per part (Mobile App, Web App, Admin Panel…), each with its own
   Select all. Every module has two owners: Frontend (builds the part's
   screens) and Backend (builds its API). One person can be both.
   Every task in the module gets the owners, completed ones too; status and
   QA sign-off never change. */
import { useMemo, useState } from 'react';
import { SidePanel } from '@shared/layout-kit.jsx';
import { inputStyle, ghostButton, primaryButton } from '@/ui.jsx';

const MIXED = '__mixed';
const KEEP = '__keep';
export const SLOTS = [
  { key: 'fe', column: 'assigned_to', label: 'Frontend' },
  { key: 'be', column: 'backend_assigned_to', label: 'Backend' },
];
const keyOf = (platform, module) => `${platform}\u0000${module}`;
const ownerOf = (ids) => (ids.length === 0 ? '' : ids.length === 1 ? ids[0] : MIXED);

// one row per module of the tab, grouped by part in first-seen order
export function buildAssignSections(items, track) {
  const rows = new Map();
  items.filter((i) => i.track === track && i.type !== 'milestone').forEach((i) => {
    const platform = i.platformType || '';
    const module = i.module || '';
    const k = keyOf(platform, module);
    if (!rows.has(k)) rows.set(k, { key: k, platform, module, total: 0, open: 0, ids: [], fe: new Set(), be: new Set() });
    const r = rows.get(k);
    r.total += 1;
    r.ids.push(i.id);
    r.fe.add(i.assignedTo || '');
    r.be.add(i.backendAssignedTo || '');
    if (i.status !== 'completed') r.open += 1;
  });
  const sections = new Map();
  rows.forEach(({ fe, be, ...r }) => {
    const feOwners = [...fe];
    const beOwners = [...be];
    const row = { ...r, feOwners, beOwners, current: { fe: ownerOf(feOwners), be: ownerOf(beOwners) } };
    if (!sections.has(r.platform)) sections.set(r.platform, { platform: r.platform, rows: [] });
    sections.get(r.platform).rows.push(row);
  });
  return [...sections.values()];
}

// share modules between people as evenly as possible by number of tasks
export function shareRows(rows, personIds) {
  const load = new Map(personIds.map((id) => [id, 0]));
  const out = {};
  [...rows].sort((a, b) => b.total - a.total).forEach((r) => {
    let best = personIds[0];
    personIds.forEach((id) => { if (load.get(id) < load.get(best)) best = id; });
    out[r.key] = best;
    load.set(best, load.get(best) + r.total);
  });
  return out;
}

export function AssignPanel({ open, onClose, items, track, trackLabel, people, profiles, onSave }) {
  const sections = useMemo(() => buildAssignSections(items, track), [items, track]);
  const allRows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const [draft, setDraft] = useState({}); // key → { fe?, be? } owner id ('' = nobody)
  const [picked, setPicked] = useState(() => new Set());
  const [saving, setSaving] = useState(false);

  const byId = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const nameOf = (id) => byId.get(id)?.name || 'Someone';
  // current owners stay choosable even if they're not on the project any more
  const choices = useMemo(() => {
    const ids = new Set(people.map((p) => p.id));
    const extra = [...new Set(allRows.flatMap((r) => [...r.feOwners, ...r.beOwners]).filter((id) => id && !ids.has(id)))]
      .map((id) => byId.get(id)).filter(Boolean);
    return [...people, ...extra];
  }, [people, allRows, byId]);

  const valueOf = (r, slot) => (draft[r.key] && slot in draft[r.key] ? draft[r.key][slot] : r.current[slot]);
  const isChanged = (r, slot) => {
    const v = valueOf(r, slot);
    return v !== MIXED && v !== r.current[slot];
  };
  const setSlots = (patch) => setDraft((d) => {
    const next = { ...d };
    Object.entries(patch).forEach(([k, slots]) => { next[k] = { ...(next[k] || {}), ...slots }; });
    return next;
  });
  const pickMany = (keys, on) => setPicked((prev) => {
    const s = new Set(prev);
    keys.forEach((k) => (on ? s.add(k) : s.delete(k)));
    return s;
  });

  const changes = [];
  const changedRows = new Set();
  allRows.forEach((r) => SLOTS.forEach((s) => {
    if (!isChanged(r, s.key)) return;
    changes.push({ ids: r.ids, column: s.column, owner: valueOf(r, s.key) || null });
    changedRows.add(r);
  }));
  const changedTasks = [...changedRows].reduce((n, r) => n + r.total, 0);

  const save = async () => {
    if (!changes.length) return;
    setSaving(true);
    try {
      await onSave(changes, { modules: changedRows.size, tasks: changedTasks });
      setDraft({});
      setPicked(new Set());
      onClose();
    } catch {
      // the page shows the error; the panel keeps the draft
    } finally {
      setSaving(false);
    }
  };

  const totalOpen = allRows.reduce((n, r) => n + r.open, 0);
  return (
    <SidePanel
      open={open}
      title="Assign developers"
      subtitle={`${trackLabel} · ${allRows.length} module${allRows.length === 1 ? '' : 's'} · ${totalOpen} open task${totalOpen === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={(
        <>
          <span style={{ marginRight: 'auto', fontSize: 13, color: changes.length ? 'var(--brand)' : 'var(--color-text-tertiary)', fontWeight: 600 }}>
            {changes.length ? `${changedTasks} task${changedTasks === 1 ? '' : 's'} in ${changedRows.size} module${changedRows.size === 1 ? '' : 's'} will change` : 'No changes yet'}
          </span>
          <button style={ghostButton} onClick={onClose}>Cancel</button>
          <button style={primaryButton(!changes.length || saving)} disabled={!changes.length || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
        Frontend builds the part’s screens, Backend builds its API. One person can be both. Every task in the module gets them, completed ones too; status and QA sign-off don’t change.
      </div>
      {sections.length === 0 && <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)' }}>No modules on this tab yet.</div>}
      {sections.map((sec) => (
        <PartSection
          key={sec.platform}
          section={sec}
          people={people}
          choices={choices}
          nameOf={nameOf}
          picked={picked}
          pickMany={pickMany}
          valueOf={valueOf}
          isChanged={isChanged}
          setSlots={setSlots}
        />
      ))}
    </SidePanel>
  );
}

function PartSection({ section, people, choices, nameOf, picked, pickMany, valueOf, isChanged, setSlots }) {
  const { platform, rows } = section;
  const partName = platform || 'Ungrouped';
  const [giveFe, setGiveFe] = useState(KEEP);
  const [giveBe, setGiveBe] = useState(KEEP);
  const [sharers, setSharers] = useState([]);
  const [shareSlot, setShareSlot] = useState('both');

  const keys = rows.map((r) => r.key);
  const pickedRows = rows.filter((r) => picked.has(r.key));
  const allPicked = rows.length > 0 && pickedRows.length === rows.length;
  // modules whose Backend would change to their (single) Frontend developer
  const copyable = rows.filter((r) => { const fe = valueOf(r, 'fe'); return fe && fe !== MIXED && valueOf(r, 'be') !== fe; });
  const open = rows.reduce((n, r) => n + r.open, 0);
  const total = rows.reduce((n, r) => n + r.total, 0);

  const apply = () => setSlots(Object.fromEntries(pickedRows.map((r) => [r.key, {
    ...(giveFe !== KEEP ? { fe: giveFe } : {}),
    ...(giveBe !== KEEP ? { be: giveBe } : {}),
  }])));
  const share = () => {
    const split = shareRows(pickedRows, sharers);
    setSlots(Object.fromEntries(Object.entries(split).map(([k, id]) => [k, shareSlot === 'both' ? { fe: id, be: id } : { [shareSlot]: id }])));
  };
  const backendSameAsFrontend = () => setSlots(Object.fromEntries(copyable.map((r) => [r.key, { be: valueOf(r, 'fe') }])));

  const label = { display: 'block', fontSize: 12, color: 'var(--color-text-secondary)' };
  const sel = { ...inputStyle, width: '100%', fontSize: 12, padding: '5px 8px' };
  const small = { ...ghostButton, padding: '4px 10px', fontSize: 12 };
  const chip = (on) => ({
    border: `1px solid ${on ? 'var(--brand)' : 'var(--color-border-primary)'}`, background: 'transparent',
    color: on ? 'var(--brand)' : 'var(--color-text-secondary)', borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
  });
  const personOptions = choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>);
  const ownerSelect = (r, slot) => {
    const v = valueOf(r, slot.key);
    const owners = slot.key === 'fe' ? r.feOwners : r.beOwners;
    return (
      <select aria-label={`${slot.label} developer for ${r.module || 'General'}`} title={`${slot.label} developer`}
        style={{ ...sel, borderColor: isChanged(r, slot.key) ? 'var(--brand)' : undefined, color: v === '' ? 'var(--color-text-tertiary)' : undefined }}
        value={v} onChange={(e) => setSlots({ [r.key]: { [slot.key]: e.target.value } })}>
        {r.current[slot.key] === MIXED && <option value={MIXED}>{slot.label}: mixed ({owners.map((id) => (id ? nameOf(id) : 'nobody')).join(', ')})</option>}
        <option value="">{slot.label}: nobody</option>
        {choices.map((p) => <option key={p.id} value={p.id}>{slot.label}: {p.name}</option>)}
      </select>
    );
  };

  return (
    <section aria-label={partName}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 6, borderBottom: '1px solid var(--color-border-primary)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', minWidth: 0, flex: 1 }}>
          <input type="checkbox" checked={allPicked} onChange={() => pickMany(keys, !allPicked)} aria-label={`Select all ${partName} modules`} />
          <span style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={partName}>{partName}</span>
          <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap' }}>{rows.length} module{rows.length === 1 ? '' : 's'} · {open} open of {total}</span>
        </label>
        <button type="button" style={small} disabled={!copyable.length} onClick={backendSameAsFrontend}
          title={copyable.length ? `Backend gets the Frontend developer on ${copyable.length} module${copyable.length === 1 ? '' : 's'}` : 'Nothing to copy: no Frontend developer yet, or Backend already matches'}>
          Backend same as Frontend
        </button>
      </div>

      {pickedRows.length > 0 && (
        <div style={{ margin: '10px 0', padding: 12, borderRadius: 10, background: 'var(--color-background-secondary)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>{pickedRows.length} {partName} module{pickedRows.length === 1 ? '' : 's'} selected</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={label}>Frontend
              <select aria-label={`Frontend developer for the selected ${partName} modules`} style={{ ...sel, marginTop: 4 }} value={giveFe} onChange={(e) => setGiveFe(e.target.value)}>
                <option value={KEEP}>Keep as is</option>
                <option value="">Nobody</option>
                {personOptions}
              </select>
            </label>
            <label style={label}>Backend
              <select aria-label={`Backend developer for the selected ${partName} modules`} style={{ ...sel, marginTop: 4 }} value={giveBe} onChange={(e) => setGiveBe(e.target.value)}>
                <option value={KEEP}>Keep as is</option>
                <option value="">Nobody</option>
                {personOptions}
              </select>
            </label>
            <button style={ghostButton} disabled={giveFe === KEEP && giveBe === KEEP} onClick={apply}>Apply</button>
          </div>
          <div style={{ ...label, marginTop: 12 }}>Or share them between</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {people.map((p) => {
              const on = sharers.includes(p.id);
              return <button key={p.id} type="button" aria-pressed={on} style={chip(on)} onClick={() => setSharers((prev) => (on ? prev.filter((x) => x !== p.id) : [...prev, p.id]))}>{p.name}</button>;
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <select aria-label="Which owner to share" style={{ ...sel, width: 'auto' }} value={shareSlot} onChange={(e) => setShareSlot(e.target.value)}>
              <option value="both">as Frontend and Backend</option>
              <option value="fe">as Frontend only</option>
              <option value="be">as Backend only</option>
            </select>
            <button style={small} disabled={sharers.length < 2} onClick={share}
              title={sharers.length < 2 ? 'Pick at least two people' : 'Splits the modules evenly by number of tasks'}>
              Share evenly{sharers.length >= 2 ? ` between ${sharers.length}` : ''}
            </button>
          </div>
        </div>
      )}

      {rows.map((r) => (
        <div key={r.key} style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) minmax(150px, 44%)', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--color-border-tertiary)' }}>
          <input type="checkbox" aria-label={`Select ${r.module || 'General'}`} checked={picked.has(r.key)} onChange={() => pickMany([r.key], !picked.has(r.key))} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.module || 'General'}>{r.module || 'General'}</div>
            <div className="tnum" style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{r.open ? `${r.open} open of ${r.total}` : `All ${r.total} done`}</div>
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            {SLOTS.map((s) => <div key={s.key}>{ownerSelect(r, s)}</div>)}
          </div>
        </div>
      ))}
    </section>
  );
}
