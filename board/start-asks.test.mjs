// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// What moves a started task and whether its Start stays, and the taps that confirm before they stop an agent or cancel a
// Start, each through the board's own taps and commands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventLog } from '../shared/test-helpers.mjs';
import { board, home, itemOf, onHome, question, read, site, STARTED, threadOf, wave, write, at } from './board-fixture.mjs';
import { appendEvents } from './files.mjs';
import { builtCards } from './snapshot.mjs';
import { boardTaps } from './taps.mjs';

const KEY = 'w/A1';
const TS = '2026-12-31T10:00:00.000Z';
const orch = () => site('orch');
const START = { intent: 'build' };
const brief = (kind, more = {}) => ({ kind, at: TS, brief: { heading: `Brief for ${kind} round 1`, text: 'Cover it.', at: TS }, ...more });
const STARTS = { staging: { phase: 'staging', staged_at: TS, ...STARTED }, ready: { phase: 'ready', ready_at: TS, size: 'small', ...STARTED } };

// How many events the log held as the test's task was made.
let logged = 0;
// The orch board's one task A1 with fields, its runs by agent name, and the board's taps on it, as its server takes them.
function task(t, fields, runs = {}) {
  onHome(t);
  for (const left of ['threads', 'owner.json']) fs.rmSync(site('orch', 'data', left), { recursive: true, force: true });
  logged = eventLog(orch()).length;
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', go_ahead: undefined, ...fields }] });
  for (const [name, record] of Object.entries(runs)) write(at('waves', 'w', 'agents', `A1${name === 'main' ? '' : `@${name}`}.json`), { label: 'Agent', started: TS, ...record });
  const taps = boardTaps(orch(), {
    now: () => new Date(), copy: async () => null, appendEvents: (list) => appendEvents(orch(), list, new Date()),
    sharedBoard: async () => ({ items: [...(await builtCards(orch())).values()], owner: [] }),
    once: (_id, work) => work(), track: (work) => work, stale: () => {}, changed: () => {}, resume: async () => {}, land: () => {}, runScript: () => {},
  });
  return (kind, body = {}) => taps.take(kind, { key: KEY, ...body }, { owner: true });
}
const refused = (words) => (err) => { assert.equal(err.status, 409, err.stack); assert.equal(err.message, words); return true; };
const cli = async (...args) => { const r = await board(...args, '--site', 'orch'); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`); };
const ask = async () => { const file = path.join(home, 'q.json'); write(file, question('q9', { topic: `item:${KEY}` })); await cli('question', 'add', '--file', file); };
const events = () => eventLog(orch()).slice(logged).filter((e) => e.data?.key === KEY).map((e) => e.kind);
const marks = () => threadOf().map((m) => m.command ?? m.line ?? m.kind);

test('only a cancel ends the Start of a staged or ready task, whatever else moves it', async (t) => {
  const draft = () => { const file = path.join(home, 'brief.md'); write(file, 'Which phones?'); return file; };
  /** @type {[string, (take: any) => Promise<any>, {staging: string, ready: string}, boolean][]} what is done, the phase it leaves each in, and whether the Start stays */
  const rows = [
    ["the owner's message", (take) => take('item-message', { text: 'Also the weekend' }), { staging: 'staging', ready: 'ready' }, true],
    ["the orchestrator's question", ask, { staging: 'staging', ready: 'staging' }, true],
    ["the orchestrator's brief", async () => assert.match((await board('item', 'brief', KEY, '--kind', 'grill', '--file', draft(), '--site', 'orch')).err, /so it gets no grill brief/), { staging: 'staging', ready: 'ready' }, true],
    ['a block', (take) => take('card-hold', { hold: true, for: '1h' }), { staging: 'staging', ready: 'ready' }, true],
    ["the owner's Cancel", (take) => take('card-cancel'), { staging: 'backlog', ready: 'backlog' }, false],
    ['a confirmed Grill', (take) => take('grill-more', { confirmed: true }), { staging: 'discussing', ready: 'discussing' }, false],
    ["the orchestrator's own cancel", () => cli('item', 'set', KEY, '--phase', 'discussing', '--text', 'A2 covers it.'), { staging: 'backlog', ready: 'backlog' }, false],
  ];
  for (const from of ['staging', 'ready']) for (const [what, act, phase, stays] of rows) {
    const take = task(t, STARTS[from]);
    await act(take);
    assert.deepEqual([itemOf().phase, Boolean(itemOf().go_ahead)], [phase[from], stays], `${what}, ${from}`);
  }
  assert.equal(threadOf().at(-1).text, 'Cancelled Start · A2 covers it.');
});

test('a Start on a task with agents is refused until it is confirmed, then stops each and keeps its questions; one with none goes at once', async (t) => {
  const agents = { phase: 'discussing', talked_at: TS, briefs: [brief('reader'), { kind: 'prototype', at: TS }], visual_requests: [{ id: 'e1', at: TS }] };
  const take = task(t, agents, { main: { kind: 'grill', brief: brief('grill') } });
  await ask();
  await assert.rejects(take('item-message', START), refused('A1 has agents on it (Grill, Reader, Prototype, Visual), which a Start stops, so nothing changed. Tap Start again to confirm.'));
  assert.deepEqual([itemOf().phase, itemOf().briefs.length, events()], ['discussing', 2, []]);

  await take('item-message', { ...START, text: 'Keep it small', confirmed: true });
  assert.deepEqual([itemOf().phase, itemOf().briefs, itemOf().visual_requests], ['staging', undefined, undefined]);
  const run = read(at('waves', 'w', 'agents', 'A1.json'));
  assert.ok(run.done && run.stopped);
  assert.deepEqual(marks().slice(-2), ['run-stopped', 'staged'], 'each stop comes before the staged line');
  assert.equal(read(site('orch', 'data', 'owner.json')).items.find((q) => q.id === 'q9').resolved, undefined);
  assert.equal((await builtCards(orch())).get(KEY).stoppedAt ?? null, null);
  assert.deepEqual(eventLog(orch()).find((e) => e.kind === 'item-message').data.confirmed, undefined, 'the confirmation is no part of what was said');

  const none = task(t, { phase: 'discussing' });
  await none('item-message', START);
  assert.equal(itemOf().phase, 'staging');
});

test('each request for an agent on a started task is refused until it is confirmed, and then cancels the Start before it is made', async (t) => {
  const kinds = { 'grill-more': 'Grill', 'prototype-request': 'Prototype', 'visual-request': 'Visual' };
  for (const [kind, name] of Object.entries(kinds)) {
    const take = task(t, STARTS.ready);
    await assert.rejects(take(kind), refused(`A1 is ready to build, and ${name} cancels its Start, so nothing changed. Tap ${name} again to confirm.`));
    assert.deepEqual([itemOf().phase, events()], ['ready', []]);
    await take(kind, { confirmed: true });
    assert.deepEqual([itemOf().go_ahead, typeof itemOf().start_cancelled, events(), marks().filter((m) => m === 'cancelled')], [undefined, 'string', [kind], ['cancelled']], kind);
  }
  const take = task(t, STARTS.staging);
  await assert.rejects(take('grill-more'), refused('A1 is staged, and Grill cancels its Start, so nothing changed. Tap Grill again to confirm.'));
});

test('a request confirmed once its build has begun cancels nothing and says so', async (t) => {
  const take = task(t, { lane: 'progress', phase: 'building', ...STARTED }, { main: { kind: 'build' } });
  await assert.rejects(take('grill-more', { confirmed: true }), refused('A1 began building before you confirmed, so its Start stands and no agent was asked for.'));
  assert.deepEqual([itemOf().lane, Boolean(itemOf().go_ahead), events()], ['progress', true, []]);
  await take('grill-more');
  assert.deepEqual(events(), ['grill-more'], 'one asked for beside the build takes no confirmation');
});

test('first wins: a second Start is done already and asks nothing, and the Cancel of a task a question staged ends its Start', async (t) => {
  const take = task(t, STARTS.ready);
  assert.equal((await take('item-message', { ...START, version: 'todo/discussing' })).already, 'done');
  await ask();
  assert.equal(itemOf().phase, 'staging');
  await take('card-cancel', { version: 'todo/ready' });
  assert.deepEqual([itemOf().go_ahead, typeof itemOf().start_cancelled], [undefined, 'string']);
});

test('Auto start stages no task an agent is on, and one it may not start stays as it is', async (t) => {
  task(t, { phase: 'discussing', talked_at: TS }, { main: { kind: 'grill', brief: brief('grill') } });
  const implement = () => board('item', 'implement', KEY, '--site', 'orch');
  const switched = (auto_start) => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_start });
  switched(false);
  assert.match((await implement()).err, /Auto start is off/);
  switched(true);
  assert.match((await implement()).err, /A1 has Grill on it, and no agent runs on a staged task: stage it once that is done/);
  assert.deepEqual([itemOf().phase, Boolean(read(at('waves', 'w', 'agents', 'A1.json')).done)], ['discussing', false]);
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Agent', kind: 'grill', started: TS, done: TS });
  assert.equal((await implement()).code, 0);
  assert.equal(itemOf().phase, 'staging');
});

test("the orchestrator's own cancel leaves Auto start free to start the task again, and the owner's doesn't", async (t) => {
  const take = task(t, STARTS.staging);
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_start: true });
  await cli('item', 'set', KEY, '--phase', 'discussing', '--text', 'It needs a grill.');
  await cli('item', 'implement', KEY);
  assert.equal(itemOf().phase, 'staging');
  await take('grill-more', { confirmed: true });
  assert.match((await board('item', 'implement', KEY, '--site', 'orch')).err, /cancelled/);
});
