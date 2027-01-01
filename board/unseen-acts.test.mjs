// [One check stops the orchestrator acting over what the owner did unseen](../docs/adr/2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md)
// What the owner did on a task that the orchestrator hasn't been handed refuses its next command on it once, which hands
// it over (refuse-unseen.mjs, unseen-acts.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { watch } from '../bin/wait-events.mjs';
import { ORCHESTRATOR, OWNER, asActor, stampEnv } from './actor.mjs';
import { at, boardTurn, boardWith, boardsManifest, home, itemOf, onHome, onOrch, question, read, site, threadOf, wave, write } from './board-fixture.mjs';
import { declared } from './commands.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { bumpCard } from './owner-marks.mjs';
import { recordOwnerTap, stageImplement } from './store.mjs';
import { recordEvents } from './talked.mjs';
import { handStagingWaits } from './unseen-acts.mjs';

const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
const ownerFile = () => site('orch', 'data', 'owner.json');
const byOwner = (fn) => asActor(OWNER, fn);
const event = (kind, data) => byOwner(() => recordEvents(orch(), [[kind, data]]));
// A1 in its conversation, filed from the ask a1, with the open question q1, and ENG-1 beside it.
function conversing(t) {
  onHome(t);
  write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', from_ask: 'a1', talked_at: '2026-12-20T10:00:00.000Z' }, { id: 'ENG-1', title: 'feat: later', lane: 'todo', phase: 'discussing', talked_at: '2026-12-20T10:00:00.000Z' }] });
  write(ownerFile(), { topics: [], items: [question('q1')] });
  write(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'a1', ts: '2026-12-20T09:00:00.000Z', kind: 'ask', data: { text: 'One' } })}\n`);
}
const start = () => stageImplement(orch(), 'w/A1', {}, 'tap');
// The stored tasks, but for the acts the refusal itself takes off.
const stored = () => read(waveFile()).items.map(({ owner_acts, ...item }) => item);
const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf() : []);
const acts = (id = 'A1') => (itemOf(id).owner_acts ?? []).map((a) => a.did);
const move = () => onOrch('item', 'set', 'w/A1', '--phase', 'discussing', '--text', 'Another task covers it.');
const tag = () => onOrch('item', 'set', 'w/A1', '--tag', 'ui');
const UNSEEN = /has news you hadn't seen, so nothing was changed/;
const stagingWait = (since = itemOf().staged_at) => ({ key: 'w/A1', ref: 'A1', title: 'feat: one', kind: 'staging', since, picked: null, next: 'Judge it' });
const listWaits = (...waits) => write(site('orch', 'data', 'orchestrator-waits.json'), { waits });
// A watcher's wake, for what during does once it is watching. → what it printed
async function wake(during = async () => {}) {
  const out = [];
  let looks = 0;
  const sleep = async () => {
    looks += 1;
    if (looks === 1) await during();
    assert.ok(looks < 10, 'the watcher never woke');
  };
  assert.equal(await watch({ route: 'orch', session: 's1', sleep, sessionGone: () => null, log: (line) => out.push(line), links: () => [] }), 0);
  return out;
}

/** @type {Record<string, [() => Promise<any>, RegExp]>} */
const ACTS = {
  'a message': [() => event('item-message', { key: 'w/A1', text: 'Make it blue' }), /Make it blue/],
  'a Start': [start, /the owner tapped Start\. Judge the staged task/],
  'an answer': [() => event('owner-answer', { id: 'q1', choice: 'B', note: 'Too noisy' }), /answer received to question q1[^]*Too noisy/],
  Done: [() => event('card-done', { key: 'w/A1' }), /A1 marked done/],
  Reopen: [() => event('card-reopen', { key: 'w/A1' }), /A1 reopened/],
  Cancel: [() => event('card-cancel', { key: 'w/A1' }), /card-cancel on A1/],
  'a hold': [() => event('card-hold', { key: 'w/A1', hold: true }), /A1 blocked/],
  'a block': [() => byOwner(() => recordOwnerTap(orch(), 'card-block', { key: 'w/A1', dep: 'w/ENG-1', on: true })), /the owner changed what blocks it/],
  'Force run': [() => byOwner(() => recordOwnerTap(orch(), 'card-force', { key: 'w/A1', on: true })), /the owner turned Force run on/],
  'a bump': [() => event('card-bump', { key: 'w/A1' }), /A1 bumped/],
  'a grill asked for': [() => event('grill-more', { key: 'w/A1' }), /grill-more on A1/],
};
for (const [name, [act, says]] of Object.entries(ACTS)) {
  test(`${name} the orchestrator hasn't seen refuses its command once, saying what it was, and changes nothing`, async (t) => {
    conversing(t);
    await act();
    const before = stored();
    const refused = await tag();
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.err, UNSEEN);
    assert.match(refused.err, says);
    assert.deepEqual([stored(), acts()], [before, []]);
    const again = await tag();
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(itemOf().tags, ['ui']);
  });
}

test('several things done unseen are told together, in order', async (t) => {
  conversing(t);
  await event('item-message', { key: 'w/A1', text: 'Make it blue' });
  await start();
  const { err } = await move();
  assert.match(err, /Make it blue[^]*tapped Start/);
  assert.equal((await move()).code, 0);
});

// Every command that names a task and may change it, by its own record, so a new one is in the table by being declared.
const naming = declared().filter(([, command]) => !command.read && command.args?.some((arg) => arg.task));
// The flags command must have, and its --text, with what each could take.
const flagsFor = (command, file) => Object.entries(command.flags ?? {}).filter(([name, flag]) => flag.required || name === 'text')
  .flatMap(([name, flag]) => [`--${name}`, flag.oneOf?.[0] ?? (flag.kind === 'path' ? file : flag.value === '<file>/<id>' ? 'w/ENG-1' : 'x')]);

test("every argument that takes a task's key or its ask's event id is marked as naming a task", () => {
  for (const [name, { args = [] }] of declared().filter(([, command]) => !command.read)) {
    for (const arg of args) if (/file\/id/.test(arg.label ?? '') || /ask's event id/.test(arg.says)) assert.ok(arg.task, `${name} <${arg.name}>`);
  }
});

test('every command that names a task is refused while something there is unseen, but for one that only reads or links', async (t) => {
  conversing(t);
  const draft = path.join(home, 'draft.md');
  write(draft, 'A draft.');
  const passing = naming.filter(([, command]) => command.passes?.({ text: 'x' })).map(([name]) => name);
  assert.deepEqual(passing.sort(), ['builder pick', 'inbox read', 'item keep']);
  for (const [name, command] of naming.filter(([n]) => !passing.includes(n))) {
    await event('item-message', { key: 'w/A1', text: `Before ${name}.` });
    const before = [stored(), thread()];
    const args = command.args.map((arg) => (arg.task ? 'w/A1' : arg.oneOf?.[0] ?? 'x'));
    const refused = await onOrch(...name.split(' '), ...args, ...flagsFor(command, draft));
    assert.match(refused.err, UNSEEN, name);
    assert.ok(refused.err.includes(`Before ${name}.`), name);
    assert.deepEqual([stored(), thread()], before, `${name} changed nothing`);
  }
});

test('a command that names its tasks in a file, a flag or by a question or event is refused before it writes anything', async (t) => {
  conversing(t);
  const file = path.join(home, 'q.json');
  write(file, { id: 'q2', topic: 'item:w/A1', question: 'Blue?', options: [{ id: 'a', label: 'Blue' }, { id: 'b', label: 'Red' }] });
  const commands = [
    ['question', 'add', '--file', file],
    ['thread', 'w/ENG-1', '--text', 'One thing first.', '--questions', file],
    ['question', 'resolve', 'q1', '--note', 'Settled.'],
    ['question', 'move', 'q1', '--to', 'w/ENG-1'],
    ['question', 'move', 'q9', '--to', 'w/ENG-1', '--block', 'w/A1'],
    ['prototype', 'add', 'site', '--title', 'Site', '--option', 'A:Keep', '--card', 'w/A1'],
    ['item', 'triage', 'w/ENG-1', '--fold-into', 'w/A1'],
    ['reply', 'a1', '--text', 'Yes.'],
  ];
  for (const args of commands) {
    const name = args.join(' ');
    await event('item-message', { key: 'w/A1', text: `Before ${args[0]}.` });
    const before = [stored(), read(ownerFile()), thread()];
    const refused = await onOrch(...args);
    assert.ok(refused.err.includes(`Before ${args[0]}.`), `${name}: ${refused.err}`);
    assert.deepEqual([stored(), read(ownerFile()), thread()], before, name);
  }
});

test('a read, a link, a new task and work on another task all pass, and leave it unseen', async (t) => {
  conversing(t);
  await start();
  const passes = [
    ['item', 'set', 'w/A1', '--relate', 'w/ENG-1'], ['item', 'keep', 'w/A1', '--with', 'w/ENG-1'], ['builder', 'pick', 'w/A1'], ['item', 'set', 'w/ENG-1', '--tag', 'ui'],
    ['item', 'add', 'w', '--title', 'feat: two', '--parent', 'w/A1', '--phase', 'discussing', '--text', 'First.'],
  ];
  for (const args of passes) {
    const r = await onOrch(...args);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
  }
  assert.deepEqual(acts(), ['start']);
});

test("an agent's command passes, as does a comment brought in; the orchestrator's own bump is nothing the owner did", async (t) => {
  conversing(t);
  await start();
  const agent = await boardWith(['--site', 'orch', 'item', 'set', 'w/A1', '--tag', 'ui'], stampEnv('planner', { key: 'w/A1', agent: 'grill', label: 'Grill planner' }));
  assert.equal(agent.code, 0, agent.err);
  const brought = await onOrch('thread', 'w/A1', '--who', 'pete', '--via', 'slack', '--text', 'Any news?');
  assert.equal(brought.code, 0, brought.err);
  assert.deepEqual(acts(), ['start']);
  await asActor(ORCHESTRATOR, () => bumpCard(orch(), 'w/ENG-1'));
  assert.deepEqual(acts('ENG-1'), []);
});

test('inbox read hands over the words it prints, and the Start that came with them', async (t) => {
  conversing(t);
  await event('item-message', { key: 'w/A1', text: 'Use the blue', intent: 'build' });
  await stageImplement(orch(), 'w/A1', { text: 'Use the blue' }, 'tap');
  assert.deepEqual(acts(), ['item-message', 'start']);
  assert.match((await onOrch('inbox', 'read', 'w/A1')).out, /Start asked/);
  assert.deepEqual(acts(), []);
  const r = await move();
  assert.equal(r.code, 0, r.err);
});

test('item thread hands over all it prints; an agent that reads it hands over nothing', async (t) => {
  conversing(t);
  await start();
  await byOwner(() => recordOwnerTap(orch(), 'card-force', { key: 'w/A1', on: true }));
  const builder = stampEnv('builder', { key: 'w/A1', agent: 'main', label: 'Builder' });
  assert.equal((await boardWith(['--site', 'orch', 'item', 'thread', 'w/A1'], builder)).code, 0);
  assert.deepEqual(acts(), ['start', 'forced']);
  assert.equal((await onOrch('item', 'thread', 'w/A1')).code, 0);
  assert.deepEqual(acts(), []);
});

test('the staging wait hands over the Start it opened with, by the waits command or a wake, and no later one', async (t) => {
  conversing(t);
  boardsManifest();
  await start();
  await handStagingWaits(orch(), [stagingWait('2026-12-01T10:00:00.000Z'), { ...stagingWait(), kind: 'reply' }, { ...stagingWait(), key: 'w/A9' }]);
  assert.deepEqual(acts(), ['start'], 'an earlier wait, another kind and another task hand over nothing');
  listWaits(stagingWait());
  await boardWith(['--site', 'orch', 'waits'], stampEnv('builder', { key: 'w/A1', agent: 'main', label: 'Builder' }));
  assert.deepEqual(acts(), ['start'], "nor does an agent's read");
  assert.match((await onOrch('waits', 'w/A1')).out, /^waits staging A1 w\/A1 /);
  assert.equal((await move()).code, 0);
  assert.equal(thread().at(-1).text, 'Cancelled Start · Another task covers it.');

  await start();
  listWaits(stagingWait());
  const out = await wake();
  assert.ok(out.some((line) => line.startsWith('waits staging A1 w/A1 ')), out.join('\n'));
  assert.equal((await move()).code, 0);
});

test('a wake hands over the taps and answers it prints, and the words it only signals stay unseen', async (t) => {
  conversing(t);
  boardsManifest();
  // Today's log is there before the watcher starts, so its cursor is on it.
  await event('main-pulled', {});
  await wake(async () => {
    await event('card-hold', { key: 'w/A1', hold: true });
    await event('owner-answer', { id: 'q1', choice: 'B' });
    await event('item-message', { key: 'w/A1', text: 'Wait for me' });
  });
  assert.deepEqual(acts(), ['item-message']);
});

test('a message the refusal prints is read, and its task taken up, as inbox read does', async (t) => {
  conversing(t);
  const [id] = await event('item-message', { key: 'w/A1', text: 'Which blue?' });
  const r = await boardTurn(['--site', 'orch', 'thread', 'w/A1', '--text', 'Looking.']);
  assert.match(r.err, /Which blue\?/);
  assert.ok(read(site('orch', 'data', 'delivered.json')).events[id]);
  assert.equal(read(site('orch', 'data', 'topic.json')).key, 'w/A1');
});

test('a question runs while only a Start is unseen, which it keeps, and is refused beside the words that came with one', async (t) => {
  conversing(t);
  const file = path.join(home, 'q.json');
  const add = (id) => { write(file, { id, topic: 'item:w/A1', question: 'Blue?', options: [{ id: 'a', label: 'Blue' }, { id: 'b', label: 'Red' }] }); return onOrch('question', 'add', '--file', file); };
  await start();
  assert.equal((await add('q2')).code, 0);
  assert.deepEqual([itemOf().phase, Boolean(itemOf().go_ahead), acts()], ['staging', true, ['start']]);
  await event('item-message', { key: 'w/A1', text: 'Make it blue' });
  assert.match((await add('q3')).err, /Make it blue/);
});

test('a task Auto start staged holds nothing unseen', async (t) => {
  conversing(t);
  await stageImplement(orch(), 'w/A1', {}, 'switch');
  assert.deepEqual(acts(), []);
});

test('a Start a board stored as unread becomes an unseen act', async (t) => {
  conversing(t);
  const AT = '2026-12-30T10:00:00.000Z';
  write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'staging', go_ahead: { by: 'tap', at: AT }, start_unread: AT }] });
  await MIGRATIONS.find((m) => m.id === 'owner-acts').run({ site: orch() });
  assert.deepEqual([itemOf().start_unread, itemOf().owner_acts], [undefined, [{ did: 'start', at: AT }]]);
});
