// docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md: a finished grill's questions
// wait on the orchestrator first, which settles the ones the board answers and passes the owner the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, at, site, write, read, board, question } from './board-fixture.mjs';
import { publishUnscreened, readScreening, SCREEN_AFTER } from './store.mjs';

const gate = (id) => question(id, { topic: 'item:w/A1', question: 'Prototype round first?', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No', recommended: true }], prototype_gate: true });
const owner = () => read(site('orch', 'data', 'owner.json')).items;
const thread = () => fs.readFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
async function started(kind) {
  const start = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', kind);
  assert.equal(start.code, 0, start.err);
}
async function finished() {
  const done = await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'x');
  assert.equal(done.code, 0, done.err);
}
async function grilled(kind = 'grill') {
  await started(kind);
  write(path.join(home, 'q.json'), [question('q1', { topic: 'item:w/A1' }), question('q2', { topic: 'item:w/A1' }), gate('q-gate')]);
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  await finished();
}

test("a finished grill's questions wait on the orchestrator; settle publishes one resolved into the notes, publish passes the rest on", async () => {
  await grilled();
  assert.deepEqual(owner(), []);
  const screening = await readScreening(site('orch'));
  assert.deepEqual(screening['w/A1'].ids, ['q1', 'q2', 'q-gate']);

  assert.match((await board('question', 'settle', 'q-gate', '--site', 'orch', '--answered-by', 'T-1', '--note', 'No.')).err, /prototype question, which is the owner's/);
  assert.match((await board('question', 'settle', 'nope', '--site', 'orch', '--answered-by', 'T-1', '--note', 'x')).err, /no staged question "nope"/);
  assert.match((await board('question', 'settle', 'q1', '--site', 'orch', '--note', 'The board already keeps one list.')).err, /--answered-by/);
  assert.deepEqual(owner(), []);
  const settled = await board('question', 'settle', 'q1', '--site', 'orch', '--answered-by', 'T-9', '--note', 'The board already keeps one list.');
  assert.equal(settled.code, 0, settled.err);
  assert.deepEqual(owner().map((q) => [q.id, q.resolved]), [['q1', 'Settled by the orchestrator, answered in T-9: The board already keeps one list.']]);
  const notes = fs.readFileSync(at('waves', 'w', read(at('waves', 'w', 'wave.json')).items[0].plan), 'utf8');
  assert.match(notes, /## Answers \(orchestrator, \d\d\/\d\d \d\d:\d\d\)\n- q1 \(.*\): settled by the orchestrator, answered in T-9\. "The board already keeps one list\."/);

  const published = await board('question', 'publish', 'w/A1', '--site', 'orch');
  assert.equal(published.code, 0, published.err);
  assert.match(published.out, /questions q2, q-gate on .* passed to the owner/);
  assert.deepEqual(owner().map((q) => [q.id, Boolean(q.resolved)]), [['q1', true], ['q2', false], ['q-gate', false]]);
  assert.deepEqual(await readScreening(site('orch')), {});
  assert.match((await board('question', 'publish', 'w/A1', '--site', 'orch')).err, /no questions waiting on you to screen/);
});

test("a prototype planner's questions publish at its done, unscreened", async () => {
  await grilled('prototype');
  assert.deepEqual(owner().map((q) => q.id), ['q1', 'q2', 'q-gate']);
});

test('screened questions left 15 minutes publish themselves, with a thread line; younger ones wait', async (t) => {
  await grilled();
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const since = Date.parse((await readScreening(site('orch')))['w/A1'].since);
  assert.deepEqual(await publishUnscreened(site('orch'), new Date(since + SCREEN_AFTER - 1000)), []);
  assert.deepEqual(owner(), []);
  assert.deepEqual(await publishUnscreened(site('orch'), new Date(since + SCREEN_AFTER)), ['w/A1']);
  assert.deepEqual(owner().map((q) => q.id), ['q1', 'q2', 'q-gate']);
  assert.match(thread().at(-1).text, /^Questions passed to you unscreened: the orchestrator didn’t screen them in 15 minutes$/);
});

test("a grill that ends while an older screen wait stands restarts the wait for its questions", async (t) => {
  await grilled();
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const screeningFile = site('orch', 'data', 'screening.json');
  const first = Date.parse((await readScreening(site('orch')))['w/A1'].since) - SCREEN_AFTER + 1000;
  fs.writeFileSync(screeningFile, JSON.stringify({ 'w/A1': new Date(first).toISOString() }));
  await started('grill');
  write(path.join(home, 'q2.json'), [question('q3', { topic: 'item:w/A1' })]);
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q2.json'))).code, 0);
  await finished();
  const screening = (await readScreening(site('orch')))['w/A1'];
  assert.ok(Date.parse(screening.since) > first + SCREEN_AFTER - 1000, 'the wait restarted');
  assert.deepEqual(await publishUnscreened(site('orch'), new Date(first + SCREEN_AFTER)), []);
  assert.deepEqual(owner(), []);
});

test('publish while a planner runs says the questions are held, and they publish when it ends', async () => {
  await grilled();
  await started('prototype');
  const held = await board('question', 'publish', 'w/A1', '--site', 'orch');
  assert.equal(held.code, 0, held.err);
  assert.match(held.out, /questions q1, q2, q-gate on .* held until its prototype planner ends; they publish then/);
  assert.doesNotMatch(held.out, /passed to the owner/);
  assert.deepEqual(owner(), []);
  await finished();
  assert.deepEqual(owner().map((q) => q.id), ['q1', 'q2', 'q-gate']);
  assert.deepEqual(await readScreening(site('orch')), {});
});

test("publish while another grill runs says the questions come back to screen with its own", async () => {
  await grilled();
  await started('grill');
  const held = await board('question', 'publish', 'w/A1', '--site', 'orch');
  assert.equal(held.code, 0, held.err);
  assert.match(held.out, /questions q1, q2, q-gate on .* held until its grill planner ends; they then wait on you to screen again/);
  await finished();
  assert.deepEqual(owner(), []);
  assert.deepEqual((await readScreening(site('orch')))['w/A1'].ids, ['q1', 'q2', 'q-gate']);
});

test('screened questions a running planner holds past 15 minutes get no thread line saying they passed', async (t) => {
  await grilled();
  await started('prototype');
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const since = Date.parse((await readScreening(site('orch')))['w/A1'].since);
  const lines = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? thread() : []);
  const before = lines();
  assert.deepEqual(await publishUnscreened(site('orch'), new Date(since + SCREEN_AFTER)), []);
  assert.deepEqual(lines(), before);
  assert.deepEqual(owner(), []);
});

test('closing the card publishes its screened questions at once', async () => {
  await grilled();
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--done', '--force', '--text', 'Dropped.')).code, 0);
  assert.deepEqual(owner().map((q) => q.id), ['q1', 'q2', 'q-gate']);
  assert.deepEqual(await readScreening(site('orch')), {});
});
