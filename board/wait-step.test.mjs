// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md):
// only a wait the orchestrator owes wakes it.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventLog } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { buildBoard, orchestratorWaits, REMIND_AFTER, REQUEST_REMIND_AFTER, waitsStep } from './domain.mjs';
import { remindAfter } from './wait-step.mjs';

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
  for (const kind of ['calls', 'staging', 'reply', 'unasked']) {
    const step = waitsStep([], [wait({ kind })], at(0));
    assert.deepEqual([kinds(step.waking), kinds(step.quiet)], [[kind], []], kind);
  }
});

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
test("a long wait for the host's turn wakes once and never reminds", () => {
  const opened = waitsStep([], [wait({ kind: 'turn' })], at(0));
  assert.deepEqual(kinds(opened.waking), ['turn']);
  for (const min of [10, 60, 600]) assert.deepEqual(waitsStep(opened.waits, [wait({ kind: 'turn' })], at(min)).again, [], `${min}m on`);
});

test('an investigate opens quietly and joins the 10-minute reminder', () => {
  const opened = waitsStep([], [wait({ kind: 'investigate' })], at(0));
  assert.deepEqual([kinds(opened.waking), kinds(opened.quiet)], [[], ['investigate']]);
  const early = waitsStep(opened.waits, [wait({ kind: 'investigate' })], at(9));
  assert.deepEqual([early.waking, early.quiet, early.again], [[], [], []]);
  assert.deepEqual(kinds(waitsStep(early.waits, [wait({ kind: 'investigate' })], at(10)).again), ['investigate']);
});

// [A reminder about something already seen comes less and less often](../docs/adr/2027-01-01-2216-a-reminder-about-something-already-seen-comes-less-and-less-often.md)
test("the owner's act reminds each minute, a wait not picked up each 10, and one picked up twice as late each time, up to 4 hours", () => {
  assert.deepEqual([REQUEST_REMIND_AFTER, REMIND_AFTER], [60000, 600000]);
  const minutes = (w) => [0, 1, 2, 3, 4, 5, 6, 500].map((reminded) => remindAfter(w, reminded) / 60000);
  assert.deepEqual(minutes({ request: true, picked: null }), Array(8).fill(1));
  assert.deepEqual(minutes({ request: true, picked: iso(0) }), Array(8).fill(1));
  assert.deepEqual(minutes({ picked: null }), Array(8).fill(10));
  assert.deepEqual(minutes({ picked: iso(0) }), [10, 20, 40, 80, 160, 240, 240, 240]);
});

// The minutes at which wait w, checked each minute to last, is reminded of.
const remindedAt = (w, last, waits = waitsStep([], [w], at(0)).waits, from = 1) => {
  const minutes = [];
  for (let min = from; min <= last; min++) {
    const step = waitsStep(waits, [w], at(min));
    if (step.again.length) minutes.push(min);
    waits = step.waits;
  }
  return { minutes, waits };
};

test('a picked-up wait is reminded of later each time, and one that changes starts again from the change', () => {
  assert.deepEqual(remindedAt(wait({ kind: 'calls' }), 35).minutes, [10, 20, 30]);
  assert.deepEqual(remindedAt(wait({ kind: 'reply', request: true, picked: iso(0.5) }), 3).minutes, [1, 2, 3]);
  const picked = wait({ kind: 'calls', picked: iso(0.5) });
  const before = remindedAt(picked, 100);
  assert.deepEqual(before.minutes, [10, 30, 70]);
  assert.equal(before.waits[0].reminded, 3);
  for (const change of [{ next: 'Land it again' }, { picked: iso(100) }]) {
    assert.deepEqual(remindedAt({ ...picked, ...change }, 135, before.waits, 101).minutes, [111, 131], JSON.stringify(change));
  }
});

test('nothing reminds while the turn goes on or in the minute after it, and a new wait still wakes at once', () => {
  for (const more of [{ kind: 'reply', request: true }, { kind: 'calls' }]) {
    const w = wait(more);
    const opened = waitsStep([], [w], at(0), { endedAt: null });
    assert.deepEqual(kinds(opened.waking), [more.kind]);
    for (const min of [3, 30, 120]) assert.deepEqual(waitsStep(opened.waits, [w], at(min), { endedAt: null }).again, [], `${more.kind} ${min}m into the turn`);
    const ended = { endedAt: iso(20) };
    assert.deepEqual(waitsStep(opened.waits, [w], new Date(at(21).getTime() - 1000), ended).again, [], `${more.kind} 59 seconds after the turn`);
    assert.deepEqual(kinds(waitsStep(opened.waits, [w], at(21), ended).again), [more.kind]);
    assert.deepEqual(kinds(waitsStep(opened.waits, [w], at(21), null).again), [more.kind], 'nothing tells of a turn');
  }
});

test('a reminder names each wait due and no other, none in another\'s hands and none that only wakes once', () => {
  const list = [wait({ key: 'w/A1', kind: 'calls' }), wait({ key: 'w/A2', kind: 'ask', since: iso(8), owed: iso(8) }), wait({ key: 'w/A3', owed: null }), wait({ key: 'w/A4', kind: 'turn' })];
  const early = waitsStep([], list.filter((w) => w.kind !== 'ask'), at(0));
  const { waits } = waitsStep(early.waits, list, at(8));
  const step = waitsStep(waits, list, at(10));
  assert.deepEqual(step.again.map((w) => w.key), ['w/A1'], 'the one opened since is not due');
  assert.deepEqual(waitsStep(step.waits, list, at(18)).again.map((w) => w.key), ['w/A2']);
  assert.deepEqual(waitsStep(step.waits, list, at(20)).again.map((w) => w.key), ['w/A1', 'w/A2'], 'one reminder for both once both are due');
});

test('a stored wait with no reminder time counts from its since, and its reminder carries what the wake prints', () => {
  const calls = wait({ kind: 'calls' });
  assert.deepEqual(waitsStep([calls], [calls], at(9)).again, []);
  const step = waitsStep([calls], [calls], at(10));
  assert.deepEqual(step.again, [{ key: 'w/A1', ref: 'A1', kind: 'calls', since: iso(0), owed: iso(0), next: 'Land it' }]);
  assert.deepEqual(step.waits, [{ ...calls, step: "verify the builder's calls", tone: 'orange', bumped: iso(10) }]);
});

// docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
test('a check reports each wait that opens, waking or quiet, and each that clears; a moved since clears the old and opens the new', () => {
  const calls = wait({ kind: 'calls', picked: iso(3) });
  const answer = wait({ key: 'w/A2', kind: 'answer' });
  const current = [answer, wait({ key: 'w/A3', kind: 'intake', since: iso(4), owed: iso(4) }), wait({ key: 'w/A4', kind: 'reply', since: iso(4), owed: iso(4), picked: iso(5) })];
  const step = waitsStep([calls, answer], current, at(5));
  const keys = (list) => list.map((w) => w.key);
  assert.deepEqual([keys(step.waking), keys(step.quiet), keys(step.cleared)], [['w/A3'], ['w/A4'], ['w/A1']]);
  assert.deepEqual(step.cleared[0], { key: 'w/A1', ref: 'A1', title: 'One', kind: 'calls', since: iso(0), owed: iso(0), picked: iso(3), cleared: iso(5) });
  const moved = waitsStep([answer], [{ ...answer, since: iso(6), owed: iso(6) }], at(6));
  assert.deepEqual([moved.waking.map((w) => w.since), moved.cleared.map((w) => w.since)], [[iso(6)], [iso(0)]]);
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
  assert.equal(resumed.waits[0].bumped, iso(30), 'its reminder counts from that wake');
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
