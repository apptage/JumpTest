/* Work timer — the portal's time tracker (header widget + useWorkTimer()).

   The DATABASE is the source of truth (202609090001_time_logs.sql,
   202612040001_time_tracking.sql): a timer is a time_logs row with server
   timestamps, and a user can have only one open (running/paused) timer — a
   unique index enforces it, so two tabs or the Chrome extension can never start
   a second one. The browser never counts time itself: the clock shown is
   worked_ms + (server now − resumed_at), recomputed every second from those
   timestamps, so it stays right across tab switches, sleep, navigation and
   reloads.

   Kept in step with the database by: a fetch on load, every 30s while the tab
   is visible, on focus / becoming visible / coming back online, and a
   BroadcastChannel ping from any other portal tab that changes the timer.

   Stop records the moment Stop was pressed (on the server clock). If the
   request fails because the connection dropped, that moment is kept in
   localStorage and sent again until it lands — the saved time is the same
   whether it lands now or later, and a retry never saves twice.

   Closing or reloading the tab while the timer runs asks the browser to
   confirm. Closing anyway loses nothing: the timer keeps running in the
   database and comes back when the portal is opened again. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/api.js';
import { card, inputStyle, ghostButton, primaryButton, confirmAction } from '@/ui.jsx';
import { IconClock } from '@/icons.jsx';
import { WorkPicker, workText, WORK_TYPE_LABEL } from './WorkPicker.jsx';
import { formatDuration } from '@/constants.js';

export { WorkPicker, workText, encodeWork, multiWork, WORK_TYPE_LABEL, OTHER_WORK, canTimeBug, canTimeBuild } from './WorkPicker.jsx';

export const TIMER_EVENT = 'worktimer:changed';
export const LEAVE_WARNING = 'Your time tracker is still running. Are you sure you want to leave?';
const POLL_MS = 30000;
const RETRY_MS = 15000;
const LONG_RUN_HOURS = 10;

const TimerContext = createContext(null);
export const useWorkTimer = () => useContext(TimerContext);

const localDate = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
// a saved log's length, exact for timers (from worked_ms)
const fmtSaved = (row) => formatDuration(row?.hours, row?.worked_ms > 0 ? { ms: Number(row.worked_ms) } : {});
const isNetworkError = (e) =>
  (typeof navigator !== 'undefined' && navigator.onLine === false) ||
  e?.name === 'TypeError' ||
  /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(e?.message || '');

// localStorage, wrapped: private windows and blocked storage must never break the timer
const store = {
  get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

/* ---------- provider: the one timer state for the whole portal ---------- */
export function TimerProvider({ user, projects = [], showToast, children }) {
  const uid = user?.id;
  const qc = useQueryClient();
  const keyOpen = `worktimer:${uid}:open`;
  const keyPending = `worktimer:${uid}:pendingStop`;

  // cached open timer → the widget shows it at once after a reload, even offline
  const [log, setLogState] = useState(() => (uid ? store.get(`worktimer:${uid}:open`) : null));
  const [pending, setPending] = useState(() => (uid ? store.get(`worktimer:${uid}:pendingStop`) : null));
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const skewRef = useRef(0); // server clock − browser clock, ms
  const chanRef = useRef(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const setLog = useCallback((l) => {
    setLogState(l);
    if (l) store.set(keyOpen, l); else store.del(keyOpen);
  }, [keyOpen]);
  const serverNow = useCallback(() => Date.now() + skewRef.current, []);
  const toast = useCallback((m, k) => showToast?.(m, k), [showToast]);

  const announce = useCallback(() => {
    try { chanRef.current?.postMessage({ type: 'changed' }); } catch { /* ignore */ }
    qc.invalidateQueries({ queryKey: ['timeLogs'] });
    qc.invalidateQueries({ queryKey: ['timeTotals'] });
    qc.invalidateQueries({ queryKey: ['itemHours'] });
    // pages that keep their own task lists (WBS, CMS) re-read them: starting a
    // timer can move a task to In progress
    try { window.dispatchEvent(new CustomEvent(TIMER_EVENT)); } catch { /* ignore */ }
  }, [qc]);

  const syncClock = useCallback(async () => {
    const t0 = Date.now();
    const s = await api.fetchServerNow().catch(() => null);
    const t1 = Date.now();
    if (s != null) skewRef.current = s - (t0 + t1) / 2;
  }, []);

  // via a ref so the sync callbacks (and their listeners) don't reset when the list changes
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const projectName = useCallback((id) => projectsRef.current.find((p) => p.id === id)?.name || 'the project', []);

  // send a Stop that couldn't reach the server earlier
  const flushPending = useCallback(async () => {
    const p = pendingRef.current;
    if (!p) return true;
    try {
      const r = await api.stopTimeLogAt(p.id, p.endedAt, p.note);
      store.del(keyPending);
      setPending(null);
      toast(r.discarded ? 'Timer stopped — it ran under a second, so nothing was saved' : `Saved ${fmtSaved(r.log)} to ${projectName(p.projectId)}`);
      announce();
      return true;
    } catch (e) {
      if (isNetworkError(e)) return false;
      // the server refused it (e.g. the timer was discarded elsewhere): drop it
      store.del(keyPending);
      setPending(null);
      toast(e.message || 'Could not save the stopped timer', 'error');
      return true;
    }
  }, [announce, keyPending, projectName, toast]);

  const refresh = useCallback(async () => {
    if (!uid) return;
    const flushed = await flushPending();
    try {
      const open = await api.fetchMyOpenTimeLog(uid);
      setOffline(false);
      // a Stop still waiting to be sent: that timer is over as far as the person is concerned
      setLog(open && !flushed && pendingRef.current?.id === open.id ? null : open);
    } catch (e) {
      if (isNetworkError(e)) setOffline(true);
    } finally {
      setLoaded(true);
    }
  }, [uid, flushPending, setLog]);

  // first load, polling and the events that should re-check the database
  useEffect(() => {
    if (!uid) return undefined;
    syncClock();
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const onOnline = () => { setOffline(false); syncClock(); refresh(); };
    const onOffline = () => setOffline(true);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const poll = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
    let chan = null;
    if (typeof BroadcastChannel !== 'undefined') {
      chan = new BroadcastChannel(`worktimer:${uid}`);
      chan.onmessage = () => { refresh(); try { window.dispatchEvent(new CustomEvent(TIMER_EVENT)); } catch { /* ignore */ } };
      chanRef.current = chan;
    }
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(poll);
      chan?.close();
      chanRef.current = null;
    };
  }, [uid, refresh, syncClock]);

  // keep retrying a Stop that's waiting for the connection
  useEffect(() => {
    if (!pending) return undefined;
    const t = setInterval(() => { flushPending(); }, RETRY_MS);
    return () => clearInterval(t);
  }, [pending, flushPending]);

  // warn before closing / reloading while the timer runs (or a Stop is unsent)
  const mustWarn = log?.status === 'running' || !!pending;
  useEffect(() => {
    if (!mustWarn) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = LEAVE_WARNING; // browsers show their own wording
      return LEAVE_WARNING;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [mustWarn]);

  // work: { type, itemId, label, title } from the WorkPicker — required
  const start = useCallback(async ({ projectId, work, note = '' }) => {
    if (!projectId || busy) return false;
    if (!work) { toast('Choose what you are working on.', 'error'); return false; }
    if (work.type === 'other' && !note.trim()) { toast('Add a short note on what you are working on.', 'error'); return false; }
    if (log) { toast('You already have a timer running. Stop it or switch task.', 'error'); return false; }
    setBusy(true);
    try {
      const t0 = Date.now();
      const l = await api.startWork({ projectId, work, note: note.trim(), logDate: localDate(serverNow()) });
      // the row's started_at is the server's now(): a free clock check
      if (l?.startedAt) skewRef.current = new Date(l.startedAt).getTime() - (t0 + Date.now()) / 2;
      setLog(l);
      announce();
      qc.invalidateQueries({ queryKey: ['workWbs', projectId] });
      qc.invalidateQueries({ queryKey: ['workCms', projectId] });
      toast(`Timer started · ${work.title || projectName(projectId)}`);
      return true;
    } catch (e) {
      if (/already have/i.test(e.message || '') || e.code === '23505') {
        await refresh();
        toast('You already have a timer running — it is shown at the top.', 'error');
      } else {
        toast(isNetworkError(e) ? 'You are offline. Connect to start the timer.' : e.message, 'error');
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, log, serverNow, setLog, announce, toast, projectName, refresh, qc]);

  // stop the running timer and start on other work at the same instant
  const switchTo = useCallback(async ({ projectId, work, note = '' }, stopNote = '') => {
    if (!log) return start({ projectId, work, note });
    if (!projectId || !work || busy) return false;
    if (work.type === 'other' && !note.trim()) { toast('Add a short note on what you are working on.', 'error'); return false; }
    setBusy(true);
    const endedAt = new Date(serverNow()).toISOString();
    try {
      const r = await api.switchWork(log.id, endedAt, stopNote.trim(), { projectId, work, note: note.trim(), logDate: localDate(serverNow()) });
      setLog(r.log);
      announce();
      const saved = r.stopped.log ? `Saved ${fmtSaved(r.stopped.log)} · ` : '';
      toast(`${saved}Now on ${work.title || projectName(projectId)}`);
      return true;
    } catch (e) {
      await refresh();
      toast(isNetworkError(e) ? 'You are offline. Connect to switch task; your timer is still running.' : e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [log, busy, serverNow, setLog, announce, toast, projectName, refresh, start]);

  const pause = useCallback(async () => {
    if (!log || log.status !== 'running' || busy) return;
    setBusy(true);
    try { setLog(await api.pauseTimeLog(log.id)); announce(); }
    catch (e) { await refresh(); toast(isNetworkError(e) ? 'You are offline. The timer is still running.' : e.message, 'error'); }
    finally { setBusy(false); }
  }, [log, busy, setLog, announce, refresh, toast]);

  const resume = useCallback(async () => {
    if (!log || log.status !== 'paused' || busy) return;
    setBusy(true);
    try { setLog(await api.resumeTimeLog(log.id)); announce(); }
    catch (e) { await refresh(); toast(isNetworkError(e) ? 'You are offline. Connect to resume.' : e.message, 'error'); }
    finally { setBusy(false); }
  }, [log, busy, setLog, announce, refresh, toast]);

  const stop = useCallback(async (note = '') => {
    if (!log || busy) return;
    setBusy(true);
    // the moment Stop was pressed, on the server clock
    const req = { id: log.id, projectId: log.projectId, endedAt: new Date(serverNow()).toISOString(), note: note.trim() };
    store.set(keyPending, req); // survives a reload or a dropped connection
    try {
      const r = await api.stopTimeLogAt(req.id, req.endedAt, req.note);
      store.del(keyPending);
      setLog(null);
      announce();
      toast(r.discarded ? 'Timer stopped — it ran under a second, so nothing was saved' : `Saved ${fmtSaved(r.log)} · ${workText(log)}`);
    } catch (e) {
      if (isNetworkError(e)) {
        setPending(req);
        setLog(null);
        toast('You are offline. The stop time is kept and will be saved when you are back online.', 'error');
      } else {
        store.del(keyPending);
        await refresh();
        toast(e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }, [log, busy, serverNow, keyPending, setLog, announce, toast, projectName, refresh]);

  const discard = useCallback(async () => {
    if (!log || busy) return;
    const ok = await confirmAction({ message: 'Discard this timer? The time on it will not be saved.', confirmLabel: 'Discard', danger: true });
    if (!ok) return;
    setBusy(true);
    try { await api.discardTimeLog(log.id); setLog(null); announce(); toast('Timer discarded'); }
    catch (e) { await refresh(); toast(e.message, 'error'); }
    finally { setBusy(false); }
  }, [log, busy, setLog, announce, toast, refresh]);

  const value = useMemo(() => ({
    user, log, pending, loaded, busy, offline, projects, serverNow,
    start, switchTo, pause, resume, stop, discard, refresh,
  }), [user, log, pending, loaded, busy, offline, projects, serverNow, start, switchTo, pause, resume, stop, discard, refresh]);

  return <TimerContext.Provider value={value}>{children}</TimerContext.Provider>;
}

/* re-renders its caller once a second while `on` */
export function useTick(on) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

/* elapsed working ms of the open timer, on the server clock */
export function useTimerElapsed() {
  const t = useWorkTimer();
  useTick(t?.log?.status === 'running');
  return t?.log ? api.elapsedMs(t.log, t.serverNow()) : 0;
}

/* ---------- header widget ---------- */
const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4, display: 'block' };
const dot = (color, pulse) => (
  <span className={pulse ? 'timer-dot-pulse' : undefined} style={{ width: 8, height: 8, borderRadius: 999, background: color, flexShrink: 0, display: 'inline-block' }} />
);

/* project + work + note. mode 'start' or 'switch'; projectFixed hides the project choice */
function WorkForm({ timer, mode = 'start', initialProjectId = '', initialWork = null, projectFixed = false, stopNote = '', onDone, onCancel }) {
  const { projects, busy, user } = timer;
  const [projectId, setProjectId] = useState(initialProjectId || (projects.length === 1 ? projects[0].id : ''));
  const [work, setWork] = useState(initialWork);
  const [note, setNote] = useState('');
  const project = projects.find((p) => p.id === projectId) || null;
  const needsNote = work?.type === 'other';
  const ready = !!projectId && !!work && (!needsNote || !!note.trim()) && !busy;
  const go = async () => {
    if (!ready) return;
    const ok = mode === 'switch'
      ? await timer.switchTo({ projectId, work, note }, stopNote)
      : await timer.start({ projectId, work, note });
    if (ok) onDone?.();
  };

  if (!projects.length) {
    return <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>You are not on any project yet. Ask your Team Lead to add you to one.</div>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!projectFixed && (
        <div>
          <label style={lbl} htmlFor={`timer-project-${mode}`}>Project</label>
          <select id={`timer-project-${mode}`} style={inputStyle} value={projectId} onChange={(e) => { setProjectId(e.target.value); setWork(null); }}>
            <option value="">Choose a project…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}
      <div>
        <label style={lbl} htmlFor={`timer-work-${mode}`}>What are you working on?</label>
        <WorkPicker id={`timer-work-${mode}`} project={project} user={user} value={work} onChange={setWork} />
      </div>
      <div>
        <label style={lbl} htmlFor={`timer-note-${mode}`}>{needsNote ? 'Note (required)' : 'Note (optional)'}</label>
        <input id={`timer-note-${mode}`} style={inputStyle} value={note} placeholder={needsNote ? 'e.g. Sprint planning with client' : 'e.g. API integration'} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {onCancel && <button style={{ ...ghostButton, flex: 1 }} onClick={onCancel}>Cancel</button>}
        <button style={{ ...primaryButton(!ready), flex: 1.4 }} disabled={!ready} onClick={go}>
          {busy ? (mode === 'switch' ? 'Switching…' : 'Starting…') : mode === 'switch' ? 'Switch' : 'Start timer'}
        </button>
      </div>
      {mode === 'switch' && <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>The current task is saved up to now and the new one starts at the same moment.</div>}
    </div>
  );
}

function WorkLine({ log, project }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={workText(log)}>{workText(log)}</div>
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {WORK_TYPE_LABEL[log.workType] || 'Work'} · {project?.name || 'Project'}{log.note ? ` · ${log.note}` : ''}
      </div>
    </div>
  );
}

function RunningPanel({ timer, elapsed, onDone }) {
  const { log, busy } = timer;
  const [note, setNote] = useState(log.note || '');
  const [switching, setSwitching] = useState(false);
  const project = timer.projects.find((p) => p.id === log.projectId);
  const running = log.status === 'running';
  const longRun = elapsed > LONG_RUN_HOURS * 3600000;
  const started = log.startedAt ? new Date(log.startedAt) : null;
  if (switching) {
    return (
      <>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Switch task</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>Now: {workText(log)} · <span className="tnum">{fmtClock(elapsed)}</span></div>
        <WorkForm timer={timer} mode="switch" initialProjectId={log.projectId} stopNote={note} onDone={onDone} onCancel={() => setSwitching(false)} />
      </>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: running ? 'var(--success)' : 'var(--warning)' }}>
          {dot(running ? 'var(--success)' : 'var(--warning)', running)} {running ? 'Running' : 'Paused'}
        </div>
        <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, marginTop: 4 }}>{fmtClock(elapsed)}</div>
        <div style={{ marginTop: 4 }}><WorkLine log={log} project={project} /></div>
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
          {started ? `Started ${started.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
          {log.pausedMs > 0 || log.status === 'paused' ? ' · pauses not counted' : ''}
        </div>
      </div>
      {longRun && (
        <div role="alert" style={{ fontSize: 12, padding: '8px 12px', borderRadius: 8, background: 'var(--warning-soft, rgba(245,158,11,0.12))', color: 'var(--warning)' }}>
          This timer has been running for over {LONG_RUN_HOURS} hours. If you forgot to stop it, discard it and log the real hours from the project’s Time tab.
        </div>
      )}
      <div>
        <label style={lbl} htmlFor="timer-stop-note">Note (optional)</label>
        <input id="timer-stop-note" style={inputStyle} value={note} placeholder="What did you get done?" onChange={(e) => setNote(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {running
          ? <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={timer.pause}>Pause</button>
          : <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={timer.resume}>Resume</button>}
        <button style={{ ...primaryButton(busy), flex: 1.4 }} disabled={busy} onClick={async () => { await timer.stop(note); onDone?.(); }}>{busy ? 'Saving…' : 'Stop & save'}</button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <button onClick={() => setSwitching(true)} disabled={busy} style={{ ...ghostButton, border: 'none', fontSize: 12, padding: '4px 0', minHeight: 0, color: 'var(--brand)' }}>Switch task</button>
        <button onClick={timer.discard} disabled={busy} style={{ ...ghostButton, border: 'none', color: 'var(--danger)', fontSize: 12, padding: '4px 0', minHeight: 0 }}>Discard timer</button>
      </div>
    </div>
  );
}

export function HeaderTimer() {
  const timer = useWorkTimer();
  const [open, setOpen] = useState(false);
  const elapsed = useTimerElapsed();
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!timer) return null;
  const { log, pending, offline } = timer;
  const running = log?.status === 'running';
  const project = log ? timer.projects.find((p) => p.id === log.projectId) : null;

  let face;
  if (log) {
    face = (
      <>
        {dot(running ? 'var(--success)' : 'var(--warning)', running)}
        <span className="tnum" style={{ fontWeight: 700 }}>{fmtClock(elapsed)}</span>
        <span className="hdr-timer-project" style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-secondary)', fontWeight: 500 }}>{workText(log)}</span>
      </>
    );
  } else if (pending) {
    face = <>{dot('var(--warning)', false)}<span className="hdr-timer-project">Saving…</span></>;
  } else {
    face = <><IconClock size={15} /><span className="hdr-timer-project">Start timer</span></>;
  }
  const title = log
    ? `${running ? 'Timer running' : 'Timer paused'} · ${workText(log)} · ${project?.name || ''} · ${fmtClock(elapsed)}`
    : pending ? 'A stopped timer is waiting to be saved' : 'Start a timer';

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="hdr-timer"
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{
          ...ghostButton, minHeight: 32, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 8, borderRadius: 10, flexShrink: 0, fontSize: 13,
          borderColor: log ? (running ? 'var(--success)' : 'var(--warning)') : undefined,
        }}
      >
        {face}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 49 }} onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Time tracker" className="hdr-timer-panel" style={{ ...card, position: 'absolute', top: 40, right: 0, zIndex: 50, width: 340, padding: 16, boxShadow: 'var(--shadow-lg)' }}>
            {offline && (
              <div style={{ fontSize: 12, color: 'var(--warning)', marginBottom: 12 }}>You are offline. A running timer keeps counting on the server.</div>
            )}
            {pending && (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
                Your stopped timer will be saved as soon as the connection is back. The time it records ends when you pressed Stop.
              </div>
            )}
            {log ? <RunningPanel key={log.id} timer={timer} elapsed={elapsed} onDone={() => setOpen(false)} /> : !pending && (
              <>
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>Start a timer</div>
                <WorkForm timer={timer} onDone={() => setOpen(false)} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* Is the open timer on this item? (work: { type, itemId }) */
const onItem = (log, work) => {
  if (!log || !work || log.workType !== work.type) return false;
  if (work.type === 'wbs') {
    // a task row: the timer covers it; a module: the timer covers all of it
    const ids = work.itemIds?.length ? work.itemIds : [work.itemId];
    const on = new Set(log.itemIds?.length ? log.itemIds : [log.wbsItemId]);
    return ids.length > 0 && ids.every((id) => id && on.has(id));
  }
  if (work.type === 'bug') {
    const ids = work.itemIds?.length ? work.itemIds : [work.itemId];
    const on = new Set(log.bugIds?.length ? log.bugIds : [log.bugId]);
    return ids.length > 0 && ids.every((id) => id && on.has(id));
  }
  const id = { cms: log.cmsTaskId, qa: log.releaseId }[work.type];
  return !!id && id === work.itemId;
};

/* ▶ on a WBS task, CMS task or bug row: start the timer on that item, switch to
   it, or show it's the one running. work: { type, itemId, title }. */
export function StartWorkButton({ projectId, work, compact = false, label = 'Start' }) {
  const timer = useWorkTimer();
  const here = onItem(timer?.log, work);
  // only the row the timer is on ticks — not every row on the page
  useTick(here && timer?.log?.status === 'running');
  if (!timer || !projectId || !(work?.itemId || work?.itemIds?.length)) return null;
  const { log, busy } = timer;
  if (!timer.projects.some((p) => p.id === projectId)) return null; // not one of their projects
  const elapsed = here ? api.elapsedMs(log, timer.serverNow()) : 0;
  const base = { ...ghostButton, padding: compact ? '2px 8px' : '4px 10px', minHeight: 0, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' };
  const stopProp = (fn) => (e) => { e.stopPropagation(); fn(); };
  if (here) {
    const running = log.status === 'running';
    return (
      <button
        style={{ ...base, borderColor: running ? 'var(--success)' : 'var(--warning)', color: running ? 'var(--success)' : 'var(--warning)' }}
        disabled={busy}
        title={running ? 'Timer running on this — click to pause' : 'Timer paused — click to resume'}
        onClick={stopProp(running ? timer.pause : timer.resume)}
      >
        {dot(running ? 'var(--success)' : 'var(--warning)', running)}<span className="tnum">{fmtClock(elapsed)}</span>
      </button>
    );
  }
  return (
    <button
      style={base}
      disabled={busy}
      title={log ? `Switch your timer to “${work.title}”` : `Start a timer on “${work.title}”`}
      aria-label={log ? `Switch timer to ${work.title}` : `Start timer on ${work.title}`}
      onClick={stopProp(() => (log ? timer.switchTo({ projectId, work }) : timer.start({ projectId, work })))}
    >
      <span aria-hidden="true" style={{ fontSize: 10 }}>▶</span>{compact ? null : log ? (work.itemIds?.length > 1 ? 'Switch to module' : 'Switch here') : label}
    </button>
  );
}

/* Project Hub → Time tab: start on this project, or see where the timer is */
export function ProjectTimerStrip({ projectId }) {
  const timer = useWorkTimer();
  const elapsed = useTimerElapsed();
  const [picking, setPicking] = useState(false);
  if (!timer) return null;
  const { log, busy } = timer;
  const here = log && log.projectId === projectId;
  const canStart = timer.projects.some((p) => p.id === projectId);
  const otherName = log && !here ? timer.projects.find((p) => p.id === log.projectId)?.name || 'another project' : null;
  return (
    <div style={{ ...card, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <IconClock size={18} />
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            {here ? <>Timer {log.status === 'running' ? 'running' : 'paused'} · <span className="tnum">{fmtClock(elapsed)}</span></> : log ? 'Your timer is on another project' : 'Track time live'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            {here
              ? workText(log)
              : log
              ? `${workText(log)} on ${otherName}. Switch task to move it here.`
              : 'Pick what you are on — a WBS task, a bug fix or a build you are testing — and start. Bugs and builds also have a Start button on their tabs.'}
          </div>
        </div>
        {here && (log.status === 'running'
          ? <button style={ghostButton} disabled={busy} onClick={timer.pause}>Pause</button>
          : <button style={ghostButton} disabled={busy} onClick={timer.resume}>Resume</button>)}
        {here && <button style={primaryButton(busy)} disabled={busy} onClick={() => timer.stop(log.note || '')}>{busy ? 'Saving…' : 'Stop & save'}</button>}
        {canStart && !picking && (
          <button style={here ? ghostButton : primaryButton(busy)} disabled={busy} onClick={() => setPicking(true)}>{log ? 'Switch task' : 'Start timer'}</button>
        )}
      </div>
      {picking && (
        <div style={{ marginTop: 16, maxWidth: 480 }}>
          <WorkForm timer={timer} mode={log ? 'switch' : 'start'} initialProjectId={projectId} projectFixed onDone={() => setPicking(false)} onCancel={() => setPicking(false)} />
        </div>
      )}
    </div>
  );
}
