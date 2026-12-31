// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// A Build in the host's one line: its wait, its place there, and when it lets the turn go.
import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { commit, git, kill, manager, manifest, prober, repo, setManager, setScript, site, start, state, thread, tick, tryManager, worktree, write } from './try-fixture.mjs';
import { holdingTurn, runningNow, waitingNow } from '../board/turn-line.mjs';
import { fakeWrapper } from '../board/wrapper-fixture.mjs';
import { setTestsNormalPriority } from '../shared/hub-settings.mjs';

const card = () => state().cards['w/A1'];
const SERVER = "console.log('port 32123'); setInterval(() => {}, 1000);";
// A manager whose builds answer on their port while up() holds.
const answering = (up) => { const { answers, asked } = prober(up); setManager(tryManager({ answers, log() {} })); return asked; };
const gate = () => /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
// The turn held for name until release().
async function hold(name) {
  const started = gate();
  const over = gate();
  const done = holdingTurn(name, async () => { started.resolve(); await over.promise; });
  await started.promise;
  return () => { over.resolve(); return done; };
}

test('a tapped Build waits its turn, saying behind what, then builds the newest commit and lets the turn go once it answers', async () => {
  let up = false;
  const asked = answering(() => up);
  setScript(SERVER);
  const release = await hold('T-9');
  await start({ tap: true });
  assert.deepEqual([card().state, card().waits, (await waitingNow()).map((e) => [e.kind, e.tap, e.key])], ['running', "next, after T-9's tests", [['build', true, 'w/A1']]]);
  await assert.rejects(start(), /already running/);
  write(path.join(worktree, 'more'), 'newer');
  const head = commit(worktree, 'newer');
  const { id } = card();
  await release();
  await asked(32123);
  assert.deepEqual([card().waits, card().sha, card().head], [undefined, head, head]);
  assert.equal(card().id, id, 'its turn leaves it the same build, so a Kill tapped while it waited ends it');
  assert.deepEqual((await runningNow()).map((e) => e.kind), ['build'], 'it holds the turn while it builds');
  const next = holdingTurn('T-8', async () => card().state);
  up = true;
  assert.equal(await next, 'ready', 'the next in line starts once it answers');
  assert.deepEqual(await runningNow(), [],'a build that is up holds nothing');
});

// docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md
test("a Build's script takes the Builds and test suites priority, Background or Normal", async (t) => {
  const wrapped = fakeWrapper(t);
  setScript('process.exit(0);');
  for (const builds of ['background', 'normal']) {
    await setTestsNormalPriority(builds, home);
    const before = wrapped().length;
    await start();
    await manager.settled();
    assert.deepEqual([card().state, wrapped().length - before], ['ready', builds === 'normal' ? 0 : 1], builds);
  }
});

test('an app build holds the turn until its script ends, and a failed one lets it go', async () => {
  setScript('process.exit(0);');
  await start();
  await manager.settled();
  assert.deepEqual([card().state, await runningNow()], ['ready', []]);
  setScript('process.exit(3);');
  await start();
  await manager.settled();
  assert.deepEqual([card().state, await runningNow()], ['failed', []]);
});

test('Kill takes a waiting Build out of the line, and its script never runs', async () => {
  setScript(`require('node:fs').writeFileSync(${JSON.stringify(path.join(site, 'ran'))}, ''); ${SERVER}`);
  const release = await hold('T-9');
  await start({ tap: true });
  await kill();
  assert.deepEqual([card().state, card().sha, await waitingNow()], [undefined, undefined, []]);
  await release();
  await manager.settled();
  assert.equal(fs.existsSync(path.join(site, 'ran')), false);
  assert.deepEqual(thread().filter((m) => m.line === 'run-failed'), []);
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test('a tapped Build waits for a busy host in its turn, saying so; Kill ends the wait, and once the host eases the next hub builds one left waiting', async (t) => {
  const machine = path.join(home, '.claude/kickflip/machine-state.json');
  const busy = () => write(machine, { state: 'busy', reason: 'load high' });
  t.after(() => fs.rmSync(machine, { force: true }));
  answering(() => true);
  setScript(SERVER);
  busy();
  await start({ tap: true });
  assert.deepEqual([card().state, card().waits, (await runningNow()).map((e) => e.kind)], ['running', "this Mac is busy, so it starts when it's normal", ['build']]);
  await kill();
  assert.deepEqual([card().state, await runningNow()], [undefined, []]);
  assert.deepEqual(thread().filter((m) => m.line === 'run-failed'), []);
  await start({ tap: true });
  await manager.stop();
  assert.deepEqual([card().state, await runningNow()], ['running', []]);
  fs.rmSync(machine);
  answering(() => true);
  await tick();
  await manager.settled();
  assert.deepEqual([card().state, card().waits], ['ready', undefined]);
});

test("a hub that stops while a tapped Build waits leaves it for the next hub, which waits as the tap it was", async () => {
  answering(() => true);
  setScript(SERVER);
  const release = await hold('T-9');
  await start({ tap: true });
  await manager.stop();
  assert.deepEqual([card().state, await waitingNow()], ['running', []]);
  answering(() => true);
  await tick();
  assert.deepEqual((await waitingNow()).map((e) => [e.key, e.tap]), [['w/A1', true]]);
  await release();
  await manager.settled();
  assert.equal(card().state, 'ready');
});

test('a Build and Main waiting when the hub restarts keep their places in the line', async () => {
  answering(() => true);
  setScript(SERVER);
  setScript(SERVER, repo);
  write(path.join(repo, 'kept'), 'kept');
  git(repo, 'update-ref', 'refs/remotes/origin/main', commit(repo, 'kept'));
  const release = await hold('T-9');
  await start();
  await manager.tick({ manifest });
  const places = async () => Object.fromEntries((await waitingNow()).map((e) => [e.card, e.asked]));
  assert.equal(Object.keys(await places()).length, 2);
  await manager.stop();
  // Asked long before the next hub, so a place it takes anew would read otherwise.
  const saved = state();
  saved.main.asked = 1000;
  saved.cards['w/A1'].asked = 2000;
  write(path.join(site, 'data', 'try.json'), saved);
  answering(() => true);
  await manager.tick({ manifest });
  assert.deepEqual(await places(), { '/orch main': 1000, [(await waitingNow()).find((e) => e.key === 'w/A1').card]: 2000 });
  await release();
  await manager.settled();
});

test('a tip that lands while Main waits its turn takes its place, so Main builds once', async () => {
  answering(() => true);
  const tip = (name) => {
    setScript(SERVER, repo);
    write(path.join(repo, name), name);
    const sha = commit(repo, name);
    git(repo, 'update-ref', 'refs/remotes/origin/main', sha);
    return sha;
  };
  tip('one');
  const release = await hold('T-9');
  await manager.tick({ manifest });
  const [first] = await waitingNow();
  assert.equal(first.card, '/orch main');
  const second = tip('two');
  await manager.tick({ manifest });
  assert.deepEqual((await waitingNow()).map((e) => [e.card, e.asked]), [['/orch main', first.asked]]);
  await release();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha], ['ready', second]);
});
