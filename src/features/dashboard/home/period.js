/* The period every Home figure follows: one object, made in one place.

     periodRange({ days: 30 })                              "Last 30 days"
     periodRange({ from: '2026-12-01', to: '2026-12-15' })  "1 Dec – 15 Dec"

   range = { key, custom, days, from, to (ms, both ends included), fromDay, toDay,
             since (the day data must be loaded from), label, lower, inThe }

   Activity (approved, tested, verified, done, hours) is counted with inPeriod().
   Queues (bugs to fix, builds in QA, re-tests…) are split with splitQueue():
   what arrived in the period is the figure, and older work is never dropped,
   it is shown beside it ("+ 12 older, from before this period").

   usePeriod() keeps the choice in the address: ?period=7|90 (30 is the default
   and is left out) or ?from=YYYY-MM-DD&to=YYYY-MM-DD. */
import { useMemo, useCallback } from 'react';
import { useUrlParam } from '@shared/useUrlParam.js';

export const PERIOD_DAYS = [7, 30, 90];
export const DEFAULT_DAYS = 30;
const DAY = 86_400_000;

const pad = (n) => String(n).padStart(2, '0');
/* local 'YYYY-MM-DD' */
export const dayStr = (v = Date.now()) => {
  const d = v instanceof Date ? v : new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(new Date(`${s}T00:00:00`).getTime());
const startOf = (day) => new Date(`${day}T00:00:00`).getTime();
const endOf = (day) => new Date(`${day}T23:59:59.999`).getTime();
/* the day n days before `day` */
export const dayBefore = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() - n); return dayStr(d); };

/* null when the dates can be used, otherwise the sentence to show */
export function customError(from, to, today = dayStr()) {
  if (!isDay(from) || !isDay(to)) return 'Choose both dates';
  if (from > to) return 'From must be on or before To';
  if (to > today) return 'To can’t be after today';
  return null;
}

const fmt = (day, withYear) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).replace('Sept', 'Sep');

/* sel: { days } or { from, to } (local days, both included) */
export function periodRange(sel = {}, now = Date.now()) {
  const today = dayStr(now);
  if (sel.from && sel.to && !customError(sel.from, sel.to, today)) {
    const { from, to } = sel;
    const year = today.slice(0, 4);
    const y = from.slice(0, 4) !== year || to.slice(0, 4) !== year;
    const label = from === to ? fmt(from, y) : `${fmt(from, y && from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, y)}`;
    return {
      key: `${from}_${to}`, custom: true, days: Math.round((startOf(to) - startOf(from)) / DAY) + 1,
      from: startOf(from), to: endOf(to), fromDay: from, toDay: to,
      // loading: never less than the default window, so project health and "last build" stay right
      since: from < dayBefore(today, DEFAULT_DAYS) ? from : dayBefore(today, DEFAULT_DAYS),
      label, lower: label, inThe: from === to ? `on ${label}` : `from ${fmt(from, y && from.slice(0, 4) !== to.slice(0, 4))} to ${fmt(to, y)}`,
    };
  }
  const days = PERIOD_DAYS.includes(Number(sel.days)) || Number(sel.days) > 0 ? Number(sel.days) : DEFAULT_DAYS;
  const fromDay = dayBefore(today, days);
  return {
    key: String(days), custom: false, days,
    from: startOf(fromDay), to: endOf(today), fromDay, toDay: today,
    since: dayBefore(today, Math.max(days, DEFAULT_DAYS)),
    label: `Last ${days} days`, lower: `last ${days} days`, inThe: `in the last ${days} days`,
  };
}

const time = (v) => {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
};
/* did it happen inside the period? */
export const inPeriod = (range, v) => { const t = time(v); return t != null && t >= range.from && t <= range.to; };
/* 'in' | 'older' | 'newer' (no date = older: we can't say it arrived in the period) */
export const periodSide = (range, v) => { const t = time(v); return t == null || t < range.from ? 'older' : t > range.to ? 'newer' : 'in'; };

/* a queue, split by when each item arrived. Nothing is dropped. */
export function splitQueue(list, dateOf, range) {
  const out = { all: list, inP: [], older: [], newer: [] };
  (list || []).forEach((x) => out[{ in: 'inP', older: 'older', newer: 'newer' }[periodSide(range, dateOf(x))]].push(x));
  return out;
}
/* the same as counts: { n: arrived in the period, older, newer, total } */
export const emptyQ = () => ({ n: 0, older: 0, newer: 0, total: 0 });
export function bumpQ(q, range, v) {
  const side = periodSide(range, v);
  q.total += 1;
  if (side === 'in') q.n += 1; else q[side] += 1;
  return q;
}
export const countQueue = (list, dateOf, range) => (list || []).reduce((q, x) => bumpQ(q, range, dateOf(x)), emptyQ());
export const addQ = (a, b) => ({ n: a.n + (b?.n || 0), older: a.older + (b?.older || 0), newer: a.newer + (b?.newer || 0), total: a.total + (b?.total || 0) });
export const sumQ = (list) => list.reduce(addQ, emptyQ());

/* "+ 12 older, from before this period" (and, for a period that ended in the past,
   "+ 3 newer, from after this period"); '' when everything is inside the period */
export function outsideLine(q) {
  if (!q) return '';
  return [
    q.older ? `+ ${q.older.toLocaleString('en-US')} older, from before this period` : null,
    q.newer ? `+ ${q.newer.toLocaleString('en-US')} newer, from after this period` : null,
  ].filter(Boolean).join(' · ');
}
/* short forms for a tight line (summary, chips, facts): the real total first, then
   how many of them fall in the period, so "0 (+ 8 older)" never reads as "none".
   qTail " (3 in this period)" · qShort "8 (3 in this period)" · "8 (none in this period)" */
export function qTail(q) {
  if (!q || !(q.older || q.newer)) return '';
  return q.n ? ` (${q.n.toLocaleString('en-US')} in this period)` : ' (none in this period)';
}
export const qTotal = (q) => (q ? (q.total ?? (q.n || 0) + (q.older || 0) + (q.newer || 0)) : 0);
export const qShort = (q) => `${qTotal(q).toLocaleString('en-US')}${qTail(q)}`;
/* a cell's second line: how many of the total fall in the period first (so it is never
   cut off), then the rest. The cell's big number is the real total, so it agrees with
   its status word ("High · 83 blocking · none in this period"). */
export function periodLine(q) {
  if (!q || !(q.older || q.newer)) return '';
  return q.n ? `${q.n.toLocaleString('en-US')} in this period` : 'none in this period';
}
export const withOutside = (q, ...rest) => [periodLine(q), ...rest].filter(Boolean).join(' · ');

/* Mon–Fri days inside the period, up to today */
export function workdaysIn(range, now = Date.now()) {
  const out = [];
  const today = dayStr(now);
  const last = range.toDay < today ? range.toDay : today;
  const d = new Date(`${range.fromDay}T12:00:00`);
  for (; dayStr(d) <= last; d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(dayStr(d));
  }
  return out;
}

/* the choice, kept in the address. Returns the range and the props for <PeriodSeg /> */
export function usePeriod() {
  const [p, setP] = useUrlParam('period', String(DEFAULT_DAYS));
  const [from, setFrom] = useUrlParam('from', '');
  const [to, setTo] = useUrlParam('to', '');
  const today = dayStr();
  const isCustom = !!from && !!to && !customError(from, to, today);
  const days = PERIOD_DAYS.includes(Number(p)) ? Number(p) : DEFAULT_DAYS;
  const range = useMemo(
    () => periodRange(isCustom ? { from, to } : { days }),
    [isCustom, from, to, days, today], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onChange = useCallback((d) => { setFrom(''); setTo(''); setP(String(d)); }, [setFrom, setTo, setP]);
  const onCustom = useCallback((c) => { setP(String(DEFAULT_DAYS)); setFrom(c.from); setTo(c.to); }, [setFrom, setTo, setP]);
  const control = {
    value: isCustom ? 'custom' : days, onChange, onCustom,
    custom: isCustom ? { from, to } : null,
    // what "Custom" starts from: the dates of the period on screen
    seed: { from: range.fromDay, to: range.toDay },
  };
  return { range, control };
}
