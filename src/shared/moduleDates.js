/* Module delivery dates.
   A module's date is set with "Edit module" and saved on each of its tasks
   (wbs_items.estimated_completion_date, free text). The module's date is the
   latest readable date of its tasks. Records are never rewritten here: this
   only READS what people typed, in one strict way, used everywhere.

   Read as:  2026-12-19 (ISO) · 19-12-2026, 19/12/2026, 19.12.2026 (day first)
             19 Dec 2026, 19-dec-2026, Dec 19 2026, 19 December, 2026
             "0ct" (zero for O) is read as Oct.
   Anything else is NOT guessed: it is "not readable" and listed for fixing. */

const DAY = 86_400_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const pad = (n) => String(n).padStart(2, '0');
const year = (y) => (y.length === 2 ? 2000 + Number(y) : Number(y));
function iso(y, m, d) {
  if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31) || !(y >= 2000 && y <= 2100)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // 31 Feb and the like
  return `${y}-${pad(m)}-${pad(d)}`;
}
function month(word) {
  const w = word.toLowerCase().replace(/^0/, 'o').slice(0, 3); // "0ct" → "oct"
  const i = MONTHS.indexOf(w);
  return i < 0 ? null : i + 1;
}

/* text → 'YYYY-MM-DD', or null when empty or not readable */
export function readModuleDate(text) {
  const s = String(text || '').trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) return iso(year(m[3]), +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[- /]([a-z0-9]{3,9})\.?[- /](\d{2}|\d{4})$/i))) {
    const mo = month(m[2]);
    return mo ? iso(year(m[3]), mo, +m[1]) : null;
  }
  if ((m = s.match(/^([a-z0-9]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/i))) {
    const mo = month(m[1]);
    return mo ? iso(+m[3], mo, +m[2]) : null;
  }
  return null;
}

/* the module's date from its tasks: { iso, text, unreadable }
   iso: the latest readable date · text: what was typed for it
   unreadable: a typed date that could not be read (and none that could) */
export function moduleDate(items) {
  let best = null;
  let bestText = '';
  let bad = '';
  (items || []).forEach((t) => {
    const s = String(t.estimatedCompletionDate || t.est || '').trim();
    if (!s) return;
    const d = readModuleDate(s);
    if (!d) { if (!bad) bad = s; return; }
    if (!best || d > best) { best = d; bestText = s; }
  });
  return { iso: best, text: best ? bestText : bad, unreadable: !best && !!bad ? bad : null };
}

const todayIso = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/* whole days from today to an ISO day (negative = passed) */
export const daysUntil = (isoDay, now = Date.now()) =>
  Math.round((Date.parse(`${isoDay}T00:00:00Z`) - Date.parse(`${todayIso(now)}T00:00:00Z`)) / DAY);

/* states, in the order they're shown */
export const MODULE_STATES = {
  overdue: { label: 'Overdue', tone: 'danger' },
  week: { label: 'Due this week', tone: 'warning' },
  upcoming: { label: 'Upcoming', tone: 'info' },
  nodate: { label: 'No date', tone: 'neutral' },
  done: { label: 'Done', tone: 'success' },
};
export const MODULE_STATE_ORDER = ['overdue', 'week', 'upcoming', 'nodate', 'done'];

/* a module's delivery state from ALL its tasks:
   done when nothing is left open; otherwise by its date (today + 7 = this week) */
export function moduleState(items, now = Date.now()) {
  const open = (items || []).filter((t) => t.status !== 'completed' && t.type !== 'milestone');
  const date = moduleDate(items);
  const days = date.iso ? daysUntil(date.iso, now) : null;
  let key;
  if (!open.length) key = 'done';
  else if (days == null) key = 'nodate';
  else if (days < 0) key = 'overdue';
  else if (days <= 7) key = 'week';
  else key = 'upcoming';
  return { key, ...MODULE_STATES[key], date, days, open: open.length };
}

/* "19 Dec" (adds the year when it isn't this year) */
export function fmtModuleDate(isoDay, now = Date.now()) {
  if (!isoDay) return '';
  const [y, m, d] = isoDay.split('-').map(Number);
  const mon = MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1);
  return y === new Date(now).getFullYear() ? `${d} ${mon}` : `${d} ${mon} ${y}`;
}

/* one plain line for a state: "Due 19 Dec · in 4 days", "Overdue · 19 Dec · 5 days late" */
export function moduleStateLine(st, now = Date.now()) {
  const d = st.date.iso ? fmtModuleDate(st.date.iso, now) : '';
  const n = Math.abs(st.days ?? 0);
  const days = `${n} day${n === 1 ? '' : 's'}`;
  if (st.key === 'overdue') return `Overdue · ${d} · ${days} late`;
  if (st.key === 'week') return st.days === 0 ? `Due today · ${d}` : `Due ${d} · in ${days}`;
  if (st.key === 'upcoming') return `Due ${d} · in ${days}`;
  if (st.key === 'done') return d ? `Done · was due ${d}` : 'Done';
  return st.date.unreadable ? `Date not readable: “${st.date.unreadable}”` : 'No date';
}
