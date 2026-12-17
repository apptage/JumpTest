/* Time reports: the numbers behind the page (design-plans/time-log-reports-plan.md §5–6).
   The database already adds the hours up (time_log_report) and applies who sees
   what; rows here are small groups (person · project · day · kind of work · task).
   This file only sums those rows a different way for each table and panel, so
   every total on the page comes from the same rows and adds up the same. */
import { OTHER_WORK } from '@features/timer/WorkPicker.jsx';
import { formatDuration } from '@/constants.js';

const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => new Date(`${s}T00:00:00`);

/* ---- periods ---- */
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
}
export const monthName = (ym, opts = { month: 'long' }) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  const word = d.toLocaleDateString('en-US', opts);
  return y === new Date().getFullYear() ? word : `${word} ${y}`;
};
export function lastMonths(n = 12) {
  const d = new Date();
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}`;
  });
}
const shortDay = (s) => parse(s).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
/* period: { kind: 'month', ym } | { kind: 'custom', from, to } →
   { from, to, label, prev: { from, to, label } } */
export function resolvePeriod(period) {
  if (period.kind === 'month') {
    const { from, to } = monthRange(period.ym);
    const [y, m] = period.ym.split('-').map(Number);
    const p = new Date(y, m - 2, 1);
    const pym = `${p.getFullYear()}-${pad(p.getMonth() + 1)}`;
    return { from, to, label: monthName(period.ym), prev: { ...monthRange(pym), label: monthName(pym) } };
  }
  const days = Math.round((parse(period.to) - parse(period.from)) / DAY) + 1;
  const pTo = new Date(parse(period.from).getTime() - DAY);
  const pFrom = new Date(pTo.getTime() - (days - 1) * DAY);
  return {
    from: period.from, to: period.to, label: `${shortDay(period.from)} – ${shortDay(period.to)}`,
    prev: { from: ymd(pFrom), to: ymd(pTo), label: 'the same length before' },
  };
}
export function customError(from, to) {
  if (!from || !to) return 'Pick both dates.';
  if (from > to) return 'From must be on or before To.';
  if ((parse(to) - parse(from)) / DAY > 366) return 'Pick a year or less.';
  return null;
}

/* weeks of the period: 1–7, 8–14, … counted from its first day */
export function weeksOf(from, to) {
  const start = parse(from).getTime();
  const n = Math.floor((parse(to).getTime() - start) / DAY / 7) + 1;
  return Array.from({ length: n }, (_, i) => {
    const a = new Date(start + i * 7 * DAY);
    const b = new Date(Math.min(start + (i * 7 + 6) * DAY, parse(to).getTime()));
    return { i, label: `${shortDay(ymd(a))}–${a.getMonth() === b.getMonth() ? b.getDate() : shortDay(ymd(b))}` };
  });
}
export const weekOf = (from, day) => Math.floor((parse(day) - parse(from)) / DAY / 7);

/* ---- words ---- */
const OTHER = Object.fromEntries(OTHER_WORK);
const KIND = { wbs: 'WBS tasks', cms: 'CMS tasks', bug: 'Bug fixing', qa: 'QA testing' };
export const kindWord = (r) => (r.kind === 'other' ? OTHER[r.label] || 'Other work' : KIND[r.kind] || 'Other work');
export const fmtHours = (h) => {
  if (!h) return '0h';
  if (h < 1) return formatDuration(h);
  return `${(Math.round(h * 10) / 10).toLocaleString('en-US')}h`;
};
export function pctChange(cur, prev) {
  if (!prev) return null;
  return Math.round(((cur - prev) / prev) * 100);
}
export function changeWord(cur, prev, prevLabel) {
  const p = pctChange(cur, prev);
  if (p == null) return cur ? `none in ${prevLabel}` : `none in ${prevLabel} either`;
  if (!p) return `same as ${prevLabel}`;
  return `${p > 0 ? '▲' : '▼'} ${Math.abs(p)}% on ${prevLabel}`;
}

/* ---- sums ---- */
export const sumHours = (rows) => rows.reduce((n, r) => n + r.hours, 0);
/* group rows by key(r); returns [{ key, rows, hours }] largest first */
export function groupBy(rows, key) {
  const m = new Map();
  rows.forEach((r) => {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  });
  return [...m.entries()].map(([k, list]) => ({ key: k, rows: list, hours: sumHours(list) })).sort((a, b) => b.hours - a.hours);
}
export const people = (rows) => new Set(rows.map((r) => r.userId)).size;
export const projectsOf = (rows) => new Set(rows.map((r) => r.projectId)).size;
export const unassignedOf = (rows) => rows.filter((r) => r.unassigned);
/* the kinds of work that are neither WBS tasks nor unassigned */
export const otherWorkOf = (rows) => rows.filter((r) => r.kind !== 'wbs' && !r.unassigned);

/* ---- days (the Days view and day panels) ---- */
export const MAX_GRID_DAYS = 62;
/* every day of the period: { day 'YYYY-MM-DD', num, dow 'Mon', weekend } */
export function daysOf(from, to) {
  const out = [];
  const end = parse(to).getTime();
  for (let d = parse(from); d.getTime() <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    out.push({ day: ymd(d), num: d.getDate(), dow: d.toLocaleDateString('en-US', { weekday: 'short' }), weekend: d.getDay() === 0 || d.getDay() === 6 });
  }
  return out;
}
export const dayLong = (s) => parse(s).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
/* hours as a short figure for a grid cell: 7.5, <0.1 */
export const cellHours = (h) => (!h ? '' : h < 0.1 ? '<0.1' : String(Math.round(h * 10) / 10));
