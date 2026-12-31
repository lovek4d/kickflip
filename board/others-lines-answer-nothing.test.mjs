// [Only the orchestrator's own words pick a wait up](../docs/adr/2026-12-23-2100-only-the-orchestrators-own-words-pick-a-wait-up.md):
// a builder's line and the board's, a land's among them, are written as claude too, and answer nothing for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BOARD, ORCHESTRATOR, asActor, stampEnv } from './actor.mjs';
import { unansweredOn } from './messages.mjs';
import { board, boardWith, boardWorktree, commit, home, lines, onHome, onOrch, ownTest, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { replyFirst } from './cards.mjs';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { readyLand } from './ready-land.mjs';

const at = (minute) => `2026-12-20T10:${String(minute).padStart(2, '0')}:00.000Z`;
const run = { key: 'w/A1', agent: 'main', label: 'Builder' };
const OTHERS = { "a builder's": { role: 'builder', run }, "the board's": BOARD };
const line = (minute, actor, more = {}) => ({ ts: at(minute), who: 'claude', text: 'Done.', actor, ...more });
const audit = (...p) => site('audit', ...p);
const auditThread = (name, ...said) => write(audit('data', 'threads', `${name}.jsonl`), said.map((l) => `${JSON.stringify(l)}\n`).join(''));

const kindsOf = (item, agents, thread) => orchestratorWaits(buildBoard({ now: Date.parse(at(30)), owner: {}, events: [], working: {}, prs: {}, threads: { 'w/A1': thread },
  files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), lane: 'todo', phase: 'discussing', ...item }] } }] })).map((w) => w.kind);

test("a finished planner's output and a triaged task's investigation stay owed after a builder's or the board's line", () => {
  const places = {
    run: [{}, { A1: { grill: { kind: 'grill', started: at(1), done: at(2) } } }],
    investigate: [{ triaged: { at: at(1), phase: 'discussing' } }, {}],
  };
  for (const [kind, [item, agents]] of Object.entries(places)) {
    for (const [whose, actor] of Object.entries(OTHERS)) assert.ok(kindsOf(item, agents, [line(5, actor)]).includes(kind), `${kind} after ${whose} line`);
    assert.ok(!kindsOf(item, agents, [line(5, ORCHESTRATOR)]).includes(kind), `${kind} after the orchestrator's`);
  }
});

test("a message on a task stays unanswered after a builder's or the board's line", async (t) => {
  onHome(t);
  fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id: 'm1', ts: at(1), kind: 'item-message', data: { key: 'audit/A1', text: 'And phones?' } })}\n`);
  const open = async (actor) => {
    auditThread('audit__A1', line(5, actor));
    return (await unansweredOn(audit(), 'audit/A1', {})).map((m) => m.id);
  };
  for (const [whose, actor] of Object.entries(OTHERS)) assert.deepEqual(await open(actor), ['m1'], `after ${whose} line`);
  assert.deepEqual(await open(ORCHESTRATOR), []);
});

test("an old ask with only a builder's or the board's line is filed New, not as answered", async (t) => {
  onHome(t);
  const store = await import('./store.mjs');
  const asks = { a1: OTHERS["a builder's"], a2: BOARD, a3: ORCHESTRATOR };
  for (const [id, actor] of Object.entries(asks)) {
    fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id, ts: at(1), kind: 'ask', data: { text: `Ask ${id}` } })}\n`);
    auditThread(`ask__${id}`, line(5, actor));
  }
  await store.fileAsks(audit());
  const filed = read(audit('data', 'items.json')).items.filter((i) => i.from_ask);
  assert.deepEqual(filed.map((i) => [i.from_ask, i.lane]).sort(), [['a1', 'todo'], ['a2', 'todo'], ['a3', 'done']]);
});

test("a task the owner waits on a reply on still needs one after a builder's or the board's line", async (t) => {
  onHome(t);
  write(audit('data', 'orchestrator-waits.json'), { waits: [{ key: 'audit/A1', kind: 'reply', since: at(1) }] });
  for (const [whose, actor] of Object.entries(OTHERS)) {
    auditThread('audit__A1', line(5, actor));
    await assert.rejects(replyFirst(audit(), ['audit/A1'], undefined), /waits on your reply/, `after ${whose} line`);
  }
  auditThread('audit__A1', line(5, ORCHESTRATOR));
  await replyFirst(audit(), ['audit/A1'], undefined);
});

// The owner's message on w/A1, sent now.
const ownerSays = () => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'm9', ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Also the footer' } })}\n`);
const waitsOnOwnerWord = () => orchestratorWaits(buildBoard({ now: Date.now(), owner: {}, working: {}, prs: {}, events: lines(site('orch', 'data', 'events.jsonl')), threads: { 'w/A1': threadOf() },
  files: [{ slug: 'w', agents: { A1: {} }, itemFile: read(path.join(home, '.claude', 'waves', 'w', 'wave.json')) }] })).some((w) => w.key === 'w/A1' && w.kind === 'reply');
const written = (from) => threadOf().slice(from);
const built = async () => {
  const repo = scratchRepo({ nodeTests: true });
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  ownTest(boardWorktree(), 'true');
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
};

test("the board's check of a handed-off build writes its lines as the board's", async () => {
  await built();
  assert.equal((await board('builder', 'call', 'w/A1', '--site', 'orch', 'Kept the old name')).code, 0);
  const done = await boardWith(['--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.', '--calls', '1', '--text', 'Checked it.'], stampEnv('builder', run));
  assert.equal(done.code, 0, done.err);
  const checked = threadOf().filter((m) => m.actor.role !== 'builder');
  assert.ok(checked.length, 'the check wrote its lines');
  assert.deepEqual([...new Set(checked.map((m) => m.actor.role))], ['board']);
});

test("an owner's message sent while a verified build lands still waits on the orchestrator after the land's lines", async (t) => {
  await built();
  onHome(t);
  await asActor(ORCHESTRATOR, () => readyLand(site('orch'), 'w/A1', { text: 'Checked it.' }));
  const before = fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf().length : 0;
  ownerSays();
  // The command carries no stamp, as the orchestrator's own.
  const landed = await onOrch('land', 'run', 'w/A1');
  assert.equal(landed.code, 0, landed.err);
  assert.ok(written(before).some((m) => m.text === 'Checked it.'), 'the land closed the task');
  assert.deepEqual([...new Set(written(before).map((m) => m.actor.role))], ['board']);
  assert.ok(waitsOnOwnerWord());
});
