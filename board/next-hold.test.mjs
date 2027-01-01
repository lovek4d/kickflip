// docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardWith, home, at, site, write, read, board, wave, git, commit, scratchRepo, worktree, closeTask } from './board-fixture.mjs';
import { shownCard, recordOwnerTap, passOwnerCheck } from './store.mjs';
import { closeCard } from './close.mjs';

const LEFT = 'Turn on the connector';
const items = (...more) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', branch: 'me/a1' }, ...more] });
const stored = (id = 'A1') => read(at('waves', 'w', 'wave.json')).items.find((i) => i.id === id);
// The store reads the board in this process, so HOME is the test's home for the call.
async function inHome(run) {
  const old = process.env.HOME;
  process.env.HOME = home;
  try { return await run(); } finally { process.env.HOME = old; }
}
const view = () => inHome(() => shownCard(site('orch'), 'w/A1'));
const tap = (kind) => inHome(() => recordOwnerTap(site('orch'), kind, { key: 'w/A1' }));
const set = async (...flags) => {
  const r = await board('item', 'set', 'w/A1', '--site', 'orch', ...flags);
  assert.equal(r.code, 0, r.err);
};
const close = async () => {
  const r = await closeTask('orch', 'w/A1', { text: 'Checked.' });
  assert.equal(r.code, 0, r.err);
};
// A close that also sets what the card leaves: the store reads the board in this process.
const closeWith = (extra) => inHome(() => closeCard(site('orch'), 'w/A1', 'land', { text: 'Checked.', ...extra }));
const look = (c) => [c.lane, c.waitsOn, c.next, c.action?.label ?? null, c.finished];
const closed = ['done', null, null, null, true];
const held = (words, finished = true) => ['review', 'owner', words, words, finished];

test("a Next set on a landed task holds it In Review on those words, its dependents still free, until --clear-next lets it go to Done", async () => {
  items();
  await close();
  assert.deepEqual(look(await view()), closed);
  await set('--next', LEFT);
  assert.deepEqual(look(await view()), held(LEFT));
  assert.equal(stored().lane, 'done');
  // A close again keeps what is left.
  await close();
  assert.deepEqual(look(await view()), held(LEFT));
  await set('--clear-next');
  assert.deepEqual(look(await view()), closed);
});

test("a Next set before the land doesn't hold the task: the land clears it", async () => {
  const repo = scratchRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'shared/notes.md', 'b\n', 'feat: notes\n\nRefs: A1');
  await set('--next', 'Waits on review');
  const main = git(repo, 'rev-parse', 'main');
  const landed = await boardWith(['land', 'w/A1', '--site', 'orch', '--text', 'Checked.']);
  assert.equal(landed.code, 0, landed.err);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.deepEqual([stored().lane, stored().next, stored().next_at], ['done', undefined, undefined]);
  assert.deepEqual(look(await view()), closed);
});

test("a Done card whose Next is older than its close, or carries no time, stays in Done", async () => {
  for (const next_at of ['2026-10-23T10:00:00.000Z', undefined]) {
    write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'done', closed_at: '2026-10-23T11:00:00.000Z', lane_at: '2026-10-23T11:00:00.000Z', next: LEFT, next_at }] });
    assert.deepEqual(look(await view()), closed, String(next_at));
  }
});

test('a close that passes --next leaves the task In Review on it', async () => {
  items();
  await set('--next', 'Waits on review');
  await closeWith({ next: LEFT });
  assert.deepEqual(look(await view()), held(LEFT));
});

test("the owner's Done closes a held task and clears its Next, and a Next is then refused until their Reopen", async () => {
  items();
  await close();
  await set('--next', LEFT);
  await tap('card-done');
  assert.deepEqual(look(await view()), closed);
  assert.equal(stored().next, undefined);
  const refused = await board('item', 'set', 'w/A1', '--site', 'orch', '--next', LEFT);
  assert.deepEqual([refused.code, refused.err], [1, "w/A1 was closed by the owner's Done, so a Next can't keep it open again; only a reopen takes it back, and a Next set after that keeps it open\n"]);
  assert.equal(stored().next, undefined);
  await tap('card-reopen');
  await set('--next', LEFT);
  const reopened = await view();
  assert.deepEqual([reopened.lane, reopened.next, reopened.action], ['review', LEFT, null]);
});

test("the owner's Done on a task still In Review closes it for good too", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'review', next: 'Read the report' }] });
  await tap('card-done');
  assert.deepEqual([stored().lane, stored().next], ['done', undefined]);
  const refused = await board('item', 'set', 'w/A1', '--site', 'orch', '--next', LEFT);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /only a reopen/);
});

test("an owner step and a Next both left read the step first; clearing the Next keeps the step, a passing check keeps the Next, and the owner's Done ends both", async () => {
  const step = 'Tag the first release';
  const both = async () => {
    items();
    await closeWith({ ownerStep: step, check: 'tag o/r v*' });
    await set('--next', LEFT);
    // The step held the task at its close, so the tasks waiting on it wait on.
    assert.deepEqual(look(await view()), held(step, false));
  };
  await both();
  await set('--clear-next');
  assert.deepEqual(look(await view()), held(step, false));
  await both();
  await inHome(() => passOwnerCheck(site('orch'), 'w/A1', 'tag o/r v*', 'v1.0.0'));
  assert.deepEqual(look(await view()), held(LEFT));
  await both();
  await tap('card-done');
  assert.deepEqual(look(await view()), closed);
  assert.deepEqual([stored().owner_step, stored().next], [undefined, undefined]);
});
