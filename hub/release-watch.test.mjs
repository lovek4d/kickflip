import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, listBoard } from '../shared/test-helpers.mjs';

const home = tempDir('release-watch-');
process.env.HOME = home;
const { runReleaseWatch } = await import('./release-watch.mjs');
const { scriptsDirOf } = await import('../board/build-script.mjs');
const { firstFailingTest } = await import('../shared/ci-runs.mjs');
const { execArgv } = await import('../shared/owner-check.mjs');

// A board on GitHub repo o/r, or github's, whose item file holds items, and an exec standing in for gh and npm: runs by
// tag gives gh run list's JSON per tag, npm the versions npm view finds, logs gh run view --log-failed's text by run id.
// A board's own release script runs for real; status is the board's release-status setting.
function releaseBoard(route, items, { github = 'o/r', status = false } = {}) {
  const dir = path.join(home, route);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'r', ...(status ? { release_status: true } : {}) });
  write(path.join(dir, 'data/items.json'), { ...(github ? { repo: github } : {}), items });
  listBoard(dir);
  const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const world = { runs: {}, npm: [], logs: {}, calls: [] };
  const exec = async (cmd, args, options) => {
    if (path.basename(cmd) === 'release') return execArgv(cmd, args, options);
    world.calls.push([cmd, ...args].join(' '));
    if (cmd === 'gh' && args[0] === 'run' && args[1] === 'list') return JSON.stringify(world.runs[args[args.indexOf('--branch') + 1]] || []);
    if (cmd === 'gh' && args[0] === 'run' && args[1] === 'view') return world.logs[args[2]] || '';
    if (cmd === 'npm') return world.npm.includes(args[1].split('@').at(-1)) ? JSON.stringify(args[1].split('@').at(-1)) : '';
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  const itemFile = () => JSON.parse(fs.readFileSync(path.join(dir, 'data/items.json'), 'utf8'));
  return {
    dir,
    world,
    watch: async () => {
      const failed = [];
      await runReleaseWatch([{ route, dir, kind: 'board', github, files: [{ slug: 'r', itemFile: itemFile() }] }], failed, { exec });
      return failed;
    },
    item: (id) => itemFile().items.find((i) => i.id === id),
    thread: (key) => lines(path.join(dir, 'data/threads', `${key.replace('/', '__')}.jsonl`)),
    events: () => eventLog(dir),
  };
}

const LOG = [
  'publish\tUNKNOWN STEP\t2026-11-17T19:27:35.7046Z # Subtest: a task already Done posts no end line',
  'publish\tUNKNOWN STEP\t2026-11-17T19:27:35.7047Z ok 2297 - a task already Done posts no end line',
  "publish\tUNKNOWN STEP\t2026-11-17T19:27:35.9296Z not ok 2298 - the digest's day opens at the nightly time",
  'publish\tUNKNOWN STEP\t2026-11-17T19:27:35.9358Z   ---',
  'publish\tUNKNOWN STEP\t2026-11-17T19:27:35.9359Z   duration_ms: 15.321305',
  "publish\tUNKNOWN STEP\t2026-11-17T19:27:35.9360Z   location: '/home/runner/work/kickflip/kickflip/hub/slack.test.mjs:9:1'",
  "publish\tUNKNOWN STEP\t2026-11-17T19:27:35.9361Z   failureType: 'testCodeFailure'",
  'publish\tUNKNOWN STEP\t2026-11-17T19:27:36.0001Z not ok 12 - /home/runner/work/kickflip/kickflip/hub/slack.test.mjs',
].join('\n');

// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md
test("a failed run's first failing test is its first not ok line, with the file and line the test starts at", () => {
  assert.equal(firstFailingTest(LOG), "the digest's day opens at the nightly time (hub/slack.test.mjs:9)");
  assert.equal(firstFailingTest('publish\tSmoke install\t2026-11-17T19:27:35Z npm error 404'), null);
});

test("the watch reads a release card's tag run and npm: publishing while the run is missing, running or npm lacks the version, published once both show it, asking the owner for Done", async () => {
  const release = { version: '0.19.1', tag: 'v0.19.1', pkg: '@o/kit', since: '2026-11-17T20:00:00Z', state: 'publishing' };
  const board = releaseBoard('published', [{ id: 'R1', lane: 'done', release }, { id: 'R2', lane: 'progress', release: { ...release, version: '0.19.2', tag: 'v0.19.2' } }, { id: 'R3', lane: 'done' }]);
  assert.deepEqual(await board.watch(), []);
  assert.equal(board.item('R1').release.state, 'publishing');
  assert.deepEqual(board.world.calls, ['gh run list --repo o/r --branch v0.19.1 --event push --limit 20 --json databaseId,workflowName,status,conclusion,url,createdAt'], 'only a landed release card is watched');
  board.world.runs['v0.19.1'] = [{ databaseId: 5, workflowName: 'release', status: 'in_progress', conclusion: '', url: 'https://github.com/o/r/actions/runs/5', createdAt: '2026-11-17T20:01:00Z' }];
  await board.watch();
  assert.equal(board.item('R1').release.state, 'publishing');
  board.world.runs['v0.19.1'][0] = { ...board.world.runs['v0.19.1'][0], status: 'completed', conclusion: 'success' };
  await board.watch();
  assert.equal(board.item('R1').release.state, 'publishing', 'npm has yet to serve it');
  board.world.npm.push('0.19.1');
  await board.watch();
  const { state_at: publishedAt, ...published } = board.item('R1').release;
  assert.deepEqual(published, { ...release, state: 'published', url: 'https://github.com/o/r/actions/runs/5' });
  assert.ok(Date.parse(publishedAt) > Date.parse(release.since), 'the time of its change of state');
  assert.equal(board.item('R1').lane, 'done');
  assert.deepEqual(board.thread('r/R1').map((l) => [l.line, l.text, l.link]),
    [['release-published', 'Published 0.19.1 to npm', 'https://github.com/o/r/actions/runs/5']]);
  const calls = board.world.calls.length;
  await board.watch();
  assert.equal(board.world.calls.length, calls, 'a published release is watched no more');
  assert.deepEqual(board.events(), []);
});

test("a failed tag run marks the card red with the run's link and its first failing test, wakes the orchestrator once, and a passing rerun publishes it", async () => {
  const release = { version: '0.19.0', tag: 'v0.19.0', pkg: '@o/kit', since: '2026-11-17T19:00:00Z', state: 'publishing' };
  const board = releaseBoard('failed', [{ id: 'F1', lane: 'done', release }]);
  const url = 'https://github.com/o/r/actions/runs/44';
  board.world.runs['v0.19.0'] = [{ databaseId: 44, workflowName: 'release', status: 'completed', conclusion: 'failure', url, createdAt: '2026-11-17T19:23:06Z' }];
  board.world.logs['44'] = LOG;
  assert.deepEqual(await board.watch(), []);
  const failure = "the digest's day opens at the nightly time (hub/slack.test.mjs:9)";
  const { state_at: failedAt, ...failed } = board.item('F1').release;
  assert.deepEqual(failed, { ...release, state: 'failed', url, failure });
  assert.deepEqual(board.thread('r/F1').map((l) => [l.line, l.text, l.link]), [['release-failed', `Release 0.19.0 failed: ${failure}`, url]]);
  assert.deepEqual(board.events().map((e) => [e.kind, e.data]), [['release-failed', { key: 'r/F1', version: '0.19.0', url, failure }]]);
  await board.watch();
  assert.equal(board.thread('r/F1').length, 1);
  assert.equal(board.item('F1').release.state_at, failedAt, 'still failed, it counts from the same time');
  assert.equal(board.events().length, 1);
  assert.equal(board.world.calls.filter((c) => c.startsWith('gh run view')).length, 1, 'the log is read once per failed run');
  // A rerun in progress, then passing, with the version on npm.
  board.world.runs['v0.19.0'][0] = { ...board.world.runs['v0.19.0'][0], status: 'in_progress', conclusion: '' };
  await board.watch();
  assert.equal(board.item('F1').release.state, 'publishing');
  assert.deepEqual(board.thread('r/F1').slice(1).map((l) => [l.line, l.text, l.link]), [['release-publishing', 'Release 0.19.0 publishing: its run is rerunning', url]]);
  await board.watch();
  assert.equal(board.thread('r/F1').length, 2, 'the publishing line posts once');
  board.world.runs['v0.19.0'][0] = { ...board.world.runs['v0.19.0'][0], status: 'completed', conclusion: 'success' };
  board.world.npm.push('0.19.0');
  await board.watch();
  assert.equal(board.item('F1').release.state, 'published');
  assert.equal(board.item('F1').release.failure, undefined);
});

// [A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)
test("a tag's cancelled run fails its release, saying it was cancelled, with no log read, and a passing rerun publishes it", async () => {
  const release = { version: '1.2.0', tag: 'v1.2.0', since: '2026-11-17T19:00:00Z', state: 'publishing' };
  const board = releaseBoard('cancelled', [{ id: 'C1', lane: 'done', release }]);
  const url = 'https://github.com/o/r/actions/runs/70';
  const cancelled = { databaseId: 70, workflowName: 'release', status: 'completed', conclusion: 'cancelled', url, createdAt: '2026-11-17T19:01:00Z' };
  board.world.runs['v1.2.0'] = [cancelled];
  assert.deepEqual(await board.watch(), []);
  const { state_at: _, ...failed } = board.item('C1').release;
  assert.deepEqual(failed, { ...release, state: 'failed', url, failure: 'its run was cancelled' });
  assert.deepEqual(board.thread('r/C1').map((l) => [l.line, l.text, l.link]), [['release-failed', 'Release 1.2.0 failed: its run was cancelled', url]]);
  await board.watch();
  assert.equal(board.events().length, 1, 'the orchestrator wakes once');
  assert.deepEqual(board.world.calls.filter((c) => c.startsWith('gh run view')), []);
  board.world.runs['v1.2.0'] = [{ ...cancelled, conclusion: 'success' }];
  await board.watch();
  assert.equal(board.item('C1').release.state, 'published');
});

test("a release with no package publishes on its tag's runs alone, and a gh that can't run leaves the card as it is, said in failed", async () => {
  const board = releaseBoard('nopkg', [{ id: 'N1', lane: 'done', release: { version: '2.0.0', tag: 'v2.0.0', since: '2026-11-17T19:00:00Z', state: 'publishing' } }]);
  board.world.runs['v2.0.0'] = [{ databaseId: 9, workflowName: 'release', status: 'completed', conclusion: 'success', url: 'u9', createdAt: '2026-11-17T19:01:00Z' }];
  await board.watch();
  assert.equal(board.item('N1').release.state, 'published');
  assert.equal(board.thread('r/N1')[0].text, 'Published 2.0.0');

  const broken = releaseBoard('gh-down', [{ id: 'G1', lane: 'done', release: { version: '1.0.0', tag: 'v1.0.0', since: '2026-11-17T19:00:00Z', state: 'publishing' } }]);
  broken.world.runs = null;
  const failed = await broken.watch();
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^gh-down: could not read r\/G1's release 1\.0\.0: /);
  assert.equal(broken.item('G1').release.state, 'publishing');
});

// docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md
test('an untagged release stays untagged until its tag shows a run, then it is watched as publishing', async () => {
  const release = { version: '0.20.0', tag: 'v0.20.0', since: '2026-11-21T20:00:00Z', state: 'untagged' };
  const board = releaseBoard('untagged', [{ id: 'U1', lane: 'done', release }]);
  await board.watch();
  assert.equal(board.item('U1').release.state, 'untagged');
  assert.deepEqual(board.thread('r/U1'), []);
  board.world.runs['v0.20.0'] = [{ databaseId: 9, workflowName: 'release', status: 'in_progress', conclusion: '', url: 'https://github.com/o/r/actions/runs/9', createdAt: '2026-11-21T20:05:00Z' }];
  await board.watch();
  assert.equal(board.item('U1').release.state, 'publishing');
  assert.deepEqual(board.thread('r/U1').map((l) => [l.line, l.text]), [['release-publishing', 'Release 0.20.0 publishing: its tag has a run']]);
});

// docs/adr/2026-12-21-0720-a-release-script-reports-its-releases-state.md
// Writes a release script at file: it logs each run's folder and arguments, then prints what says() last set, or exits 1
// saying why on stderr when that is {exit}.
function releaseScript(file) {
  const log = `${file}.log`, out = `${file}.out`, err = `${file}.err`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho "$(pwd -P) $*" >> '${log}'\n[ -f '${err}' ] && { cat '${err}' >&2; exit 1; }\ncat '${out}'\n`);
  fs.chmodSync(file, 0o700);
  return {
    says: (said) => {
      fs.rmSync(err, { force: true });
      if (said.exit) fs.writeFileSync(err, said.exit);
      else fs.writeFileSync(out, typeof said === 'string' ? said : `${JSON.stringify(said)}\n`);
    },
    runs: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []),
  };
}
const scripted = { version: '3.0.0', tag: 'v3.0.0', since: '2026-12-20T20:00:00Z' };

test("a release script's status moves its card from publishing to published, reading no GitHub run, on a board with no GitHub repo too", async () => {
  for (const [route, github] of [['status-gh', 'o/r'], ['status-plain', '']]) {
    const board = releaseBoard(route, [{ id: 'S1', lane: 'done', landed_sha: 'abc123', release: { ...scripted, pkg: '@o/kit', state: 'publishing' } }], { github, status: true });
    const script = releaseScript(path.join(scriptsDirOf(board.dir), 'release'));
    script.says({ state: 'publishing' });
    assert.deepEqual(await board.watch(), []);
    assert.equal(board.item('S1').release.state, 'publishing');
    assert.deepEqual(board.thread('r/S1'), []);
    script.says({ state: 'published', url: 'https://example.com/3.0.0' });
    assert.deepEqual(await board.watch(), []);
    const { state, url } = board.item('S1').release;
    assert.deepEqual({ state, url }, { state: 'published', url: 'https://example.com/3.0.0' });
    assert.deepEqual(board.thread('r/S1').map((l) => [l.line, l.text, l.link]), [['release-published', 'Published 3.0.0', 'https://example.com/3.0.0']]);
    await board.watch();
    assert.deepEqual(script.runs().map((r) => r.split(' ').slice(1).join(' ')), ['status 3.0.0 abc123', 'status 3.0.0 abc123'], 'a published release is watched no more');
    assert.deepEqual(board.world.calls, []);
  }
});

test("a release script's failed status marks the card red with its reason and link once, with a link or none, and publishing again says so", async () => {
  const board = releaseBoard('status-failed', [{ id: 'S2', lane: 'done', landed_sha: 'abc123', release: { ...scripted, state: 'publishing' } }], { status: true });
  const script = releaseScript(path.join(scriptsDirOf(board.dir), 'release'));
  script.says({ state: 'publishing', url: 'https://example.com/build' });
  await board.watch();
  script.says({ state: 'failed', failure: 'App Review rejected it' });
  await board.watch();
  await board.watch();
  const { state, url, failure } = board.item('S2').release;
  assert.deepEqual({ state, url, failure }, { state: 'failed', url: 'https://example.com/build', failure: 'App Review rejected it' });
  assert.deepEqual(board.thread('r/S2').map((l) => [l.line, l.text]), [['release-failed', 'Release 3.0.0 failed: App Review rejected it']]);
  assert.equal(board.events().length, 1, 'the orchestrator wakes once');
  script.says({ state: 'publishing' });
  await board.watch();
  assert.deepEqual(board.thread('r/S2').slice(1).map((l) => [l.line, l.text]), [['release-publishing', 'Release 3.0.0 publishing: its release script says so']]);
  assert.equal(board.item('S2').release.failure, undefined);
});

test("a status that exits non-zero or prints anything but a release state leaves the card as it is, said in failed", async () => {
  const board = releaseBoard('status-bad', [{ id: 'S3', lane: 'done', landed_sha: 'abc123', release: { ...scripted, state: 'publishing' } }], { status: true });
  assert.match((await board.watch())[0], /scripts\/release|\.kickflip\/release/, 'the setting is on and the board has no script it can run');
  const script = releaseScript(path.join(scriptsDirOf(board.dir), 'release'));
  const bad = [[{ exit: 'no network' }, /no network/], ['nearly there\n', /nearly there/], ['', /printed nothing/], ['null', /null/], [{ state: 'untagged' }, /untagged/],
    [{ state: 'failed', url: 'javascript:alert(1)' }, /javascript/], [{ state: 'failed', failure: 3 }, /failure/]];
  for (const [said, why] of /** @type {[any, RegExp][]} */ (bad)) {
    script.says(said);
    const failed = await board.watch();
    assert.equal(failed.length, 1, JSON.stringify(said));
    assert.match(failed[0], /^status-bad: could not read r\/S3's release 3\.0\.0: /);
    assert.match(failed[0], why);
    assert.deepEqual(board.item('S3').release, { ...scripted, state: 'publishing' });
  }
  assert.deepEqual(board.world.calls, [], 'it never falls back to GitHub');
});

test("with the board's release-status setting off its release script is never run, and the release is read from GitHub", async () => {
  const board = releaseBoard('no-status', [{ id: 'S4', lane: 'done', landed_sha: 'abc123', release: { ...scripted, state: 'publishing' } }]);
  const script = releaseScript(path.join(scriptsDirOf(board.dir), 'release'));
  board.world.runs['v3.0.0'] = [{ databaseId: 9, workflowName: 'release', status: 'completed', conclusion: 'success', url: 'u9', createdAt: '2026-12-20T20:01:00Z' }];
  assert.deepEqual(await board.watch(), []);
  assert.equal(board.item('S4').release.state, 'published');
  assert.deepEqual(script.runs(), []);
});

test("an untagged release stays untagged while its script says publishing with no link, and publishes once it says so", async () => {
  const board = releaseBoard('status-untagged', [{ id: 'S5', lane: 'done', landed_sha: 'abc123', release: { ...scripted, state: 'untagged' } }], { status: true });
  const script = releaseScript(path.join(scriptsDirOf(board.dir), 'release'));
  script.says({ state: 'publishing' });
  await board.watch();
  assert.equal(board.item('S5').release.state, 'untagged');
  script.says({ state: 'published' });
  await board.watch();
  assert.equal(board.item('S5').release.state, 'published');
});

test("a repo's own .kickflip/release status runs in the checkout the land ships from", async () => {
  const board = releaseBoard('status-repo', [{ id: 'S6', lane: 'done', landed_sha: 'abc123', release: { ...scripted, state: 'publishing' } }], { github: '', status: true });
  const repo = path.join(home, 'status-repo-checkout');
  const script = releaseScript(path.join(repo, '.kickflip/release'));
  const manifest = path.join(home, '.claude/kickflip/manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { 'status-repo': { dir: board.dir, cmd: ['node', 'board/server.mjs'], port: 1, local: true, owner: { repo } } } }));
  script.says({ state: 'published' });
  assert.deepEqual(await board.watch(), []);
  assert.equal(board.item('S6').release.state, 'published');
  assert.deepEqual(script.runs(), [`${fs.realpathSync(repo)} status 3.0.0 abc123`]);
});
