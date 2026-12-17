/* Time reports → Excel, in the house report format (src/shared/exportXlsx.js).
   One workbook for the page's current filters: Summary, Teams, Members,
   Projects, Project tasks, Unassigned, No time logs. Every sheet sums the same
   rows the page shows (time_log_report), so the workbook agrees with the page.
   For Admin, Manager, Project Manager and Team Lead, each in their own scope. */
import * as api from '@/api.js';
import { buildWorkbook, downloadWorkbook } from '@shared/exportXlsx.js';
import { kindWord, groupBy, sumHours, people, projectsOf, unassignedOf, otherWorkOf, pctChange, weekOf } from './time-report-model.js';

const h2 = (n) => Math.round((n || 0) * 100) / 100; // hours to 2 decimals
const col = (header, key, width) => ({ header, key, width });

/* ctx: { rows, prev, per, weeks, noLogs, filtersText, personName, teamName, projectName, roleOf } */
export async function exportTimeReport(ctx) {
  const { rows, prev, per, weeks, noLogs, personName, teamName, projectName, roleOf } = ctx;
  const total = sumHours(rows);
  const who = people(rows);
  const un = unassignedOf(rows);

  // task names for the WBS hours (only the projects that have some)
  const wbsRows = rows.filter((r) => r.kind === 'wbs');
  const pids = [...new Set(wbsRows.map((r) => r.projectId))];
  const items = pids.length ? await api.fetchWbsItemsForProjects(pids) : [];
  const titleOf = Object.fromEntries(items.map((i) => [i.id, i.title]));

  const summary = [
    { what: 'Period', value: `${per.from} to ${per.to}` },
    { what: 'Hours logged', value: h2(total) },
    { what: `Hours in ${per.prev.label} (${per.prev.from} to ${per.prev.to})`, value: h2(sumHours(prev)) },
    { what: 'Change', value: pctChange(total, sumHours(prev)) == null ? '' : `${pctChange(total, sumHours(prev))}%` },
    { what: 'People who logged time', value: who },
    { what: 'Average hours per person', value: who ? h2(total / who) : '' },
    { what: 'Developers and QA with no time logs', value: noLogs.length },
    { what: 'Hours not on a WBS task', value: h2(sumHours(un)) },
    { what: 'Hours on WBS tasks', value: h2(sumHours(wbsRows)) },
    { what: 'Hours on other work', value: h2(sumHours(otherWorkOf(rows))) },
  ];

  const teams = groupBy(rows, (r) => r.teamId || '').map((g) => {
    const n = people(g.rows);
    const p = sumHours(prev.filter((r) => (r.teamId || '') === g.key));
    return { team: teamName(g.key || null), people: n, hours: h2(g.hours), avg: n ? h2(g.hours / n) : '', prev: h2(p), change: pctChange(g.hours, p) == null ? '' : `${pctChange(g.hours, p)}%` };
  });

  const members = groupBy(rows, (r) => r.userId).map((g) => ({
    name: personName(g.key), role: roleOf(g.key), team: teamName(g.rows[0].teamId), hours: h2(g.hours),
    ...Object.fromEntries(weeks.map((w) => [`w${w.i}`, h2(sumHours(g.rows.filter((r) => weekOf(per.from, r.logDate) === w.i)))])),
    projects: projectsOf(g.rows), unassigned: h2(sumHours(unassignedOf(g.rows))),
  }));

  const projects = groupBy(rows, (r) => r.projectId).map((g) => ({
    project: projectName(g.key), hours: h2(g.hours), people: people(g.rows),
    wbs: h2(sumHours(g.rows.filter((r) => r.kind === 'wbs'))), other: h2(sumHours(otherWorkOf(g.rows))), unassigned: h2(sumHours(unassignedOf(g.rows))),
  }));

  // every project · module · task (or kind of work) · person, with hours
  const tasks = groupBy(rows, (r) => [r.projectId, r.kind === 'wbs' ? `t:${r.itemId}` : r.unassigned ? 'u' : `k:${kindWord(r)}`, r.userId].join('|'))
    .map((g) => {
      const r = g.rows[0];
      return {
        project: projectName(r.projectId),
        module: r.kind === 'wbs' ? r.module || '' : '',
        task: r.kind === 'wbs' ? titleOf[r.itemId] || 'Task no longer in the WBS' : '',
        kind: r.unassigned ? `${kindWord(r)} (not on a WBS task)` : kindWord(r),
        person: personName(r.userId),
        hours: h2(g.hours),
        moved: g.rows.some((x) => x.moved) ? 'Yes' : '',
      };
    })
    .sort((a, b) => a.project.localeCompare(b.project) || a.module.localeCompare(b.module) || a.task.localeCompare(b.task) || b.hours - a.hours);

  const unassigned = [...un].sort((a, b) => b.logDate.localeCompare(a.logDate)).map((r) => ({
    date: r.logDate, person: personName(r.userId), team: teamName(r.teamId), project: projectName(r.projectId), category: kindWord(r), hours: h2(r.hours),
  }));

  const none = noLogs.map((p) => ({ name: p.name, role: p.role, team: teamName(p.teamId) }));

  const wb = buildWorkbook({
    title: `Time report · ${per.label}`,
    source: 'time_log_report: finished time logs, by the day they were logged for',
    scope: ctx.filtersText,
    legend: [
      ['Hours', 'Finished time logs only. A running or paused timer has no hours yet.'],
      ['Several tasks', 'A log on several WBS tasks shares its hours evenly between them, so task hours add up to the log.'],
      ['Not on a WBS task', 'Alpha development, Backend development and Beta integration time, logged before its task was in the WBS.'],
      ['Moved', 'Time first logged as one of those, later moved to its WBS task by the person who logged it.'],
      ['Team', 'The person’s current team.'],
      ['No time logs', 'Current Developers and QA in this view with no finished time log in the period.'],
    ],
    sheets: [
      { name: 'Summary', rows: summary, columns: [col('Figure', 'what', 44), col('Value', 'value', 18)] },
      { name: 'Teams', rows: teams, columns: [col('Team', 'team', 22), col('People', 'people'), col('Hours', 'hours'), col('Average per person', 'avg', 18), col(`Hours in ${per.prev.label}`, 'prev', 18), col('Change', 'change')] },
      { name: 'Members', rows: members, columns: [col('Name', 'name', 24), col('Role', 'role', 14), col('Team', 'team', 18), col('Hours', 'hours'), ...weeks.map((w) => col(w.label, `w${w.i}`, 12)), col('Projects', 'projects'), col('Not on a WBS task', 'unassigned', 18)] },
      { name: 'Projects', rows: projects, columns: [col('Project', 'project', 30), col('Hours', 'hours'), col('People', 'people'), col('On WBS tasks', 'wbs', 14), col('Other work', 'other', 14), col('Not on a WBS task', 'unassigned', 18)] },
      { name: 'Project tasks', rows: tasks, columns: [col('Project', 'project', 28), col('Module', 'module', 24), col('WBS task', 'task', 36), col('Kind of work', 'kind', 26), col('Person', 'person', 22), col('Hours', 'hours'), col('Moved', 'moved', 8)] },
      { name: 'Unassigned', rows: unassigned, columns: [col('Date', 'date', 12), col('Person', 'person', 22), col('Team', 'team', 18), col('Project', 'project', 28), col('Category', 'category', 22), col('Hours', 'hours')] },
      { name: 'No time logs', rows: none, columns: [col('Name', 'name', 24), col('Role', 'role', 12), col('Team', 'team', 18)] },
    ],
  });
  downloadWorkbook(wb, `Time_Report_${per.from}_${per.to}`);
}
