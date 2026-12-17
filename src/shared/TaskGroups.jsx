/* WBS tasks grouped by module, like the time-log picker: a sticky module header
   with "Select all N", then the module's tasks as checkboxes.
   Used by the build form and by "Move to WBS task".
   tasks: [{ id, title, module, track, meta? }] · selected: ids
   onToggle(id) · onSet(ids) */
import { wbsTrackLabel } from '@/constants.js';

export function TaskGroups({ tasks, selected, onToggle, onSet, maxHeight = 320 }) {
  const groups = [];
  tasks.forEach((t) => {
    const label = [t.track && t.track !== 'scope' ? wbsTrackLabel(t.track) : '', t.module || 'No module'].filter(Boolean).join(' · ');
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(t); else groups.push({ label, items: [t] });
  });
  const sel = new Set(selected);
  return (
    <div style={{ border: '1px solid var(--color-border-tertiary)', borderRadius: 10, overflow: 'hidden', background: 'var(--color-background-primary)' }}>
      <div style={{ maxHeight, overflowY: 'auto' }}>
        {groups.map((g) => {
          const n = g.items.filter((t) => sel.has(t.id)).length;
          const all = n === g.items.length;
          return (
            <div key={g.label}>
              <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', background: 'var(--color-background-secondary)' }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label} · {g.items.length}</span>
                {g.items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = g.items.map((t) => t.id);
                      onSet(all ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
                    }}
                    style={{ border: 'none', background: 'none', padding: 0, fontSize: 11, fontWeight: 600, textTransform: 'none', letterSpacing: 0, color: 'var(--brand)', cursor: 'pointer' }}
                  >
                    {all ? 'Clear' : `Select all ${g.items.length}`}
                  </button>
                )}
              </div>
              {g.items.map((t) => {
                const on = sel.has(t.id);
                return (
                  <label key={t.id} className="mgr-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', fontSize: 13, cursor: 'pointer', background: on ? 'var(--color-background-secondary)' : undefined }}>
                    <input type="checkbox" checked={on} onChange={() => onToggle(t.id)} style={{ margin: 0, flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0, fontWeight: on ? 600 : 400 }}>{t.title}</span>
                    {t.meta && <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap', flexShrink: 0 }}>{t.meta}</span>}
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
