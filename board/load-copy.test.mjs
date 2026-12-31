// docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md
// BoardUI.loadCopy (board/public/load-copy.js) over a stubbed pageCopy and hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('./public/load-copy.js', import.meta.url), 'utf8');
const START = Date.parse('2026-12-30T10:00:00.000Z');
const at = (minute) => new Date(START + minute * 60_000).toISOString();
const sample = (minute) => ({ at: at(minute), load: minute, used: minute });
const minutes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => sample(from + i));
// The hub stamps each reading as it takes it, its number rising with the clock until that is set back.
const reading = (minute, samples, stamp = START + minute * 60_000) => ({ stamp, at: at(minute), load: minute, cores: 10, busy: null, memory: { used: minute, total: 16, pressure: 'normal', stall: null, reason: null }, samples });
const beat = (minute) => ({ ...reading(minute, [sample(minute)]), after: at(minute - 1) });
const plain = (v) => JSON.parse(JSON.stringify(v));

// pages: what the device saved; hub(since) → the samples it answers with, or throws while out of reach.
function device({ pages = new Map(), hub, shape = '1' }) {
  const asked = [];
  const win = vm.createContext({
    document: { documentElement: { dataset: { shape } } }, encodeURIComponent,
    BoardUI: { pageCopy: { read: async (url) => pages.get(url) ?? null, saveAnswer: async (url, saved, data) => { pages.set(url, { body: { shape: saved, data: plain(data) } }); } } },
    fetch: async (url) => {
      const { pathname, searchParams } = new URL(url, 'https://mac.ts.net');
      assert.equal(pathname, '/_hub/load.json');
      const since = searchParams.get('since') ?? '';
      asked.push(since);
      const answer = hub(since);
      return { ok: true, json: async () => answer };
    },
  });
  vm.runInContext(SOURCE, win);
  const copy = win.BoardUI.loadCopy;
  return { copy, asked, pages, held: () => plain(copy.now().samples).map((s) => s.load) };
}
const answering = (last) => (since) => reading(last, minutes(0, last).filter((s) => s.at > since));

test('the first sync brings every sample and saves the reading, and each beat adds its own without another ask', async () => {
  const { copy, asked, pages, held } = device({ hub: answering(3) });
  assert.equal(copy.now(), null);
  await copy.sync();
  await copy.beat(beat(4));
  await copy.beat(beat(5));
  assert.deepEqual(asked, ['']);
  assert.deepEqual(held(), [0, 1, 2, 3, 4, 5]);
  assert.equal(copy.now().load, 5);
  assert.deepEqual(pages.get('/_hub/load.json').body, { shape: '1', data: plain(copy.now()) });
  await copy.beat(beat(5));
  assert.deepEqual([held(), asked], [[0, 1, 2, 3, 4, 5], ['']], 'a beat heard twice adds nothing');
});

test('a device opens on its saved reading with the host out of reach, and one of another shape is no copy', async () => {
  const { pages, copy } = device({ hub: answering(3) });
  await copy.sync();
  const away = device({ pages, hub: () => { throw new Error('offline'); } });
  await away.copy.sync();
  assert.deepEqual([away.held(), away.copy.now().at], [[0, 1, 2, 3], at(3)]);
  const updated = device({ pages, shape: '2', hub: () => { throw new Error('offline'); } });
  await updated.copy.read();
  assert.equal(updated.copy.now(), null);
});

test('a beat after missed minutes asks for the samples since the newest kept', async () => {
  const { copy, asked, held } = device({ hub: (since) => answering(since ? 8 : 3)(since) });
  await copy.sync();
  await copy.beat(beat(8));
  assert.deepEqual(asked, ['', at(3)]);
  assert.deepEqual(held(), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('samples past 24 hours before the newest are dropped', async () => {
  const day = 24 * 60;
  const { copy, held } = device({ hub: answering(day - 1) });
  await copy.sync();
  assert.equal(held().length, day);
  await copy.beat(beat(day));
  assert.deepEqual([held().length, held()[0], held().at(-1)], [day, 1, day]);
});

test("after the host's clock is set back, its new readings are taken and the samples dated after them go", async () => {
  const { copy, held, asked } = device({ hub: answering(10) });
  await copy.sync();
  // The clock went back five minutes: each reading is dated earlier than the last one here and stamped above it.
  const set = (minute, above) => ({ ...reading(minute, [sample(minute)], START + 10 * 60_000 + above), after: at(minute - 1) });
  await copy.beat(set(5.5, 1));
  assert.deepEqual([copy.now().load, copy.now().at, held()], [5.5, at(5.5), [0, 1, 2, 3, 4, 5, 5.5]]);
  await copy.beat(set(6.5, 2));
  assert.deepEqual([copy.now().load, held()], [6.5, [0, 1, 2, 3, 4, 5, 5.5, 6.5]]);
  // An answer read before the clock was set back, landing late, brings none of them back.
  copy.take(reading(10, minutes(0, 10)));
  assert.deepEqual([copy.now().load, held()], [6.5, [0, 1, 2, 3, 4, 5, 5.5, 6.5]]);
  assert.deepEqual(asked, ['']);
});

test("the sheet's answer is kept without its processes, and an older one leaves the newer reading", async () => {
  const { copy, pages } = device({ hub: answering(3) });
  copy.take({ ...reading(3, minutes(0, 3)), groups: [{ key: 'other', rows: [{ command: 'curl --token secret' }] }] });
  copy.take({ ...reading(2, minutes(0, 2)), groups: [] });
  assert.equal(copy.now().load, 3);
  await copy.read();
  const saved = JSON.stringify([...pages.values()]);
  assert.doesNotMatch(saved, /groups|secret/);
});
