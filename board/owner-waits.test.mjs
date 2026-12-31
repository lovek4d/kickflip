// [Each task keeps when it waited on the owner](../docs/adr/2026-12-20-2045-each-task-keeps-when-it-waited-on-the-owner.md):
// the board server writes each wait on the task as its action comes and goes.
import { home } from '../shared/scratch-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { putWave } from '../shared/test-helpers.mjs';
import { stepWait } from './owner-waits.mjs';

const at = (minute) => `2026-12-20T10:${String(minute).padStart(2, '0')}:00.000Z`;
const waitsFor = (kind, ownerWait = null) => ({ action: { kind }, ownerWait });

test('a wait starts when its mark was set, ends when the task waits no more, and stays', () => {
  const item = /** @type {any} */ ({ id: 'A1', waits_on_owner: { on: 'implement', at: at(1) } });
  const implement = waitsFor('implement', 'implement');
  assert.equal(stepWait(item, implement, at(2)), true);
  assert.deepEqual(item.owner_waits, [{ on: 'implement', from: at(1) }]);
  assert.equal(stepWait(item, implement, at(3)), false, 'still the same wait');
  delete item.waits_on_owner;
  assert.equal(stepWait(item, undefined, at(4)), true);
  assert.equal(stepWait(item, undefined, at(5)), false);
  assert.deepEqual(item.owner_waits, [{ on: 'implement', from: at(1), to: at(4) }]);
});

test('a Merge waits from its verified branch, and one kind of wait ends as another begins', () => {
  const item = /** @type {any} */ ({ id: 'A1', merge_ready: { branch: 'a1', at: at(1) } });
  stepWait(item, waitsFor('merge'), at(2));
  // A Done the board works out from the task's state has no mark to say since when.
  stepWait(item, waitsFor('close'), at(6));
  assert.deepEqual(item.owner_waits, [{ on: 'merge', from: at(1), to: at(6) }, { on: 'close', from: at(6) }]);
});

let site, board;
let clock = at(10);
const file = () => path.join(site, 'data', 'items.json');
const stored = () => JSON.parse(fs.readFileSync(file(), 'utf8')).items;
const waitsOf = (id) => stored().find((i) => i.id === id).owner_waits;

before(async () => {
  site = path.join(home, 'site');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  const asked = { id: 'q1', topic: 'item:t/Q1', question: 'Which?', options: [{ id: 'A', label: 'This' }], asked_at: at(1) };
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), JSON.stringify({ topics: [], items: [asked] }));
  const todo = { lane: 'todo', phase: 'discussing' };
  fs.writeFileSync(file(), JSON.stringify({ items: [
    { id: 'I1', title: 'feat: implement', ...todo, waits_on_owner: { on: 'implement', at: at(2), ...todo } },
    { id: 'M1', title: 'feat: merge', lane: 'review', branch: 'm1', merge_ready: { branch: 'm1', at: at(3) } },
    { id: 'Q1', title: 'feat: question', ...todo },
  ] }));
  Object.assign(process.env, { KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', KICKFLIP_MERGE_CMD: JSON.stringify(['true']) });
  const { startServer } = await import('./server.mjs');
  board = await startServer(/** @type {any} */ ({ site, now: () => new Date(clock), signedIn: () => true, changeQuiet: 0, signalGap: 0 }));
  await board.settled();
});
after(() => board.close());

test("the board keeps a wait for Start and Merge until the owner's tap, and leaves a question's times to the question", async () => {
  assert.deepEqual([waitsOf('I1'), waitsOf('M1'), waitsOf('Q1')], [[{ on: 'implement', from: at(2) }], [{ on: 'merge', from: at(3) }], undefined]);
  clock = at(20);
  const tap = (body) => fetch(`http://127.0.0.1:${board.server.address().port}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await tap({ kind: 'item-message', key: 't/I1', text: '', implement: true })).status, 200);
  assert.equal((await tap({ kind: 'card-merge', key: 't/M1' })).status, 200);
  await board.settled();
  assert.deepEqual([waitsOf('I1'), waitsOf('M1')], [[{ on: 'implement', from: at(2), to: at(20) }], [{ on: 'merge', from: at(3), to: at(20) }]]);
});

test('a wait that begins again is a stretch of its own', async () => {
  clock = at(30);
  const again = stored().map((i) => (i.id === 'I1' ? { ...i, phase: 'discussing', waits_on_owner: { on: 'implement', at: at(29), phase: 'discussing', lane: 'todo' } } : i));
  await putWave(file(), JSON.stringify({ items: again }));
  board.changed(file());
  await board.settled();
  assert.deepEqual(waitsOf('I1'), [{ on: 'implement', from: at(2), to: at(20) }, { on: 'implement', from: at(29) }]);
});
