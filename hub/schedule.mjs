// When the hub checks git and GitHub, when overnight work runs, and when pushes wait
// (docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md,
// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)).
// The check's cadence is fixed in code and follows the owner's presence (presence.mjs): checkEvery and nextCheckAt.
// `nightly` in settings.json is the hub's time for its own work: the night runs from it for NIGHT_HOURS, overnight
// work (a board's overnight triage, the nightly suite) starts in it, and the daily wake, when the hub wakes each
// board's session once whether GitHub changed or not, goes at it. `digest` beside it is when reviewers' weekday
// digest DMs go out. No time of day holds a push. `notifications`, beside
// it in settings.json, gates pushes only: off, a snooze or the weekend
// (docs/adr/2026-10-29-1639-notifications-can-be-off-snoozed-or-off-on-weekends.md). heldUntil is the gate every push passes.
import { FOREVER } from './duration.mjs';

/** @type {Readonly<{nightly: string, digest: string, notifications: Readonly<{on: boolean, weekends_off: boolean, snoozed_until: string | null}>}>} */
export const DEFAULTS = Object.freeze({
  nightly: '02:00',
  // The review digest's own time of day: reviewers' weekday digest DMs go out from it (slack.mjs slackDay).
  digest: '09:00',
  notifications: Object.freeze({ on: true, weekends_off: false, snoozed_until: null }),
});

// How long a night lasts from the nightly time: overnight work that hasn't started by its end waits for the next night.
export const NIGHT_HOURS = 6;

// What heldUntil returns while notifications are off: no time comes when held pushes go, so they are dropped.
export const NEVER = 'never';

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// The time between Slack calls (hub/slack-poll.mjs): the same here or away, at any time of day, whatever GitHub's points.
export const SLACK_EVERY = 60_000;

// Minutes between checks: while the owner is present, while away, and both while GitHub's points left read below LOW_POINTS.
const CHECK_MINUTES = Object.freeze({ present: 1, away: 5, lowPresent: 5, lowAway: 15 });
export const LOW_POINTS = 1000;
// The longest a check can take to follow the last one, for link grace periods.
export const SLOWEST_CHECK_MINUTES = CHECK_MINUTES.lowAway;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const atOn = (d, hhmm, dayOffset = 0) => { const [h, m] = hhmm.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, h, m); };
const lastAt = (t, hhmm) => { const d = atOn(t, hhmm); return d <= t ? d : atOn(t, hhmm, -1); };
const copy = (s) => ({ nightly: s.nightly, digest: s.digest, notifications: { ...s.notifications } });

// The minutes between checks: `remaining` is GitHub's points left at the last check, null when it made no query.
export function checkEvery({ present, remaining = null }) {
  const low = remaining !== null && remaining < LOW_POINTS;
  return present ? (low ? CHECK_MINUTES.lowPresent : CHECK_MINUTES.present) : (low ? CHECK_MINUTES.lowAway : CHECK_MINUTES.away);
}

// When the check after the one started at `last` runs: checkEvery later, or at `backAt`, when the owner came back
// since, so coming back checks at once and the cadence restarts from there.
export function nextCheckAt({ last, present, remaining = null, backAt = null }) {
  if (backAt && backAt > last) return new Date(backAt);
  return new Date(last.getTime() + checkEvery({ present, remaining }) * 60_000);
}

// Returns { notifications } with snoozed_until as an ISO time, FOREVER or null, or { error }. Missing fields get the defaults.
function validateNotifications(input) {
  const on = input?.on ?? DEFAULTS.notifications.on;
  const weekends = input?.weekends_off ?? DEFAULTS.notifications.weekends_off;
  const until = input?.snoozed_until ?? null;
  if (typeof on !== 'boolean') return { error: 'Notifications must be on or off.' };
  if (typeof weekends !== 'boolean') return { error: 'Off on weekends must be on or off.' };
  if (until !== null && until !== FOREVER && (typeof until !== 'string' || Number.isNaN(Date.parse(until)))) return { error: 'Snooze must end at a date and time, or be forever.' };
  return { notifications: { on, weekends_off: weekends, snoozed_until: until === null || until === FOREVER ? until : new Date(until).toISOString() } };
}

const isTime = (v) => typeof v === 'string' && TIME_RE.test(v);

// Returns { settings: {nightly, digest, notifications} } or { error }. A missing time or notifications gets the default.
export function validate(input) {
  const nightly = input?.nightly ?? DEFAULTS.nightly;
  const digest = input?.digest ?? DEFAULTS.digest;
  const { notifications, error } = validateNotifications(input?.notifications);
  if (error) return { error };
  if (!isTime(nightly)) return { error: 'Nightly time must be HH:MM (24-hour).' };
  if (!isTime(digest)) return { error: 'Review digest time must be HH:MM (24-hour).' };
  return { settings: { nightly, digest, notifications } };
}

// The push and time settings in a parsed settings.json: its `nightly` and `digest`, each else its default, with its
// `notifications`, or the default ones when those are missing or invalid.
export function settingsOf(file) {
  const notifications = validateNotifications(file?.notifications).notifications || copy(DEFAULTS).notifications;
  const timeOf = (key) => (isTime(file?.[key]) ? file[key] : DEFAULTS[key]);
  return { nightly: timeOf('nightly'), digest: timeOf('digest'), notifications };
}

// The start of the night `t` falls in, from the nightly time for NIGHT_HOURS, else null: when a board's overnight
// triage and the nightly suite are due (docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md).
export function nightAt(t, s) {
  const start = lastAt(t, s.nightly);
  return t - start < NIGHT_HOURS * 3_600_000 ? start : null;
}

// Whether `t` falls in a night (nightAt).
export const inNight = (t, s) => nightAt(t, s) !== null;

// The weekend with notifications.weekends_off: Saturday and Sunday, to Monday's start. Its end, or null.
function weekendEnd(t, s) {
  if (!s.notifications?.weekends_off || ![0, 6].includes(t.getDay())) return null;
  return atOn(t, '00:00', t.getDay() === 6 ? 2 : 1);
}

// Why pushes are held at `t` and until when: { until: Date, why: 'snoozed' | 'weekend' }, { until: FOREVER,
// why: 'snoozed' } until the snooze is ended, or { until: NEVER, why: 'off' }, or null when a push may go. One hold
// ending inside another runs on to the later end.
export function hold(t, s) {
  if (s.notifications?.on === false) return { until: NEVER, why: 'off' };
  if (s.notifications?.snoozed_until === FOREVER) return { until: FOREVER, why: 'snoozed' };
  const snooze = s.notifications?.snoozed_until ? new Date(s.notifications.snoozed_until) : null;
  const at = (u) => (snooze > u ? ['snoozed', snooze] : null) || (weekendEnd(u, s) && ['weekend', weekendEnd(u, s)]);
  const firstHold = at(t);
  if (!firstHold) return null;
  let until = firstHold[1];
  for (let next = at(until), n = 0; next && n < 8; next = at(until), n++) until = next[1];
  return { until, why: firstHold[0] };
}

// The one gate every push passes, urgent ones only while notifications are off: null when a push may go at `t`,
// else when held pushes go, FOREVER while snoozed until ended, or NEVER while notifications are off.
export function heldUntil(t, s) {
  return hold(t, s)?.until ?? null;
}

// When a push queued at `t` goes out: by the next check while away, the slower of the usual cadences, or once its hold
// ends; NEVER while off, FOREVER while snoozed until ended.
export function flushAt(t, s) {
  return heldUntil(t, s) ?? new Date(t.getTime() + CHECK_MINUTES.away * 60_000);
}

// A hold (see hold) as words: "snoozed until 3:00pm", "held for the weekend until 8:00am Mon Oct 19".
export function holdLine(h, now = new Date()) {
  if (h.why === 'off') return 'notifications are off';
  if (h.until === FOREVER) return 'snoozed until you end it';
  const until = clock(h.until, now);
  return h.why === 'snoozed' ? `snoozed until ${until}` : `held for the weekend until ${until}`;
}

// The host's calendar day of `d`, "2026-10-23".
export function localDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The daily wake, at the nightly time, when it is at or before `now` today and its last send, sent[hhmm] as a localDay,
// isn't today. A wake missed on an earlier day is never due again.
// poll: morning-wake
export function wakesDue(now, s, sent = {}) {
  const w = s.nightly;
  return atOn(now, w) <= now && sent?.[w] !== localDay(now) ? [w] : [];
}

// A push to a questions link: one held when its hold ends is left out, since its card on the board keeps it.
const isQuestionLink = (url) => /^\/[^/?#]+\/questions\.html(?:[?#]|$)/.test(url || '');

// The notifications a queue of {id, title, body, url, tag, kind}, oldest first, goes out as: each push as itself,
// keeping only the newest of each tag, in queue order of those kept, each {title, body, url, tag, kind, members: [its
// queued id]}. No count of what needs the owner goes out, as it goes stale on the phone
// (docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md).
export function notifications(items) {
  const newest = new Map();
  items.forEach((i, k) => { if (i.tag) newest.set(i.tag, k); });
  return items.filter((i, k) => !isQuestionLink(i.url) && (!i.tag || newest.get(i.tag) === k))
    .map((i) => ({ title: i.title, body: i.body || '', url: i.url || '/', tag: i.tag || undefined, kind: i.kind, members: [i.id] }));
}

// When queued pushes go, a flushAt result, as words: a clock time, or "once the snooze ends" while snoozed until ended.
export const sendWords = (at, now = new Date()) => (at === FOREVER ? 'once the snooze ends' : clock(at, now));

// "6:30pm", or "8:00am tomorrow" when `d` falls on a later day than `now`.
export function clock(d, now = new Date()) {
  const h = d.getHours();
  const t = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
  const days = Math.round((atOn(d, '00:00') - atOn(now, '00:00')) / 86_400_000);
  return days === 0 ? t : days === 1 ? `${t} tomorrow` : `${t} ${d.toDateString().slice(0, 10)}`;
}
