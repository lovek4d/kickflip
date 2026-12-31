// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefLines } from './brief.mjs';
import { fixesDue } from './ci-fix.mjs';
import { dueRerun } from './land-records.mjs';
import { buildBoard, movesOf, orchestratorWaits, pullOf } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';
import { addEvents, boardWorktree as worktree, commit, itemOf, launched, onHome, onOrch, scratchRepo, at, read, site, write } from './board-fixture.mjs';

const time = (hm) => `2026-11-04T${hm}:00Z`;
const HANDED = { kind: 'claude', started: time('09:00'), done: time('10:00'), handed_back: time('10:00'), calls: [{ at: time('09:30'), text: 'Kept the old name' }] };
const VERIFIED = { ...HANDED, verified: { at: time('10:20') } };
const CLOSE = { waits_on_owner: { on: 'close', at: time('10:30') } };
const MERGEABLE = { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {} };
const OWNER_WRITES = { id: 'm1', ts: time('10:40'), kind: 'item-message', data: { key: 'w/A1', text: 'Merge it after all.' }, reply: null };

// The board of one task In Progress whose build handed back, its record main.
const boardOf = (item = {}, { main = HANDED, events = [], prs = {} } = {}) => buildBoard({ now: Date.parse(time('11:00')), owner: {}, events, threads: {}, working: {}, prs,
  files: [{ slug: 'w', agents: { A1: { main } }, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'progress', phase: 'verifying', ...item }] } }] });
const kinds = (board) => orchestratorWaits(board).map((w) => w.kind);
const briefed = (board) => briefLines({ route: 'w', cards: board.items, memory: { file: '/m', exists: true }, now: new Date(time('11:00')) }).find((l) => l.includes('w/A1'));

test('a handed-back build owes its check until the owner is asked for its Done', () => {
  assert.deepEqual(kinds(boardOf()), ['calls']);
  assert.deepEqual(kinds(boardOf({}, { main: VERIFIED })), ['checking']);
  assert.deepEqual(kinds(boardOf({ waits_on_owner: { on: 'implement', at: time('10:30') } })), ['calls'], 'an ask for Start is no ask for Done');
  assert.deepEqual(kinds(boardOf(CLOSE)), [], 'with calls to verify');
  assert.deepEqual(kinds(boardOf(CLOSE, { main: VERIFIED })), [], 'and with none left');
});

test('a failed land waits on nobody once the owner is asked for Done', () => {
  const failed = { land: { state: 'failed', since: time('10:25'), from: 'land', reason: 'tests failed in a.test.mjs' } };
  assert.deepEqual(kinds(boardOf(failed, { main: VERIFIED })), ['stale']);
  assert.deepEqual(kinds(boardOf({ ...failed, ...CLOSE }, { main: VERIFIED })), []);
});

test('the check is owed again once the owner writes', () => {
  assert.ok(kinds(boardOf(CLOSE, { events: [OWNER_WRITES] })).includes('calls'));
  assert.ok(kinds(boardOf(CLOSE, { main: VERIFIED, events: [OWNER_WRITES] })).includes('checking'));
});

test('a build held since an ask for Done says so on its calls, and gets no waiting resume and no fix run', () => {
  const held = { done_asked: time('10:30') };
  const [calls] = orchestratorWaits(boardOf(held));
  assert.match(calls.next, /^Its land is held since you asked for Done on it: .*: read each with builder calls w\/A1 /);

  const rerun = { ...VERIFIED, rerun: { at: time('10:25'), from: 'check', text: 'a.test.mjs failed' } };
  assert.ok(dueRerun(boardOf({}, { main: rerun }).items[0]));
  assert.equal(dueRerun(boardOf(held, { main: rerun }).items[0]), undefined);

  const red = { kind: 'work', key: 'w/A1', lane: 'progress', redCI: [{ pr: 7, head: 'abc', branch: 'b', failing: ['test'], excused: [] }] };
  assert.equal(fixesDue([red], {}).length, 1);
  assert.equal(fixesDue([{ ...red, doneAsked: true }], {}).length, 0);
});

test('a task asked for Done offers it, stays where it is and says no check is coming', () => {
  const asked = boardOf(CLOSE);
  const [card] = asked.items;
  assert.deepEqual([card.action.kind, card.lane, card.phase, card.next, card.verifying], ['close', 'progress', 'verifying', null, null]);
  assert.deepEqual(movesOf(asked), [], 'a move would end the ask');
  assert.equal(briefed(asked), '  A1 w/A1 feat: one: waits on the owner: Done');
  assert.equal(pullOf(asked.items).idle, true);

  const [checked] = boardOf().items;
  assert.equal(checked.verifying.words, "Verifying · the orchestrator's check");
  assert.match(briefed(boardOf()), /handed back with judgment calls to verify/);
  assert.equal(pullOf([checked]).idle, false);
});

test("a task asked for Done with an open PR doesn't say its merge waits on the orchestrator's check", () => {
  const withPR = (item) => boardOf({ prs: [{ number: 7 }], ...item }, { prs: { 'o/r#7': MERGEABLE } }).items[0];
  assert.equal(withPR({}).mergeWait, 'Waiting for the orchestrator’s check');
  assert.notEqual(withPR(CLOSE).mergeWait, 'Waiting for the orchestrator’s check');
});

test('thread --close leaves a handed-back build owing nothing, and a resumed one owes its check as it hands back', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); };
  const handBack = () => ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  const waits = async () => orchestratorWaits(await builtBoard(site('orch'))).filter((w) => w.key === 'w/A1').map((w) => w.kind);
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--kind', 'build');
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'call', 'w/A1', 'Kept the old name');
  await handBack();
  assert.deepEqual(await waits(), ['calls']);

  await ok('thread', 'w/A1', '--text', 'Closing it unmerged: tap Done.', '--close');
  assert.deepEqual(await waits(), []);
  await ok('builder', 'calls', 'w/A1');

  addEvents({ id: 'm1', ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Merge it after all.' } });
  assert.ok((await waits()).includes('calls'));

  launched('orch', 'w/A1');
  await ok('builder', 'resume', 'w/A1', '--text', 'Carry on.');
  assert.equal(itemOf().waits_on_owner, undefined, 'the resume ends the ask');
  await ok('reply', 'm1', '--text', 'Sent back to the builder.');
  await ok('builder', 'start', 'w/A1', '--kind', 'build');
  await handBack();
  assert.ok((await waits()).includes('calls'));
});
