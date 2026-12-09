import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, NEVER, NIGHT_HOURS, validate, settingsOf, nightAt, inNight, heldUntil, hold, flushAt, wakesDue, localDay, notifications, clock, checkEvery, nextCheckAt, LOW_POINTS, SLACK_EVERY } from './schedule.mjs';
import { durationEnd } from './duration.mjs';

const t = (h, m = 0, day = 14, s = 0) => new Date(2026, 9, day, h, m, s);
const ON = { on: true, weekends_off: false, snoozed_until: null };
const nightly = (at, digest = '09:00') => ({ nightly: at, digest, notifications: ON });
const notify = (s, n) => ({ ...s, notifications: { ...ON, ...n } });
const win = (...pairs) => ({ windows: pairs.map(([from, every_minutes]) => ({ from, every_minutes })), hold_overnight: true, wakes: ['08:00', '09:00'] });

// docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md
test('validate accepts the defaults, a nightly time at 02:00, and rejects a bad one', () => {
  assert.deepEqual(validate(DEFAULTS).settings, DEFAULTS);
  assert.equal(DEFAULTS.nightly, '02:00');
  assert.deepEqual(validate(nightly('23:30')).settings, nightly('23:30'));
  assert.deepEqual(validate({}).settings, DEFAULTS);
  assert.match(validate(nightly('2:00')).error, /Nightly time.*HH:MM/);
  assert.match(validate(nightly('24:00')).error, /HH:MM/);
});

test("validate takes the review digest's own time, 09:00 by default, and rejects a bad one", () => {
  assert.equal(DEFAULTS.digest, '09:00');
  assert.deepEqual(validate(nightly('02:00', '10:15')).settings, nightly('02:00', '10:15'));
  assert.match(validate(nightly('02:00', '9am')).error, /Review digest time.*HH:MM/);
});

test('settingsOf reads the nightly time, else the 02:00 default, whatever old quiet hours or polling windows held', () => {
  assert.deepEqual(settingsOf({}), DEFAULTS);
  assert.deepEqual(settingsOf({ nightly: '03:15' }), nightly('03:15'));
  assert.deepEqual(settingsOf({ quiet: { start: '23:00', end: '07:00', hold: true } }), DEFAULTS);
  assert.deepEqual(settingsOf({ nightly: '01:00', quiet: { start: '23:00', end: '07:00' } }), nightly('01:00'));
  assert.deepEqual(settingsOf({ polling: win(['07:00', 15], ['23:30', 60]), notifications: { on: false } }), notify(DEFAULTS, { on: false }));
  assert.deepEqual(settingsOf({ nightly: 'x' }), DEFAULTS);
  assert.deepEqual(settingsOf({ digest: '08:45' }), nightly('02:00', '08:45'));
  assert.deepEqual(settingsOf({ nightly: '03:15', digest: 'x' }), nightly('03:15'));
  assert.deepEqual(settingsOf({ notifications: { on: 'x' } }), DEFAULTS);
  assert.deepEqual(settingsOf({ notifications: { weekends_off: true } }).notifications, { ...ON, weekends_off: true });
});

// docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md
test('nightAt is the start of the night `t` falls in, from the nightly time for NIGHT_HOURS', () => {
  assert.equal(NIGHT_HOURS, 6);
  const s = DEFAULTS;
  assert.equal(nightAt(t(1, 59, 15), s), null);
  assert.deepEqual(nightAt(t(2, 0, 15), s), t(2, 0, 15));
  assert.deepEqual(nightAt(t(7, 59, 15), s), t(2, 0, 15));
  assert.equal(nightAt(t(8, 0, 15), s), null);
  assert.equal(nightAt(t(23), s), null);
  const late = nightly('22:30');
  assert.deepEqual(nightAt(t(23), late), t(22, 30));
  assert.deepEqual(nightAt(t(4, 29, 15), late), t(22, 30));
  assert.equal(nightAt(t(4, 30, 15), late), null);
  assert.equal(inNight(t(3), s), true);
  assert.equal(inNight(t(12), s), false);
});

test('checks run every minute while the owner is here and every 5 when away, slowing to 5 and 15 on a low GitHub budget', () => {
  assert.equal(checkEvery({ present: true }), 1);
  assert.equal(checkEvery({ present: false }), 5);
  assert.equal(checkEvery({ present: true, remaining: LOW_POINTS }), 1);
  assert.equal(checkEvery({ present: true, remaining: LOW_POINTS - 1 }), 5);
  assert.equal(checkEvery({ present: false, remaining: 12 }), 15);
  assert.equal(checkEvery({ present: false, remaining: null }), 5);
});

test('the next check follows the last one by the cadence now, and coming back checks at once', () => {
  const last = t(12, 0);
  assert.deepEqual(nextCheckAt({ last, present: true }), t(12, 1));
  assert.deepEqual(nextCheckAt({ last, present: false }), t(12, 5));
  assert.deepEqual(nextCheckAt({ last, present: false, remaining: 10 }), t(12, 15));
  assert.deepEqual(nextCheckAt({ last, present: true, backAt: t(12, 3) }), t(12, 3));
  assert.deepEqual(nextCheckAt({ last, present: true, backAt: t(11, 59) }), t(12, 1));
});

test('wakesDue names the one daily wake at the nightly time', () => {
  assert.equal(localDay(t(23, 59)), '2026-10-14');
  assert.deepEqual(wakesDue(t(1, 59, 14, 59), DEFAULTS, {}), []);
  assert.deepEqual(wakesDue(t(2), DEFAULTS, {}), ['02:00']);
  assert.deepEqual(wakesDue(t(8, 40), DEFAULTS, { '02:00': '2026-10-13' }), ['02:00']);
  assert.deepEqual(wakesDue(t(9), DEFAULTS, { '02:00': '2026-10-14' }), []);
  assert.deepEqual(wakesDue(t(1, 0, 16), DEFAULTS, { '02:00': '2026-10-14' }), []);
  assert.deepEqual(wakesDue(t(12), nightly('06:30'), undefined), ['06:30']);
});

test('notifications sends a board\'s one push as it is, keeping the newest of a tag', () => {
  const queue = [
    { id: '1', title: 'Answered: keep it?', body: 'First', url: '/x/#selectedCard=ask%3Ae1', tag: 'ask-e1', kind: 'action' },
    { id: '2', title: 'Allow Bash?', url: '/y/', kind: 'prompt' },
    { id: '3', title: 'Answered: keep it?', body: 'Latest', url: '/x/#selectedCard=ask%3Ae1', tag: 'ask-e1', kind: 'action' },
    { id: '4', title: 'Hub is down', kind: 'fault' },
  ];
  assert.deepEqual(notifications(queue), [
    { title: 'Allow Bash?', body: '', url: '/y/', tag: undefined, kind: 'prompt', members: ['2'] },
    { title: 'Answered: keep it?', body: 'Latest', url: '/x/#selectedCard=ask%3Ae1', tag: 'ask-e1', kind: 'action', members: ['3'] },
    { title: 'Hub is down', body: '', url: '/', tag: undefined, kind: 'fault', members: ['4'] },
  ]);
  assert.deepEqual(notifications([]), []);
});

test('notifications leaves a held question push out, alone or beside others', () => {
  const question = { id: 'q', title: 'Needs you', url: '/x/questions.html?from=push#q1', tag: 'a', kind: 'action' };
  assert.deepEqual(notifications([question]), []);
  const other = { id: 'o', title: 'Allow Bash?', url: '/x/', kind: 'prompt' };
  assert.deepEqual(notifications([question, other]).map((n) => n.members), [['o']]);
});

// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
test('notifications sends every queued push as itself, the newest of each tag, with no summary of a board or count of what needs the owner', () => {
  const queue = [
    { id: '1', title: '#624 stalled for 15 minutes', body: 'One', url: '/x/#selectedCard=w%2FA1', tag: 'stalled-w/A1', kind: 'reminder' },
    { id: '2', title: 'T-2 stalled for 15 minutes', body: 'Two', url: '/x/#selectedCard=w%2FT-2', tag: 'stalled-w/T-2', kind: 'reminder' },
    { id: '3', title: 'X idle for 15 minutes', body: 'Nothing closed', url: '/x/', tag: 'idle-x', kind: 'reminder' },
    { id: '4', title: 'Allow Bash?', url: '/x/', kind: 'prompt' },
    { id: '5', title: 'X idle for 15 minutes', body: '1 task landed: A1', url: '/x/', tag: 'idle-x', kind: 'reminder' },
  ];
  assert.deepEqual(notifications(queue).map((n) => [n.title, n.tag, n.url, n.members]), [
    ['#624 stalled for 15 minutes', 'stalled-w/A1', '/x/#selectedCard=w%2FA1', ['1']],
    ['T-2 stalled for 15 minutes', 'stalled-w/T-2', '/x/#selectedCard=w%2FT-2', ['2']],
    ['Allow Bash?', undefined, '/x/', ['4']],
    ['X idle for 15 minutes', 'idle-x', '/x/', ['5']],
  ]);
});

test('heldUntil lets pushes go at any time of day, and flushAt sends a queued push by the next away check or once its hold ends', () => {
  for (const at of [t(12), t(23), t(3), t(7, 59)]) assert.equal(heldUntil(at, DEFAULTS), null);
  assert.equal(hold(t(3), DEFAULTS), null);
  assert.deepEqual(flushAt(t(12), DEFAULTS), t(12, 5));
  assert.deepEqual(flushAt(t(23), DEFAULTS), t(23, 5));
  assert.deepEqual(flushAt(t(12, 7), notify(DEFAULTS, { snoozed_until: t(13, 5).toISOString() })), t(13, 5));
});

test('heldUntil holds for off, a snooze and the weekend, Saturday and Sunday, carrying a hold into the next one', () => {
  const [fri, sat, sun, mon] = [16, 17, 18, 19];
  const off = notify(DEFAULTS, { on: false });
  assert.equal(heldUntil(t(12), off), NEVER);
  assert.equal(heldUntil(t(3), off), NEVER);
  assert.equal(flushAt(t(12), off), NEVER);
  const snoozed = notify(DEFAULTS, { snoozed_until: t(15).toISOString() });
  assert.deepEqual(heldUntil(t(12), snoozed), t(15));
  assert.equal(heldUntil(t(15), snoozed), null);
  const forever = notify(DEFAULTS, { snoozed_until: 'forever', weekends_off: true });
  assert.deepEqual([t(12), t(23), t(12, 0, sat)].map((at) => hold(at, forever)), Array(3).fill({ until: 'forever', why: 'snoozed' }));
  assert.equal(flushAt(t(12), forever), 'forever');
  const weekends = notify(DEFAULTS, { weekends_off: true });
  assert.equal(heldUntil(t(23, 59, fri), weekends), null);
  assert.deepEqual(heldUntil(t(0, 0, sat), weekends), t(0, 0, mon));
  assert.deepEqual(heldUntil(t(12, 0, sat), weekends), t(0, 0, mon));
  assert.deepEqual(heldUntil(t(23, 0, sun), weekends), t(0, 0, mon));
  assert.equal(heldUntil(t(0, 0, mon), weekends), null);
  assert.equal(heldUntil(t(12, 0, sat), DEFAULTS), null);
  const intoWeekend = notify(DEFAULTS, { weekends_off: true, snoozed_until: t(1, 0, sat).toISOString() });
  assert.deepEqual(heldUntil(t(20, 0, fri), intoWeekend), t(0, 0, mon));
  assert.deepEqual(hold(t(12), snoozed), { until: t(15), why: 'snoozed' });
  assert.deepEqual(hold(t(12), off), { until: NEVER, why: 'off' });
  assert.equal(hold(t(12, 0, sat), weekends).why, 'weekend');
  assert.equal(hold(t(12), DEFAULTS), null);
});

test('validate defaults the notifications and rejects bad ones', () => {
  assert.deepEqual(DEFAULTS.notifications, ON);
  assert.deepEqual(validate({ nightly: DEFAULTS.nightly }).settings.notifications, ON);
  const set = { on: false, weekends_off: true, snoozed_until: '2026-10-14T20:00:00.000Z' };
  assert.deepEqual(validate(notify(DEFAULTS, set)).settings.notifications, set);
  assert.equal(validate(notify(DEFAULTS, { snoozed_until: 'forever' })).settings.notifications.snoozed_until, 'forever');
  assert.match(validate(notify(DEFAULTS, { on: 'no' })).error, /Notifications/);
  assert.match(validate(notify(DEFAULTS, { weekends_off: 1 })).error, /weekends/);
  assert.match(validate(notify(DEFAULTS, { snoozed_until: 'soon' })).error, /Snooze/);
});

test('a snooze ends by durationEnd, which turns a snooze choice into when it ends', () => {
  assert.deepEqual(durationEnd(t(12), '1h'), t(13));
  assert.deepEqual(durationEnd(t(12), '90m'), t(13, 30));
  assert.deepEqual(durationEnd(t(12), '1d'), t(12, 0, 15));
  assert.equal(durationEnd(t(12), 'forever'), 'forever');
  assert.equal(durationEnd(t(12), 'soon'), null);
  assert.equal(durationEnd(t(12), '0h'), null);
  assert.equal(durationEnd(t(12), '31d'), null);
});

test('a snooze ends in weeks or at a chosen time, and takes no words that named quiet hours\' edges', () => {
  for (const gone of ['tonight', 'morning', 'monday']) assert.equal(durationEnd(t(12), gone), null);
  assert.deepEqual(durationEnd(t(12), '1w'), t(12, 0, 21));
  assert.equal(durationEnd(t(12), '5w'), null);
  assert.deepEqual(durationEnd(t(12), '2026-10-15T09:30'), t(9, 30, 15));
  assert.equal(durationEnd(t(12), '2026-10-14T11:00'), null);
  assert.equal(durationEnd(t(12), '2026-10-15'), null);
});

test('a day snooze is exactly 24 hours across daylight saving changes', () => {
  const before = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    for (const now of [new Date(2026, 2, 7, 12, 10, 0, 123), new Date(2026, 9, 31, 12, 10, 0, 123)]) {
      assert.equal(Number(durationEnd(now, '1d')) - Number(now), 86_400_000);
    }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test('clock formats local times relative to today', () => {
  assert.equal(clock(t(18), t(9)), '6:00pm');
  assert.equal(clock(t(8, 5, 15), t(23)), '8:05am tomorrow');
  assert.equal(clock(t(0, 0), t(0, 0)), '12:00am');
});

test('Slack is called once a minute, at any time of day', () => {
  assert.equal(SLACK_EVERY, 60_000);
});
