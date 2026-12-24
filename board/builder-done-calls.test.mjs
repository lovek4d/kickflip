// [Builder done takes the count of the judgment calls](../docs/adr/2026-12-23-1537-builder-done-takes-the-count-of-the-judgment-calls.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardWorktree as worktree, commit, finishWith, itemOf, launched, onHome, onOrch, passing, record, run, scratchRepo, at, read, write } from './board-fixture.mjs';

// A1's build on the orch board, started by its builder, one commit on its branch.
async function building() {
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
}
// The CLI itself, which the fixture adds no --calls to and runs no land pass after.
const cli = (...args) => run('board.mjs', ['--site', 'orch', ...args]);
const done = (...more) => cli('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', ...more);
const call = (words) => onOrch('builder', 'call', 'w/A1', words);
const open = () => assert.deepEqual([record().done, record().summary, itemOf().land], [undefined, undefined, undefined]);

test("the build's builder done refuses without --calls, and with a count that isn't the record's, leaving it open", async (t) => {
  onHome(t);
  await building();
  const bare = done();
  assert.deepEqual([bare.code, bare.err], [1, "builder_done ends w/A1's build: pass `\"calls\":\"<n>\"`, how many judgment calls you recorded on it, 0 for none\n"]);
  open();
  const words = done('--calls', 'none');
  assert.deepEqual([words.code, words.err], [1, '`calls` takes a whole number, 0 for none, not "none"\n']);
  const over = done('--calls', '1');
  assert.deepEqual([over.code, over.err], [1, 'builder_done says `"calls":"1"`, but A1 holds 0 unverified judgment calls: record each missing one with builder_call (builder_calls lists what it holds), then run builder_done again\n']);
  open();

  assert.equal((await call('Kept the old name')).code, 0);
  assert.equal((await call('Dropped the cap')).code, 0);
  const under = done('--calls', '1');
  assert.equal(under.code, 1);
  assert.match(under.err, /^builder_done says `"calls":"1"`, but A1 holds 2 unverified judgment calls: /);
  open();
  const right = done('--calls', '2');
  assert.equal(right.code, 0, right.err);
  assert.match(right.out, /handed off: the board checks/);
});

test('with none recorded, --calls 0 makes the build ready, and a call that comes late is told to go in the last message', async (t) => {
  onHome(t);
  await building();
  const r = done('--calls', '0');
  assert.equal(r.code, 0, r.err);
  assert.equal(itemOf().land.state, 'verified');
  const late = await call('Kept the old name');
  assert.deepEqual([late.code, late.err], [1, "w/A1's build has handed back, so builder call records nothing more on it: put the call in your last message\n"]);
});

const REFUSED = /^w\/A1's build has handed back and is landing, and builder start would cancel that: put what is left in your last message\n$/;

test("the builder's own builder start is refused while its build waits to land, is checked or is tested", async (t) => {
  await t.test('waiting to land', async (t) => {
    onHome(t);
    await building();
    assert.equal(done('--calls', '0').code, 0);
    const again = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
    assert.equal(again.code, 1);
    assert.match(again.err, REFUSED);
    assert.equal(itemOf().land.state, 'verified');
  });
  await t.test('being checked', async (t) => {
    onHome(t);
    await building();
    assert.equal((await call('Kept the old name')).code, 0);
    assert.equal(done('--calls', '1').code, 0);
    const again = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
    assert.match(again.err, REFUSED);
    assert.equal(itemOf().land.state, 'checking');
  });
  await t.test('testing', async (t) => {
    onHome(t);
    await building();
    let again;
    const r = await finishWith(passing(async () => { again = await onOrch('builder', 'start', 'w/A1', '--kind', 'build'); }));
    assert.match(again.err, REFUSED);
    assert.equal(r.code, 0, r.err);
    assert.equal(itemOf().lane, 'done');
  });
});
