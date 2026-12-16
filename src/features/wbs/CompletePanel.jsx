/* "Complete all" for a module (audit stage 3): the open tasks are listed, a
   reason is required, and it's recorded (who, when, which tasks, why) through
   complete_module_tasks. Tasks completed this way don't count as pace or as
   anyone's daily work. */
import { useEffect, useState } from 'react';
import { ghostButton, primaryButton, inputStyle } from '@/ui.jsx';
import { SidePanel } from '@shared/layout-kit.jsx';
import { WBS_STATUSES } from '@/constants.js';

const MIN = 10;
const help = { fontSize: 12, color: 'var(--color-text-tertiary)' };

export function CompletePanel({ open, group, tasks = [], nameOf = () => '', onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setReason(''); setError(''); } }, [open, group?.key]);

  const why = reason.trim();
  const ok = why.length >= MIN && tasks.length > 0;
  const save = async () => {
    setSaving(true); setError('');
    try {
      await onConfirm(why);
      onClose();
    } catch (e) {
      setError(e.message || 'Could not complete the tasks');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SidePanel
      open={open}
      title="Complete the whole module"
      subtitle={`${group?.module || 'General'} · ${tasks.length} open task${tasks.length === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={(
        <>
          <span style={{ marginRight: 'auto', fontSize: 13, fontWeight: 600, color: error ? 'var(--danger)' : 'var(--color-text-tertiary)' }}>
            {error || (why.length < MIN ? 'A reason is needed' : '')}
          </span>
          <button style={ghostButton} onClick={onClose}>Cancel</button>
          <button style={primaryButton(!ok || saving)} disabled={!ok || saving} onClick={save}>
            {saving ? 'Completing…' : `Complete ${tasks.length} task${tasks.length === 1 ? '' : 's'}`}
          </button>
        </>
      )}
    >
      <div style={help}>
        Use this only when the work is really finished (for example delivered and accepted). It’s recorded with your
        name, the date and your reason, and these tasks won’t count towards anyone’s pace or daily work. To finish
        tasks as they’re done, change their status one by one.
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Why are these done together?</span>
        <textarea
          style={{ ...inputStyle, minHeight: 72, resize: 'vertical' }}
          value={reason}
          placeholder="e.g. Delivered to the client on 12 Dec, QA passed on v1.1.5"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Tasks that will be completed</span>
        {tasks.map((t) => (
          <div key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '6px 0', borderTop: '1px solid var(--color-border-tertiary)', fontSize: 13 }}>
            <span style={{ flex: 1, minWidth: 0 }}>{t.title}</span>
            <span style={help}>{WBS_STATUSES[t.status]?.label || t.status}{nameOf(t.assignedTo) ? ` · ${nameOf(t.assignedTo)}` : ''}</span>
          </div>
        ))}
      </div>
    </SidePanel>
  );
}
