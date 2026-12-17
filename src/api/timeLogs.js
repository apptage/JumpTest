/* Shared time-log API — the ONE surface used by the web app (Project Hub) AND
   the Chrome extension. It's a factory so each host binds its own Supabase
   client: the web app's default client, or the extension's chrome.storage-backed
   client. No React, no other app code — safe to bundle into a service worker.

   Timer rows are created/transitioned ONLY through the RPCs (the DB owns the
   hours math — see fixes23.sql). Manual entries are plain inserts. */

export function mapTimeLog(t) {
  if (!t) return null;
  return {
    id: t.id,
    userId: t.user_id,
    projectId: t.project_id,
    wbsItemId: t.wbs_item_id,
    // what the time was spent on (202612080001_time_log_work.sql)
    workType: t.work_type || (t.wbs_item_id ? 'wbs' : 'other'), // wbs | cms | bug | qa | other
    workLabel: t.work_label || null,       // 'other' kind: meeting, code_review, …
    workTitle: t.work_title || '',         // snapshot of the item's name
    cmsTaskId: t.cms_task_id || null,
    bugId: t.bug_id || null,
    releaseId: t.release_id || null,
    // every WBS task the log covers (one timer on a whole module / several tasks)
    itemIds: Array.isArray(t.item_ids) && t.item_ids.length && t.work_type !== 'bug'
      ? t.item_ids
      : Array.isArray(t.time_log_items) && t.time_log_items.length
      ? t.time_log_items.map((x) => x.wbs_item_id)
      : t.wbs_item_id ? [t.wbs_item_id] : [],
    // every bug a 'bug' log covers (one timer on several bugs)
    bugIds: Array.isArray(t.item_ids) && t.item_ids.length && t.work_type === 'bug'
      ? t.item_ids
      : Array.isArray(t.time_log_bugs) && t.time_log_bugs.length
      ? t.time_log_bugs.map((x) => x.bug_id)
      : t.bug_id ? [t.bug_id] : [],
    source: t.source || 'manual',          // 'timer' | 'manual'
    status: t.status || 'completed',       // 'running' | 'paused' | 'completed'
    hours: t.hours == null ? null : Number(t.hours), // null while running/paused
    logDate: t.log_date,
    note: t.note || '',
    startedAt: t.started_at || null,
    endedAt: t.ended_at || null,
    resumedAt: t.resumed_at || null,       // start of the current open segment
    stillWorkingAt: t.still_working_at || null, // last "yes, still working" (audit stage 7)
    autoStopped: !!t.auto_stopped,         // stopped by the nightly job after 10 h with no answer
    pausedMs: Number(t.paused_ms || 0),
    workedMs: Number(t.worked_ms || 0),    // sum of CLOSED segments
    createdAt: t.created_at,
    updatedAt: t.updated_at || t.created_at,
  };
}

// Elapsed working ms for a log right now — the same formula the DB uses:
// running = worked_ms + (now - resumed_at); paused/completed = worked_ms.
export function elapsedMs(log, nowMs = Date.now()) {
  if (!log) return 0;
  if (log.status === 'running' && log.resumedAt) {
    return log.workedMs + Math.max(0, nowMs - new Date(log.resumedAt).getTime());
  }
  return log.workedMs;
}

// true when the failure is "the time_logs migration isn't deployed yet"
export function isMissingTimeLogs(e) {
  return (
    e?.code === '42P01' || // undefined_table
    e?.code === 'PGRST205' || // PostgREST: table not in schema cache
    e?.code === 'PGRST202' || // PostgREST: function not found
    (/time_log/i.test(e?.message || '') && /(does not exist|schema cache|not find)/i.test(e?.message || ''))
  );
}
const MIGRATION_MSG = 'Time logs aren’t enabled yet — run the time_logs migration (fixes23) on the database.';

// the insert columns for a work choice { type, itemId, label }
// the task and bug lists embedded with a log
export const WITH_ITEMS = '*, time_log_items(wbs_item_id), time_log_bugs(bug_id)';
export const isMissingEmbed = (e) => e?.code === 'PGRST200' || /time_log_(items|bugs)/.test(e?.message || '');

function workColumns(w) {
  if (!w) return { work_type: 'other', work_label: 'general' };
  return {
    work_type: w.type,
    work_label: w.type === 'other' ? w.label || 'general' : null,
    wbs_item_id: w.type === 'wbs' ? w.itemId || w.itemIds?.[0] || null : null,
    cms_task_id: w.type === 'cms' ? w.itemId : null,
    bug_id: w.type === 'bug' ? w.itemId || w.itemIds?.[0] || null : null,
    release_id: w.type === 'qa' ? w.itemId : null,
  };
}

export function makeTimeLogApi(supabase) {
  async function rpc(name, args) {
    const { data, error } = await supabase.rpc(name, args);
    if (error) {
      if (isMissingTimeLogs(error)) throw new Error(MIGRATION_MSG);
      throw error;
    }
    return data;
  }

  return {
    // ---- reads ----
    // every entry on one project, paged past PostgREST's 1000-row cap (exports)
    async fetchTimeLogsForProject(projectId) {
      const PAGE = 1000;
      const out = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('time_logs')
          .select('*')
          .eq('project_id', projectId)
          .order('log_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, from + PAGE - 1);
        if (error) {
          if (isMissingTimeLogs(error)) return [];
          throw error;
        }
        out.push(...(data || []).map(mapTimeLog));
        if (!data || data.length < PAGE) return out;
      }
    },

    // every log the caller may see for these users (RLS-scoped), paged past
    // PostgREST's row cap — feeds the per-user summaries on the Users page
    async fetchTimeLogsForUsers(userIds) {
      if (!userIds?.length) return [];
      const PAGE = 1000;
      const out = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('time_logs')
          .select('*')
          .in('user_id', userIds)
          .order('id')
          .range(from, from + PAGE - 1);
        if (error) {
          if (isMissingTimeLogs(error)) return [];
          throw error;
        }
        out.push(...(data || []).map(mapTimeLog));
        if (!data || data.length < PAGE) return out;
      }
    },

    // the caller's own logs on a project for one calendar date (extension "today")
    async fetchMyTimeLogsForProject(projectId, logDate, userId) {
      const { data, error } = await supabase
        .from('time_logs')
        .select('*')
        .eq('project_id', projectId)
        .eq('user_id', userId)
        .eq('log_date', logDate)
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingTimeLogs(error)) return [];
        throw error;
      }
      return (data || []).map(mapTimeLog);
    },

    // the caller's open (running/paused) timers, oldest first — up to 3, one per project
    async fetchMyOpenTimeLogs(userId) {
      const q = (cols) => supabase
        .from('time_logs')
        .select(cols)
        .eq('user_id', userId)
        .in('status', ['running', 'paused'])
        .order('started_at', { ascending: true });
      let { data, error } = await q(WITH_ITEMS);
      // before the task / bug list tables exist there is nothing to embed
      if (error && isMissingEmbed(error)) ({ data, error } = await q('*, time_log_items(wbs_item_id)'));
      if (error && isMissingEmbed(error)) ({ data, error } = await q('*'));
      if (error) {
        if (isMissingTimeLogs(error)) return [];
        throw error;
      }
      return (data || []).map(mapTimeLog);
    },

    // one open timer, or null: the most recently started (the Chrome extension
    // shows one timer; the portal shows them all)
    async fetchMyOpenTimeLog(userId) {
      const q = (cols) => supabase
        .from('time_logs')
        .select(cols)
        .eq('user_id', userId)
        .in('status', ['running', 'paused'])
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      let { data, error } = await q(WITH_ITEMS);
      if (error && isMissingEmbed(error)) ({ data, error } = await q('*, time_log_items(wbs_item_id)'));
      if (error && isMissingEmbed(error)) ({ data, error } = await q('*'));
      if (error) {
        if (isMissingTimeLogs(error)) return null;
        throw error;
      }
      return mapTimeLog(data);
    },

    // ---- manual entry (Hub form + extension "+") ----
    // work: { type, itemId, label } — the same choice the timer makes
    async createTimeLog({ projectId, wbsItemId, work, hours, logDate, note, userId }) {
      const w = work || (wbsItemId ? { type: 'wbs', itemId: wbsItemId } : null);
      const { data, error } = await supabase
        .from('time_logs')
        .insert({
          user_id: userId,
          project_id: projectId,
          ...workColumns(w),
          source: 'manual',
          status: 'completed',
          hours,
          log_date: logDate,
          note: note || null,
        })
        .select()
        .single();
      if (error) {
        if (isMissingTimeLogs(error)) throw new Error(MIGRATION_MSG);
        throw error;
      }
      // several tasks or bugs: list them all (the title then reads
      // "Module · 5 tasks" / "Crash on login + 2 more")
      const ids = ['wbs', 'bug'].includes(w?.type) ? [...new Set(w.itemIds || [])] : [];
      if (ids.length > 1) {
        const [table, col] = w.type === 'wbs' ? ['time_log_items', 'wbs_item_id'] : ['time_log_bugs', 'bug_id'];
        const { error: e2 } = await supabase.from(table).upsert(
          ids.map((id) => ({ time_log_id: data.id, [col]: id })),
          { onConflict: `time_log_id,${col}`, ignoreDuplicates: true },
        );
        if (e2) throw e2;
      }
      const first = data.wbs_item_id || data.bug_id;
      return mapTimeLog({ ...data, item_ids: ids.length ? ids : first ? [first] : [] });
    },

    async deleteTimeLog(id) {
      const { error } = await supabase.from('time_logs').delete().eq('id', id);
      if (error) throw error;
    },

    // ---- timer transitions (RPC-only; the DB computes hours) ----
    async startTimeLog({ projectId, wbsItemId, logDate, note }) {
      return mapTimeLog(await rpc('time_log_start', {
        p_project: projectId, p_wbs: wbsItemId || null, p_log_date: logDate, p_note: note || null,
      }));
    },
    // "Still working?" → yes (audit stage 7); a no-op until the migration is applied
    async stillWorking(id) {
      const { error } = await supabase.rpc('time_log_still_working', { p_id: id });
      if (error && error.code !== 'PGRST202') throw error;
    },
    async pauseTimeLog(id) {
      return mapTimeLog(await rpc('time_log_pause', { p_id: id }));
    },
    async resumeTimeLog(id) {
      return mapTimeLog(await rpc('time_log_resume', { p_id: id }));
    },
    // → { discarded: boolean, log: mappedLog | null }
    async stopTimeLog(id, note) {
      const r = await rpc('time_log_stop', { p_id: id, p_note: note || null });
      return { discarded: !!r?.discarded, log: r?.log ? mapTimeLog(r.log) : null };
    },
    // Stop at the moment the person pressed Stop (endedAtIso, server clock),
    // so a slow or dropped connection never adds time. Safe to retry: a timer
    // that is already stopped comes back as it is. Falls back to the plain stop
    // until 202612040001_time_tracking.sql is applied.
    async stopTimeLogAt(id, endedAtIso, note) {
      const { data, error } = await supabase.rpc('time_log_stop_at', { p_id: id, p_ended_at: endedAtIso || null, p_note: note || null });
      if (error) {
        if (error.code === 'PGRST202' || /time_log_stop_at/.test(error.message || '')) {
          const r = await rpc('time_log_stop', { p_id: id, p_note: note || null });
          return { discarded: !!r?.discarded, log: r?.log ? mapTimeLog(r.log) : null };
        }
        throw error;
      }
      return { discarded: !!data?.discarded, log: data?.log ? mapTimeLog(data.log) : null };
    },
    // the database clock in ms, or null until the migration is applied
    async fetchServerNow() {
      const { data, error } = await supabase.rpc('time_log_server_now');
      if (error || !data) return null;
      const t = new Date(data).getTime();
      return Number.isNaN(t) ? null : t;
    },
    // start a timer on a piece of work (falls back to the plain start, WBS only,
    // until 202612080001_time_log_work.sql is applied)
    async startWork({ projectId, work, logDate, note }) {
      const { data, error } = await supabase.rpc('time_log_start_work', {
        p_project: projectId, p_work_type: work.type, p_item: work.itemId || null, p_label: work.label || null,
        p_log_date: logDate, p_note: note || null, ...(work.itemIds?.length > 1 ? { p_items: work.itemIds } : {}),
      });
      if (error) {
        if (error.code === 'PGRST202') {
          return mapTimeLog(await rpc('time_log_start', {
            p_project: projectId, p_wbs: work.type === 'wbs' ? work.itemId || work.itemIds?.[0] || null : null, p_log_date: logDate,
            p_note: [work.type !== 'wbs' && work.title, note].filter(Boolean).join(' — ') || null,
          }));
        }
        throw error;
      }
      return mapTimeLog(data);
    },
    // stop the open timer at endedAtIso and start on other work at that instant
    async switchWork(id, endedAtIso, stopNote, { projectId, work, logDate, note }) {
      const data = await rpc('time_log_switch', {
        p_id: id, p_ended_at: endedAtIso || null, p_stop_note: stopNote || null,
        p_project: projectId, p_work_type: work.type, p_item: work.itemId || null, p_label: work.label || null,
        p_log_date: logDate, p_note: note || null, ...(work.itemIds?.length > 1 ? { p_items: work.itemIds } : {}),
      });
      const st = data?.stopped || {};
      return {
        stopped: { discarded: !!st.discarded, log: st.log ? mapTimeLog(st.log) : null },
        log: mapTimeLog(data?.log),
      };
    },
    // { [itemId]: hours } — completed time per WBS task / CMS task / bug / build
    async fetchItemHours(projectId) {
      const { data, error } = await supabase.rpc('time_log_item_hours', { p_project: projectId });
      if (error) return {};
      return data || {};
    },
    async discardTimeLog(id) {
      await rpc('time_log_discard', { p_id: id });
      return true;
    },
    /* Unassigned time (202612310009): finished Alpha development, Backend
       development or Beta integration logs not on a WBS task yet, in the caller's
       report scope. includeMoved adds the caller's own moved logs (to move back). */
    async fetchUnassignedTime({ includeMoved = false } = {}) {
      const data = await rpc('time_log_unassigned', { p_include_moved: includeMoved });
      return (data || []).map((r) => ({
        id: r.id, userId: r.user_id, projectId: r.project_id, logDate: r.log_date, label: r.label,
        hours: Number(r.hours) || 0, note: r.note || '', startedAt: r.started_at, endedAt: r.ended_at,
        moved: !!r.moved, workTitle: r.work_title || '',
      }));
    },
    // only the person who logged it; hours and dates never change
    async moveTimeToWbs(logId, itemIds) {
      await rpc('time_log_move_to_wbs', { p_log: logId, p_items: itemIds });
      return true;
    },
    async moveTimeBack(logId) {
      await rpc('time_log_move_back', { p_log: logId });
      return true;
    },

    /* Time reports (202612310009_time_log_reports.sql). The database adds the
       hours up and applies who-sees-what; a log on several tasks is split evenly.
       filters: { team, user, project } (ids or null) */
    async fetchTimeReport(from, to, { team = null, user = null, project = null } = {}) {
      const data = await rpc('time_log_report', { p_from: from, p_to: to, p_team: team, p_user: user, p_project: project });
      return (data || []).map((r) => ({
        userId: r.user_id, teamId: r.team_id, projectId: r.project_id, logDate: r.log_date,
        kind: r.kind, label: r.label || null, module: r.module || null, itemId: r.wbs_item_id || null,
        unassigned: !!r.unassigned, moved: !!r.moved, hours: Number(r.hours) || 0, logs: Number(r.logs) || 0,
      }));
    },
    async fetchTimeReportMonths(to, months = 6, { team = null, user = null, project = null } = {}) {
      const data = await rpc('time_log_report_months', { p_to: to, p_months: months, p_team: team, p_user: user, p_project: project });
      return (data || []).map((r) => ({ month: r.month, hours: Number(r.hours) || 0, people: Number(r.people) || 0 }));
    },
    // one person's finished logs on one day, for the day panel (RLS decides what is visible)
    async fetchTimeLogsForDay(userId, day) {
      const { data, error } = await supabase
        .from('time_logs')
        .select(WITH_ITEMS)
        .eq('user_id', userId)
        .eq('log_date', day)
        .eq('status', 'completed')
        .order('started_at', { ascending: true, nullsFirst: false });
      if (error) {
        if (isMissingTimeLogs(error)) return [];
        throw error;
      }
      return (data || []).map(mapTimeLog);
    },
    // Developers and QA in the report's scope (for "no time logs")
    async fetchTimeReportPeople({ team = null, user = null, project = null } = {}) {
      const data = await rpc('time_report_people', { p_team: team, p_user: user, p_project: project });
      return (data || []).map((r) => ({ id: r.id, name: r.name, role: r.role, teamId: r.team_id }));
    },
  };
}
