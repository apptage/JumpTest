/* Project status and escalation, in a side panel (workload stage 3).
   Status: Active / On hold / Done / Cancelled. Escalation: a delivery date and
   a reason; its history is kept. Saved through set_project_status and
   set_project_escalation (the database checks who may). */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/api.js';
import { inputStyle, ghostButton, primaryButton } from '@/ui.jsx';
import { SidePanel } from '@shared/layout-kit.jsx';
import { PROJECT_STATUSES, PROJECT_STATUS_ORDER, escalationLine } from '@shared/projectStatus.js';
import { fmtModuleDate } from '@shared/moduleDates.js';

const label = { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' };
const help = { fontSize: 12, color: 'var(--color-text-tertiary)' };
const ACTION = { escalated: 'Escalated', changed: 'Changed', removed: 'Escalation removed' };

export function StatusPanel({ open, project, suggestion, profilesById = {}, onClose, onSaved, showToast }) {
  const qc = useQueryClient();
  const esc = project?.escalation || null;
  const [status, setStatus] = useState(project?.status || '');
  const [escOn, setEscOn] = useState(!!esc);
  const [due, setDue] = useState(esc?.due || '');
  const [reason, setReason] = useState(esc?.reason || '');
  const [removeNote, setRemoveNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setStatus(project?.status || ''); setEscOn(!!esc); setDue(esc?.due || ''); setReason(esc?.reason || ''); setRemoveNote(''); setError('');
  }, [open, project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const historyQ = useQuery({
    queryKey: ['project-escalations', project?.id],
    queryFn: () => api.fetchProjectEscalations(project.id),
    enabled: open && !!project?.id,
  });

  const closed = status === 'done' || status === 'cancelled';
  const statusChanged = !!status && status !== (project?.status || '');
  const escChanged = escOn !== !!esc || (escOn && (due !== (esc?.due || '') || reason.trim() !== (esc?.reason || '')));
  const escMissing = escOn && !closed && (!due || !reason.trim());
  const dirty = statusChanged || escChanged;

  const save = async () => {
    setSaving(true); setError('');
    try {
      // escalating makes a project active, so set an explicit status first only when it isn't that
      if (statusChanged && !(escOn && !closed && status === 'on_hold')) await api.setProjectStatus(project.id, status);
      if (escChanged && !closed) {
        await api.setProjectEscalation(project.id, escOn ? { on: true, due, reason: reason.trim() } : { on: false, reason: removeNote.trim() || null });
      }
      await Promise.all([onSaved?.(), qc.invalidateQueries({ queryKey: ['project-escalations', project.id] })]);
      showToast?.(escOn && !closed && escChanged ? 'Project escalated' : 'Project updated');
      onClose();
    } catch (e) {
      setError(e.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const shown = status || '';
  return (
    <SidePanel
      open={open}
      title="Status and escalation"
      subtitle={project?.name}
      onClose={onClose}
      footer={(
        <>
          <span style={{ marginRight: 'auto', fontSize: 13, fontWeight: 600, color: error ? 'var(--danger)' : 'var(--color-text-tertiary)' }}>
            {error || (escMissing ? 'An escalation needs a date and a reason' : dirty ? '' : 'No changes yet')}
          </span>
          <button style={ghostButton} onClick={onClose}>Cancel</button>
          <button style={primaryButton(!dirty || escMissing || saving)} disabled={!dirty || escMissing || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={label}>Status</span>
        {!project?.status && suggestion && (
          <div style={help}>
            Not set yet, so it counts as active. {suggestion.why} Suggested: <b>{PROJECT_STATUSES[suggestion.key].label}</b>.
          </div>
        )}
        <div role="radiogroup" aria-label="Project status" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {PROJECT_STATUS_ORDER.map((k) => (
            <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 10px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${shown === k ? 'var(--brand)' : 'var(--color-border-tertiary)'}` }}>
              <input type="radio" name="project-status" value={k} checked={shown === k} onChange={() => setStatus(k)} style={{ marginTop: 3 }} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{PROJECT_STATUSES[k].label}</span>
                <span style={help}>{PROJECT_STATUSES[k].hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
        <span style={label}>Escalation</span>
        {closed ? (
          <div style={help}>A {PROJECT_STATUSES[status].label.toLowerCase()} project can’t be escalated{esc ? '; saving removes its escalation' : ''}.</div>
        ) : (
          <>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={escOn} onChange={(e) => setEscOn(e.target.checked)} />
              <span><b>Escalated</b> <span style={help}>— shown first everywhere; its date counts as a delivery in workload</span></span>
            </label>
            {escOn && (
              <>
                {status === 'on_hold' && <div style={{ ...help, color: 'var(--tone-warning-fg)' }}>Escalating makes the project Active.</div>}
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={help}>Escalation delivery date</span>
                  <input type="date" style={inputStyle} value={due} onChange={(e) => setDue(e.target.value)} />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={help}>Reason</span>
                  <textarea style={{ ...inputStyle, minHeight: 64, resize: 'vertical' }} value={reason} placeholder="What must be delivered, and why it’s urgent" onChange={(e) => setReason(e.target.value)} />
                </label>
              </>
            )}
            {!escOn && esc && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={help}>Note for removing it (optional)</span>
                <input style={inputStyle} value={removeNote} placeholder="e.g. Delivered to the client" onChange={(e) => setRemoveNote(e.target.value)} />
              </label>
            )}
          </>
        )}
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
        <span style={label}>History</span>
        {historyQ.isLoading ? <span style={help}>Loading…</span>
          : !historyQ.data?.length ? <span style={help}>Never escalated.</span>
          : historyQ.data.map((h) => (
            <div key={h.id} style={{ fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--color-border-tertiary)' }}>
              <b>{ACTION[h.action] || h.action}</b>
              {h.due ? ` · due ${fmtModuleDate(h.due)}` : ''}
              <div style={help}>
                {[profilesById[h.byId]?.name, new Date(h.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}
                {h.reason ? ` — ${h.reason}` : ''}
              </div>
            </div>
          ))}
      </section>
      {esc && <div style={{ ...help, marginTop: 4 }}>Now: {escalationLine(esc)}</div>}
    </SidePanel>
  );
}
