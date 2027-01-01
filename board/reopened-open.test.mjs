// A reopened task reads finished for the tasks waiting on it, yet it is open: only one in Done is closed.
// ([A reopened task is open to everything but its waiters](../docs/adr/2026-12-23-1100-a-reopened-task-is-open-to-everything-but-its-waiters.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from './store.mjs';
import { buildBoard } from './domain.mjs';
import { launchLanders } from './land-pass.mjs';
import { tapPRMerge } from './merge-card.mjs';
import { readyLand } from './ready-land.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { closeTask, commit, itemOf, landedA1, onHome, onOrch, read, record, site, threadOf, at, write } from './board-fixture.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };

// A1 landed and reopened, In Review, with fields over that: what item reopen leaves of a landed task.
const reopenedA1 = (fields = {}) => setA1({
  phase: undefined, lane: 'review', closed_at: '2026-12-01T10:00:00.000Z', reopened_at: '2026-12-01T11:00:00.000Z', lane_at: '2026-12-01T11:00:00.000Z',
  landed_sha: 'a'.repeat(40), land: { state: 'landed', since: '2026-12-01T10:00:00.000Z', sha: 'a'.repeat(40) }, reworks: 2, ...fields,
});
// A1 reopened, rebuilt and handed back: its new build is ready and waits for the land pass.
async function rebuiltA1() {
  await landedA1();
  await ok('builder', 'resume', 'w/A1', '--text', 'Handle the empty list too');
  await ok('builder', 'start', 'w/A1');
  commit(record().worktree.path, 'shared/notes.md', 'second\n', 'fix: empty list\n\nRefs: A1');
  await readyLand(site('orch'), 'w/A1', { text: 'Checked it.' });
}
// → the tasks the board server's land pass started a land of
async function landPass() {
  const items = buildBoard(await readSnapshot(site('orch'), await outsideData(site('orch')), { items: true })).items;
  const lands = [];
  await launchLanders(site('orch'), items, new Set(), {
    log: () => {},
    launch: () => assert.fail('no agent launches'),
    startLand: async (_site, key) => { lands.push(key); return { pid: 2 ** 22 + 1, log: 'lander.log' }; },
  }, { held: false, refused: false });
  return lands;
}

test("the land pass lands a reopened task's new build", async (t) => {
  onHome(t);
  await rebuiltA1();
  assert.equal(typeof itemOf().reopened_at, 'string');
  assert.equal(itemOf().land.state, 'verified');
  assert.deepEqual(await landPass(), ['w/A1']);
});

test('the land pass lands nothing of a task that reads Done with a build still waiting', async (t) => {
  onHome(t);
  await rebuiltA1();
  await store.recordOwnerTap(site('orch'), 'card-done', { key: 'w/A1' });
  assert.equal((await store.shownCard(site('orch'), 'w/A1')).lane, 'done');
  assert.deepEqual(await landPass(), []);
});

test('a reopened task takes a helper and a bump', async (t) => {
  onHome(t);
  reopenedA1();
  await ok('agent', 'launch', 'w/A1', '--name', 'look', '--task', 'Read the notes');
  await store.bumpCard(site('orch'), 'w/A1');
});

test("a reopened task's held Merge can be tapped", async (t) => {
  onHome(t);
  reopenedA1({ merge_ready: { branch: 'a1', at: new Date().toISOString() } });
  assert.equal(typeof (await store.tapMerge(site('orch'), 'w/A1')).tapped, 'string');
});

test('a reopened task with only merged PRs has no Merge', async (t) => {
  onHome(t);
  write(waveFile(), { ...read(waveFile()), repo: 'o/r' });
  reopenedA1({ prs: [{ number: 7, merged_at: new Date(0).toISOString() }] });
  await assert.rejects(tapPRMerge(site('orch'), 'w/A1'), /has no open PR/);
});

test("a reopened task's cut-off build is started again", async (t) => {
  onHome(t);
  await landedA1();
  await ok('builder', 'resume', 'w/A1', '--text', 'Handle the empty list too');
  assert.deepEqual((await store.cutOffBuilds(site('orch'))).map((c) => c.key), ['w/A1']);
});

test('a block on a reopened task in progress is told, and so is its end', async (t) => {
  onHome(t);
  reopenedA1({ lane: 'progress', phase: 'reading', land: undefined, rework_run: { at: '2026-12-01T11:00:00.000Z', text: 'Handle the empty list too', after: 'landed' } });
  await ok('builder', 'start', 'w/A1');
  await ok('item', 'set', 'w/A1', '--blocked-by', 'ENG-1');
  assert.equal(threadOf().at(-1).line, 'blocked-pausing', 'the block on its build is told');
  await closeTask('orch', 'w/ENG-1', { text: 'Done.' });
  assert.ok(itemOf().unblocked_at);
});

// [Only the stored land says a task's land is running](../docs/adr/2026-12-31-1745-only-the-stored-land-says-a-tasks-land-is-running.md)
test("a block on a landed task's new build pauses it before it first reports", async (t) => {
  onHome(t);
  await landedA1();
  await ok('builder', 'resume', 'w/A1', '--text', 'Handle the empty list too');
  await ok('builder', 'start', 'w/A1');
  await ok('item', 'set', 'w/A1', '--blocked-by', 'ENG-1');
  assert.equal(threadOf().at(-1).line, 'blocked-pausing');
  assert.equal(record().pause.cause, 'blocked');
});

test('a block leaves a running land alone, and pauses a builder fixing one', async (t) => {
  onHome(t);
  reopenedA1({ lane: 'progress', land: undefined });
  await ok('builder', 'start', 'w/A1');
  const blockedOver = async (land) => {
    setA1({ land: { since: '2026-12-01T12:00:00.000Z', ...land }, blocked_by: undefined });
    await ok('item', 'set', 'w/A1', '--blocked-by', 'ENG-1');
    return [threadOf().at(-1).line, Boolean(record().pause)];
  };
  assert.deepEqual(await blockedOver({ state: 'landing', run: { pid: process.pid } }), ['blocked-stays', false]);
  assert.deepEqual(await blockedOver({ state: 'fixing', from: 'land', reason: 'tests failed' }), ['blocked-pausing', true]);
});
