'use client';
/* Assign developers to modules, many at once.
   One row per module on the current tab. Pick an owner per row, or tick rows
   and give them all to one person / share them between several. Only open
   tasks change owner: completed tasks keep the person who did them. */
import { useMemo, useState } from 'react';
import { SidePanel } from '@shared/layout-kit.jsx';
import { inputStyle, ghostButton, primaryButton } from '@/ui.jsx';

const MIXED = '__mixed';
const keyOf = (platform, module) => `${platform}\u0000${module}`;

export function buildAssignRows(items, track) {
  const by = new Map();
  items.filter((i) => i.track === track).forEach((i) => {
    const platform = i.platformType || '';
    const module = i.module || '';
    const k = keyOf(platform, module);
    if (!by.has(k)) by.set(k, { key: k, platform, module, total: 0, openIds: [], owners: new Set() });
    const r = by.get(k);
    r.total += 1;
    if (i.status !== 'completed') {
      r.openIds.push(i.id);
      r.owners.add(i.assignedTo || '');
    }
  });
  return [...by.values()].map((r) => {
    const owners = [...r.owners];
    const current = owners.length === 0 ? '' : owners.length === 1 ? owners[0] : MIXED;
    return { ...r, open: r.openIds.length, current };
  });
}

// share modules between people as evenly as possible by number of open tasks
export function shareRows(rows, personIds) {
  const load = new Map(personIds.map((id) => [id, 0]));
  const out = {};
  [...rows].sort((a, b) => b.open - a.open).forEach((r) => {
    let best = personIds[0];
    personIds.forEach((id) => { if (load.get(id) < load.get(best)) best = id; });
    out[r.key] = best;
    load.set(best, load.get(best) + r.open);
  });
  return out;
}

export function AssignPanel({ open, onClose, items, track, trackLabel, people, profiles, onSave }) {
  const rows = useMemo(() => buildAssignRows(items, track), [items, track]);
  const parts = useMemo(() => [...new Set(rows.map((r) => r.platform))], [rows]);
  const [part, setPart] = useState('all');
  const [draft, setDraft] = useState({}); // key → owner id ('' = nobody)
  const [picked, setPicked] = useState(() => new Set());
  const [giveTo, setGiveTo] = useState('');
  const [sharers, setSharers] = useState([]);
  const [saving, setSaving] = useState(false);

  const nameOf = (id) => profiles.find((p) => p.id === id)?.name || 'Someone';
  // current owners stay choosable even if they're not on the project any more
  const choices = useMemo(() => {
    const ids = new Set(people.map((p) => p.id));
    const extra = [...new Set(rows.map((r) => r.current).filter((id) => id && id !== MIXED && !ids.has(id)))]
      .map((id) => profiles.find((p) => p.id === id)).filter(Boolean);
    return [...people, ...extra];
  }, [people, rows, profiles]);

  const visible = rows.filter((r) => part === 'all' || r.platform === part);
  const pickable = visible.filter((r) => r.open > 0);
  const allPicked = pickable.length > 0 && pickable.every((r) => picked.has(r.key));
  const valueOf = (r) => (r.key in draft ? draft[r.key] : r.current);
  const changed = rows.filter((r) => r.open > 0 && r.key in draft && draft[r.key] !== r.current && draft[r.key] !== MIXED);
  const changedTasks = changed.reduce((n, r) => n + r.open, 0);
  const pickedRows = pickable.filter((r) => picked.has(r.key));

  const togglePick = (k) => setPicked((prev) => { const s = new Set(prev); s.has(k) ? s.delete(k) : s.add(k); return s; });
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.key)));
  const toggleSharer = (id) => setSharers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const giveAll = () => setDraft((d) => ({ ...d, ...Object.fromEntries(pickedRows.map((r) => [r.key, giveTo])) }));
  const share = () => setDraft((d) => ({ ...d, ...shareRows(pickedRows, sharers) }));

  const save = async () => {
    if (!changed.length) return;
    setSaving(true);
    try {
      await onSave(changed.map((r) => ({ ids: r.openIds, assignedTo: draft[r.key] || null })), { modules: changed.length, tasks: changedTasks });
      setDraft({});
      setPicked(new Set());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const label = { display: 'block', fontSize: 12, color: 'var(--color-text-secondary)' };
  const sel = { ...inputStyle, marginTop: 4, width: '100%' };
  const chip = (on) => ({
    border: `1px solid ${on ? 'var(--brand)' : 'var(--color-border-primary)'}`, background: on ? 'var(--brand-soft, var(--color-background-secondary))' : 'transparent',
    color: on ? 'var(--brand)' : 'var(--color-text-secondary)', borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
  });
  const totalOpen = rows.reduce((n, r) => n + r.open, 0);

  return (
    <SidePanel
      open={open}
      title="Assign developers"
      subtitle={`${trackLabel} · ${rows.length} module${rows.length === 1 ? '' : 's'} · ${totalOpen} open task${totalOpen === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={(
        <>
          <span style={{ marginRight: 'auto', fontSize: 13, color: changed.length ? 'var(--brand)' : 'var(--color-text-tertiary)', fontWeight: 600 }}>
            {changed.length ? `${changedTasks} task${changedTasks === 1 ? '' : 's'} in ${changed.length} module${changed.length === 1 ? '' : 's'} will change` : 'No changes yet'}
          </span>
          <button style={ghostButton} onClick={onClose}>Cancel</button>
          <button style={primaryButton(!changed.length || saving)} disabled={!changed.length || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
        Only open tasks change owner. Completed tasks keep the person who did them.
      </div>

      {pickedRows.length > 0 && (
        <div>
          <div className="ps-sec-t">{pickedRows.length} module{pickedRows.length === 1 ? '' : 's'} selected</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={label}>
              Give all to
              <select aria-label="Give all selected modules to" style={sel} value={giveTo} onChange={(e) => setGiveTo(e.target.value)}>
                <option value="">Nobody (unassign)</option>
                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <button style={ghostButton} onClick={giveAll}>Apply</button>
          </div>
          <div style={{ ...label, marginTop: 12 }}>Or share them between</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {people.map((p) => <button key={p.id} type="button" aria-pressed={sharers.includes(p.id)} style={chip(sharers.includes(p.id))} onClick={() => toggleSharer(p.id)}>{p.name}</button>)}
          </div>
          <button style={{ ...ghostButton, marginTop: 8 }} disabled={sharers.length < 2} onClick={share}
            title={sharers.length < 2 ? 'Pick at least two people' : 'Splits the modules evenly by number of open tasks'}>
            Share evenly{sharers.length >= 2 ? ` between ${sharers.length}` : ''}
          </button>
        </div>
      )}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: pickable.length ? 'pointer' : 'default' }}>
            <input type="checkbox" checked={allPicked} disabled={!pickable.length} onChange={toggleAll} />
            Select all
          </label>
          <span style={{ flex: 1 }} />
          {parts.length > 1 && (
            <select aria-label="Part" style={{ ...inputStyle, width: 'auto' }} value={part} onChange={(e) => { setPart(e.target.value); setPicked(new Set()); }}>
              <option value="all">All parts</option>
              {parts.map((p) => <option key={p} value={p}>{p || 'Ungrouped'}</option>)}
            </select>
          )}
        </div>
        {visible.length === 0 && <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)', padding: '12px 0' }}>No modules on this tab yet.</div>}
        {visible.map((r) => {
          const v = valueOf(r);
          const isChanged = r.key in draft && draft[r.key] !== r.current && draft[r.key] !== MIXED;
          return (
            <div key={r.key} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr minmax(140px, 46%)', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--color-border-tertiary)' }}>
              <input type="checkbox" aria-label={`Select ${r.module || 'General'}`} checked={picked.has(r.key)} disabled={!r.open} onChange={() => togglePick(r.key)} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.module || 'General'}</div>
                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                  {parts.length > 1 && part === 'all' ? `${r.platform || 'Ungrouped'} · ` : ''}
                  {r.open ? `${r.open} open of ${r.total}` : 'All done'}
                </div>
              </div>
              <select aria-label={`Owner of ${r.module || 'General'}`} disabled={!r.open}
                style={{ ...inputStyle, width: '100%', borderColor: isChanged ? 'var(--brand)' : undefined, color: v === '' ? 'var(--color-text-tertiary)' : undefined }}
                value={v} onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))}>
                {r.current === MIXED && <option value={MIXED}>Mixed: {[...r.owners].map((id) => (id ? nameOf(id) : 'nobody')).join(', ')}</option>}
                <option value="">Unassigned</option>
                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          );
        })}
      </div>
    </SidePanel>
  );
}
