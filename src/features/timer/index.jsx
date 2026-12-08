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
const fmtHours = (h) => `${h} h`;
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
      toast(r.discarded ? 'Timer stopped — under a minute, so nothing was saved' : `Saved ${fmtHours(r.log.hours)} to ${projectName(p.projectId)}`);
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
      chan.onmessage = () => refresh();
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

  const start = useCallback(async ({ projectId, wbsItemId = null, note = '' }) => {
    if (!projectId || busy) return false;
    if (log) { toast('You already have a timer running. Stop it before starting another.', 'error'); return false; }
    setBusy(true);
    try {
      const t0 = Date.now();
      const l = await api.startTimeLog({ projectId, wbsItemId, note, logDate: localDate(serverNow()) });
      // the row's started_at is the server's now(): a free clock check
      if (l?.startedAt) skewRef.current = new Date(l.startedAt).getTime() - (t0 + Date.now()) / 2;
      setLog(l);
      announce();
      toast(`Timer started on ${projectName(projectId)}`);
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
  }, [busy, log, serverNow, setLog, announce, toast, projectName, refresh]);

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
      toast(r.discarded ? 'Timer stopped — under a minute, so nothing was saved' : `Saved ${fmtHours(r.log.hours)} to ${projectName(req.projectId)}`);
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
    log, pending, loaded, busy, offline, projects, serverNow,
    start, pause, resume, stop, discard, refresh,
  }), [log, pending, loaded, busy, offline, projects, serverNow, start, pause, resume, stop, discard, refresh]);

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

function StartForm({ timer, onDone, initialProjectId = '' }) {
  const { projects, busy } = timer;
  const [projectId, setProjectId] = useState(initialProjectId || (projects.length === 1 ? projects[0].id : ''));
  const [wbsItemId, setWbsItemId] = useState('');
  const [note, setNote] = useState('');
  const project = projects.find((p) => p.id === projectId);
  const wbsQ = useQuery({
    queryKey: ['timerWbs', projectId],
    queryFn: () => api.fetchWbsItems(projectId),
    enabled: !!projectId && project?.type !== 'cms',
    staleTime: 60000,
  });
  const tasks = (wbsQ.data || []).filter((i) => i.type !== 'milestone' && i.status !== 'completed');
  const go = async () => { if (await timer.start({ projectId, wbsItemId: wbsItemId || null, note })) onDone?.(); };

  if (!projects.length) {
    return <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>You are not on any project yet. Ask your Team Lead to add you to one.</div>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <label style={lbl} htmlFor="timer-project">Project</label>
        <select id="timer-project" style={inputStyle} value={projectId} onChange={(e) => { setProjectId(e.target.value); setWbsItemId(''); }}>
          <option value="">Choose a project…</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {projectId && tasks.length > 0 && (
        <div>
          <label style={lbl} htmlFor="timer-task">WBS task (optional)</label>
          <select id="timer-task" style={inputStyle} value={wbsItemId} onChange={(e) => setWbsItemId(e.target.value)}>
            <option value="">No specific task</option>
            {tasks.map((i) => <option key={i.id} value={i.id}>{(i.module ? `${i.module} · ` : '') + (i.title || 'Task')}</option>)}
          </select>
        </div>
      )}
      <div>
        <label style={lbl} htmlFor="timer-note">What are you working on? (optional)</label>
        <input id="timer-note" style={inputStyle} value={note} placeholder="e.g. Checkout screen" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && projectId && go()} />
      </div>
      <button style={primaryButton(!projectId || busy)} disabled={!projectId || busy} onClick={go}>{busy ? 'Starting…' : 'Start timer'}</button>
    </div>
  );
}

function RunningPanel({ timer, elapsed, onDone }) {
  const { log, busy } = timer;
  const [note, setNote] = useState(log.note || '');
  const project = timer.projects.find((p) => p.id === log.projectId);
  const running = log.status === 'running';
  const longRun = elapsed > LONG_RUN_HOURS * 3600000;
  const started = log.startedAt ? new Date(log.startedAt) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: running ? 'var(--success)' : 'var(--warning)' }}>
          {dot(running ? 'var(--success)' : 'var(--warning)', running)} {running ? 'Running' : 'Paused'}
        </div>
        <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, marginTop: 4 }}>{fmtClock(elapsed)}</div>
        <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{project?.name || 'Project'}</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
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
        <input id="timer-stop-note" style={inputStyle} value={note} placeholder="What did you work on?" onChange={(e) => setNote(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {running
          ? <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={timer.pause}>Pause</button>
          : <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={timer.resume}>Resume</button>}
        <button style={{ ...primaryButton(busy), flex: 1.4 }} disabled={busy} onClick={async () => { await timer.stop(note); onDone?.(); }}>{busy ? 'Saving…' : 'Stop & save'}</button>
      </div>
      <button onClick={timer.discard} disabled={busy} style={{ ...ghostButton, border: 'none', color: 'var(--danger)', fontSize: 12, padding: '4px 0', alignSelf: 'flex-start', minHeight: 0 }}>Discard timer</button>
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
        <span className="hdr-timer-project" style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-secondary)', fontWeight: 500 }}>{project?.name || ''}</span>
      </>
    );
  } else if (pending) {
    face = <>{dot('var(--warning)', false)}<span className="hdr-timer-project">Saving…</span></>;
  } else {
    face = <><IconClock size={15} /><span className="hdr-timer-project">Start timer</span></>;
  }
  const title = log
    ? `${running ? 'Timer running' : 'Timer paused'} · ${project?.name || ''} · ${fmtClock(elapsed)}`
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
          <div role="dialog" aria-label="Time tracker" className="hdr-timer-panel" style={{ ...card, position: 'absolute', top: 40, right: 0, zIndex: 50, width: 320, padding: 16, boxShadow: 'var(--shadow-lg)' }}>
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
                <StartForm timer={timer} onDone={() => setOpen(false)} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* Project Hub → Time tab: start on this project, or see where the timer is */
export function ProjectTimerStrip({ projectId }) {
  const timer = useWorkTimer();
  const elapsed = useTimerElapsed();
  if (!timer) return null;
  const { log, busy } = timer;
  const here = log && log.projectId === projectId;
  const canStart = timer.projects.some((p) => p.id === projectId);
  const otherName = log && !here ? timer.projects.find((p) => p.id === log.projectId)?.name || 'another project' : null;
  return (
    <div style={{ ...card, padding: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <IconClock size={18} />
      <div style={{ flex: 1, minWidth: 180 }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>
          {here ? <>Timer {log.status === 'running' ? 'running' : 'paused'} · <span className="tnum">{fmtClock(elapsed)}</span></> : log ? 'Your timer is on another project' : 'Track time live'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
          {here
            ? 'Pause or stop it from the timer at the top of the page. It keeps running while you move around the portal.'
            : log
            ? `It is running on ${otherName}. Stop it before starting one here.`
            : 'Start a timer and it is saved to this project when you stop it.'}
        </div>
      </div>
      {here ? (
        log.status === 'running'
          ? <button style={ghostButton} disabled={busy} onClick={timer.pause}>Pause</button>
          : <button style={ghostButton} disabled={busy} onClick={timer.resume}>Resume</button>
      ) : !log && canStart && (
        <button style={primaryButton(busy)} disabled={busy} onClick={() => timer.start({ projectId })}>{busy ? 'Starting…' : 'Start timer'}</button>
      )}
      {here && <button style={primaryButton(busy)} disabled={busy} onClick={() => timer.stop(log.note || '')}>{busy ? 'Saving…' : 'Stop & save'}</button>}
    </div>
  );
}
