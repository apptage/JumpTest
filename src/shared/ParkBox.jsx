/* Park old work with a reason (audit stage 11): a build or bug nobody will act on
   is kept and marked Parked, but leaves the red counts, reminders and workload.
   The project's Team Lead, Project Manager or an Admin parks and unparks it;
   any status change brings it back by itself. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { inputStyle, ghostButton, primaryButton } from '@/ui.jsx';
import * as api from '@/api.js';

const box = { fontSize: 12, padding: '8px 12px', borderRadius: 8, background: 'var(--color-background-secondary)', color: 'var(--color-text-secondary)', lineHeight: 1.5 };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function ParkBox({ kind, item, canPark, profilesById = {}, finished = false, showToast }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const noun = kind === 'build' ? 'build' : 'bug';

  const run = async (fn, done) => {
    setBusy(true); setErr('');
    try { await fn(); setOpen(false); setReason(''); showToast?.(done); qc.invalidateQueries(); }
    catch (e) { setErr(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };

  if (item?.parkedAt) {
    const by = profilesById[item.parkedBy]?.name;
    return (
      <div role="status" style={box}>
        <b style={{ color: 'var(--text)' }}>Parked</b> on {day(item.parkedAt)}{by ? ` by ${by}` : ''}: “{item.parkedReason}”.
        {' '}It’s left out of the counts and reminders{kind === 'build' ? ', with its open bugs' : ''}. Any status change brings it back.
        {canPark && (
          <div style={{ marginTop: 6 }}>
            <button type="button" style={ghostButton} disabled={busy} onClick={() => run(() => api.unparkItem(kind, item.id), `Unparked: the ${noun} counts again`)}>Unpark</button>
          </div>
        )}
        {err && <div role="alert" style={{ color: 'var(--danger)', marginTop: 4 }}>{err}</div>}
      </div>
    );
  }
  if (!canPark || finished) return null;
  if (!open)
    return (
      <button type="button" style={{ ...ghostButton, fontSize: 12 }} onClick={() => setOpen(true)} title={`Nobody will act on this ${noun}: keep it, but take it out of the counts and reminders`}>
        Park this {noun}…
      </button>
    );
  const short = reason.trim().length < 10;
  return (
    <div style={box}>
      <label style={{ display: 'block' }}>
        <b style={{ color: 'var(--text)' }}>Why park it?</b> It stays here, marked Parked, but leaves the counts, reminders and workload{kind === 'build' ? ', with its open bugs' : ''}.
        <input style={{ ...inputStyle, marginTop: 6 }} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'build' ? 'e.g. replaced by a later build, never retested' : 'e.g. the client dropped this screen'} autoFocus />
      </label>
      <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
        <button type="button" style={primaryButton(short || busy)} disabled={short || busy} onClick={() => run(() => api.parkItem(kind, item.id, reason.trim()), `Parked: the ${noun} is out of the counts`)}>Park</button>
        <button type="button" style={ghostButton} onClick={() => { setOpen(false); setErr(''); }}>Cancel</button>
        {short && <span>At least 10 characters</span>}
      </div>
      {err && <div role="alert" style={{ color: 'var(--danger)', marginTop: 4 }}>{err}</div>}
    </div>
  );
}
