// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: a call the code makes on its own
// that names a task is a data-only record on the task's thread, carrying its actor, written when its outcome changes;
// the board's audit log keeps only the board-wide calls.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { board, home, lines, site } from './board-fixture.mjs';
import { appendRecord, appendStatus, appendWaitOver, readRecords, readThreadLog, threadFile } from './cards.mjs';
import { clearRefusal } from './runs.mjs';
import { threadOf } from './domain.mjs';
import { builtCards } from './snapshot.mjs';
import { cardTiming } from './timing.mjs';
import { asActor, BOARD } from './actor.mjs';
import { audit, boardAudit } from '../shared/audit.mjs';

// The board's item files live under HOME, which the writes in this process read.
let savedHome;
beforeEach(() => { savedHome = process.env.HOME; process.env.HOME = home; });
afterEach(() => { process.env.HOME = savedHome; });

const orch = () => site('orch');
const thread = (key) => lines(threadFile(orch(), key));
const pull = { call: 'pull', result: 'started', reason: 'A hub build slot was free.', inputs: { cap: 2 } };

test("a call naming a task is a record on its thread with its actor and no voice, written only when its outcome changes", async () => {
  const at = (minute) => ({ now: new Date(Date.UTC(2026, 11, 8, 10, minute)) });
  await asActor(BOARD, async () => {
    await appendRecord(orch(), 'w/A1', pull, at(0));
    await appendRecord(orch(), 'w/A1', pull, at(1));
    await appendRecord(orch(), 'w/A1', { ...pull, call: 'builder-pick', result: 'claude opus', reason: 'Auto.' }, at(2));
    await appendRecord(orch(), 'w/A1', { ...pull, result: 'skipped', reason: 'It already has a builder.' }, at(3));
    await appendRecord(orch(), 'w/A1', pull, at(4));
  });
  assert.deepEqual(thread('w/A1').map(({ ts, kind, call, result, actor, who }) => [ts.slice(11, 16), kind, call, result, actor, who]), [
    ['10:00', 'audit', 'pull', 'started', BOARD, undefined],
    ['10:02', 'audit', 'builder-pick', 'claude opus', BOARD, undefined],
    ['10:03', 'audit', 'pull', 'skipped', BOARD, undefined],
    ['10:04', 'audit', 'pull', 'started', BOARD, undefined],
  ], 'a repeat of the newest outcome writes nothing; a change, or a return to an earlier one, writes a record');
  assert.deepEqual(thread('w/A1')[0].inputs, { cap: 2 });
  assert.deepEqual(threadOf('w/A1', { lines: await readThreadLog(threadFile(orch(), 'w/A1')) }), [], 'the page draws no record');
  assert.equal(fs.existsSync(boardAudit(orch())), false, 'no copy in the audit log');
  assert.equal((await readRecords(orch(), 'w/A1')).length, 4);
});

test('board.mjs audit <key> prints the task\'s records from its thread, each naming who acted; the bare audit prints the board-wide log', async () => {
  const now = new Date();
  await asActor(BOARD, () => appendRecord(orch(), 'w/A1', pull, { now }));
  audit(boardAudit(orch()), { call: 'triage', result: 'sent', reason: 'Auto triage is on.', inputs: {} }, { now });
  const printed = await board('--site', 'orch', 'audit', 'w/A1');
  assert.equal(printed.code, 0, printed.err);
  assert.equal(printed.out, `${now.toISOString()} pull by board: started. A hub build slot was free.\n  inputs: {"cap":2}\n`);
  assert.equal((await board('--site', 'orch', 'audit', 'w/B7')).out, 'No calls recorded on w/B7.\n');
  assert.equal((await board('--site', 'orch', 'audit')).out, `${now.toISOString()} triage: sent. Auto triage is on.\n  inputs: {}\n`);
});

test("a refused start's record after its refusal line still lets builder pick read the refusal and clear it", async () => {
  await appendStatus(orch(), 'w/A1', 'build-refused', { why: 'Its title is no Conventional subject.', brief: 'x' });
  await appendRecord(orch(), 'w/A1', { call: 'pull', result: 'refused', reason: 'Its title is no Conventional subject.', inputs: {} });
  await clearRefusal(orch(), 'w/A1');
  assert.equal(thread('w/A1').at(-1).line, 'refusal-cleared');
});

test("report timing reads no record as a turn: neither a task's call nor a wait's end hands the task to the owner", async () => {
  const t0 = Date.parse('2026-12-08T10:00:00Z');
  const at = (minutes) => new Date(t0 + minutes * 60000).toISOString();
  const file = threadFile(orch(), 'w/A1');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ts: at(0), who: 'love', text: 'Build it' })}\n`);
  const timing = async () => cardTiming({ key: 'w/A1', ref: 'A1', item: { created: at(0), lane: 'todo' }, lines: await readThreadLog(file), events: [], questions: new Set(), now: new Date(t0 + 60 * 60000) }).totals;
  const before = await timing();
  fs.appendFileSync(file, [{ ts: at(10), kind: 'audit', call: 'pull', result: 'started', reason: 'x', inputs: {}, actor: BOARD },
    { ts: at(20), who: 'claude', kind: 'wait-over', of: at(5), actor: BOARD }].map((l) => `${JSON.stringify(l)}\n`).join(''));
  assert.deepEqual(await timing(), before);
});

test('the one thread reader strips records, so a record changes no unread count, turn, answer or ask state', async () => {
  const file = threadFile(orch(), 'w/A1');
  const before = await readThreadLog(file);
  await asActor(BOARD, async () => {
    await appendRecord(orch(), 'w/A1', pull);
    await appendWaitOver(orch(), 'w/A1', new Date().toISOString());
  });
  assert.deepEqual(await readThreadLog(file), before, 'no record reaches a reader of the thread');
  assert.equal((await readRecords(orch(), 'w/A1')).length, 1);
  assert.equal(lines(file).some((m) => m.kind === 'wait-over'), true, 'the file keeps the wait end');
});

test("a record never answers the owner nor counts as a line: the card still waits on the orchestrator's reply", async () => {
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e2', ts: new Date(Date.now() - 60000).toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Why?' } }) + '\n');
  const card = async () => (await builtCards(orch())).get('w/A1');
  const before = await card();
  await appendRecord(orch(), 'w/A1', pull);
  const after = await card();
  assert.deepEqual([after.waits.map((w) => w.kind), after.threadCount, after.lastTs], [['reply'], before.threadCount, before.lastTs]);
});
