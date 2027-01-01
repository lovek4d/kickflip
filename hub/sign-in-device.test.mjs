// The hub page's Sign in a device dialog (board/public/view-hub.js) and Hub settings › Devices (view-hub-settings.js)
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom, pageContext } from '../board/mini-dom.mjs';
import { DEFAULTS } from './schedule.mjs';
import { settingsView } from './views.mjs';

const load = (context, files) => { for (const file of files) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context); };
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
// A page whose B.on and each element's own events share one listener list, so a dialog's close() reaches its handler.
function page() {
  const document = {};
  const listeners = [];
  const { Element } = miniDom(class {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
    dispatchEvent(ev) { for (const l of listeners.filter((l) => l.target === this && l.type === ev.type)) l.fn(ev); }
  }, document);
  const store = new Map();
  const B = (root) => ({ root, site: { root: '/_hub' }, store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    $: (s) => root.querySelector(s), alive: () => true, tick() {}, atUnmount() {}, own() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) });
  const click = (target) => listeners.filter((l) => l.type === 'click' && l.target?.contains?.(target)).forEach((l) => l.fn({ target }));
  return { document, listeners, Element, B, click };
}
// The sheets' header is the board's own (ui-sheet.js sheetHead).
const SHEET = vm.createContext({ BoardUI: {} });
vm.runInContext(fs.readFileSync(new URL('../board/public/ui-sheet.js', import.meta.url), 'utf8'), SHEET);
const BOARD_UI = { sheetHead: SHEET.BoardUI.sheetHead, BUSY: ' disabled aria-busy="true"', onBackdrop: (ev, backdrop) => ev.target === backdrop, outsideBox: () => true,
  swipeToDismiss: () => () => {}, openSheet: (sheet) => sheet.showModal(), newStrip: () => '', foldKind: () => () => {}, device: { onChange: () => () => {} } };

test('Show PIN opens Sign in a device on the PIN and the address, drains to orange, renews at 0 after voiding the old PIN, and voids the live one on close or pagehide', async () => {
  const { listeners, Element, B, click } = page();
  const root = new Element('div');
  let now = 1_000_000;
  let tick = null;
  const calls = [];
  const pins = ['48291735', '90164428', '11112222'];
  let held = null;
  const context = pageContext({
    navigator: {}, localStorage: { getItem: () => null },
    Date: class extends Date { static now() { return now; } },
    setInterval: (fn) => { tick = fn; return 7; }, clearInterval: (id) => { if (id === 7) tick = null; },
    BoardView: { page: (el, site, run) => run(B(el)) },
    HubSettings: { markup: () => '<button type="button" class="btn" data-pin-open>Show PIN</button>', create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI, header: ({ navAfter }) => `<header class="top"><nav class="nav">${navAfter}</nav></header>` },
    HubKit: { holdUntilLive() {}, forms() {}, answers: () => ({}), live: () => () => {} },
    fetch: async (url, opts = {}) => {
      calls.push([opts.method || 'GET', url, Boolean(opts.keepalive)]);
      if (url === '/_hub/pins' && opts.method === 'POST') {
        await held;
        return { ok: true, json: async () => ({ pin: pins.shift(), until: now + 60_000, address: 'https://hub.tail1234.ts.net' }) };
      }
      return { ok: true, json: async () => ({ voided: true }) };
    },
  });
  load(context, ['ui-hub.js', 'runs-sheet.js', 'view-hub.js']);
  root.innerHTML = context.AppViews.hub.markup();
  context.AppViews.hub.create(root, '/_hub', {});
  const dialog = root.querySelector('#pinModal');
  assert.equal(root.querySelector('header [data-pin-open]'), null, 'the header holds no Sign in a device; Devices’ Show PIN opens it');
  const open = root.querySelector('[data-pin-open]');
  assert.ok(dialog.classList.contains('hub-modal') && dialog.classList.contains('settings-modal'), 'opens as the hub’s other modals do');

  click(open);
  await settle();
  assert.equal(dialog.open, true);
  assert.equal(root.querySelector('#pinTitle').textContent, 'Sign in a device');
  assert.deepEqual(root.querySelectorAll('.pin-say').map((p) => p.textContent), ['On the new device, open', 'then type this PIN']);
  assert.equal(root.querySelector('.pin-addr').textContent, 'https://hub.tail1234.ts.net');
  assert.equal(root.querySelector('.pin-digits').textContent, '4829 1735');
  assert.deepEqual(root.querySelectorAll('.pin-count span').map((s) => s.textContent), ['PIN expires in 60 s', 'new PIN follows']);
  assert.equal(root.querySelector('.pin-drain').classList.contains('low'), false);
  assert.match(root.querySelector('.pin-drain i').getAttribute('style'), /width:100%/);
  assert.equal(root.querySelector('.pin-content .note').textContent, 'Closing this dialog voids the PIN.');

  now += 30_000;
  tick();
  assert.equal(root.querySelector('.pin-count span').textContent, 'PIN expires in 30 s');
  assert.match(root.querySelector('.pin-drain i').getAttribute('style'), /width:50%/);
  now += 20_000;
  tick();
  assert.equal(root.querySelector('.pin-count span').textContent, 'PIN expires in 10 s');
  assert.equal(root.querySelector('.pin-drain').classList.contains('low'), true, 'orange from 10 s left');

  calls.length = 0;
  now += 10_000;
  tick();
  await settle();
  assert.deepEqual(calls, [['DELETE', '/_hub/pins/48291735', false], ['POST', '/_hub/pins', false]], 'the old PIN is voided before a new one is asked for');
  assert.equal(root.querySelector('.pin-digits').textContent, '9016 4428');
  assert.equal(root.querySelector('.pin-digits').classList.contains('fresh'), true);
  assert.equal(root.querySelector('.pin-count span').textContent, 'PIN expires in 60 s');
  assert.equal(root.querySelector('.pin-drain').classList.contains('low'), false);
  assert.equal(root.querySelector('.pin-content .note').textContent, 'Fresh PIN: the one before it no longer works.');

  calls.length = 0;
  listeners.find((l) => l.type === 'pagehide').fn({});
  assert.deepEqual(calls, [['DELETE', '/_hub/pins/90164428', true]], 'the page going away voids the live PIN with keepalive');

  calls.length = 0;
  click(root.querySelector('[data-pin-dismiss]'));
  await settle();
  assert.equal(dialog.open, false);
  assert.deepEqual(calls, [['DELETE', '/_hub/pins/90164428', false]]);
  assert.equal(tick, null, 'the countdown stops');

  // A PIN still on its way when the dialog closes is voided as it lands.
  let release;
  held = new Promise((r) => { release = r; });
  click(open);
  dialog.close();
  calls.length = 0;
  release();
  await settle();
  assert.deepEqual(calls, [['DELETE', '/_hub/pins/11112222', false]]);
  assert.equal(root.querySelector('.pin-digits'), null);
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test('over a saved copy the hub page holds only what the host does at once, saying why, until its live answer; a PIN voided is sent until the hub has it, and a sign-in cancel that fails says so', async () => {
  const { listeners, Element, B, click } = page();
  const root = new Element('div');
  let why, linked;
  const context = pageContext({
    navigator: {}, localStorage: { getItem: () => null }, setInterval: () => 7, clearInterval() {},
    BoardView: { page: (el, site, run) => run(B(el)) },
    HubSettings: { markup: () => '<button type="button" class="btn" data-pin-open>Show PIN</button>', create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI, header: () => '<header class="top"></header>' },
    HubKit: { holdUntilLive: (_, fn) => { why = fn; }, forms() {}, answers: () => ({}), live: (_, opts) => { linked = opts.linked; return () => {}; } },
    fetch: async (url) => {
      if (url === '/_hub/claude-login/cancel') throw new TypeError('Failed to fetch');
      return { ok: true, json: async () => ({ pin: '48291735', until: 1_060_000, address: 'https://hub.test' }) };
    },
  });
  const sent = [];
  const { send } = context.BoardUI.changes;
  context.BoardUI.changes.send = (change) => { sent.push(change); return send(change); };
  load(context, ['ui-hub.js', 'runs-sheet.js', 'view-hub.js']);
  root.innerHTML = context.AppViews.hub.markup();
  context.AppViews.hub.create(root, '/_hub', {});
  const box = new Element('div');
  box.innerHTML = '<button data-closed-delete="x"></button><button data-restart-hub></button><button data-login="reauth"></button><button data-login="cancel"></button><button data-pin-open></button>'
    + '<form action="/_hub/settings/theme"><button class="other"></button></form>';
  const held = () => ['[data-closed-delete]', '[data-restart-hub]', '[data-login="reauth"]', '[data-login="cancel"]', '[data-pin-open]', '.other'].map((sel) => why(box.querySelector(sel)) || null);
  const words = (what) => `${what} needs the host’s live answer first. Try again once it’s in reach.`;
  assert.deepEqual(held(), [words('Reopening or deleting a board'), words('Restarting the hub'), words('Claude’s sign-in'), null, words('A PIN'), null]);
  linked(false);
  assert.equal(held().filter(Boolean).length, 4, 'a failed read is no live answer');
  linked(true);
  assert.deepEqual(held().filter(Boolean), []);

  click(root.querySelector('[data-pin-open]'));
  await settle();
  click(root.querySelector('[data-pin-dismiss]'));
  await settle();
  assert.deepEqual(sent.map(({ method, url, name, tap }) => [method, url, name, tap]), [['DELETE', '/_hub/pins/48291735', 'sign-in PIN until 1060000', true]], 'its name leaves out the PIN, and a reload drops it');

  const loginBox = root.querySelector('.claude-login');
  for (const l of listeners.filter((l) => l.target === loginBox && l.type === 'click')) l.fn({ target: box.querySelector('[data-login="cancel"]') });
  await settle();
  assert.deepEqual([...context.BoardUI.changes.toasts], ['The sign-in wasn’t cancelled on the host. Is it awake?']);
});

const NOW = new Date(2026, 10, 18, 10);
const before = (ms) => new Date(NOW.getTime() - ms).toISOString();
const AGES = { [before(2 * 86_400_000)]: '2d ago', [before(5 * 3_600_000)]: '5h ago', [before(3_600_000)]: '1h ago', [before(7_200_000)]: '2h ago', [NOW.toISOString()]: 'just now' };
// Hub settings opened on Devices, GET /_hub/devices answering state's devices and blocked, and a DELETE answering
// state.status, dropping the row it names while that's 200.
async function devicesSheet(state) {
  const { Element, B, click, listeners } = page();
  const root = new Element('div');
  const calls = [];
  let live;
  const context = pageContext({
    window: {}, document: { documentElement: { dataset: { shape: '1' } } }, history: { replaceState() {}, state: null },
    BoardDialogs: {},AppRouter: { urlOf: () => '/_hub/', viewOf: () => ({}) },
    BoardUI: { ...BOARD_UI, ago: (iso) => AGES[iso], onceOnline: (what) => `${what} will show once you’re back online.`,
      // As ui-snapshot.js answers: the live answer, or out of reach the one saved, and with none it rejects.
      pageCopy: { answer: async (url) => { if (!state.down) return (await context.fetch(url)).json(); if (!state.saved) throw new Error('down'); return state.saved; } } },
    BoardView: { page: (el, site, run) => { const b = B(el); run(b); return b; } },
    HubKit: { durationPicker: () => '', durationPickers: () => ({ painted() {} }), forms() {}, answers: (b, opts) => ({ ...opts, saving: () => false }),
      device: () => ({ state: () => state.here ?? null, turnOn: state.turnOn, test: async () => state.tests, ready: Promise.resolve(), busy: () => false }), live: (b, opts) => { live = { paint: opts.answers.paint, linked: opts.linked }; return () => {}; } },
    fetch: async (url, opts = {}) => {
      calls.push([opts.method || 'GET', url]);
      if (url === '/_hub/devices') return { ok: true, json: async () => ({ devices: state.devices, blocked: state.blocked }) };
      if (opts.method === 'DELETE') {
        if (state.status === 200) {
          state.devices = state.devices.filter((d) => `/_hub/devices/${d.id}` !== url);
          state.blocked = state.blocked.filter((b) => `/_hub/blocked/${encodeURIComponent(b.key)}` !== url);
        }
        return { ok: state.status === 200, status: state.status, json: async () => (state.status === 200 ? {} : { error: 'Not from this device.' }) };
      }
      const [, id] = /^\/_hub\/devices\/(.+)\/notifications$/.exec(url) ?? [];
      if (id && state.status === 200) state.devices.find((d) => d.id === id).push = JSON.parse(opts.body);
      return { ok: Boolean(id) && state.status === 200, status: state.status, json: async () => (state.status === 200 ? {} : { error: 'Turn on from that device.' }) };
    },
  });
  load(context, ['ui-hub.js', 'hub-reviewers.js', 'view-hub-settings.js']);
  root.innerHTML = context.HubSettings.markup();
  context.HubSettings.create(root, '/_hub', { view: { hash: '#devices' } });
  const paint = (on = true) => live.paint({ ...settingsView({ now: NOW, st: { settings: { ...DEFAULTS, notifications: { on } }, count: 0, nextFlushAt: null } }), reviewers: [] });
  paint();
  live.linked(true);
  await settle();
  const flip = (target, on) => { target.checked = on; for (const l of listeners.filter((l) => l.target === root && l.type === 'change')) l.fn({ target }); };
  // Each device's Notifications as its row reads: [name, its line, on, can be changed].
  const leaves = () => root.querySelectorAll('.device-list > .dev').map((d) => {
    const toggle = d.querySelector('[data-device-push]');
    return [d.querySelector('.title').textContent, d.querySelector('.dev-leaf .sub').textContent, toggle.hasAttribute('checked'), !toggle.hasAttribute('disabled')];
  });
  return { root, calls, click, paint, flip, leaves };
}
const DEVICES = () => [
  { id: 'd-mac', name: 'macbook-air', browser: 'Mac · Chrome', signedIn: true, at: before(2 * 86_400_000), seen: NOW.toISOString(), me: true, push: { on: true } },
  { id: 'd-pixel', name: 'pixel-8', browser: '', signedIn: true, at: before(5 * 3_600_000), seen: before(3_600_000), me: false, push: { on: true } },
  { id: 'd-ipad', name: 'ipad-air', browser: 'iPad · Safari', signedIn: true, at: before(5 * 3_600_000), seen: before(3_600_000), me: false, push: null },
  { id: 'loose', name: 'Mac · Safari', browser: '', signedIn: false, at: null, seen: before(7_200_000), me: false, push: { on: false } },
];

// [Notifications belong to a device](../docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md)
test('Devices holds the hub’s notifications switch and Reminders, then hangs each device’s Notifications under it, whatever state they are in', async () => {
  const state = { status: 200, blocked: [], devices: DEVICES(), here: { kind: 'ready', why: '' }, tests: true };
  const { root, calls, click, paint, flip, leaves } = await devicesSheet(state);
  const content = root.querySelector('.setting-content');
  assert.deepEqual(content.querySelector('.group').querySelectorAll('.title').map((t) => t.textContent), ['Push notifications', 'Reminders']);
  assert.deepEqual(leaves(), [['macbook-airThis device', 'On', true, true], ['pixel-8', 'On', true, true],
    ['ipad-air', 'Off · Turn on from that device.', false, false], ['Mac · Safari', 'Off', false, true]]);
  assert.deepEqual(content.querySelectorAll('.dev-head .sub').map((s) => s.textContent), ['Mac · Chrome · signed in 2d ago · seen just now', 'signed in 5h ago · seen 1h ago',
    'iPad · Safari · signed in 5h ago · seen 1h ago', 'Not signed in with a PIN · seen 2h ago']);
  const summary = () => root.querySelector('[data-summary="devices"]').textContent;
  assert.equal(summary(), '3 signed in · notifications on 2');

  calls.length = 0;
  flip(root.querySelector('[data-device-push="d-pixel"]'), false);
  await settle();
  assert.deepEqual(calls, [['POST', '/_hub/devices/d-pixel/notifications'], ['GET', '/_hub/devices']]);
  assert.deepEqual(leaves()[1], ['pixel-8', 'Off', false, true]);
  flip(root.querySelector('[data-device-push="loose"]'), true);
  await settle();
  assert.deepEqual(leaves()[3], ['Mac · Safari', 'On', true, true], 'one the hub holds is turned on from any device');
  state.status = 409;
  flip(root.querySelector('[data-device-push="loose"]'), false);
  await settle();
  assert.equal(root.querySelector('.hs-flash').textContent, 'Could not turn off notifications on Mac · Safari: Turn on from that device.');
  assert.equal(leaves()[3][2], true);

  assert.equal(content.querySelectorAll('[data-device-test]').length, 1);
  click(root.querySelector('[data-device-test]'));
  await settle();
  assert.equal(root.querySelector('[data-device-test]').textContent, 'Sent');

  paint(false);
  assert.equal(leaves()[0][1], 'On, but off for every device');
  assert.equal(summary(), '3 signed in · pushes off');
  paint();
  for (const { here, line, says } of [
    { here: { kind: 'blocked', why: 'Allow them in Settings → Notifications → Claude.' }, line: 'Blocked · Allow them in Settings → Notifications → Claude.', says: '3 signed in · notifications on 1 · blocked on this device' },
    { here: { kind: 'install', why: '' }, line: 'Add to Home Screen · Tap Share, then Add to Home Screen, and open Claude from there to turn on notifications.', says: '3 signed in · notifications on 1' },
    { here: { kind: 'unsupported', why: '' }, line: 'Off · This browser can’t take notifications.', says: '3 signed in · notifications on 1' },
  ]) {
    state.here = here;
    paint();
    assert.deepEqual([leaves()[0], summary()], [['macbook-airThis device', line, false, false], says]);
  }
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
test('offline, Devices lists the devices this one last read, and with none read says they come once online', async () => {
  const saved = { devices: DEVICES(), blocked: [] };
  const copy = await devicesSheet({ down: true, saved, devices: [], blocked: [] });
  assert.equal(copy.root.querySelectorAll('.device-list > .dev').length, saved.devices.length);
  const none = await devicesSheet({ down: true, devices: [], blocked: [] });
  assert.match(none.root.querySelector('.setting-content').textContent, /The devices will show once you’re back online\./);
});

test('turning this device on asks its own browser, waits, and says why when it could not', async () => {
  let end;
  const state = { status: 200, blocked: [], devices: DEVICES().map((d) => ({ ...d, push: null })), here: { kind: 'ready', why: '' }, turnOn: () => new Promise((r) => { end = r; }) };
  const { root, calls, flip, leaves } = await devicesSheet(state);
  assert.equal(root.querySelector('[data-summary="devices"]').textContent, '3 signed in · no notifications');
  calls.length = 0;
  flip(root.querySelector('[data-device-push="d-mac"]'), true);
  assert.deepEqual(leaves()[0].slice(2), [true, false], 'the toggle shows the choice and waits');
  assert.ok(root.querySelector('.dev-leaf .try-spin'));
  state.here = { kind: 'failed', why: 'The push service did not answer.' };
  end();
  await settle();
  assert.deepEqual(leaves()[0], ['macbook-airThis device', 'Could not turn on notifications · The push service did not answer.', false, true]);
  flip(root.querySelector('[data-device-push="d-mac"]'), true);
  state.here = { kind: 'ready', why: '' };
  state.devices[0].push = { on: true };
  end();
  await settle();
  assert.deepEqual(leaves()[0], ['macbook-airThis device', 'On', true, true]);
  assert.ok(calls.every(([method]) => method === 'GET'), 'the hub hears it from the browser’s own subscription');
});

test('Hub settings › Devices lists each device with its ages and this device tagged, and Remove asks under its row before it signs the device out', async () => {
  const state = { status: 200, blocked: [], devices: DEVICES().slice(0, 2) };
  const { root, calls, click } = await devicesSheet(state);

  assert.equal(root.querySelector('#devices .title').textContent, 'Devices');
  assert.equal(root.querySelector('[data-summary="devices"]').textContent, '2 signed in · notifications on 2');
  assert.equal(root.querySelector('#hubSettingsModal').open, true);
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Devices');
  const rows = () => root.querySelectorAll('.setting-content .device-list > .dev');
  assert.deepEqual(rows().map((r) => r.querySelector('.title').textContent), ['macbook-airThis device', 'pixel-8']);
  assert.deepEqual(rows().map((r) => r.querySelector('.sub').textContent), ['Mac · Chrome · signed in 2d ago · seen just now', 'signed in 5h ago · seen 1h ago']);
  assert.equal(root.querySelector('[data-device-remove="d-mac"]'), null, 'this device can’t remove itself');
  assert.equal(root.querySelector('[data-device-remove="d-pixel"]').disabled, false);

  click(root.querySelector('[data-device-remove="d-pixel"]'));
  const ask = root.querySelector('.device-confirm');
  assert.equal(ask.querySelector('span').textContent, 'Remove pixel-8? It signs out on its next request, and its notifications go with it.');
  assert.deepEqual(ask.querySelectorAll('button').map((b) => b.textContent), ['Cancel', 'Remove']);
  assert.equal(calls.some(([method]) => method === 'DELETE'), false, 'nothing is removed before the confirm');
  click(ask.querySelector('[data-device-cancel]'));
  assert.equal(root.querySelector('.device-confirm'), null);

  // A refusal says so and keeps the row.
  state.status = 403;
  click(root.querySelector('[data-device-remove="d-pixel"]'));
  click(root.querySelector('[data-device-confirm="d-pixel"]'));
  await settle();
  assert.equal(root.querySelector('.hs-flash').textContent, 'Could not remove pixel-8: Not from this device.');
  assert.equal(rows().length, 2);

  state.status = 200;
  calls.length = 0;
  click(root.querySelector('[data-device-remove="d-pixel"]'));
  click(root.querySelector('[data-device-confirm="d-pixel"]'));
  assert.equal(root.querySelector('[data-device-remove="d-pixel"]').textContent, 'Removing…');
  await settle();
  assert.deepEqual(calls, [['DELETE', '/_hub/devices/d-pixel'], ['GET', '/_hub/devices']]);
  assert.deepEqual(rows().map((r) => r.querySelector('.title').textContent), ['macbook-airThis device']);
  assert.equal(root.querySelector('[data-summary="devices"]').textContent, '1 signed in · notifications on 1');
  assert.equal(root.querySelector('.hs-flash').textContent, '');
});

test('Devices lists the blocked devices under the signed-in ones with Unblock, then a Sign in a device row whose Show PIN opens the PIN', async () => {
  const state = { status: 200,
    devices: DEVICES().slice(0, 1),
    blocked: [{ key: 'node:iphone-guest', name: 'iphone-guest', ip: '100.64.0.9', at: before(7_200_000) }, { key: 'ip:100.88.14.9', name: '', ip: '100.88.14.9', at: before(5 * 3_600_000) }] };
  const { root, calls, click } = await devicesSheet(state);
  assert.equal(root.querySelector('[data-summary="devices"]').textContent, '1 signed in · notifications on 1 · 2 blocked');
  const content = root.querySelector('.setting-content');
  assert.deepEqual(content.querySelectorAll('h2.label').map((h) => h.textContent), ['Devices', 'Blocked devices', 'Sign in a device']);
  const blockedRows = () => content.querySelectorAll('.blocked-list > .row');
  assert.deepEqual(blockedRows().map((r) => [r.querySelector('.title').textContent, r.querySelector('.sub').textContent]),
    [['iphone-guest', '100.64.0.9 · last tried 2h ago'], ['100.88.14.9', 'last tried 5h ago']], 'a client with no name reads its address');
  assert.deepEqual(blockedRows().map((r) => r.querySelector('button').textContent), ['Unblock', 'Unblock']);
  const pinRow = content.querySelector('.pin-row > .row');
  assert.deepEqual([pinRow.querySelector('.title').textContent, pinRow.querySelector('.sub').textContent], ['Sign in a device', 'Show a PIN to type on the new device']);
  assert.equal(pinRow.querySelector('[data-pin-open]').textContent, 'Show PIN', 'view-hub.js opens its PIN dialog from it, over this modal');

  // A refusal says so and keeps the row.
  state.status = 403;
  click(root.querySelector('[data-device-unblock="node:iphone-guest"]'));
  assert.equal(root.querySelector('[data-device-unblock="node:iphone-guest"]').textContent, 'Unblocking…');
  await settle();
  assert.equal(root.querySelector('.hs-flash').textContent, 'Could not unblock iphone-guest: Not from this device.');
  assert.equal(blockedRows().length, 2);

  state.status = 200;
  calls.length = 0;
  click(root.querySelector('[data-device-unblock="node:iphone-guest"]'));
  await settle();
  assert.deepEqual(calls, [['DELETE', '/_hub/blocked/node%3Aiphone-guest'], ['GET', '/_hub/devices']]);
  assert.equal(blockedRows().length, 1);
  assert.equal(root.querySelector('.hs-flash').textContent, '');

  click(root.querySelector('[data-device-unblock="ip:100.88.14.9"]'));
  await settle();
  assert.equal(content.querySelector('.blocked-list'), null);
  assert.equal(content.querySelector('.blocked-none').textContent, 'No blocked devices. A device that gets its PIN wrong three times lands here.');
  assert.equal(root.querySelector('[data-summary="devices"]').textContent, '1 signed in · notifications on 1');
});
