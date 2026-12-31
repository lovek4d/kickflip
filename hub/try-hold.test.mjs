// [A delete or rename first ends everything of the board's builds](../docs/adr/2026-12-31-1025-a-delete-or-rename-first-ends-everything-of-the-boards-builds.md)
// Each test holds one git command or one server's end back, and whileStopped runs its work only once that is over.
import { home } from './hub-fixture.mjs';
import { clock, commit, fakeRelays, git, listing, manager, manifest, prober, repo, setManager, setScript, signals, signal, site, start, state, tick, tryManager, write } from './try-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nodeWrites } from '../shared/test-helpers.mjs';

// → a manager whose first git command that match takes waits for open(), with reached resolving as it starts to.
// answer: what that command does then, else it runs.
/** @param {(args: string[]) => boolean} match @param {{answer?: () => any}} [how] */
function holding(match, { answer } = {}) {
  const reached = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const opened = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  let held = false;
  const run = async (command, args, how) => {
    if (held || command !== 'git' || !match(args)) return listing([])(command, args, how);
    held = true;
    reached.resolve();
    await opened.promise;
    return answer ? answer() : listing([])(command, args, how);
  };
  setManager(tryManager({ now: () => clock, log() {}, run }));
  return { reached: reached.promise, open: () => opened.resolve() };
}
// whileStopped on the board's folder, with whether its work has run.
function stopped(work = () => {}) {
  const call = { ran: false };
  call.done = manager.whileStopped(site, () => { call.ran = true; return work(); });
  return call;
}
// Resolves once every promise already settled has been followed up, by when a whileStopped that waits on nothing has run
// its work.
const drained = () => new Promise((resolve) => setImmediate(resolve));
// Runs check, then release however check ends: a test that failed still holding something would hang its teardown, which
// waits on it.
async function releasing(release, check) {
  try { await check(); }
  finally { release(); }
}
const built = () => path.join(site, 'built');
const builds = (dir) => setScript(`${nodeWrites(built(), 'process.pid')}`, dir);
const mainCommit = (name) => {
  const sha = commit(repo, name);
  git(repo, 'update-ref', 'refs/remotes/origin/main', sha);
  return sha;
};

test('a task’s build still starting is waited for and never runs, the board takes no other meanwhile, and builds again after', async () => {
  const gate = holding((args) => args.at(-2) === 'rev-parse' && args.at(-1) === 'HEAD');
  builds();
  const refused = assert.rejects(start(), { status: 503 });
  await gate.reached;
  const call = stopped();
  await releasing(gate.open, async () => {
    await assert.rejects(start(), { status: 503 });
    await drained();
    assert.equal(call.ran, false);
  });
  await call.done;
  await refused;
  assert.equal(fs.existsSync(built()), false);
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
});

test('a Main whose worktree is still being made is waited for, and nothing builds in it', async () => {
  const gate = holding((args) => args.includes('add') && args.includes('--detach'));
  builds(repo);
  mainCommit('script');
  const ticked = tick();
  await gate.reached;
  const call = stopped(() => fs.existsSync(path.join(home, '.claude/kickflip/try/orch-main-a')));
  await releasing(gate.open, async () => {
    await drained();
    assert.equal(call.ran, false);
  });
  assert.equal(await call.done, true);
  await ticked;
  await manager.settled();
  assert.equal(fs.existsSync(built()), false);
});

test('a pull under way is waited for', async () => {
  const gate = holding((args) => args.includes('fetch'), { answer: () => { throw new Error('offline'); } });
  const pulled = manager.pull({ route: 'orch' }, { manifest });
  await gate.reached;
  const call = stopped(() => state().pull?.running);
  await releasing(gate.open, async () => {
    await drained();
    assert.equal(call.ran, false);
  });
  assert.equal(await call.done, undefined);
  await pulled;
});

test('Main’s old server being retired is waited for', async (t) => {
  fakeRelays(t);
  const up = await signals();
  const go = path.join(site, 'go');
  // The old server takes its stop and ends only once go is there.
  setScript(`const fs = require('node:fs');
process.on('SIGTERM', () => { ${signal(up, 'stopping')} setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) process.exit(); }, 20); });
console.log('port 32123'); setInterval(() => {}, 1000);`, repo);
  const { answers } = prober();
  setManager(tryManager({ now: () => clock, log() {}, answers, grace: 60_000 }));
  mainCommit('first');
  await tick();
  await manager.settled();
  setScript("console.log('port 32124'); setInterval(() => {}, 1000);", repo);
  mainCommit('second');
  await tick();
  const retiring = await up.next();
  // Main's entry loses its state once the new server has ended, which leaves only the old one to wait for.
  const newStopped = manager.next('main');
  const call = stopped();
  await releasing(() => write(go, ''), async () => {
    await Promise.race([newStopped, call.done]);
    await drained();
    assert.equal(call.ran, false);
  });
  await call.done;
  await retiring.closed;
  assert.equal(state().main, null);
  await manager.settled();
});
