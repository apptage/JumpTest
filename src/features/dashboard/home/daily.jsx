/* Daily work, shown the same way everywhere (Home panels, the profile):
   per working day, hours by project and kind, then what was finished. */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@/api.js';
import { Items, Note } from './matrix.jsx';
import { workingDays, dayName, personDays, daysSummary, fmtH, dayKey, DAY_CAP_H } from '@shared/dailyWork.js';

/* the days and the data for these people; end = the newest day (default today) */
export function useDailyWork(userIds, end = null) {
  const endMs = end ? new Date(`${end}T12:00:00`).getTime() : Date.now();
  const days = useMemo(() => workingDays(3, endMs), [dayKey(endMs)]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = [...new Set(userIds)].sort().join(',');
  const q = useQuery({
    queryKey: ['daily-work', key, days[days.length - 1]],
    queryFn: () => api.fetchDailyWork(key ? key.split(',') : [], days[days.length - 1]),
    enabled: !!key,
    staleTime: 60_000,
    refetchInterval: end ? false : 120_000, // today's timers keep moving
  });
  return { days, data: q.data, loading: q.isLoading, error: q.error };
}

/* per person: { list: days[], sum } */
export function dailyFor(personId, daily, ctx) {
  if (!daily.data) return null;
  const list = personDays(personId, daily.data, ctx, daily.days);
  return { list, sum: daysSummary(list) };
}

/* "Today 3h · Fri 8h · Thu 7.5h" */
export function daysLine(list) {
  return list.map((d) => `${dayName(d.day).replace(/ \d.*$/, '')} ${fmtH(d.hours)}${d.overCap ? '!' : ''}`).join(' · ');
}

const vName = (r) => `v${String(r?.version || '').replace(/^v/i, '')}`;

/* one section per day */
export function DaysSections({ list, ctx, nav, empty = 'Nothing logged' }) {
  const proj = (id) => ctx?.projectById?.[id]?.name || (id ? 'Project' : 'No project');
  const bugById = ctx?.bugById || (ctx?.bugs ? Object.fromEntries(ctx.bugs.map((b) => [b.id, b])) : {});
  return list.map((d) => {
    const projRows = d.projectList.map((p) => ({
      key: `p-${p.projectId}`,
      label: proj(p.projectId),
      note: Object.entries(p.kinds).sort((a, b) => b[1] - a[1]).map(([k, h]) => `${k} ${fmtH(h)}`).join(' · '),
      tag: fmtH(p.hours), tagK: 'neutral',
      onClick: p.projectId ? () => nav.project(p.projectId) : null,
    }));
    const bugRow = (m, word) => {
      const b = bugById[m.bugId];
      const r = ctx?.releaseById?.[m.releaseId];
      return { key: `${word}-${m.id}`, label: b?.title || 'A bug', note: [word, r ? `${proj(r.projectId)} ${vName(r)}` : null].filter(Boolean).join(' · '), onClick: () => nav.go(`/bugs/${m.bugId}`) };
    };
    const done = [
      ...d.fixed.map((m) => bugRow(m, 'Fixed')),
      ...d.approved.map((m) => bugRow(m, 'Verified')),
      ...d.submitted.map((r) => ({ key: `s-${r.id}`, label: `${proj(r.projectId)} ${vName(r)}`, note: 'Build submitted', onClick: () => nav.release(r.id) })),
      ...d.tested.map((r) => ({ key: `t-${r.id}`, label: `${proj(r.projectId)} ${vName(r)}`, note: 'Build tested', onClick: () => nav.release(r.id) })),
      ...d.tasks.map((t) => ({ key: `k-${t.id}`, label: t.title, note: ['Task completed', proj(t.projectId), t.module].filter(Boolean).join(' · '), onClick: () => nav.go(`/task/${t.id}`) })),
    ];
    const title = `${dayName(d.day)} · ${fmtH(d.hours)} logged${d.running ? ' · timer running' : ''}`;
    return (
      <div key={d.day} className="hm-day">
        <Items title={title} rows={projRows} empty={empty} count={false} />
        {d.overCap && <Note>Over {DAY_CAP_H} h logged on this day — probably a timer left running. It counts as {DAY_CAP_H} h in the average.</Note>}
        {(done.length > 0 || d.bulk > 0) && (
          <Items
            title="Finished"
            rows={done}
            empty={d.bulk ? '' : 'Nothing finished'}
          />
        )}
        {d.bulk > 0 && <span className="hm-muted" style={{ fontSize: 12 }}>{d.bulk} plan tasks marked done in bulk — not counted as the day’s work.</span>}
      </div>
    );
  });
}
