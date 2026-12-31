// A Start the orchestrator hasn't been handed holds its task in staging: its moves are refused until it has been told of
// the Start (staged-start.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { watch } from '../bin/wait-events.mjs';
import { stampEnv } from './actor.mjs';
import { boardWith, boardsManifest, at, home, itemOf, lines, onHome, onOrch, read, site, threadOf, wave, write } from './board-fixture.mjs';
import { startAsk } from './ask-tap.mjs';
import { readStagingWaits } from './staged-start.mjs';
import { fileAsk, planAgain, stageImplement } from './store.mjs';

const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
const conversing = () => write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', talked_at: '2026-12-20T10:00:00.000Z' }] });
// A1 in its conversation, then staged by the owner's Start. → the time of that Start
async function started(t, message = {}) {
  onHome(t);
  conversing();
  await stageImplement(orch(), 'w/A1', message, 'tap');
  return itemOf().go_ahead.at;
}
const move = (phase) => onOrch('item', 'set', 'w/A1', '--phase', phase);
const stagingWait = (since = itemOf().staged_at) => ({ key: 'w/A1', ref: 'A1', title: 'feat: one', kind: 'staging', since, picked: null, next: 'Judge it' });
const listWaits = (...waits) => write(site('orch', 'data', 'orchestrator-waits.json'), { waits });
const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf() : []);
const marked = () => thread().filter((m) => m.command === 'discussing').map((m) => m.text);
const question = () => {
  const file = path.join(home, 'q.json');
  fs.writeFileSync(file, JSON.stringify({ id: 'q1', topic: 'item:w/A1', question: 'Blue?', options: [{ id: 'a', label: 'Blue' }, { id: 'b', label: 'Red' }] }));
  return file;
};

test("item set --phase discussing is refused while the owner's Start is unread, naming it, and the refusal hands it over", async (t) => {
  const tapped = await started(t);
  const r = await move('discussing');
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(`task w/A1 got the owner's Start at ${tapped}, after you last read its waits, so it stays as it is. Judge the staged task against the whole board`), r.err);
  assert.deepEqual([itemOf().phase, itemOf().go_ahead.at, marked()], ['staging', tapped, []]);
  // Told of it by the refusal, the orchestrator may still send it on: that is its call.
  const again = await move('discussing');
  assert.equal(again.code, 0, again.err);
  assert.deepEqual([itemOf().go_ahead, itemOf().start_unread, marked()], [undefined, undefined, ['Marked as discussing']]);
});

test("a --phase that names an agent's work is refused for itself, and leaves the Start unread", async (t) => {
  const tapped = await started(t);
  assert.match((await move('grilling')).err, /--phase takes no grilling/);
  assert.equal(itemOf().start_unread, tapped);
  assert.match((await move('discussing')).err, /got the owner's Start/);
});

test('once the waits command has printed the staging wait, the move goes through with its line', async (t) => {
  await started(t);
  listWaits(stagingWait());
  const printed = await onOrch('waits', 'w/A1');
  assert.match(printed.out, /^waits staging A1 w\/A1 /);
  assert.equal(itemOf().start_unread, undefined);
  const r = await move('discussing');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([itemOf().phase, marked()], ['discussing', ['Marked as discussing']]);
});

test("once the watcher's wake has printed the staging wait, the move goes through", async (t) => {
  await started(t);
  boardsManifest();
  listWaits(stagingWait());
  const out = [];
  // A session's first watcher wakes at once on a wait that needs the orchestrator.
  assert.equal(await watch({ route: 'orch', session: 's1', sleep: () => Promise.resolve(), sessionGone: () => null, log: (line) => out.push(line), links: () => [] }), 0);
  assert.ok(out.some((line) => line.startsWith('waits staging A1 w/A1 ')), out.join('\n'));
  const r = await move('discussing');
  assert.equal(r.code, 0, r.err);
});

test("an agent's waits prints the list and hands the orchestrator nothing", async (t) => {
  await started(t);
  listWaits(stagingWait());
  const r = await boardWith(['--site', 'orch', 'waits'], stampEnv('builder', { key: 'w/A1', agent: 'main', label: 'Builder' }));
  assert.match(r.out, /^waits staging A1 w\/A1 /);
  assert.match((await move('discussing')).err, /got the owner's Start/);
});

test("a staging wait listed before the owner's latest Start hands that Start over to nobody, nor does another kind or task", async (t) => {
  await started(t);
  await readStagingWaits(orch(), [stagingWait('2026-12-01T10:00:00.000Z'), { ...stagingWait(), kind: 'reply' }, { ...stagingWait(), key: 'w/A9' }]);
  assert.match((await move('discussing')).err, /got the owner's Start/);
});

test('a question the orchestrator adds is refused while the Start is unread, then takes the task out with its line', async (t) => {
  await started(t);
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [] });
  const asked = () => read(site('orch', 'data', 'owner.json')).items.map((q) => q.id);
  const r = await onOrch('question', 'add', '--file', question());
  assert.match(r.err, /task w\/A1 got the owner's Start/);
  assert.deepEqual([itemOf().phase, asked(), marked()], ['staging', [], []]);
  const again = await onOrch('question', 'add', '--file', question());
  assert.equal(again.code, 0, again.err);
  assert.deepEqual([itemOf().phase, asked(), marked()], ['discussing', ['q1'], ['Marked as discussing']]);
});

test('a message with its questions is refused whole while the Start is unread, posting nothing', async (t) => {
  await started(t);
  const before = thread();
  const r = await onOrch('thread', 'w/A1', '--text', 'One thing first.', '--questions', question());
  assert.match(r.err, /task w\/A1 got the owner's Start/);
  assert.deepEqual([thread(), itemOf().phase], [before, 'staging']);
});

test("reading the Start's words with inbox read hands it over", async (t) => {
  await started(t, { text: 'Use the blue' });
  const event = { id: 'e1', ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Use the blue', intent: 'build' } };
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify(event) + '\n');
  assert.match((await onOrch('inbox', 'read', 'w/A1')).out, /Start asked/);
  const r = await move('discussing');
  assert.equal(r.code, 0, r.err);
});

test('readying a task proves its Start was read', async (t) => {
  await started(t);
  const notes = path.join(home, 'n.md');
  fs.writeFileSync(notes, 'Do the one thing.');
  assert.equal((await onOrch('item', 'notes', 'w/A1', '--heading', 'Scope', '--file', notes)).code, 0);
  const ready = await onOrch('item', 'set', 'w/A1', '--phase', 'ready', '--size', 'small', '--text', 'No other task covers it.');
  assert.equal(ready.code, 0, ready.err);
  assert.equal(itemOf().start_unread, undefined);
  const back = await move('discussing');
  assert.equal(back.code, 0, back.err);
  assert.deepEqual(marked(), ['Marked as discussing']);
});

test('item triage hands over the Start a New ask came with', async (t) => {
  onHome(t);
  const audit = site('audit');
  const events = path.join(audit, 'data', 'events.jsonl');
  fs.appendFileSync(events, JSON.stringify({ id: 'a1', ts: '2026-11-15T07:00:00Z', kind: 'ask', data: { text: 'Pin the header' } }) + '\n');
  const key = await fileAsk(audit, 'a1', lines(events).find((e) => e.id === 'a1'));
  await startAsk(audit, 'ask:a1');
  const item = () => read(path.join(audit, 'data', 'items.json')).items.find((i) => i.from_ask === 'a1');
  assert.equal(item().start_unread, item().go_ahead.at);
  const r = await boardWith(['item', 'triage', key, '--title', 'fix(board): pin the header', '--summary', 'Pin it.', '--site', 'audit']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([item().phase, item().start_unread], ['staging', undefined]);
});

test("the owner's own Grill moves a task whose Start is unread, and the Start after it is unread again", async (t) => {
  await started(t);
  await planAgain(orch(), 'w/A1', 'grill');
  assert.deepEqual([itemOf().phase, itemOf().go_ahead, itemOf().start_unread], ['discussing', undefined, undefined]);
  await stageImplement(orch(), 'w/A1', {}, 'tap');
  assert.equal(itemOf().start_unread, itemOf().go_ahead.at);
});

test('a task Auto start staged owes no handover: the orchestrator staged it itself', async (t) => {
  onHome(t);
  conversing();
  await stageImplement(orch(), 'w/A1', {}, 'switch');
  assert.equal(itemOf().start_unread, undefined);
  const r = await move('discussing');
  assert.equal(r.code, 0, r.err);
});
