// The one duration picker Pause hub and a card's Hold share (docs/adr/2026-11-09-1200-keep-awake-is-a-toggle-that-holds-the-mac-awake-only-on-ac-power.md):
// its chips, and when a choice ends. An end is stored as an ISO time, or FOREVER for on until turned off.
export const FOREVER = 'forever';

// The chips as [value, label]; Custom, a date and time up to MAX_MS on, follows them.
export const CHOICES = Object.freeze([['1h', '1h'], ['3h', '3h'], ['6h', '6h'], ['1d', '1d'], [FOREVER, 'Forever']]);
const MAX_MS = 30 * 86_400_000;

const AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

// When a choice made at `now` ends: FOREVER for `forever`; `<n>m`, `<n>h`, `<n>d` or `<n>w` of elapsed time, a day
// being 24 hours across daylight saving changes; or an ISO date and time, the host's time when it has no offset.
// null for any other choice, or an end not after `now` or more than MAX_MS on.
export function durationEnd(now, choice) {
  const c = String(choice);
  if (c === FOREVER) return FOREVER;
  const end = elapsedEnd(now, c) ?? (AT_RE.test(c) ? new Date(c) : null);
  return inRange(now, end) ? end : null;
}

// When `<n>m`, `<n>h`, `<n>d` or `<n>w` after `now` is, or null for any other words.
function elapsedEnd(now, words) {
  const m = /^([1-9]\d{0,3})([mhdw])$/.exec(words);
  return m && new Date(now.getTime() + Number(m[1]) * UNIT_MS[m[2]]);
}

// The ISO date and time a value is nothing but, as blocked-until takes one: spaces may stand for its T, and a date alone
// is that day at 09:00, the host's time. null for any other words.
export function timeNamed(value) {
  const at = DAY_RE.test(value) ? `${value}T09:00` : value.replace(/^(\d{4}-\d{2}-\d{2}) +/, '$1T');
  return AT_RE.test(at) ? at : null;
}

// The time a block's words name, `now` being when they were given: a length of time (elapsedEnd) or a date (timeNamed).
// An Invalid Date for one that can't be, such as 25:00 or a day its month lacks, which Date would read as the next
// month's; null for words that name none.
export function timeAt(now, words) {
  const elapsed = elapsedEnd(now, words);
  if (elapsed) return elapsed;
  const at = timeNamed(words);
  if (!at) return null;
  const [year, month, day] = at.slice(0, 10).split('-').map(Number);
  return new Date(new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day ? at : NaN);
}

export const inRange = (now, end) => Boolean(end) && end > now && end - now <= MAX_MS;

// A stored end as FOREVER or a Date; null when unset, unreadable or not after `now`.
export function endOf(stored, now) {
  if (stored === FOREVER) return FOREVER;
  const end = typeof stored === 'string' ? new Date(stored) : null;
  return end && end > now ? end : null;
}

// The chips by length, as a board's page takes them: ms from the choice to its end, null for FOREVER. By length, so the
// board's version doesn't change with the clock; the page words when each ends (ui-cards.js holdPicker).
export const HOLD_CHOICES = CHOICES.map(([value, label]) => ({ value, label, ms: value === FOREVER ? null : Number(durationEnd(new Date(0), value)) }));

// A durationEnd result as it is stored.
export const storedEnd = (end) => (end === FOREVER ? FOREVER : end.toISOString());
