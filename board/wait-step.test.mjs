// [Orchestrator waits keep a history, and waits history audits it](../docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md):
// only a wait the orchestrator owes wakes it.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventLog } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { buildBoard, orchestratorWaits, waitsStep } from './domain.mjs';

const base = Date.parse('2026-11-05T10:00:00Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const wait = (o = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind: 'checking', since: iso(0), owed: iso(0), picked: null, next: 'Land it', ...o });
const kinds = (list) => list.map((w) => w.kind);

test('a checking or land-fix wait in the board\'s hands wakes nobody, and one owed wakes', () => {
  for (const kind of ['checking', 'land-fix']) {
    const step = waitsStep([], [wait({ kind, owed: null })], at(0));
    assert.deepEqual([kinds(step.waking), kinds(step.quiet)], [[], [kind]], kind);
  }
  for (const kind of ['calls', 'staging', 'reply', 'unplanned']) {
    const step = waitsStep([], [wait({ kind })], at(0));
    assert.deepEqual([kinds(step.waking), kinds(step.quiet)], [[kind], []], kind);
  }
});

test('an investigate opens quietly and joins the 15-minute reminder', () => {
  const opened = waitsStep([], [wait({ kind: 'investigate' })], at(0));
  assert.deepEqual([kinds(opened.waking), kinds(opened.quiet)], [[], ['investigate']]);
  const early = waitsStep(opened.waits, [wait({ kind: 'investigate' })], at(14));
  assert.deepEqual([early.waking, early.quiet, early.again], [[], [], []]);
  assert.deepEqual(kinds(waitsStep(early.waits, [wait({ kind: 'investigate' })], at(15)).again), ['investigate']);
});

test('a check that ends in calls to verify wakes once', () => {
  const held = waitsStep([], [wait({ owed: null })], at(0));
  const calls = wait({ kind: 'calls', since: iso(5), owed: iso(5) });
  const ended = waitsStep(held.waits, [calls], at(5));
  assert.deepEqual(kinds(ended.waking), ['calls']);
  const after = waitsStep(ended.waits, [calls], at(6));
  assert.deepEqual([after.waking, after.quiet, after.again], [[], [], []]);
});

test('a wait that becomes owed under the same kind and since wakes then, once', () => {
  const held = waitsStep([], [wait({ kind: 'brief', owed: null })], at(0));
  assert.deepEqual([held.waking, kinds(held.quiet)], [[], ['brief']]);
  const still = waitsStep(held.waits, [wait({ kind: 'brief', owed: null })], at(20));
  assert.deepEqual([still.waking, still.quiet, still.again], [[], [], []]);
  const owed = wait({ kind: 'brief', owed: iso(30) });
  const resumed = waitsStep(still.waits, [owed], at(30));
  assert.deepEqual([kinds(resumed.waking), resumed.quiet, resumed.again, resumed.cleared], [['brief'], [], [], []]);
  assert.equal(resumed.waits[0].bumped, iso(30), 'that wake starts its re-wake clock');
  const next = waitsStep(resumed.waits, [owed], at(31));
  assert.deepEqual([next.waking, next.quiet, next.again], [[], [], []]);
});

test('a brief asked for while its build is paused is not picked up by the board\'s Resumed line', () => {
  const ask = { ts: iso(-50), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', agent: 'main', text: 'Which file?' };
  const resumed = { ts: iso(-5), who: 'claude', kind: 'hub', line: 'resumed', text: 'Resumed: the usage pause lifted' };
  const waits = (thread) => orchestratorWaits(buildBoard({ now: Date.parse(iso(0)), owner: {}, events: [], working: {}, delivered: {}, threads: { 'w/A1': thread },
    files: [{ slug: 'w', agents: { A1: { main: { kind: 'claude', started: iso(-90) } } }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'Building', lane: 'progress', phase: 'ready' }] } }] }))
    .filter((w) => w.kind === 'ask');
  assert.deepEqual(waits([ask, resumed]).map((w) => [w.owed, w.picked]), [[iso(-5), null]]);
  const after = { ts: iso(-2), who: 'claude', text: 'Answering.' };
  assert.deepEqual(waits([ask, resumed, after]).map((w) => w.picked), [iso(-2)], 'a line written once it is owed picks it up');
});

test("the board writes no orchestrator-waits event for a paused build's ask, and writes one once it resumes", async (t) => {
  process.env.KICKFLIP_CLAUDE = process.env.KICKFLIP_CODEX = 'true';
  t.mock.timers.enable({ apis: ['Date'], now: base });
  const siteDir = path.join(home, 'site');
  const data = (...parts) => path.join(siteDir, 'data', ...parts);
  fs.mkdirSync(data('agents'), { recursive: true });
  fs.mkdirSync(data('threads'));
  fs.writeFileSync(path.join(siteDir, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(data('items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'progress', held: true }] }));
  const build = { kind: 'claude', started: iso(-5) };
  fs.writeFileSync(data('agents', 'A1.json'), JSON.stringify({ ...build, pause: { cause: 'held', words: 'blocked', at: iso(-4), paused: iso(-4) } }));
  const thread = data('threads', 't__A1.jsonl');
  fs.writeFileSync(thread, JSON.stringify({ ts: iso(-3), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', agent: 'main', text: 'Which file?' }) + '\n');
  const woke = () => eventLog(siteDir, 'waits-history.jsonl').filter((e) => e.kind === 'orchestrator-waits').flatMap((e) => e.data.opened.map((w) => [w.kind, w.picked]));
  const board = await startBoard(t, { site: siteDir });
  await board.settled();
  assert.deepEqual(woke(), []);
  fs.writeFileSync(data('agents', 'A1.json'), JSON.stringify(build));
  fs.appendFileSync(thread, JSON.stringify({ ts: iso(0), who: 'claude', kind: 'hub', line: 'resumed', text: 'Resumed: unblocked' }) + '\n');
  board.changed(data('agents', 'A1.json'));
  board.changed(thread);
  await board.settled();
  assert.deepEqual(woke(), [['ask', null]]);
});
