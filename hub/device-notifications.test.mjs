// [Notifications belong to a device](../docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deviceNames, dropSubscriptions, forgetSubscription, listedDevices, moveSubscriptions, notifiedSubscriptions, saveSubscription, turnNotifications } from './device-notifications.mjs';
import { makePin, noteSeen, redeemPin, removeDevice, SIGN_IN_COOKIE, signInFile, signOutEverywhere } from '../shared/owner-sign-in.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const subscription = (name) => ({ endpoint: `https://push.example/${name}`, keys: { p256dh: 'p', auth: 'a' } });
const old = (name, agent = CHROME_MAC) => ({ ...subscription(name), origin: 'https://hub.example/', agent, added: '2026-12-01T10:00:00.000Z' });

let home;
const oldFile = () => path.join(home, '.claude', 'kickflip', 'push', 'subs.json');
const writeOld = (...subs) => { fs.mkdirSync(path.dirname(oldFile()), { recursive: true }); fs.writeFileSync(oldFile(), JSON.stringify(subs)); };
const reached = () => notifiedSubscriptions(home).map((s) => s.endpoint.split('/').at(-1)).sort();
const post = (name, opts = {}) => saveSubscription(subscription(name), { origin: 'https://hub.example/', agent: CHROME_MAC, home, ...opts });
const cookies = new Map();
// Signs a device in. → its id
async function signIn(name) {
  const { device } = await redeemPin((await makePin({ home })).pin, { key: `node:${name}`, name, ip: '100.64.0.1' }, { device: { name, ip: '100.64.0.1', agent: CHROME_MAC }, home });
  const { id } = listedDevices(home).find((d) => d.name === name);
  cookies.set(id, `${SIGN_IN_COOKIE}=${device}`);
  return id;
}
const rows = () => listedDevices(home).map((d) => [d.name, d.signedIn, d.push && d.push.on]);

beforeEach(() => { home = tempDir('device-notifications-'); });

test('the upgrade keeps every old subscription, a repeated one once, and each links to its device as that device next opens a page', async () => {
  const mac = await signIn('mac-mini');
  writeOld(old('mac'), old('phone', IPHONE), old('mac'), old('mac-stale'));
  assert.deepEqual(reached(), ['mac', 'mac-stale', 'phone'], 'pushes reach them all before anything has moved them');

  assert.equal(await moveSubscriptions(home), true);
  assert.equal(fs.existsSync(oldFile()), false);
  assert.equal(await moveSubscriptions(home), false);
  assert.deepEqual(reached(), ['mac', 'mac-stale', 'phone']);
  assert.deepEqual(rows(), [['mac-mini', true, null], ['Mac · Chrome', false, true], ['iPhone · Safari', false, true], ['Mac · Chrome', false, true]]);

  assert.deepEqual(await post('mac', { device: mac }), { on: true, changed: true });
  assert.deepEqual(rows(), [['mac-mini', true, true], ['iPhone · Safari', false, true], ['Mac · Chrome', false, true]]);
  assert.deepEqual(reached(), ['mac', 'mac-stale', 'phone'], 'linking loses nobody');
  assert.deepEqual(await post('mac', { device: mac }), { on: true, changed: false }, 'a repeat that says nothing new writes nothing');
});

test('any other change to the devices moves the old subscriptions too, and an old one already held is not doubled', async () => {
  writeOld(old('mac'), old('phone', IPHONE));
  await post('tablet', { on: true });
  assert.equal(fs.existsSync(oldFile()), false);
  assert.deepEqual(reached(), ['mac', 'phone', 'tablet']);
  // As after a crash between the write and the delete.
  writeOld(old('mac'));
  assert.deepEqual(reached(), ['mac', 'phone', 'tablet']);
});

test('a device turned off gets nothing and stays off through its page’s repeats, until it is turned on from anywhere', async () => {
  const mac = await signIn('mac-mini');
  await post('mac', { device: mac, on: true });
  assert.equal(await turnNotifications(mac, false, home), true);
  assert.deepEqual(reached(), []);
  assert.deepEqual(await post('mac', { device: mac }), { on: false, changed: false });
  assert.deepEqual(await post('renewed', { device: mac, was: subscription('mac').endpoint }), { on: false, changed: true }, 'a subscription the browser replaced keeps the choice');
  assert.deepEqual(reached(), []);
  assert.equal(await turnNotifications(mac, true, home), true);
  assert.deepEqual(reached(), ['renewed']);
  await turnNotifications(mac, false, home);
  assert.deepEqual(await post('renewed', { device: mac, on: true }), { on: true, changed: true }, 'Turn on on the device itself');
  assert.equal(await turnNotifications('nobody', true, home), false);
  const phone = await signIn('iphone-15');
  assert.equal(await turnNotifications(phone, true, home), false, 'a device that never subscribed can’t be turned on from another');
});

test('removing a device takes its notifications, and its page’s repeat does not bring them back', async () => {
  const mac = await signIn('mac-mini');
  await post('mac', { device: mac, on: true });
  await post('loose', { on: true });
  assert.equal(await removeDevice(mac, { home }), true);
  assert.deepEqual(reached(), ['loose']);
  const { id } = listedDevices(home)[0];
  assert.equal(await removeDevice(id, { home }), true);
  assert.deepEqual([reached(), listedDevices(home)], [[], []]);

  const again = await signIn('mac-mini');
  for (const name of ['mac', 'loose']) assert.deepEqual(await post(name, { device: again }), { on: false, changed: false });
  assert.deepEqual(rows(), [['mac-mini', true, null]]);
  await post('mac', { device: again, on: true });
  assert.deepEqual(reached(), ['mac']);
});

test('one device holds one subscription, and one subscription is held by one device', async () => {
  const mac = await signIn('mac-mini');
  await post('first', { device: mac, on: true });
  await post('second', { device: mac });
  assert.deepEqual(reached(), ['second'], 'the newest its page posted');
  const again = await signIn('mac-mini-again');
  await post('second', { device: again });
  assert.deepEqual(rows(), [['mac-mini-again', true, true], ['mac-mini', true, null]], 'a device signed in anew takes it over');
});

test('signing out everywhere ends each signed-in device’s notifications and leaves the ones never signed in', async () => {
  await post('mac', { device: await signIn('mac-mini'), on: true });
  await post('loose', { on: true });
  assert.equal(await signOutEverywhere(home), 1);
  assert.deepEqual(reached(), ['loose']);
});

test('a subscription that is gone leaves its device signed in, and drops a device that was only that', async () => {
  await post('mac', { device: await signIn('mac-mini'), on: true });
  await post('phone', { on: true, agent: IPHONE });
  await post('loose', { on: true });
  await forgetSubscription(subscription('loose').endpoint, home);
  await dropSubscriptions(['mac', 'phone', 'never'].map((name) => subscription(name).endpoint), home);
  assert.deepEqual(rows(), [['mac-mini', true, null]]);
});

test('the list gives each device its browser and when it was seen, and no endpoint, key or secret', async () => {
  const mac = await signIn('mac-mini');
  await post('mac', { device: mac, on: true });
  await post('phone', { on: true, agent: IPHONE });
  const listed = listedDevices(home);
  assert.deepEqual(listed.map((d) => [d.name, d.browser, d.signedIn, Object.keys(d.push)]), [['mac-mini', 'Mac · Chrome', true, ['on']], ['iPhone · Safari', '', false, ['on']]]);
  assert.ok(listed.every((d) => !Number.isNaN(Date.parse(d.seen))));
  assert.doesNotMatch(JSON.stringify(listed), /push\.example|p256dh|hash|pin/);
  // A device signed in before the hub kept its browser says it on a later visit.
  const kept = JSON.parse(fs.readFileSync(signInFile(home), 'utf8'));
  delete kept.devices[0].agent;
  fs.writeFileSync(signInFile(home), JSON.stringify(kept));
  const laterVisit = Date.parse(kept.devices[0].at) + 6 * 60_000;
  await noteSeen({ headers: { cookie: cookies.get(mac), 'user-agent': IPHONE } }, { home, now: () => laterVisit });
  assert.equal(listedDevices(home)[0].browser, 'iPhone · Safari');
  assert.deepEqual(deviceNames('Mozilla/5.0 (Windows NT 10.0) Chrome/141 Safari/537.36 Edg/141'), { kind: 'Windows', browser: 'Edge' });
  assert.deepEqual(deviceNames(''), { kind: '', browser: '' });
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test('old subscriptions that can’t be read stay where they are, and no change is saved over them', async () => {
  writeOld(old('mac'));
  const before = fs.readFileSync(oldFile(), 'utf8');
  await unreadable(oldFile(), async () => {
    await assert.rejects(post('phone', { on: true }), /subs\.json can't be read/);
    await assert.rejects(moveSubscriptions(home), /subs\.json can't be read/);
  });
  assert.equal(fs.readFileSync(oldFile(), 'utf8'), before);
  assert.deepEqual(reached(), ['mac']);
});

test('a subscription with no https endpoint or no keys is refused', async () => {
  for (const sub of [null, { endpoint: 'http://push.example/x', keys: { p256dh: 'p', auth: 'a' } }, { endpoint: 'https://push.example/x', keys: { p256dh: 'p' } }]) {
    await assert.rejects(saveSubscription(sub, { origin: 'https://hub.example/', on: true, home }), { status: 400 });
  }
});
