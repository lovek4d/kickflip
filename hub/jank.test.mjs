// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md):
// the hub's routes for them, what it keeps of an event and how it reads them back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { jankFile, keepJank, readJank } from './jank.mjs';
import { presenceRoutes } from './presence-routes.mjs';

beforeEach(() => { process.env.HOME = tempDir('jank-'); });

const jump = { kind: 'jump', size: 854, at: '2026-12-18T20:00:00.000Z', page: 'board', device: 'iPhone', build: 'b1' };
const noon = (day) => new Date(`${day}T12:00:00`);

test('an event is kept with its known fields alone, and one missing a required field is not', () => {
  const whole = { ...jump, sheet: 'readerSheet', moved: 'page', keyboard: true, sheetMoving: true, unfocused: true, sinceTouch: 120 };
  const freeze = { ...jump, kind: 'freeze', size: 400, cause: { file: 'slow.js', fn: 'renderThread', ms: 380 } };
  keepJank([whole, freeze,
    { ...jump, text: 'Pay Ann', url: '/shop/?item=T-1', sheet: 'Pay Ann #2', cause: { file: '/shop/', fn: 'x', ms: 1 } },
    { ...jump, kind: 'shift' }, { ...jump, size: 1.5 }, { ...jump, at: 'noon' }, { ...jump, page: '/shop/' }, { ...jump, device: 'Ann’s phone' }, null, 'jump']);
  assert.deepEqual(readJank('2026-01-01'), [whole, freeze, jump]);
  keepJank(undefined);
  keepJank({ 0: jump });
  assert.equal(readJank('2026-01-01').length, 3);
});

test('events keep a file per day, read from a day on, past a line cut short', () => {
  keepJank([jump], { now: noon('2026-12-01') });
  keepJank([{ ...jump, size: 200 }], { now: noon('2026-12-18') });
  fs.appendFileSync(path.join(path.dirname(jankFile()), 'jank-2026-12-18.jsonl'), '{"kind":"ju');
  assert.deepEqual(readJank('2026-12-01').map((e) => e.size), [854, 200]);
  assert.deepEqual(readJank('2026-12-02').map((e) => e.size), [200]);
});

test("a presence beat's events are kept, and those left as a page hides are, with no beat", async () => {
  const beats = [];
  let body;
  const handle = presenceRoutes({ beat: (route) => beats.push(route), readJSONBody: async () => body });
  const post = async (p, sent, method = 'POST') => {
    body = sent;
    const answers = [];
    const handled = await handle({ method }, { writeHead: (code) => answers.push(code), end() {} }, p);
    return [handled, ...answers];
  };
  assert.deepEqual(await post('/_hub/presence', { route: 'shop', jank: [jump] }), [true, 204]);
  assert.deepEqual(await post('/_hub/presence', { route: 7 }), [true, 204]);
  assert.deepEqual(await post('/_hub/jank', { jank: [{ ...jump, size: 300 }] }), [true, 204]);
  assert.deepEqual(await post('/_hub/jank', {}, 'GET'), [false]);
  assert.deepEqual(await post('/_hub/hold', {}), [false]);
  assert.deepEqual(beats, ['shop', undefined]);
  assert.deepEqual(readJank('2026-01-01').map((e) => e.size), [854, 300]);
});
