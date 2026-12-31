import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { advance, calls, clock, commit, fakeRelays, freePort, git, kill, manager, manifest, oneServer, prober, read, relayOf, repo, script, setManager, setScript, signal, signals, site, start, state, tailnet, tick, tryManager, until, visit, worktree, write } from './try-fixture.mjs';
import { written } from '../shared/test-helpers.mjs';

const mainDir = (side) => path.join(home, '.claude/kickflip/try', `orch-main-${side}`);
const mainPortScript = (port) => setScript(`console.log('port ${port}'); setInterval(() => {}, 1000);`, repo);
function mainCommit(name) {
  const sha = commit(repo, name);
  git(repo, 'update-ref', 'refs/remotes/origin/main', sha);
  return sha;
}

test('a main re-serve keeps the old server on its port until the new one answers, then hands the port over and stops the old one, building in alternating worktrees', async (t) => {
  const relays = fakeRelays(t);
  const answering = new Set([32123]);
  const { answers, asked } = prober((port) => answering.has(port));
  setManager(tryManager({ now: () => clock, answers, log() {} }));
  mainPortScript(32123);
  const first = mainCommit('first');
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.equal(git(mainDir('a'), 'rev-parse', 'HEAD'), first);
  const at = state().main.at;
  mainPortScript(32124);
  const second = mainCommit('second');
  await tick();
  await asked(32124);
  assert.equal(git(mainDir('b'), 'rev-parse', 'HEAD'), second);
  assert.equal(git(mainDir('a'), 'rev-parse', 'HEAD'), first);
  assert.equal(state().main.state, 'running');
  assert.equal(state().main.sha, second);
  assert.deepEqual(state().main.serving, { sha: first, at, https: 8500 });
  assert.equal(relayOf(8500), 'http://127.0.0.1:49000');
  assert.equal(relays[0].closed, undefined);
  answering.add(32124);
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.equal(state().main.serving, undefined);
  assert.equal(state().main.https, 8500);
  assert.equal(manager.lookup('orch', 'main', { manifest }).port, 32124);
  assert.equal(relayOf(8500), 'http://127.0.0.1:49001');
  assert.ok(relays[0].closed);
  assert.ok(!calls().includes('unserve 8500'), 'the old run leaves the port its successor holds');
  assert.equal((await tailnet.servedPorts())[8500], 'http://127.0.0.1:49001');
  await tick();
  assert.equal(relayOf(8500), 'http://127.0.0.1:49001');
  answering.add(32125);
  mainPortScript(32125);
  const third = mainCommit('third');
  await tick();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha], ['ready', third]);
  assert.equal(git(mainDir('a'), 'rev-parse', 'HEAD'), third);
  assert.equal(git(mainDir('b'), 'rev-parse', 'HEAD'), second);
  assert.ok(relays[1].closed);
  // A hub stops every server it started, so the next hub's try.json names no old server.
  mainPortScript(32126);
  mainCommit('fourth');
  await tick();
  assert.equal(state().main.serving.https, 8500);
  await manager.stop();
  assert.ok(relays.every((relay) => relay.closed));
  setManager(tryManager({ now: () => clock, answers: async () => false, log() {} }));
  await manager.initialize(manifest);
  assert.equal(state().main.serving, undefined);
});

test("a main re-serve's relay takes the try port over from the old run's once the new server answers", async () => {
  const relayAt = await freePort();
  const ports = [await freePort(), await freePort()];
  const answering = new Set([ports[0]]);
  const { answers, asked } = prober((port) => answering.has(port));
  setManager(tryManager({ now: () => clock, answers, log() {}, relayPort: () => relayAt }));
  const serves = (port, body) => setScript(`require('node:http').createServer((req, res) => res.end('${body}')).listen(${port}, '127.0.0.1', () => console.log('port ${port}'));`, repo);
  serves(ports[0], 'first');
  mainCommit('first');
  await tick();
  await manager.settled();
  assert.equal(await visit(`http://127.0.0.1:${relayAt}/`), 'first');
  serves(ports[1], 'second');
  mainCommit('second');
  await tick();
  await asked(ports[1]);
  assert.equal(await visit(`http://127.0.0.1:${relayAt}/`), 'first', 'the old run keeps the port while the new one starts');
  answering.add(ports[1]);
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.https, state().main.serving], ['ready', 8500, undefined]);
  assert.equal(await visit(`http://127.0.0.1:${relayAt}/`), 'second');
});

test('a build that prints the old main server’s port stops the old server before probing', async (t) => {
  const relays = fakeRelays(t);
  const probes = [];
  setManager(tryManager({ now: () => clock, answers: async (port) => { probes.push([port, Boolean(relays[0]?.closed)]); return true; }, log() {} }));
  mainPortScript(32123);
  mainCommit('first');
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  probes.length = 0;
  write(path.join(repo, 'file'), 'same port');
  const same = mainCommit('same port');
  await tick();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha], ['ready', same]);
  assert.ok(probes.length);
  assert.ok(probes.every(([port, stopped]) => port === 32123 && stopped), 'the old server is gone before the new port is probed');
  assert.equal(state().main.serving, undefined);
  assert.equal(relayOf(8500), 'http://127.0.0.1:49001');
  assert.equal((await tailnet.servedPorts())[8500], 'http://127.0.0.1:49001');
});

const oneServerScript = (port) => setScript(oneServer(port), repo);

test('a main serve that is refused beside the old one stops the old serve and serves once more in the same worktree, and one that fails on its own leaves the old one serving', async (t) => {
  const relays = fakeRelays(t);
  const logs = [];
  setManager(tryManager({ now: () => clock, answers: async () => true, log: (line) => logs.push(line) }));
  oneServerScript(32123);
  const first = mainCommit('first');
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  oneServerScript(32124);
  const second = mainCommit('second');
  await tick();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha], ['ready', second]);
  assert.equal(state().main.serving, undefined);
  assert.equal(state().main.https, 8500);
  assert.equal(manager.lookup('orch', 'main', { manifest }).port, 32124);
  assert.equal(git(mainDir('b'), 'rev-parse', 'HEAD'), second);
  assert.equal(git(mainDir('a'), 'rev-parse', 'HEAD'), first);
  assert.ok(relays[0].closed);
  assert.equal(relayOf(8500), `http://127.0.0.1:${relays.at(-1).address().port}`);
  assert.ok(logs.includes(`try /orch main: the new serve refused to run beside the old one; stopping the old serve and serving again in ${mainDir('b')}`));
  assert.match(fs.readFileSync(path.join(site, 'data/try/main.log'), 'utf8'), /^The new build exited before answering while the old one was up, so the old one stops and it builds again\.\n/);
  // A commit that fails on its own, naming no worktree, fails beside the serve that keeps answering.
  setScript('console.log("broken"); process.exit(3);', repo);
  const broken = mainCommit('broken');
  await tick();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha], ['failed', broken]);
  assert.equal(state().main.serving.sha, second);
  assert.equal(logs.filter((line) => line.includes('refused to run beside the old one')).length, 1);
});

// The old server prints each time it is poked, more than a pipe holds, and says when all of it has gone out.
const pokeFiles = `const fs = require('node:fs');
const poke = require('node:path').join(process.env.HOME, 'poke'), poked = poke + 'd';`;

test('the old main server’s output stays out of its successor’s log, which holds that build’s own lines and reason', async (t) => {
  fakeRelays(t);
  setManager(tryManager({ now: () => clock, answers: async () => true, log() {} }));
  setScript(`${pokeFiles}
console.log('port 32123');
setInterval(() => {
  if (!fs.existsSync(poke)) return;
  fs.unlinkSync(poke);
  process.stderr.write('old server stderr\\n');
  process.stdout.write('old server stdout\\n'.repeat(20000), () => fs.writeFileSync(poked, ''));
}, 10);`, repo);
  const first = mainCommit('first');
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  setScript(`${pokeFiles}
fs.writeFileSync(poke, '');
setInterval(() => {
  if (!fs.existsSync(poked)) return;
  console.log('broken');
  process.exit(3);
}, 10);`, repo);
  mainCommit('broken');
  await tick();
  await manager.settled();
  const log = () => fs.readFileSync(path.join(site, 'data/try/main.log'), 'utf8');
  const own = 'broken\nThe build script exited with code 3.\n';
  assert.equal(log(), own);
  assert.deepEqual([state().main.state, state().main.error, state().main.serving.sha], ['failed', 'The build script exited with code 3.', first]);
  // It goes on serving, and printing, beside the failed build.
  const poked = path.join(process.env.HOME, 'poked');
  fs.unlinkSync(poked);
  fs.writeFileSync(path.join(process.env.HOME, 'poke'), '');
  await written(poked);
  assert.equal(log(), own);
});

// The board's branch becomes trunk, at the commit sha names.
function moveToTrunk(sha = 'main') {
  git(repo, 'update-ref', 'refs/remotes/origin/trunk', sha);
  manifest.sites.orch.branch = 'trunk';
}

for (const [how, body, wanted] of [
  ['is up', "console.log('port 32123'); setInterval(() => {}, 1000);", 'ready'],
  ['failed', 'process.exit(3);', 'failed'],
  ['is still building', 'setInterval(() => {}, 1000);', 'running'],
]) {
  test(`a change of the board's branch under the same commit renames main's entry and starts no build, for one that ${how}`, async () => {
    const lines = [];
    setManager(tryManager({ now: () => clock, answers: async () => true, log: (line) => lines.push(line) }));
    setScript(body, repo);
    mainCommit('first');
    await tick();
    if (wanted !== 'running') await manager.settled();
    const before = state().main;
    assert.deepEqual([before.state, before.branch], [wanted, 'main']);
    moveToTrunk();
    advance(1000);
    await tick();
    assert.deepEqual(state().main, { ...before, branch: 'trunk' });
    assert.equal(lines.filter((line) => line.includes('started; log')).length, 1);
  });
}

test("a change of the board's branch to another commit builds it as a new commit, and a retry after its failure keeps the new name", async () => {
  setScript('process.exit(0);', repo);
  mainCommit('first');
  await tick();
  await manager.settled();
  setScript('process.exit(3);', repo);
  const other = commit(repo, 'trunk');
  moveToTrunk(other);
  await tick();
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha, state().main.branch], ['failed', other, 'trunk']);
  await start({ key: 'main' });
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.branch], ['failed', 'trunk']);
});

test("a branch renamed while a new main serve is under way stays renamed when the old serve's refusal builds it again", async () => {
  const said = await signals();
  const go = path.join(site, 'go');
  setManager(tryManager({ now: () => clock, answers: async () => true, log() {} }));
  oneServerScript(32123);
  mainCommit('first');
  await tick();
  await manager.settled();
  setScript(`${signal(said, 'next')}
const wait = setInterval(() => { if (require('node:fs').existsSync(${JSON.stringify(go)})) { clearInterval(wait); serve(); } }, 10);
function serve() { ${oneServer(32124)} }`, repo);
  const second = mainCommit('second');
  await tick();
  await said.next();
  moveToTrunk();
  await tick();
  assert.deepEqual([state().main.state, state().main.branch], ['running', 'trunk']);
  write(go, '');
  await manager.settled();
  assert.deepEqual([state().main.state, state().main.sha, state().main.branch, state().main.serving], ['ready', second, 'trunk', undefined]);
});

test("a local board's main builds the tip of its recorded branch in its folder, not a branch called main", async () => {
  git(repo, 'switch', '--quiet', '-c', 'trunk');
  setScript('process.exit(0);', repo);
  const sha = commit(repo, 'trunk script');
  git(repo, 'switch', '--quiet', 'main');
  Object.assign(manifest.sites.orch, { local: true, branch: 'trunk' });
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.deepEqual([state().main.sha, state().main.branch], [sha, 'trunk']);
});

test('main keeps its fixed port across merges and restart, never idles out and uses the recorded branch and origin slug', async (t) => {
  const relays = fakeRelays(t);
  setManager(tryManager({ now: () => clock, answers: async () => true, log() {} }));
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);", repo);
  const sha = commit(repo, 'web main');
  // With no github, the board builds locally: from its folder's own develop.
  git(repo, 'branch', '--force', 'develop', sha);
  manifest.sites.orch.branch = 'develop';
  delete manifest.sites.orch.github;
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.equal(state().main.slug, 'example/project');
  assert.equal(state().main.branch, 'develop');
  assert.equal(state().main_port, 8500);
  assert.equal(state().main.https, 8500);
  setScript("console.log('port 32124'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
  assert.equal(state().cards['w/A1'].https, 8501);
  write(path.join(repo, 'file'), 'merged');
  const merged = commit(repo, 'merge');
  git(repo, 'branch', '--force', 'develop', merged);
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.equal(state().main.sha, merged);
  assert.equal(state().main.https, 8500);
  advance(60 * 60_000);
  await tick();
  assert.equal(manager.lookup('orch', 'main', { manifest }).port, 32123);
  await manager.stop();
  setManager(tryManager({ now: () => clock, answers: async () => true, log() {} }));
  await manager.initialize(manifest);
  assert.equal(state().main.state, undefined);
  await tick();
  await manager.settled();
  assert.equal(state().main.state, 'ready');
  assert.equal(manager.lookup('orch', 'main', { manifest }).port, 32123);
  assert.equal(state().main_port, 8500);
  assert.equal(state().main.https, 8500);
  await manager.stop();
  assert.ok(relays.every((relay) => relay.closed));
});
