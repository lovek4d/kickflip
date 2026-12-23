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
import { autoMergeBoard, boardWorktree, closeCard, commit, itemOf, launched, onHome, onOrch, read, record, scratchRepo, site, threadOf, at, write } from './board-fixture.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };

// A1 built and landed on a scratch repo's main by its own builder, so it is Done. → the repo
async function landedA1() {
  const repo = scratchRepo();
  autoMergeBoard();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's1', pid: null, log: 's1.log' } });
  commit(boardWorktree(), 'shared/notes.md', 'first\n', 'feat: first\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(itemOf().lane, 'done');
  return repo;
}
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
  await landedA1();
  await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
  await ok('agent', 'launch', 'w/A1', '--name', 'look', '--task', 'Read the notes');
  await store.bumpCard(site('orch'), 'w/A1');
});

test("a reopened task's held Merge can be tapped", async (t) => {
  onHome(t);
  await landedA1();
  await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
  setA1({ merge_ready: { branch: 'a1', at: new Date().toISOString() } });
  assert.equal(typeof (await store.tapMerge(site('orch'), 'w/A1')).tapped, 'string');
});

test('a reopened task with only merged PRs has no Merge', async (t) => {
  onHome(t);
  await landedA1();
  write(waveFile(), { ...read(waveFile()), repo: 'o/r' });
  await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
  setA1({ prs: [{ number: 7, merged_at: new Date(0).toISOString() }] });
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
  await landedA1();
  await ok('builder', 'resume', 'w/A1', '--text', 'Handle the empty list too');
  await ok('builder', 'start', 'w/A1');
  await ok('item', 'set', 'w/A1', '--blocked-by', 'ENG-1');
  assert.equal(threadOf().at(-1).line, 'blocked-stays', 'the block on its build is told');
  await closeCard('orch', 'w/ENG-1', { text: 'Done.' });
  assert.ok(itemOf().unblocked_at);
});
