// A question asked while a land's tests run holds the land before main moves, and its answer lands it
// ([Work on main never waits in In Progress](../docs/adr/2026-12-25-1057-work-on-main-never-waits-in-in-progress.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard } from './domain.mjs';
import { launchLanders } from './land-pass.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { at, autoMergeBoard, boardWorktree, commit, finishWith, git, home, itemOf, launched, onHome, onOrch, passing, question, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';

// A1's build on the orch board, one commit on its branch. → the scratch repo
async function built() {
  const repo = scratchRepo();
  autoMergeBoard();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  return repo;
}
const ask = async (id) => {
  write(path.join(home, `${id}.json`), question(id));
  const r = await onOrch('question', 'add', '--file', path.join(home, `${id}.json`));
  assert.equal(r.code, 0, r.err);
};
const answer = (id) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: `e-${id}`, ts: new Date().toISOString(), kind: 'owner-answer', data: { id, choice: 'A' } })}\n`);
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

test("a question asked while a land's tests run holds the build with nothing on main, and its answer lands it untested again", async (t) => {
  onHome(t);
  const repo = await built();
  const main = git(repo, 'rev-parse', 'main');
  const r = await finishWith(passing(() => ask('q1')));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /open question/);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  assert.equal(itemOf().land.state, 'verified');
  assert.equal(itemOf().land.refused, undefined);
  assert.ok(!threadOf().some((m) => ['land-failed', 'push-failed'].includes(m.line)), 'no failure line');
  assert.deepEqual(await landPass(), [], 'no land while the question is open');
  assert.ok(threadOf().some((m) => m.text === 'Landing waits on its open question'), 'the card says why it waits');

  answer('q1');
  assert.deepEqual(await landPass(), ['w/A1']);
  let runs = 0;
  const landed = await finishWith(passing(() => { runs++; }));
  assert.equal(landed.code, 0, landed.err);
  assert.deepEqual([runs, itemOf().lane], [0, 'done']);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
});

test('a second question in the next land holds it again, with no lander counted as exited', async (t) => {
  onHome(t);
  const repo = await built();
  const main = git(repo, 'rev-parse', 'main');
  await finishWith(passing(() => ask('q1')));
  answer('q1');
  assert.deepEqual(await landPass(), ['w/A1']);
  // The launched land tests again, main having moved under it.
  commit(repo, 'other.txt', 'other\n', 'feat: other');
  const moved = git(repo, 'rev-parse', 'main');
  assert.notEqual(moved, main);
  await finishWith(passing(() => ask('q2')));
  assert.equal(git(repo, 'rev-parse', 'main'), moved);
  answer('q2');
  assert.deepEqual(await landPass(), ['w/A1']);
  assert.notEqual(itemOf().land.state, 'failed');
});
