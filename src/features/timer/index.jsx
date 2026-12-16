/* Work timer — the portal's time tracker (header widget + useWorkTimer()).

   The DATABASE is the source of truth (202609090001_time_logs.sql,
   202612040001_time_tracking.sql): a timer is a time_logs row with server
   timestamps; a user can have up to 3 open (running/paused) timers, one per
   project, and the database enforces it, so two tabs or the Chrome extension
   can never go past that. The browser never counts time itself: the clock shown is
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

   Up to 3 timers can be open at once, one per project (the database enforces
   it: 202612180001_three_timers_keep_close_requests.sql).

   Closing the tab while a timer runs asks the browser to confirm; a reload from
   the keyboard doesn't. Closing anyway loses nothing: timers keep running in
   the database and come back when the portal is opened again. */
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
/* projects this person timed lately, newest first (kept on this computer) */
const RECENT_KEY = 'miaro.recentTimerProjects';
function readRecentProjects() {
  try { return JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]').slice(0, 5); } catch { return []; }
}
function rememberProject(id) {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecentProjects().filter((x) => x !== id)].slice(0, 5))); } catch { /* private mode */ }
}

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

/* ---------- provider: the timer state for the whole portal ---------- */
export const MAX_TIMERS = 3;
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []); // older caches held one timer

export function TimerProvider({ user, projects = [], showToast, children }) {
  const uid = user?.id;
  const qc = useQueryClient();
  const keyOpen = `worktimer:${uid}:open`;
  const keyPending = `worktimer:${uid}:pendingStop`;

  // cached open timers → the widget shows them at once after a reload, even offline
  const [logs, setLogsState] = useState(() => (uid ? asList(store.get(`worktimer:${uid}:open`)) : []));
  const [pending, setPendingState] = useState(() => (uid ? asList(store.get(`worktimer:${uid}:pendingStop`)) : []));
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const skewRef = useRef(0); // server clock − browser clock, ms
  const chanRef = useRef(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const logsRef = useRef(logs);
  logsRef.current = logs;

  const setLogs = useCallback((next) => {
    const list = typeof next === 'function' ? next(logsRef.current) : next;
    logsRef.current = list;
    setLogsState(list);
    if (list.length) store.set(keyOpen, list); else store.del(keyOpen);
  }, [keyOpen]);
  const setPending = useCallback((next) => {
    const list = typeof next === 'function' ? next(pendingRef.current) : next;
    pendingRef.current = list;
    setPendingState(list);
    if (list.length) store.set(keyPending, list); else store.del(keyPending);
  }, [keyPending]);
  const replaceLog = useCallback((id, l) => setLogs((list) => (l ? list.map((x) => (x.id === id ? l : x)) : list.filter((x) => x.id !== id))), [setLogs]);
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

  // send the Stops that couldn't reach the server earlier; true when none are left
  const flushPending = useCallback(async () => {
    for (const p of [...pendingRef.current]) {
      try {
        const r = await api.stopTimeLogAt(p.id, p.endedAt, p.note);
        setPending((list) => list.filter((x) => x.id !== p.id));
        toast(r.discarded ? 'Timer stopped — it ran under a second, so nothing was saved' : `Saved ${fmtSaved(r.log)} to ${projectName(p.projectId)}`);
        announce();
      } catch (e) {
        if (isNetworkError(e)) return false;
        // the server refused it (e.g. the timer was discarded elsewhere): drop it
        setPending((list) => list.filter((x) => x.id !== p.id));
        toast(e.message || 'Could not save the stopped timer', 'error');
      }
    }
    return true;
  }, [announce, projectName, setPending, toast]);

  const refresh = useCallback(async () => {
    if (!uid) return;
    await flushPending();
    try {
      const open = await api.fetchMyOpenTimeLogs(uid);
      setOffline(false);
      // a Stop still waiting to be sent: that timer is over as far as the person is concerned
      const waiting = new Set(pendingRef.current.map((p) => p.id));
      setLogs(open.filter((l) => !waiting.has(l.id)));
    } catch (e) {
      if (isNetworkError(e)) setOffline(true);
    } finally {
      setLoaded(true);
    }
  }, [uid, flushPending, setLogs]);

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

  // keep retrying Stops that are waiting for the connection
  useEffect(() => {
    if (!pending.length) return undefined;
    const t = setInterval(() => { flushPending(); }, RETRY_MS);
    return () => clearInterval(t);
  }, [pending, flushPending]);

  // Warn before CLOSING the tab while a timer runs (or a Stop is unsent), not
  // on a reload: a reload keeps every timer, it is back a second later. A reload
  // from the keyboard (F5, Ctrl/Cmd+R) is recognised and lets the page go
  // quietly. The browser's own reload button can't be told apart from closing
  // (browsers don't say which), so it may still ask; leaving anyway loses
  // nothing, the timers keep running in the database.
  const mustWarn = logs.some((l) => l.status === 'running') || pending.length > 0;
  useEffect(() => {
    if (!mustWarn) return undefined;
    let reloading = false;
    let reset = null;
    const onKey = (e) => {
      const k = (e.key || '').toLowerCase();
      if (k === 'f5' || ((e.ctrlKey || e.metaKey) && k === 'r')) {
        reloading = true;
        clearTimeout(reset);
        reset = setTimeout(() => { reloading = false; }, 2000);
      }
    };
    const onBeforeUnload = (e) => {
      if (reloading) return undefined;
      e.preventDefault();
      e.returnValue = LEAVE_WARNING; // browsers show their own wording
      return LEAVE_WARNING;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      clearTimeout(reset);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [mustWarn]);

  const logOn = useCallback((projectId) => logsRef.current.find((l) => l.projectId === projectId) || null, []);

  // stop timer `fromId` and start on other work at the same instant
  const switchFrom = useCallback(async (fromId, { projectId, work, note = '' }, stopNote = '') => {
    const from = logsRef.current.find((l) => l.id === fromId);
    if (!from || !projectId || !work || busy) return false;
    if (work.type === 'other' && !note.trim()) { toast('Add a short note on what you are working on.', 'error'); return false; }
    const other = logsRef.current.find((l) => l.projectId === projectId && l.id !== fromId);
    if (other) { toast(`You already have a timer on ${projectName(projectId)}. Switch that one instead.`, 'error'); return false; }
    setBusy(true);
    const endedAt = new Date(serverNow()).toISOString();
    try {
      const r = await api.switchWork(from.id, endedAt, stopNote.trim(), { projectId, work, note: note.trim(), logDate: localDate(serverNow()) });
      replaceLog(from.id, r.log);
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
  }, [busy, serverNow, replaceLog, announce, toast, projectName, refresh]);

  // work: { type, itemId, label, title } from the WorkPicker — required.
  // A project that already has a timer switches that timer to the new work.
  const start = useCallback(async ({ projectId, work, note = '' }) => {
    if (!projectId || busy) return false;
    if (!work) { toast('Choose what you are working on.', 'error'); return false; }
    if (work.type === 'other' && !note.trim()) { toast('Add a short note on what you are working on.', 'error'); return false; }
    const here = logsRef.current.find((l) => l.projectId === projectId);
    if (here) return switchFrom(here.id, { projectId, work, note });
    if (logsRef.current.length >= MAX_TIMERS) {
      toast(`You can run timers on up to ${MAX_TIMERS} projects at once. Stop one first.`, 'error');
      return false;
    }
    setBusy(true);
    try {
      const t0 = Date.now();
      const l = await api.startWork({ projectId, work, note: note.trim(), logDate: localDate(serverNow()) });
      // the row's started_at is the server's now(): a free clock check
      if (l?.startedAt) skewRef.current = new Date(l.startedAt).getTime() - (t0 + Date.now()) / 2;
      setLogs((list) => [...list.filter((x) => x.id !== l.id), l]);
      announce();
      qc.invalidateQueries({ queryKey: ['workWbs', projectId] });
      qc.invalidateQueries({ queryKey: ['workCms', projectId] });
      toast(`Timer started · ${work.title || projectName(projectId)}`);
      return true;
    } catch (e) {
      await refresh();
      toast(isNetworkError(e) ? 'You are offline. Connect to start the timer.' : e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, serverNow, setLogs, announce, toast, projectName, refresh, qc, switchFrom]);

  // the timer on that project switches; with none there, a new one starts
  const switchTo = useCallback((target, stopNote = '', fromId = null) => {
    const from = fromId || logsRef.current.find((l) => l.projectId === target.projectId)?.id;
    return from ? switchFrom(from, target, stopNote) : start(target);
  }, [switchFrom, start]);

  const pause = useCallback(async (id) => {
    const log = logsRef.current.find((l) => l.id === id);
    if (!log || log.status !== 'running' || busy) return;
    setBusy(true);
    try { replaceLog(id, await api.pauseTimeLog(id)); announce(); }
    catch (e) { await refresh(); toast(isNetworkError(e) ? 'You are offline. The timer is still running.' : e.message, 'error'); }
    finally { setBusy(false); }
  }, [busy, replaceLog, announce, refresh, toast]);

  const resume = useCallback(async (id) => {
    const log = logsRef.current.find((l) => l.id === id);
    if (!log || log.status !== 'paused' || busy) return;
    setBusy(true);
    try { replaceLog(id, await api.resumeTimeLog(id)); announce(); }
    catch (e) { await refresh(); toast(isNetworkError(e) ? 'You are offline. Connect to resume.' : e.message, 'error'); }
    finally { setBusy(false); }
  }, [busy, replaceLog, announce, refresh, toast]);

  const stop = useCallback(async (id, note = '') => {
    const log = logsRef.current.find((l) => l.id === id);
    if (!log || busy) return;
    setBusy(true);
    // the moment Stop was pressed, on the server clock
    const req = { id: log.id, projectId: log.projectId, endedAt: new Date(serverNow()).toISOString(), note: note.trim() };
    setPending((list) => [...list.filter((x) => x.id !== req.id), req]); // survives a reload or a dropped connection
    try {
      const r = await api.stopTimeLogAt(req.id, req.endedAt, req.note);
      setPending((list) => list.filter((x) => x.id !== req.id));
      replaceLog(id, null);
      announce();
      toast(r.discarded ? 'Timer stopped — it ran under a second, so nothing was saved' : `Saved ${fmtSaved(r.log)} · ${workText(log)}`);
    } catch (e) {
      if (isNetworkError(e)) {
        replaceLog(id, null);
        toast('You are offline. The stop time is kept and will be saved when you are back online.', 'error');
      } else {
        setPending((list) => list.filter((x) => x.id !== req.id));
        await refresh();
        toast(e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }, [busy, serverNow, setPending, replaceLog, announce, toast, refresh]);

  const discard = useCallback(async (id) => {
    const log = logsRef.current.find((l) => l.id === id);
    if (!log || busy) return;
    const ok = await confirmAction({ message: 'Discard this timer? The time on it will not be saved.', confirmLabel: 'Discard', danger: true });
    if (!ok) return;
    setBusy(true);
    try { await api.discardTimeLog(id); replaceLog(id, null); announce(); toast('Timer discarded'); }
    catch (e) { await refresh(); toast(e.message, 'error'); }
    finally { setBusy(false); }
  }, [busy, replaceLog, announce, toast, refresh]);

  const value = useMemo(() => ({
    user, logs, pending, loaded, busy, offline, projects, serverNow, logOn, full: logs.length >= MAX_TIMERS,
    start, switchTo, pause, resume, stop, discard, refresh,
  }), [user, logs, pending, loaded, busy, offline, projects, serverNow, logOn, start, switchTo, pause, resume, stop, discard, refresh]);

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

/* ---------- header widget ---------- */
const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4, display: 'block' };
const dot = (color, pulse) => (
  <span className={pulse ? 'timer-dot-pulse' : undefined} style={{ width: 8, height: 8, borderRadius: 999, background: color, flexShrink: 0, display: 'inline-block' }} />
);
const linkBtn = { ...ghostButton, border: 'none', fontSize: 12, padding: '4px 0', minHeight: 0 };

/* project + work + note. mode 'start' or 'switch' (from timer fromId);
   projectFixed hides the project choice */
function WorkForm({ timer, mode = 'start', fromId = null, initialProjectId = '', initialWork = null, projectFixed = false, stopNote = '', onDone, onCancel }) {
  const { projects, busy, user, logs } = timer;
  // a project that already has another timer can't be picked here: switch that timer instead
  const taken = new Set(logs.filter((l) => l.id !== fromId).map((l) => l.projectId));
  const free = projects.filter((p) => !taken.has(p.id));
  const [projectId, setProjectId] = useState(initialProjectId || (free.length === 1 ? free[0].id : ''));
  // the projects you timed last come first; a search box when the list is long (audit stage 7)
  const [projQ, setProjQ] = useState('');
  const recentIds = readRecentProjects();
  const ordered = [...projects].sort((a, b) => {
    const ra = recentIds.indexOf(a.id); const rb = recentIds.indexOf(b.id);
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || a.name.localeCompare(b.name);
  });
  const pq = projQ.trim().toLowerCase();
  const shownProjects = pq ? ordered.filter((p) => p.name.toLowerCase().includes(pq) || p.id === projectId) : ordered;
  const recentList = shownProjects.filter((p) => recentIds.includes(p.id));
  const restList = shownProjects.filter((p) => !recentIds.includes(p.id));
  const [work, setWork] = useState(initialWork);
  const [note, setNote] = useState('');
  const project = projects.find((p) => p.id === projectId) || null;
  const needsNote = work?.type === 'other';
  const ready = !!projectId && !!work && (!needsNote || !!note.trim()) && !busy;
  const go = async () => {
    if (!ready) return;
    const ok = mode === 'switch'
      ? await timer.switchTo({ projectId, work, note }, stopNote, fromId)
      : await timer.start({ projectId, work, note });
    if (ok) { rememberProject(projectId); onDone?.(); }
  };

  if (!projects.length) {
    return <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>You are not on any project yet. Ask your Team Lead to add you to one.</div>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!projectFixed && (
        <div>
          <label style={lbl} htmlFor={`timer-project-${mode}`}>Project</label>
          {projects.length > 12 && (
            <input aria-label="Find a project" style={{ ...inputStyle, marginBottom: 6 }} value={projQ} placeholder={`Find a project (${projects.length})…`} onChange={(e) => setProjQ(e.target.value)} />
          )}
          <select id={`timer-project-${mode}`} style={inputStyle} value={projectId} onChange={(e) => { setProjectId(e.target.value); setWork(null); }}>
            <option value="">{pq && !shownProjects.length ? 'No project matches' : 'Choose a project…'}</option>
            {recentList.length > 0 && (
              <optgroup label="Recent">
                {recentList.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>{p.name}{taken.has(p.id) ? ' (timer running)' : ''}</option>)}
              </optgroup>
            )}
            {recentList.length > 0 ? (
              <optgroup label="All projects">
                {restList.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>{p.name}{taken.has(p.id) ? ' (timer running)' : ''}</option>)}
              </optgroup>
            ) : restList.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>{p.name}{taken.has(p.id) ? ' (timer running)' : ''}</option>)}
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

/* one open timer in the panel: clock, what, and its controls */
function TimerCard({ timer, log, onDone }) {
  const { busy } = timer;
  const running = log.status === 'running';
  useTick(running);
  const elapsed = api.elapsedMs(log, timer.serverNow());
  const [note, setNote] = useState(log.note || '');
  const [switching, setSwitching] = useState(false);
  const project = timer.projects.find((p) => p.id === log.projectId);
  // one running stretch past 10 h, and no "yes" in the last 2 h → ask (the nightly job stops it otherwise)
  const nowMs = timer.serverNow();
  const stretchStart = log.resumedAt || log.startedAt;
  const stretchMs = running && stretchStart ? nowMs - new Date(stretchStart).getTime() : 0;
  const saidYes = log.stillWorkingAt && nowMs - new Date(log.stillWorkingAt).getTime() < 2 * 3600000;
  const longRun = stretchMs > LONG_RUN_HOURS * 3600000 && !saidYes;
  const [yesBusy, setYesBusy] = useState(false);
  const sayYes = async () => {
    setYesBusy(true);
    try { await api.stillWorking(log.id); await timer.refresh(); } finally { setYesBusy(false); }
  };
  const started = log.startedAt ? new Date(log.startedAt) : null;
  const color = running ? 'var(--success)' : 'var(--warning)';
  if (switching) {
    return (
      <div className="timer-card">
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Switch task</div>
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>Now: {workText(log)} · <span className="tnum">{fmtClock(elapsed)}</span></div>
        <WorkForm timer={timer} mode="switch" fromId={log.id} initialProjectId={log.projectId} stopNote={note} onDone={onDone} onCancel={() => setSwitching(false)} />
      </div>
    );
  }
  return (
    <div className="timer-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color }}>
          {dot(color, running)} {running ? 'Running' : 'Paused'}
        </span>
        <span className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, marginLeft: 'auto' }}>{fmtClock(elapsed)}</span>
      </div>
      <WorkLine log={log} project={project} />
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: -6 }}>
        {started ? `Started ${started.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
        {log.pausedMs > 0 || log.status === 'paused' ? ' · pauses not counted' : ''}
      </div>
      {longRun && (
        <div role="alert" style={{ fontSize: 12, padding: '8px 12px', borderRadius: 8, background: 'var(--warning-soft, rgba(245,158,11,0.12))', color: 'var(--tone-warning-fg)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span><b>Still working?</b> This timer has run for over {LONG_RUN_HOURS} hours without a break. If nobody answers, it stops by itself tonight at 23:30, counting {LONG_RUN_HOURS} hours.</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ ...ghostButton, minHeight: 28, padding: '0 10px', fontSize: 12 }} disabled={yesBusy || busy} onClick={sayYes}>{yesBusy ? 'Saving…' : 'Yes, keep going'}</button>
            <button type="button" style={{ ...primaryButton(busy), minHeight: 28, padding: '0 10px', fontSize: 12 }} disabled={busy} onClick={() => timer.stop(log.id, note)}>Stop now</button>
          </span>
        </div>
      )}
      <input aria-label="Note (optional)" style={inputStyle} value={note} placeholder="Note (optional): what did you get done?" onChange={(e) => setNote(e.target.value)} />
      <div style={{ display: 'flex', gap: 8 }}>
        {running
          ? <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={() => timer.pause(log.id)}>Pause</button>
          : <button style={{ ...ghostButton, flex: 1 }} disabled={busy} onClick={() => timer.resume(log.id)}>Resume</button>}
        <button style={{ ...primaryButton(busy), flex: 1.4 }} disabled={busy} onClick={() => timer.stop(log.id, note)}>{busy ? 'Saving…' : 'Stop & save'}</button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <button onClick={() => setSwitching(true)} disabled={busy} style={{ ...linkBtn, color: 'var(--brand)' }}>Switch task</button>
        <button onClick={() => timer.discard(log.id)} disabled={busy} style={{ ...linkBtn, color: 'var(--danger)' }}>Discard timer</button>
      </div>
    </div>
  );
}

/* the header button: the newest timer's clock, and how many run */
function TimerFace({ timer }) {
  const { logs, pending } = timer;
  const main = [...logs].reverse().find((l) => l.status === 'running') || logs[logs.length - 1] || null;
  const running = main?.status === 'running';
  useTick(running);
  if (main) {
    return (
      <>
        {dot(running ? 'var(--success)' : 'var(--warning)', running)}
        <span className="tnum" style={{ fontWeight: 700 }}>{fmtClock(api.elapsedMs(main, timer.serverNow()))}</span>
        <span className="hdr-timer-project" style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-secondary)', fontWeight: 500 }}>{workText(main)}</span>
        {logs.length > 1 && <span className="hdr-timer-count" title={`${logs.length} timers open`}>+{logs.length - 1}</span>}
      </>
    );
  }
  if (pending.length) return <>{dot('var(--warning)', false)}<span className="hdr-timer-project">Saving…</span></>;
  return <><IconClock size={15} /><span className="hdr-timer-project">Start timer</span></>;
}

export function HeaderTimer() {
  const timer = useWorkTimer();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!timer) return null;
  const { logs, pending, offline, full } = timer;
  const anyRunning = logs.some((l) => l.status === 'running');
  const title = logs.length
    ? `${logs.length === 1 ? (anyRunning ? 'Timer running' : 'Timer paused') : `${logs.length} timers open`} · ${logs.map((l) => `${workText(l)} (${timer.projects.find((p) => p.id === l.projectId)?.name || ''})`).join(' · ')}`
    : pending.length ? 'A stopped timer is waiting to be saved' : 'Start a timer';
  const close = () => { setOpen(false); setAdding(false); };

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => { setOpen((v) => !v); setAdding(false); }}
        className="hdr-timer"
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{
          ...ghostButton, minHeight: 32, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 8, borderRadius: 10, flexShrink: 0, fontSize: 13,
          borderColor: logs.length ? (anyRunning ? 'var(--success)' : 'var(--warning)') : undefined,
        }}
      >
        <TimerFace timer={timer} />
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 49 }} onClick={close} />
          <div role="dialog" aria-label="Time tracker" className="hdr-timer-panel" style={{ ...card, position: 'absolute', top: 40, right: 0, zIndex: 50, width: 360, maxHeight: 'calc(100vh - 80px)', overflowY: 'auto', padding: 16, boxShadow: 'var(--shadow-lg)' }}>
            {offline && (
              <div style={{ fontSize: 12, color: 'var(--warning)', marginBottom: 12 }}>You are offline. Running timers keep counting on the server.</div>
            )}
            {pending.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
                {pending.length === 1 ? 'A stopped timer' : `${pending.length} stopped timers`} will be saved as soon as the connection is back. The time recorded ends when you pressed Stop.
              </div>
            )}
            {logs.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{logs.length === 1 ? 'Your timer' : `Your timers (${logs.length} of ${MAX_TIMERS})`}</div>
                <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>one per project</span>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {logs.map((l) => <TimerCard key={l.id} timer={timer} log={l} onDone={close} />)}
            </div>
            {adding ? (
              <div style={{ marginTop: logs.length ? 16 : 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>{logs.length ? 'Start a timer on another project' : 'Start a timer'}</div>
                <WorkForm timer={timer} onDone={close} onCancel={logs.length ? () => setAdding(false) : null} />
              </div>
            ) : !logs.length ? (
              !pending.length && (
                <>
                  <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>Start a timer</div>
                  <WorkForm timer={timer} onDone={close} />
                </>
              )
            ) : full ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 12 }}>You have timers on {MAX_TIMERS} projects, the most at once. Stop one to start on another project.</div>
            ) : (
              <button style={{ ...ghostButton, width: '100%', marginTop: 12 }} disabled={timer.busy} onClick={() => setAdding(true)}>+ Timer on another project</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* Is this open timer on this item? (work: { type, itemId }) */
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

/* ▶ on a WBS task, CMS task or bug row: start a timer on that item, switch this
   project's timer to it, or show it's the one running. work: { type, itemId, title }. */
export function StartWorkButton({ projectId, work, compact = false, label = 'Start' }) {
  const timer = useWorkTimer();
  const mine = timer?.logs?.find((l) => onItem(l, work)) || null;
  // only the row a timer is on ticks — not every row on the page
  useTick(mine?.status === 'running');
  if (!timer || !projectId || !(work?.itemId || work?.itemIds?.length)) return null;
  const { busy } = timer;
  if (!timer.projects.some((p) => p.id === projectId)) return null; // not one of their projects
  const base = { ...ghostButton, padding: compact ? '2px 8px' : '4px 10px', minHeight: 0, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' };
  const stopProp = (fn) => (e) => { e.stopPropagation(); fn(); };
  if (mine) {
    const running = mine.status === 'running';
    return (
      <button
        style={{ ...base, borderColor: running ? 'var(--success)' : 'var(--warning)', color: running ? 'var(--success)' : 'var(--warning)' }}
        disabled={busy}
        title={running ? 'Timer running on this — click to pause' : 'Timer paused — click to resume'}
        onClick={stopProp(() => (running ? timer.pause(mine.id) : timer.resume(mine.id)))}
      >
        {dot(running ? 'var(--success)' : 'var(--warning)', running)}<span className="tnum">{fmtClock(api.elapsedMs(mine, timer.serverNow()))}</span>
      </button>
    );
  }
  const here = timer.logOn(projectId);
  const blocked = !here && timer.full;
  return (
    <button
      style={{ ...base, opacity: blocked ? 0.55 : 1 }}
      disabled={busy || blocked}
      title={blocked ? `You have timers on ${MAX_TIMERS} projects. Stop one to start here.` : here ? `Switch this project’s timer to “${work.title}”` : `Start a timer on “${work.title}”`}
      aria-label={here ? `Switch timer to ${work.title}` : `Start timer on ${work.title}`}
      onClick={stopProp(() => timer.switchTo({ projectId, work }))}
    >
      <span aria-hidden="true" style={{ fontSize: 10 }}>▶</span>{compact ? null : here ? (work.itemIds?.length > 1 ? 'Switch to module' : 'Switch here') : label}
    </button>
  );
}

/* Project Hub → Time tab: this project's timer, or start one here */
export function ProjectTimerStrip({ projectId }) {
  const timer = useWorkTimer();
  const log = timer?.logs?.find((l) => l.projectId === projectId) || null;
  useTick(log?.status === 'running');
  const [picking, setPicking] = useState(false);
  if (!timer) return null;
  const { busy, logs, full } = timer;
  const canStart = timer.projects.some((p) => p.id === projectId);
  const others = logs.filter((l) => l.projectId !== projectId);
  const elapsed = log ? api.elapsedMs(log, timer.serverNow()) : 0;
  return (
    <div style={{ ...card, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <IconClock size={18} />
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            {log ? <>Timer {log.status === 'running' ? 'running' : 'paused'} · <span className="tnum">{fmtClock(elapsed)}</span></> : 'Track time live'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            {log
              ? workText(log)
              : full
              ? `You have timers on ${MAX_TIMERS} projects, the most at once. Stop one to start here.`
              : 'Pick what you are on — a WBS task, a bug fix or a build you are testing — and start. Bugs and builds also have a Start button on their tabs.'}
            {others.length > 0 && !full && <> · {others.length === 1 ? '1 timer' : `${others.length} timers`} on other projects keep running.</>}
          </div>
        </div>
        {log && (log.status === 'running'
          ? <button style={ghostButton} disabled={busy} onClick={() => timer.pause(log.id)}>Pause</button>
          : <button style={ghostButton} disabled={busy} onClick={() => timer.resume(log.id)}>Resume</button>)}
        {log && <button style={primaryButton(busy)} disabled={busy} onClick={() => timer.stop(log.id, log.note || '')}>{busy ? 'Saving…' : 'Stop & save'}</button>}
        {canStart && !picking && (log || !full) && (
          <button style={log ? ghostButton : primaryButton(busy)} disabled={busy} onClick={() => setPicking(true)}>{log ? 'Switch task' : 'Start timer'}</button>
        )}
      </div>
      {picking && (
        <div style={{ marginTop: 16, maxWidth: 480 }}>
          <WorkForm timer={timer} mode={log ? 'switch' : 'start'} fromId={log?.id || null} initialProjectId={projectId} projectFixed onDone={() => setPicking(false)} onCancel={() => setPicking(false)} />
        </div>
      )}
    </div>
  );
}
