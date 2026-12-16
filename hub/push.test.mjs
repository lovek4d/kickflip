import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as push from './push.mjs';
import { fakeDevice } from './fake-device.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

let home, device, devices, looking;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const pushFile = (name) => path.join(home, '.claude', 'kickflip', 'push', name);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const seen = () => device.received.map(({ title, body, url, tag }) => ({ title, body, url, tag }));
const orchWaits = (count, summary) => ({ total: count + 1, sites: { orch: { count, summary }, ios: null } });
const NOON = new Date(2026, 9, 14, 12);
const NIGHT = new Date(2026, 9, 14, 23);
const SATURDAY = new Date(2026, 9, 17, 12);
const settingsFile = () => path.join(home, '.claude', 'kickflip', 'settings.json');

// The network push.mjs sees: the hub's needs.json is device's, its seen.json answers whether the owner looks at the
// route in `looking` (null: the hub doesn't answer), each endpoint is the device it names, and any other address
// refuses as a closed port does.
const fetch = (url, init) => {
  const u = new URL(url);
  if (u.pathname === '/_hub/seen.json') return looking === null ? Promise.reject(new TypeError('fetch failed')) : Promise.resolve(new Response(JSON.stringify({ seen: u.searchParams.get('route') === looking })));
  const to = new URL(url).pathname === '/_hub/needs.json' ? device : devices.find((d) => d.subscription.endpoint === String(url));
  return to ? to.fetch(url, init) : Promise.reject(new TypeError('fetch failed'));
};
const addDevice = (name) => {
  const d = fakeDevice(`https://${name}.push.test/device`);
  devices.push(d);
  return d;
};
const deliver = (message, opts) => push.deliver(message, { ...opts, home, fetch });
const flushQueue = () => push.flushQueue({ home, fetch });

beforeEach(() => {
  home = tempDir('push-');
  devices = [];
  looking = undefined;
  device = addDevice('phone');
  write(pushFile('subs.json'), [device.subscription]);
});

test('deliver refuses a push with no kind or an info kind, sending and queueing nothing', async () => {
  for (const opts of [{}, { kind: 'info', immediate: true }, { kind: 'info', urgent: true }]) {
    await assert.rejects(deliver({ title: 'Answered: keep it?', url: '/orch/' }, { ...opts, at: NOON }), (e) => {
      assert.ok(e instanceof push.PushKindError, JSON.stringify(opts));
      assert.match(e.message, /^a push needs --kind action\|prompt\|fault/);
      return true;
    });
  }
  assert.deepEqual(device.received, []);
  assert.equal(fs.existsSync(pushFile('queue.json')), false);
});

test('an immediate push goes at once, at night too, replacing a queued one with its tag, and queues while pushes are held', async () => {
  await deliver({ title: 'A1 asks: Which layout?', body: 'Queued', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'action', at: NOON });
  await deliver({ title: 'A2 waits on Ready', url: '/orch/' }, { kind: 'action', at: NOON });
  assert.equal(read(pushFile('queue.json')).items.length, 2);

  const now = await deliver({ title: 'A1 asks: Which colour?', body: 'Blue · Red', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'action', immediate: true, at: NOON });
  assert.ok(now.sent);
  assert.deepEqual(seen(), [{ title: 'A1 asks: Which colour?', body: 'Blue · Red', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }]);
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.title), ['A2 waits on Ready']);

  const night = await deliver({ title: 'A1 asks: Which size?', url: '/orch/', tag: 'item-w/A1' }, { kind: 'action', immediate: true, at: NIGHT });
  assert.ok(night.sent);
  await push.setNotifications({ snooze: '3h' }, NIGHT, home);
  const held = await deliver({ title: 'One needs you', url: '/orch/', tag: 'item-w/A1' }, { kind: 'action', immediate: true, at: NIGHT });
  assert.ok(held.queued);
  assert.equal(device.received.length, 2);
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.tag), [undefined, 'item-w/A1']);
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
test('an unseen push is dropped while the owner looks at its board, and goes when they look elsewhere or the hub does not answer', async () => {
  looking = 'orch';
  const seenNow = await deliver({ title: 'A1 is done', url: '/orch/#selectedCard=w%2FA1', tag: 'reminder-w/A1' }, { kind: 'reminder', urgent: true, unseen: true, at: NOON });
  assert.deepEqual(seenNow, { seen: true });
  const queuedSeen = await deliver({ title: 'Orch idle for 15 minutes', url: '/orch/', tag: 'idle-orch' }, { kind: 'reminder', unseen: true, at: NOON });
  assert.deepEqual(queuedSeen, { seen: true });
  assert.deepEqual(device.received, []);
  assert.equal(fs.existsSync(pushFile('queue.json')), false);

  const fault = await deliver({ title: 'Orch is down', url: '/orch/' }, { kind: 'fault', immediate: true, at: NOON });
  assert.ok(fault.sent, 'a push not marked unseen goes while the owner looks');
  looking = 'learn';
  assert.ok((await deliver({ title: 'A2 is done', url: '/orch/', tag: 'reminder-w/A2' }, { kind: 'reminder', urgent: true, unseen: true, at: NOON })).sent);
  looking = null;
  assert.ok((await deliver({ title: 'A3 is done', url: '/orch/', tag: 'reminder-w/A3' }, { kind: 'reminder', urgent: true, unseen: true, at: NOON })).sent);
  assert.deepEqual(device.received.map((m) => m.title), ['Orch is down', 'A2 is done', 'A3 is done']);
});

// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
test('flushing the queue sends each push as itself, the newest of a tag, with the badge, and a failed send keeps them queued', async () => {
  await deliver({ title: '#624 stalled for 15 minutes', body: 'One', url: '/orch/#selectedCard=w%2FA1', tag: 'stalled-w/A1' }, { kind: 'reminder', at: NOON });
  await deliver({ title: 'T-5 stalled for 15 minutes', body: 'Five', url: '/orch/#selectedCard=w%2FT-5', tag: 'stalled-w/T-5' }, { kind: 'reminder', at: NOON });
  await deliver({ title: 'I2 waits on Ready', url: '/ios/#selectedCard=w%2FI2', tag: 'item-w/I2' }, { kind: 'action', at: NOON });
  await deliver({ title: '#624 stalled for 15 minutes', body: 'One, newer', url: '/orch/#selectedCard=w%2FA1', tag: 'stalled-w/A1' }, { kind: 'reminder', at: NOON });
  device.needs = orchWaits(4, '2 questions · 2 drafts waiting on Ready');
  const r = await flushQueue();
  assert.deepEqual([r.count, r.sent, r.ok], [3, 3, true]);
  assert.deepEqual(seen(), [
    { title: 'T-5 stalled for 15 minutes', body: 'Five', url: '/orch/#selectedCard=w%2FT-5', tag: 'stalled-w/T-5' },
    { title: 'I2 waits on Ready', body: '', url: '/ios/#selectedCard=w%2FI2', tag: 'item-w/I2' },
    { title: '#624 stalled for 15 minutes', body: 'One, newer', url: '/orch/#selectedCard=w%2FA1', tag: 'stalled-w/A1' },
  ]);
  assert.deepEqual(device.received.map((m) => m.badge), [5, 5, 5]);
  assert.deepEqual(read(pushFile('queue.json')).items, []);

  write(pushFile('subs.json'), [{ ...device.subscription, endpoint: 'https://gone.push.test/device' }]);
  await deliver({ title: 'A4 waits on Ready', url: '/orch/', tag: 'item-w/A4' }, { kind: 'action', at: NOON });
  await deliver({ title: 'A5 waits on Ready', url: '/orch/', tag: 'item-w/A5' }, { kind: 'action', at: NOON });
  device.needs = null;
  const failed = await flushQueue();
  assert.equal(failed.ok, false);
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.tag), ['item-w/A4', 'item-w/A5']);
});

test('a legacy queued push without a kind still reaches every device when flushed', async () => {
  const mac = addDevice('mac');
  write(pushFile('subs.json'), [{ ...device.subscription, agent: IPHONE }, { ...mac.subscription, agent: CHROME_MAC }]);
  write(pushFile('queue.json'), { items: [{ id: 'legacy-prompt', title: 'Allow Bash?', body: '', url: '/orch/', tag: 'prompt-legacy', queuedAt: NOON.toISOString() }] });

  const r = await flushQueue();
  assert.equal(r.count, 1);
  assert.equal(r.ok, true);
  assert.deepEqual(device.received.map((m) => m.title), ['Allow Bash?']);
  assert.deepEqual(mac.received.map((m) => m.title), ['Allow Bash?']);
  assert.deepEqual(read(pushFile('queue.json')).items, []);
});

test('with notifications off every push is dropped, urgent ones too, and turning them off drops the queue', async () => {
  await deliver({ title: 'A3 waits on Merge', url: '/orch/' }, { kind: 'action', at: NOON });
  const off = await push.setNotifications({ on: false }, new Date(), home);
  assert.equal(off.dropped, 1);
  assert.equal(off.notifications.on, false);
  assert.deepEqual(read(pushFile('queue.json')).items, []);
  const results = [
    await deliver({ title: 'A1 asks: Keep it?', url: '/orch/' }, { kind: 'action', immediate: true, at: NOON }),
    await deliver({ title: 'Orch is down', url: '/orch/' }, { kind: 'fault', urgent: true, at: NOON }),
    await deliver({ title: 'A3 waits on Merge', url: '/orch/' }, { kind: 'action', at: NOON }),
  ];
  assert.deepEqual(results, [{ dropped: true }, { dropped: true }, { dropped: true }]);
  assert.deepEqual(device.received, []);
  assert.deepEqual(read(pushFile('queue.json')).items, []);
  assert.deepEqual(read(settingsFile()).notifications, { on: false, weekends_off: false, snoozed_until: null });
});

test('a snooze or the weekend queues pushes until it ends, an urgent push still goes, and undo lets them go', async () => {
  const snoozed = await push.setNotifications({ snooze: '3h' }, NOON, home);
  assert.equal(snoozed.notifications.snoozed_until, new Date(2026, 9, 14, 15).toISOString());
  const held = await deliver({ title: 'A1 asks: Keep it?', url: '/orch/', tag: 'ask-e1' }, { kind: 'action', immediate: true, at: NOON });
  assert.equal(held.queued.held, true);
  assert.equal(held.queued.nextFlushAt.toISOString(), new Date(2026, 9, 14, 15).toISOString());
  const urgent = await deliver({ title: 'Orch is down', url: '/orch/' }, { kind: 'fault', urgent: true, at: NOON });
  assert.ok(urgent.sent);
  assert.deepEqual(seen().map((m) => m.title), ['Orch is down']);

  await push.setNotifications({ snooze: 'off' }, NOON, home);
  const now = await deliver({ title: 'A1 asks: Keep it?', body: 'Again', url: '/orch/', tag: 'ask-e1' }, { kind: 'action', immediate: true, at: NOON });
  assert.ok(now.sent);
  assert.deepEqual(seen().map((m) => m.title), ['Orch is down', 'A1 asks: Keep it?']);

  await push.setNotifications({ weekends_off: true }, new Date(), home);
  const weekend = await deliver({ title: 'B5 needs you', url: '/orch/', tag: 'item-w/B5' }, { kind: 'action', immediate: true, at: SATURDAY });
  assert.equal(weekend.queued.held, true);
  assert.equal(weekend.queued.nextFlushAt.toISOString(), new Date(2026, 9, 19, 0).toISOString());
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.tag), ['item-w/B5']);
  assert.equal(device.received.length, 2);
});

test('every push reaches every subscribed device, now or from the queue, whatever kind', async () => {
  const mac = addDevice('mac');
  const titles = (d) => d.received.map((m) => m.title);
  write(pushFile('subs.json'), [{ ...device.subscription, agent: IPHONE }, { ...mac.subscription, agent: CHROME_MAC }]);
  await deliver({ title: 'A1 asks: Keep it?', url: '/orch/' }, { kind: 'action', immediate: true, at: NOON });
  await deliver({ title: 'Allow Bash?', url: '/orch/' }, { kind: 'prompt', immediate: true, at: NOON });
  await deliver({ title: 'B2 blocks the release', url: '/orch/' }, { kind: 'action', urgent: true, at: NIGHT });
  assert.deepEqual(titles(device), ['A1 asks: Keep it?', 'Allow Bash?', 'B2 blocks the release']);
  assert.deepEqual(titles(mac), titles(device));

  await deliver({ title: 'A3 waits on Merge', url: '/orch/' }, { kind: 'action', at: NOON });
  assert.equal((await flushQueue()).ok, true);
  assert.equal(titles(device).at(-1), 'A3 waits on Merge');
  assert.equal(titles(mac).at(-1), 'A3 waits on Merge');
});

// docs/adr/2026-12-16-0600-a-push-is-cut-only-to-the-push-services-limit.md
test('a push within the push service limit goes whole, and a longer one is cut, body first, to exactly fit it', async () => {
  const mac = addDevice('mac');
  const apple = fakeDevice('https://web.push.apple.com/limit');
  devices.push(apple);
  write(pushFile('subs.json'), [device.subscription, apple.subscription, mac.subscription]);
  const bytes = (m) => Buffer.byteLength(JSON.stringify(m));
  const send = (title, body) => deliver({ title, body, url: '/orch/', tag: 't' }, { kind: 'prompt', immediate: true, at: NOON });

  const whole = 'whole line\n'.repeat(300);
  await send('Orch asks: fits?', whole);
  assert.equal(device.received[0].body, whole);
  assert.equal(apple.received[0].notification.body, whole);

  // Multi-byte and escaped characters: the limit counts the bytes sent, and no character is split.
  const long = '🛹"é\n'.repeat(2000);
  await send('Orch asks: too long?', long);
  for (const [sent, body, title] of [[device.received[1], device.received[1].body, device.received[1].title], [apple.received[1], apple.received[1].notification.body, apple.received[1].notification.title]]) {
    assert.equal(title, 'Orch asks: too long?');
    assert.ok(bytes(sent) <= push.PUSH_PAYLOAD_LIMIT, `${bytes(sent)} bytes`);
    assert.ok(bytes(sent) > push.PUSH_PAYLOAD_LIMIT - 8, `${bytes(sent)} bytes leaves room unused`);
    assert.ok(body.endsWith('…') && long.startsWith(body.slice(0, -1)) && body.isWellFormed(), body.slice(-10));
  }

  await send('t'.repeat(9000), 'body');
  assert.ok(bytes(device.received[2]) <= push.PUSH_PAYLOAD_LIMIT);
  assert.ok(device.received[2].title.endsWith('…'));
});

test('removing a subscription forgets that device alone, and one the hub never had changes nothing', () => {
  push.addSubscription({ endpoint: 'https://push.example/b', keys: { p256dh: 'p', auth: 'a' } }, 'https://hub.example/', '', home);
  assert.deepEqual([push.removeSubscription('https://push.example/b', home), push.removeSubscription('https://push.example/missing', home)], [1, 1]);
  assert.deepEqual(read(pushFile('subs.json')).map((s) => s.endpoint), [device.subscription.endpoint]);
});

test('subscriptions name each device by kind and browser with an id that is not its endpoint, and forget one by that id', () => {
  push.addSubscription({ endpoint: 'https://push.example/phone', keys: { p256dh: 'p', auth: 'a' } }, 'https://hub.example/', IPHONE, home);
  push.addSubscription({ endpoint: 'https://push.example/mac', keys: { p256dh: 'p', auth: 'a' } }, 'https://hub.example/', CHROME_MAC, home);
  const all = push.subscriptions(home);
  const mac = all.find((s) => s.kind === 'Mac');
  assert.deepEqual(all.slice(1).map((s) => [s.kind, s.browser]), [['iPhone', 'Safari'], ['Mac', 'Chrome']]);
  assert.ok(all.every((s) => /^[0-9a-f]{16}$/.test(s.id)));
  assert.deepEqual([push.removeSubscriptionById(mac.id, home), push.removeSubscriptionById(mac.id, home)], [2, 2]);
  assert.deepEqual(push.deviceNames('Mozilla/5.0 (Windows NT 10.0) Chrome/141 Safari/537.36 Edg/141'), { kind: 'Windows', browser: 'Edge' });
  assert.deepEqual(push.deviceNames(''), { kind: '', browser: '' });
});

test('a stored autoRestart, a setting that no longer exists, is dropped by the migration', async () => {
  write(settingsFile(), { autoRestart: false, codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), false);
});

// docs/adr/2026-12-05-1732-the-alerts-switches-and-silent-pushes-are-gone.md
test('stored alert switches, a setting that no longer exists, are dropped by the migration', async () => {
  write(settingsFile(), { alerts: { implement: true, merge: false }, codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), false);
});

test('old polling windows are dropped once, keeping the other settings and leaving the nightly time unset, and a save writes the nightly time alone', async () => {
  write(settingsFile(), { polling: { windows: [{ from: '07:00', every_minutes: 15 }, { from: '23:00', every_minutes: 60 }], hold_overnight: false, wakes: ['07:00'] }, notifications: { on: true, weekends_off: true }, codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { notifications: { on: true, weekends_off: true }, codexShare: 'auto' });
  assert.equal(push.readSettings(home).nightly, '02:00');
  assert.equal(await push.migrateSettings(home), false);
  const saved = await push.saveSettings({ nightly: '01:30' }, home);
  assert.equal(saved.nightly, '01:30');
  assert.equal(read(settingsFile()).nightly, '01:30');
  assert.equal(read(settingsFile()).codexShare, 'auto');
  await assert.rejects(() => push.saveSettings({ nightly: '25:00' }, home), /HH:MM/);
  // The review digest time saves alone and keeps the nightly time; a nightly save keeps it.
  assert.equal((await push.saveSettings({ digest: '10:30' }, home)).nightly, '01:30');
  assert.equal(read(settingsFile()).digest, '10:30');
  await push.saveSettings({ nightly: '03:00' }, home);
  assert.deepEqual([read(settingsFile()).nightly, read(settingsFile()).digest], ['03:00', '10:30']);
  await assert.rejects(() => push.saveSettings({ digest: '9am' }, home), /Review digest time/);
});

test('quiet hours are dropped once, leaving the nightly time unset, so the hub reads the 02:00 default', async () => {
  write(settingsFile(), { quiet: { start: '22:30', end: '07:00', hold: true }, notifications: { on: true, weekends_off: false, snoozed_until: null } });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { notifications: { on: true, weekends_off: false, snoozed_until: null } });
  assert.equal(push.readSettings(home).nightly, '02:00');
  assert.equal(await push.migrateSettings(home), false);
});

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
test("withdrawing a gone push drops its queued copy on that board, and closes one already sent on every device, at night too, never while notifications are off", async () => {
  const mac = addDevice('mac');
  write(pushFile('subs.json'), [device.subscription, mac.subscription]);
  await deliver({ title: 'A1: Tap Implement', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'action', at: NOON });
  await deliver({ title: 'Other board', url: '/learn/', tag: 'item-w/A2' }, { kind: 'action', at: NOON });
  const queued = await push.withdraw(['item-w/A1', 'item-w/A2'], 'orch', { home, fetch, at: NIGHT });
  assert.deepEqual(queued, { dropped: ['item-w/A1'], closed: ['item-w/A2'] }, 'the queued one drops; the one not queued went out, so it is closed');
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.title), ['Other board']);
  for (const d of [device, mac]) assert.deepEqual(d.received.map(({ close, title }) => ({ close, title })), [{ close: 'item-w/A2', title: undefined }]);

  await push.setNotifications({ on: false }, NOON, home);
  const off = await push.withdraw(['item-w/A3'], 'orch', { home, fetch, at: NOON });
  assert.deepEqual(off, { dropped: [], closed: [] });
  assert.equal(device.received.length, 1);
});

// docs/adr/2026-11-15-2230-a-push-closes-the-older-notifications-under-its-tag.md (the declarative push spike)
test("an Apple subscription gets a declarative push that iOS shows by itself, with the board's tag, its absolute URL and the badge; other devices keep the worker's payload", async () => {
  const iphone = fakeDevice('https://web.push.apple.com/QGx1');
  devices.push(iphone);
  write(pushFile('subs.json'), [{ ...iphone.subscription, origin: 'https://mac.tail.ts.net/', agent: IPHONE }, { ...device.subscription, agent: CHROME_MAC }]);
  device.needs = orchWaits(2, '');
  await deliver({ title: 'Orch (2)', body: '2 builds wait on you', url: '/orch/questions.html', tag: 'board-orch' }, { kind: 'action', immediate: true, at: NOON });
  const [first] = iphone.received;
  assert.equal(first.web_push, 8030);
  assert.deepEqual(first.notification, { title: 'Orch (2)', body: '2 builds wait on you', navigate: 'https://mac.tail.ts.net/orch/questions.html', tag: 'board-orch', app_badge: 3 });
  assert.match(first.id, /^[0-9a-f]{8}$/, 'an id the worker echoes in its report');
  assert.deepEqual(device.received.map(({ web_push, title, tag }) => [web_push, title, tag]), [[undefined, 'Orch (2)', 'board-orch']]);
  assert.equal(device.received[0].id, first.id, 'one push, one id across devices');
});

test('a close push skips Apple subscriptions, which would show a notification for it, and still reaches the others', async () => {
  const iphone = fakeDevice('https://web.push.apple.com/QGx1');
  devices.push(iphone);
  write(pushFile('subs.json'), [{ ...iphone.subscription, origin: 'https://mac.tail.ts.net/' }, device.subscription]);
  assert.deepEqual(await push.withdraw(['board-orch'], 'orch', { home, fetch, at: NOON }), { dropped: [], closed: ['board-orch'] });
  assert.deepEqual(iphone.received, []);
  assert.deepEqual(device.received.map((m) => m.close), ['board-orch']);
});

test("the push log records each push sent to each device, and the worker's report joins its push by id", async () => {
  const iphone = fakeDevice('https://web.push.apple.com/QGx1');
  devices.push(iphone);
  write(pushFile('subs.json'), [{ ...iphone.subscription, origin: 'https://mac.tail.ts.net/' }, device.subscription]);
  await deliver({ title: 'Orch (1)', url: '/orch/', tag: 'board-orch' }, { kind: 'action', immediate: true, at: NOON });
  await push.withdraw(['board-orch'], 'orch', { home, fetch, at: NOON });
  const sent = push.pushLog(home);
  assert.deepEqual(sent.map(({ tag, title, close, host, declarative, status }) => [tag, title, close, host, declarative, status]), [
    ['board-orch', 'Orch (1)', undefined, 'web.push.apple.com', true, 201],
    ['board-orch', 'Orch (1)', undefined, 'phone.push.test', undefined, 201],
    ['board-orch', undefined, true, 'phone.push.test', undefined, 201],
  ]);
  assert.ok(sent.every((e) => !Number.isNaN(Date.parse(e.ts)) && /^[0-9a-f]{16}$/.test(e.device)));

  push.reportPush({ id: sent[0].id, sw: '2026-11-17', tag: 'board-orch', older: 0, closed: 0, declarative: true, endpoint: iphone.subscription.endpoint }, home);
  const report = push.pushLog(home).at(-1);
  assert.deepEqual({ ...report, ts: undefined }, { ts: undefined, report: true, id: sent[0].id, sw: '2026-11-17', tag: 'board-orch', older: 0, closed: 0, declarative: true, device: sent[0].device });
  const lines = push.pushLogLines(push.pushLog(home));
  assert.equal(lines.length, 3, 'a report prints on the line of its push');
  assert.match(lines[0], /web\.push\.apple\.com board-orch declarative "Orch \(1\)" → 201 · phone: sw 2026-11-17, declarative payload, found 0 older, closed 0/);
  assert.match(lines[2], /close board-orch/);
});

test('a report without an id, or with counts that are not counts, is refused; the log keeps its last 1000 entries', () => {
  for (const bad of [{}, { id: 'x', older: -1 }, { id: 'abc', older: 'many' }]) assert.throws(() => push.reportPush(bad, home), (e) => e.status === 400, JSON.stringify(bad));
  for (let i = 0; i < 1100; i++) push.reportPush({ id: `r${i}`, sw: 'v', tag: 't', older: 0, closed: 0 }, home);
  const log = push.pushLog(home);
  assert.equal(log.length, 1000);
  assert.equal(log[0].id, 'r100');
});
