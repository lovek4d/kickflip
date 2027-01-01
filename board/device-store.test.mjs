// [What you change goes straight into the device's copy](../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
// The device's own records (public/device-store.js) over IndexedDB in memory, as its browser opens, ends and withholds
// it. Drafts over it are draft-sends.test.mjs's, and its handover to the boards' copies saved-records.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { memoryIndexedDB } from './memory-idb.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const quiet = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };

// A page over the database idb and the browser's storage kept. wait() is the time a browser may take to answer running out.
function page(idb, kept = new Map()) {
  const timers = new Set();
  const context = vm.createContext({ indexedDB: idb, URL, location: { href: 'https://mac.ts.net/shop/' },
    setTimeout: (fn) => { timers.add(fn); return fn; }, clearTimeout: (fn) => timers.delete(fn),
    localStorage: { get length() { return kept.size; }, key: (i) => [...kept.keys()][i] ?? null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }, BoardUI: {} });
  for (const file of ['draft-record.js', 'device-store.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const { device } = context.BoardUI;
  const texts = () => plain(device.list('outbox', 'shop')).map((m) => m.text);
  return { device, texts, add: (text) => device.saveList('outbox', 'shop', [...device.list('outbox', 'shop'), { sendId: text, ts: text, text }]), wait: () => { for (const fn of [...timers]) fn(); } };
}

test('a change made while the browser has yet to answer an open is kept all the same, and goes into the database once it does', async () => {
  const idb = memoryIndexedDB();
  const kept = new Map();
  let answer = () => {};
  const late = { open(...asked) {
    /** @type {any} */
    const req = {};
    answer = () => {
      const real = idb.open(...asked);
      real.onupgradeneeded = () => { req.result = real.result; req.onupgradeneeded(); };
      real.onsuccess = () => { req.result = real.result; req.onsuccess(); };
    };
    return req;
  } };
  const p = page(late, kept);
  p.add('a');
  assert.deepEqual([p.texts(), kept.size], [['a'], 0], 'drawn at once');
  p.wait();
  p.add('b');
  assert.deepEqual(page(undefined, kept).texts(), ['a', 'b'], "a page that ends now leaves both in the browser's storage");
  answer();
  await quiet();
  const back = page(idb, kept);
  await quiet();
  assert.deepEqual([p.texts(), back.texts(), kept.size], [['a', 'b'], ['a', 'b'], 0]);
});

test('a connection the browser ended is opened again, and a change made meanwhile is written', async () => {
  const idb = memoryIndexedDB();
  const p = page(idb);
  await quiet();
  idb.drop();
  p.add('a');
  await quiet();
  p.add('b');
  await quiet();
  const back = page(idb);
  await quiet();
  assert.deepEqual([back.texts(), idb.connections.size], [['a', 'b'], 2], 'one held by each page');
});

test('a change the device has no room for stays in its page, and the next one is written', async () => {
  let full = true;
  const idb = memoryIndexedDB({ full: () => full });
  const p = page(idb);
  await quiet();
  p.add('a');
  await quiet();
  assert.deepEqual(p.texts(), ['a']);
  full = false;
  p.add('b');
  await quiet();
  const back = page(idb);
  await quiet();
  assert.deepEqual(back.texts(), ['b']);
});

test("the update that adds the store keeps the boards' copies, and takes in the sends an older page left", async () => {
  const idb = memoryIndexedDB();
  idb.stores.set('records', new Map([['https://mac.ts.net/shop/', { version: 5 }]]));
  idb.stores.set('pages', new Map());
  const kept = new Map([['site:shop:outbox', JSON.stringify([{ sendId: 's1', text: 'Hello' }])], ['site:shop:lanes', '{}'], ['kickflip.change:c1', JSON.stringify({ sendId: 'c1', name: 'awake', ts: '1' })]]);
  const p = page(idb, kept);
  await quiet();
  assert.deepEqual([p.texts(), plain(p.device.all('set|')).map((m) => m.name), [...kept.keys()], idb.stores.get('records').size], [['Hello'], ['awake'], ['site:shop:lanes'], 1]);
});
