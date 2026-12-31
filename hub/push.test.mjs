import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as push from './push.mjs';
import { listedDevices, notifiedSubscriptions, saveSubscription, turnNotifications } from './device-notifications.mjs';
import { lockWaits } from './locks.mjs';
import { fakeDevice } from './fake-device.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

let home, device, devices, looking, down;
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
// refuses as a closed port does, as every device does while `down`.
const fetch = (url, init) => {
  const u = new URL(url);
  if (down && u.hostname !== '127.0.0.1') return Promise.reject(new TypeError('fetch failed'));
  if (u.pathname === '/_hub/seen.json') return looking === null ? Promise.reject(new TypeError('fetch failed')) : Promise.resolve(new Response(JSON.stringify({ seen: u.searchParams.get('route') === looking })));
  const to = new URL(url).pathname === '/_hub/needs.json' ? device : devices.find((d) => d.subscription.endpoint === String(url));
  return to ? to.fetch(url, init) : Promise.reject(new TypeError('fetch failed'));
};
const addDevice = (name) => {
  const d = fakeDevice(`https://${name}.push.test/device`);
  devices.push(d);
  return d;
};
const deliver = (message, opts) => push.deliver(message, { home, fetch, ...opts });
const flushQueue = () => push.flushQueue({ home, fetch });

beforeEach(() => {
  home = tempDir('push-');
  devices = [];
  looking = undefined;
  down = false;
  device = addDevice('phone');
  write(pushFile('subs.json'), [device.subscription]);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a push key or a device list that can't be read is left as it is: no new key is made and no device is dropped", async () => {
  const key = push.publicKey(home);
  const [vapid, subs] = [pushFile('vapid.json'), pushFile('subs.json')];
  const before = [vapid, subs].map((f) => fs.readFileSync(f, 'utf8'));
  await unreadable(vapid, () => assert.throws(() => push.publicKey(home), { code: 'EACCES' }));
  const tablet = addDevice('tablet').subscription;
  const turnOn = () => saveSubscription(tablet, { origin: 'https://hub.test', on: true, home });
  await unreadable(subs, () => assert.rejects(turnOn(), /subs\.json can't be read/));
  assert.deepEqual([vapid, subs].map((f) => fs.readFileSync(f, 'utf8')), before);
  assert.equal(push.publicKey(home), key);
  await turnOn();
  assert.equal(notifiedSubscriptions(home).length, 2);
});

test('deliver refuses a push with no kind or one of another kind, sending and queueing nothing', async () => {
  for (const opts of [{}, { kind: 'info' }, { kind: 'fault' }]) {
    await assert.rejects(deliver({ title: 'Answered: keep it?', url: '/orch/' }, { ...opts, at: NOON }), (e) => {
      assert.ok(e instanceof push.PushKindError, JSON.stringify(opts));
      assert.match(e.message, /^a push needs --kind login\|bell\|reminder/);
      return true;
    });
  }
  assert.deepEqual(device.received, []);
  assert.equal(fs.existsSync(pushFile('queue.json')), false);
});

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
test('a push goes at once, at night and on a weekend too, replacing a queued one with its tag, and queues only when no device takes it', async () => {
  down = true;
  const first = await deliver({ title: 'A1 asks: Which layout?', body: 'Queued', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'bell', at: NOON });
  assert.deepEqual([first.queued.count, first.queued.replaced, first.queued.nextFlushAt > NOON], [1, false, true]);
  await deliver({ title: 'Call the bank', url: '/orch/' }, { kind: 'reminder', at: NOON });
  assert.equal(read(pushFile('queue.json')).items.length, 2);

  down = false;
  const now = await deliver({ title: 'A1 asks: Which colour?', body: 'Blue · Red', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'bell', at: NOON });
  assert.ok(now.sent);
  assert.deepEqual(seen(), [{ title: 'A1 asks: Which colour?', body: 'Blue · Red', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }]);
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.title), ['Call the bank']);

  for (const at of [NIGHT, SATURDAY]) assert.ok((await deliver({ title: 'A1 asks: Which size?', url: '/orch/', tag: 'item-w/A1' }, { kind: 'bell', at })).sent);
  assert.equal(device.received.length, 3);
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
test('an unseen push is dropped while the owner looks at its board, and goes when they look elsewhere or the hub does not answer', async () => {
  looking = 'orch';
  const seenNow = await deliver({ title: 'A1 is done', url: '/orch/#selectedCard=w%2FA1', tag: 'reminder-w/A1' }, { kind: 'reminder', unseen: true, at: NOON });
  assert.deepEqual(seenNow, { seen: true });
  assert.deepEqual(device.received, []);
  assert.equal(fs.existsSync(pushFile('queue.json')), false);

  const login = await deliver({ title: 'Claude is logged out', url: '/orch/' }, { kind: 'login', at: NOON });
  assert.ok(login.sent, 'a push not marked unseen goes while the owner looks');
  looking = 'learn';
  assert.ok((await deliver({ title: 'A2 is done', url: '/orch/', tag: 'reminder-w/A2' }, { kind: 'reminder', unseen: true, at: NOON })).sent);
  looking = null;
  assert.ok((await deliver({ title: 'A3 is done', url: '/orch/', tag: 'reminder-w/A3' }, { kind: 'reminder', unseen: true, at: NOON })).sent);
  assert.deepEqual(device.received.map((m) => m.title), ['Claude is logged out', 'A2 is done', 'A3 is done']);
});

test('flushing the queue sends each push as itself, the newest of a tag, with the badge, and a failed send keeps them queued', async () => {
  down = true;
  await deliver({ title: '#624 moved to Staging', body: 'One', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'bell', at: NOON });
  await deliver({ title: 'T-5 is done', body: 'Five', url: '/orch/#selectedCard=w%2FT-5', tag: 'reminder-w/T-5' }, { kind: 'reminder', at: NOON });
  await deliver({ title: 'I2 waits on Ready', url: '/ios/#selectedCard=w%2FI2', tag: 'item-w/I2' }, { kind: 'bell', at: NOON });
  await deliver({ title: '#624 is done', body: 'One, newer', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'bell', at: NOON });
  down = false;
  device.needs = orchWaits(4, '2 questions · 2 drafts waiting on Ready');
  const r = await flushQueue();
  assert.deepEqual([r.count, r.sent, r.ok], [3, 3, true]);
  assert.deepEqual(seen(), [
    { title: 'T-5 is done', body: 'Five', url: '/orch/#selectedCard=w%2FT-5', tag: 'reminder-w/T-5' },
    { title: 'I2 waits on Ready', body: '', url: '/ios/#selectedCard=w%2FI2', tag: 'item-w/I2' },
    { title: '#624 is done', body: 'One, newer', url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' },
  ]);
  assert.deepEqual(device.received.map((m) => m.badge), [5, 5, 5]);
  assert.deepEqual(read(pushFile('queue.json')).items, []);

  down = true;
  await deliver({ title: 'A4 waits on Ready', url: '/orch/', tag: 'item-w/A4' }, { kind: 'bell', at: NOON });
  await deliver({ title: 'A5 waits on Ready', url: '/orch/', tag: 'item-w/A5' }, { kind: 'bell', at: NOON });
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

test('with notifications off every push is dropped, and turning them off drops the queue', async () => {
  down = true;
  await deliver({ title: 'A3 waits on Merge', url: '/orch/' }, { kind: 'bell', at: NOON });
  down = false;
  const off = await push.setNotifications(false, home);
  assert.equal(off.dropped, 1);
  assert.equal(off.notifications.on, false);
  assert.deepEqual(read(pushFile('queue.json')).items, []);
  const results = [
    await deliver({ title: 'A1 asks: Keep it?', url: '/orch/' }, { kind: 'bell', at: NOON }),
    await deliver({ title: 'Claude is logged out', url: '/orch/' }, { kind: 'login', at: NOON }),
    await deliver({ title: 'Call the bank', url: '/orch/' }, { kind: 'reminder', at: NOON }),
  ];
  assert.deepEqual(results, [{ dropped: true }, { dropped: true }, { dropped: true }]);
  assert.deepEqual(device.received, []);
  assert.deepEqual(read(pushFile('queue.json')).items, []);
  assert.deepEqual(read(settingsFile()).notifications, { on: false });
});

test('every push reaches every subscribed device, now or from the queue, whatever kind', async () => {
  const mac = addDevice('mac');
  const titles = (d) => d.received.map((m) => m.title);
  write(pushFile('subs.json'), [{ ...device.subscription, agent: IPHONE }, { ...mac.subscription, agent: CHROME_MAC }]);
  await deliver({ title: 'A1 asks: Keep it?', url: '/orch/' }, { kind: 'bell', at: NOON });
  await deliver({ title: 'Claude is logged out', url: '/orch/' }, { kind: 'login', at: NOON });
  await deliver({ title: 'Call the bank', url: '/orch/' }, { kind: 'reminder', at: NIGHT });
  assert.deepEqual(titles(device), ['A1 asks: Keep it?', 'Claude is logged out', 'Call the bank']);
  assert.deepEqual(titles(mac), titles(device));

  down = true;
  await deliver({ title: 'A3 waits on Merge', url: '/orch/' }, { kind: 'bell', at: NOON });
  down = false;
  assert.equal((await flushQueue()).ok, true);
  assert.equal(titles(device).at(-1), 'A3 waits on Merge');
  assert.equal(titles(mac).at(-1), 'A3 waits on Merge');
});

const lockDir = () => `${pushFile('queue.json')}.lock`;
const queuedTitles = () => read(pushFile('queue.json')).items.map((i) => i.title);
const queueOne = (title, tag) => deliver({ title, url: '/orch/', tag }, { kind: 'bell', at: NOON });
// A lock as the shared file lock leaves it (locks.mjs): a folder holding its holder's file.
const heldBy = (pid) => { fs.mkdirSync(lockDir(), { recursive: true }); fs.writeFileSync(path.join(lockDir(), `${pid}-test`), ''); };

// [A lock names its holder, so only a dead holder's lock is taken over](../docs/adr/2026-12-22-1405-a-lock-names-its-holder-so-only-a-dead-holders-is-taken-over.md)
test('two pushes queued at once while the queue is locked both wait, and both stay', async (t) => {
  down = true;
  heldBy(process.pid);
  let waits = 0;
  const release = () => { if (++waits === 2) fs.rmSync(lockDir(), { recursive: true }); };
  lockWaits.on('wait', release);
  t.after(() => lockWaits.off('wait', release));
  await Promise.all([queueOne('One', 't-1'), queueOne('Two', 't-2')]);
  assert.ok(waits >= 2, `${waits} waits`);
  assert.deepEqual(queuedTitles().sort(), ['One', 'Two']);
});

test("a lock a gone process left, or the empty folder of the queue's old lock, is taken over at once", async () => {
  down = true;
  heldBy(spawnSync(process.execPath, ['-e', '']).pid);
  await queueOne('After a dead holder', 't-1');
  fs.mkdirSync(lockDir());
  await queueOne('After an old lock', 't-2');
  assert.deepEqual(queuedTitles(), ['After a dead holder', 'After an old lock']);
  assert.equal(fs.existsSync(lockDir()), false);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a queue that can't be read is left as it was by every save, and counts as empty only to show", async () => {
  down = true;
  await queueOne('Kept', 't-1');
  const file = pushFile('queue.json');
  const before = fs.readFileSync(file, 'utf8');
  fs.chmodSync(file, 0o000);
  const error = { code: 'EACCES' };
  await assert.rejects(queueOne('Another', 't-2'), error);
  await assert.rejects(flushQueue(), error);
  await assert.rejects(push.withdraw(['t-1'], 'orch', { home, fetch }), error);
  await assert.rejects(push.setNotifications(false, home), error);
  assert.equal(push.queueStatus(NOON, home).count, 0);
  fs.chmodSync(file, 0o600);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test("a queue that doesn't parse has its bytes kept beside it, is logged once, and starts over empty", async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const file = pushFile('queue.json');
  fs.writeFileSync(file, '{"items": [');
  assert.equal(push.queueStatus(NOON, home).count, 0);
  assert.equal(await flushQueue(), null);
  assert.deepEqual(await push.withdraw(['t-1'], 'orch', { home, fetch }), { dropped: [], closed: ['t-1'] });
  down = true;
  await queueOne('After', 't-2');
  assert.deepEqual(queuedTitles(), ['After']);
  const kept = fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith('queue.json.bad-'));
  assert.deepEqual(kept.map((name) => fs.readFileSync(path.join(path.dirname(file), name), 'utf8')), ['{"items": [']);
  assert.equal(said.mock.callCount(), 1);
});

test("turning notifications off works over a queue that doesn't parse", async (t) => {
  t.mock.method(console, 'error', () => {});
  fs.writeFileSync(pushFile('queue.json'), '{');
  assert.equal((await push.setNotifications(false, home)).dropped, 0);
});

test("a push that went is reported sent even when its queued copy can't be dropped", async (t) => {
  down = true;
  await queueOne('Older', 't-1');
  down = false;
  fs.chmodSync(pushFile('queue.json'), 0o000);
  const said = t.mock.method(console, 'error', () => {});
  assert.equal((await queueOne('Newer', 't-1')).sent.length, 1);
  assert.match(said.mock.calls[0].arguments.join(' '), /t-1.*EACCES/);
  fs.chmodSync(pushFile('queue.json'), 0o600);
  assert.deepEqual(queuedTitles(), ['Older']);
});

// [A queued push leaves the queue only once it went](../docs/adr/2026-12-22-2140-a-queued-push-leaves-the-queue-only-once-it-went.md)
const queueTwo = async () => {
  down = true;
  await queueOne('One', 't-1');
  await queueOne('Two', 't-2');
  down = false;
};
// A flush that runs step before the nth push it sends to a device.
const flushWith = (nth, step) => {
  let n = 0;
  return push.flushQueue({ home, fetch: async (url, init) => {
    if (new URL(url).hostname !== '127.0.0.1' && ++n === nth) await step();
    return fetch(url, init);
  } });
};
const titles = () => device.received.map((m) => m.title ?? `close ${m.close}`);

test('a flush stopped partway keeps queued each push that has not gone', async () => {
  await queueTwo();
  const left = [];
  // What the queue holds while a send is under way is what a hub stopped then leaves.
  await flushWith(1, () => left.push(queuedTitles()));
  await queueTwo();
  await flushWith(2, () => left.push(queuedTitles()));
  assert.deepEqual(left, [['One', 'Two'], ['Two']]);
  assert.deepEqual(queuedTitles(), []);
});

test('a send step that throws loses no push', async () => {
  await queueTwo();
  fs.rmSync(pushFile('log.jsonl'));
  fs.mkdirSync(pushFile('log.jsonl'));
  await assert.rejects(flushQueue(), { code: 'EISDIR' });
  assert.deepEqual(queuedTitles(), ['One', 'Two']);
});

test('a flush whose queue can no longer be read keeps every push', async () => {
  await queueTwo();
  await assert.rejects(flushWith(1, () => fs.chmodSync(pushFile('queue.json'), 0o000)), { code: 'EACCES' });
  fs.chmodSync(pushFile('queue.json'), 0o600);
  assert.deepEqual(queuedTitles(), ['One', 'Two']);
});

test('a push replaced mid-flush is not sent, and the newer one stays queued', async () => {
  await queueTwo();
  await flushWith(1, async () => {
    down = true;
    await queueOne('Two, newer', 't-2');
    down = false;
  });
  assert.deepEqual(titles(), ['One']);
  assert.deepEqual(queuedTitles(), ['Two, newer']);
});

test('a push replaced while being sent to no device does not come back', async () => {
  await queueTwo();
  await flushWith(1, async () => {
    down = true;
    await queueOne('One, newer', 't-1');
  });
  assert.deepEqual(queuedTitles(), ['Two', 'One, newer']);
});

test('a push withdrawn mid-flush is not sent, and one withdrawn while being sent is closed on the devices', async () => {
  await queueTwo();
  let withdrawn;
  await flushWith(1, async () => { withdrawn = await push.withdraw(['t-1', 't-2'], 'orch', { home, fetch }); });
  assert.deepEqual(withdrawn, { dropped: ['t-2'], closed: ['t-1'] });
  assert.deepEqual(titles(), ['close t-1', 'One']);
  assert.deepEqual(queuedTitles(), []);
});

test('an older queued push under a sent tag leaves the queue with it', async () => {
  write(pushFile('queue.json'), { items: ['Older', 'Newer'].map((title) => ({ id: title, title, url: '/orch/', tag: 't' })) });
  await flushQueue();
  assert.deepEqual(titles(), ['Newer']);
  assert.deepEqual(queuedTitles(), []);
});

// docs/adr/2026-12-16-0600-a-push-is-cut-only-to-the-push-services-limit.md
test('a push within the push service limit goes whole, and a longer one is cut, body first, to exactly fit it', async () => {
  const mac = addDevice('mac');
  const apple = fakeDevice('https://web.push.apple.com/limit');
  devices.push(apple);
  write(pushFile('subs.json'), [device.subscription, apple.subscription, mac.subscription]);
  const bytes = (m) => Buffer.byteLength(JSON.stringify(m));
  const send = (title, body) => deliver({ title, body, url: '/orch/', tag: 't' }, { kind: 'bell', at: NOON });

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

// [Notifications belong to a device](../docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md)
test('every way a push goes skips a device whose Notifications are off, and with none on there is no device', async () => {
  const mac = addDevice('mac');
  await saveSubscription(mac.subscription, { origin: 'https://hub.test/', agent: CHROME_MAC, on: true, home });
  const off = listedDevices(home).find((d) => d.name === 'A device');
  down = true;
  await deliver({ title: 'queued', url: '/orch/' }, { kind: 'bell', at: NOON });
  down = false;
  await turnNotifications(off.id, false, home);
  await flushQueue();
  for (const kind of ['bell', 'login', 'reminder']) await deliver({ title: kind, url: '/orch/', tag: kind }, { kind, at: NOON });
  await push.withdraw(['bell'], 'orch', { home, fetch });
  await push.sendAll({ title: 'test', url: '/' }, { home, fetch });
  assert.deepEqual(mac.received.map((m) => m.title ?? `close ${m.close}`), ['queued', 'bell', 'login', 'reminder', 'close bell', 'test']);
  assert.deepEqual(device.received, []);

  await push.setNotifications(false, home);
  assert.deepEqual(await push.sendAll({ title: 'test', url: '/' }, { home, fetch }), [], 'Test says it could not send while Push notifications is off');
  await push.setNotifications(true, home);
  await turnNotifications(listedDevices(home).find((d) => d.name === 'Mac · Chrome').id, false, home);
  assert.deepEqual(await deliver({ title: 'nobody', url: '/orch/' }, { kind: 'bell', at: NOON }), { noDevice: true });
});

test('a subscription the push service says is gone is dropped, and the others stay', async () => {
  const mac = addDevice('mac');
  await saveSubscription(mac.subscription, { origin: 'https://hub.test/', on: true, home });
  const gone = (url, init) => (String(url) === mac.subscription.endpoint ? Promise.resolve(new Response('', { status: 410 })) : fetch(url, init));
  await deliver({ title: 'one', url: '/orch/' }, { kind: 'bell', at: NOON, fetch: gone });
  assert.deepEqual(notifiedSubscriptions(home).map((s) => s.endpoint), [device.subscription.endpoint]);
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
  write(settingsFile(), { polling: { windows: [{ from: '07:00', every_minutes: 15 }, { from: '23:00', every_minutes: 60 }], hold_overnight: false, wakes: ['07:00'] }, notifications: { on: true }, codexShare: 'auto' });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { notifications: { on: true }, codexShare: 'auto' });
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
  write(settingsFile(), { quiet: { start: '22:30', end: '07:00', hold: true }, notifications: { on: true } });
  assert.equal(await push.migrateSettings(home), true);
  assert.deepEqual(read(settingsFile()), { notifications: { on: true } });
  assert.equal(push.readSettings(home).nightly, '02:00');
  assert.equal(await push.migrateSettings(home), false);
});

test('a stored snooze and weekends off, settings that no longer exist, are dropped by the migration, which keeps notifications on or off', async () => {
  for (const on of [true, false]) {
    write(settingsFile(), { notifications: { on, weekends_off: true, snoozed_until: 'forever' }, codexShare: 'auto' });
    assert.equal(await push.migrateSettings(home), true);
    assert.deepEqual(read(settingsFile()), { notifications: { on }, codexShare: 'auto' });
    assert.equal(await push.migrateSettings(home), false);
  }
});

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
test("withdrawing a gone push drops its queued copy on that board, and closes one already sent on every device, never while notifications are off", async () => {
  const mac = addDevice('mac');
  write(pushFile('subs.json'), [device.subscription, mac.subscription]);
  down = true;
  await deliver({ title: 'A1: Tap Start',url: '/orch/#selectedCard=w%2FA1', tag: 'item-w/A1' }, { kind: 'bell', at: NOON });
  await deliver({ title: 'Other board', url: '/learn/', tag: 'item-w/A2' }, { kind: 'bell', at: NOON });
  down = false;
  const queued = await push.withdraw(['item-w/A1', 'item-w/A2'], 'orch', { home, fetch });
  assert.deepEqual(queued, { dropped: ['item-w/A1'], closed: ['item-w/A2'] }, 'the queued one drops; the one not queued went out, so it is closed');
  assert.deepEqual(read(pushFile('queue.json')).items.map((i) => i.title), ['Other board']);
  for (const d of [device, mac]) assert.deepEqual(d.received.map(({ close, title }) => ({ close, title })), [{ close: 'item-w/A2', title: undefined }]);

  await push.setNotifications(false, home);
  const off = await push.withdraw(['item-w/A3'], 'orch', { home, fetch });
  assert.deepEqual(off, { dropped: [], closed: [] });
  assert.equal(device.received.length, 1);
});

// docs/adr/2026-11-15-2230-a-push-closes-the-older-notifications-under-its-tag.md (the declarative push spike)
test("an Apple subscription gets a declarative push that iOS shows by itself, with the board's tag, its absolute URL and the badge; other devices keep the worker's payload", async () => {
  const iphone = fakeDevice('https://web.push.apple.com/QGx1');
  devices.push(iphone);
  write(pushFile('subs.json'), [{ ...iphone.subscription, origin: 'https://mac.tail.ts.net/', agent: IPHONE }, { ...device.subscription, agent: CHROME_MAC }]);
  device.needs = orchWaits(2, '');
  await deliver({ title: 'Orch (2)', body: '2 builds wait on you', url: '/orch/questions.html', tag: 'board-orch' }, { kind: 'bell', at: NOON });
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
  assert.deepEqual(await push.withdraw(['board-orch'], 'orch', { home, fetch }), { dropped: [], closed: ['board-orch'] });
  assert.deepEqual(iphone.received, []);
  assert.deepEqual(device.received.map((m) => m.close), ['board-orch']);
});

test("the push log records each push sent to each device, and the worker's report joins its push by id", async () => {
  const iphone = fakeDevice('https://web.push.apple.com/QGx1');
  devices.push(iphone);
  write(pushFile('subs.json'), [{ ...iphone.subscription, origin: 'https://mac.tail.ts.net/' }, device.subscription]);
  await deliver({ title: 'Orch (1)', url: '/orch/', tag: 'board-orch' }, { kind: 'bell', at: NOON });
  await push.withdraw(['board-orch'], 'orch', { home, fetch });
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
