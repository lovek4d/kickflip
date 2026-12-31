import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('nightly-suite-');
process.env.HOME = home;
const { suiteDue, runNightlySuite, suiteRunner } =await import('./nightly-suite.mjs');
const { suiteStateFile } = await import('./boards.mjs');
const { overnightJobs, setOvernight } = await import('./overnight.mjs');
const { DEFAULTS } = await import('./schedule.mjs');
const { holdingTurn, runningNow, waitingNow } = await import('../board/turn-line.mjs');

const t = (h, m = 0, day = 14) => new Date(2026, 9, day, h, m);
const SERVER = new URL('../board/server.mjs', import.meta.url).pathname;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

// A repo whose main holds one file naming it, and a board on it with no server listening, so events land in its file.
function board(name, repo = makeRepo(name)) {
  const dir = path.join(home, 'boards', name);
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ items: 'data/items.json' }));
  fs.writeFileSync(path.join(dir, 'data/items.json'), JSON.stringify({ items: [] }));
  return [name, { dir, port: 1, cmd: [process.execPath, SERVER], local: true, owner: { repo } }];
}
function makeRepo(name) {
  const repo = path.join(home, 'repos', name);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '--quiet', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'which.txt'), name);
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  fs.writeFileSync(path.join(repo, 'which.txt'), 'uncommitted');
  return repo;
}
const asks = (dir) => eventLog(dir).filter((e) => e.kind === 'ask');
const passed = (dir) => eventLog(dir).filter((e) => e.kind === 'suite-passed').map((e) => e.data);
const failing = { ok: false, pass: 10, fail: 2, failures: ['a > breaks\n  board/a.test.mjs:3:1\n  AssertionError: no', ...Array.from({ length: 11 }, (_, i) => `t > ${i + 1}`)], log: '/logs/land-1.tap', error: 'test runner exited 1' };
const passing = { ok: true, pass: 12, fail: 0 };
const eases = async () => {};

test("the nightly suite is due once a night, in the night from the nightly time", () => {
  assert.equal(suiteDue(t(1, 59), DEFAULTS), null);
  assert.equal(suiteDue(t(2), DEFAULTS), '2026-10-14');
  assert.equal(suiteDue(t(7, 59), DEFAULTS, { night: '2026-10-14' }), null);
  assert.equal(suiteDue(t(8), DEFAULTS), null);
  assert.equal(suiteDue(t(2, 0, 15), DEFAULTS, { night: '2026-10-14' }), '2026-10-15');
  assert.equal(suiteDue(t(1), { ...DEFAULTS, nightly: '23:00' }), '2026-10-13');
});

test("every board's main runs one at a time, on a clean checkout of main; a failure files a task on that board, and its row links it", async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const sites = Object.fromEntries([board('alpha'), board('beta'), board('nofolder', '')]);
  const manifest = { sites };
  let running = 0;
  const seen = [];
  const runTests = async (dir) => {
    assert.equal(running++, 0, 'one board at a time');
    seen.push(fs.readFileSync(path.join(dir, 'which.txt'), 'utf8'));
    await new Promise(setImmediate);
    running--;
    return seen.at(-1) === 'beta' ? failing : passing;
  };
  const r = await runNightlySuite({ now: t(3, 1), settings: DEFAULTS, manifest, runTests, eases });
  assert.deepEqual(seen, ['alpha', 'beta'], 'main as committed, not the folder\'s uncommitted change');
  assert.deepEqual(r.runs.map((x) => [x.route, x.ok]), [['alpha', true], ['beta', false], ['nofolder', false]]);
  assert.equal(asks(sites.alpha.dir).length, 0);
  assert.deepEqual(passed(sites.alpha.dir), [{ sha: git(path.join(home, 'repos', 'alpha'), 'rev-parse', '--short', 'main'), night: '2026-10-14' }], 'a main that passed tells its board');
  assert.deepEqual([passed(sites.beta.dir), passed(sites.nofolder.dir)], [[], []], 'a main that failed or couldn\'t run tells its board nothing passed');
  const [filed] = asks(sites.beta.dir);
  assert.match(filed.data.text, /^Nightly full suite failed on main at [0-9a-f]{7,}: 2 of 12 tests failed\./);
  assert.match(filed.data.text, /a > breaks/);
  assert.match(filed.data.text, /^- t > 11$/m, 'every failing test is named');
  assert.doesNotMatch(filed.data.text, /and \d+ more/);
  assert.deepEqual(filed.data.asked, { by: 'nightly', night: '2026-10-14' },"the suite's ask is not the owner's words");
  assert.match(filed.data.text, /Full output: \/logs\/land-1\.tap/);
  assert.equal(asks(sites.nofolder.dir).length, 0, "a board that couldn't run files nothing");
  assert.deepEqual(fs.readdirSync(path.join(home, 'repos', 'beta')).sort(), ['.git', 'which.txt']);
  assert.equal(git(path.join(home, 'repos', 'beta'), 'worktree', 'list').split('\n').length, 1, 'the checkout is removed');

  const row = overnightJobs().find((j) => j.id === 'suite');
  assert.equal(row.on, true);
  assert.deepEqual(row.last, { at: t(3, 1).toISOString(), failed: "failed on beta; couldn't run on nofolder", href: `/beta/#selectedCard=${encodeURIComponent(`ask:${filed.id}`)}` });

  assert.equal(await runNightlySuite({ now: t(4), settings: DEFAULTS, manifest, runTests, eases }), null, 'once a night');
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the suite's record can't be read no suite runs and no second task is filed; the next check runs the night's", async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const sites = Object.fromEntries([board('unread')]);
  let runs = 0;
  const suite = (now) => runNightlySuite({ now, settings: DEFAULTS, manifest: { sites }, runTests: async () => { runs++; return failing; }, eases });
  await suite(t(3));
  await unreadable(suiteStateFile(), () => assert.rejects(suite(t(4)), /can't be read, so this check waits for its next try: EACCES/));
  assert.deepEqual([runs, asks(sites.unread.dir).length], [1, 1]);
  assert.equal(await suite(t(4)), null, 'the night already ran');
  await suite(t(3, 0, 15));
  assert.equal(runs, 2);
});

test('boards on one repo and branch run it once, each hears it passed, and a clean night reads ok', async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const repo = makeRepo('shared');
  const sites = Object.fromEntries([board('one', repo), board('two', repo)]);
  let runs = 0;
  const r = await runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, runTests: async () => { runs++; return passing; }, eases });
  assert.equal(runs, 1);
  assert.deepEqual(r.runs.map((x) => x.route), ['one']);
  assert.deepEqual([passed(sites.one.dir).length, passed(sites.two.dir).length], [1, 1], 'each board on the main that passed hears it');
  assert.equal(overnightJobs().find((j) => j.id === 'suite').last.failed, '');
});

test('boards each in their own worktree of one folder of the owner’s run its main once', async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const folder = makeRepo('folder');
  const sites = {};
  for (const route of ['left', 'right']) {
    const at = path.join(home, 'bases', route);
    git(folder, 'worktree', 'add', '--quiet', '-b', `kickflip/base/${route}`, at, 'main');
    const [, site] = board(route, at);
    sites[route] = { ...site, base: { path: at, branch: `kickflip/base/${route}`, copy: folder, folder: true } };
  }
  const r = await runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, runTests: async () => passing, eases });
  assert.deepEqual(r.runs.map((x) => x.route), ['left']);
  assert.deepEqual([passed(sites.left.dir).length, passed(sites.right.dir).length], [1, 1]);
});

test('with Nightly full suite off in Overnight work, nothing runs', async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const sites = Object.fromEntries([board('gamma')]);
  await setOvernight('suite', false);
  let runs = 0;
  assert.equal(await runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, runTests: async () => { runs++; return passing; }, eases }), null);
  assert.equal(runs, 0);
  assert.equal(overnightJobs().find((j) => j.id === 'suite').on, false);
  await setOvernight('suite', true);
});

// docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md
test("each board's repo runs its own test script, handed no base so it runs whole; a failing one files its exit and last lines, and a repo with no tests at all can't run", async () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const scripted = makeRepo('scripted');
  fs.mkdirSync(path.join(scripted, '.kickflip'));
  fs.writeFileSync(path.join(scripted, '.kickflip', 'test'), '#!/bin/sh\necho "args: $#"\necho "FAIL: login" >&2\nexit 3\n', { mode: 0o755 });
  git(scripted, 'add', '.kickflip');
  git(scripted, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'test script');
  const sites = Object.fromEntries([board('scripted', scripted), board('bare')]);
  const r = await runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, eases });
  assert.deepEqual(r.runs.map((x) => [x.route, x.ok]), [['scripted', false], ['bare', false]]);
  const [filed] = asks(sites.scripted.dir);
  assert.match(filed.data.text, /^Nightly full suite failed on main at [0-9a-f]{7,}: \.kickflip\/test exited 3\.\n/);
  assert.match(filed.data.text, /- args: 0\n- FAIL: login\n/);
  assert.equal(r.runs[1].error, "no test command for bare: add an executable .kickflip/test, or write kickflip's with board.mjs script set test, handed the base; one that exits 0 lands untested");
});

// [The nightly full suite runs every board's main and files a task on failure](../docs/adr/2026-11-15-2300-the-nightly-full-suite-runs-every-boards-main-and-files-a-task-on-failure.md)
// A hub that stops aborts its signal; the hub that comes up next checks again, from the file alone.
function fresh(...names) {
  fs.rmSync(suiteStateFile(), { force: true });
  return Object.fromEntries(names.map((n) => board(n)));
}
const which = (dir) => fs.readFileSync(path.join(dir, 'which.txt'), 'utf8');
const state = () => JSON.parse(fs.readFileSync(suiteStateFile(), 'utf8'));
// runTests as the hub's: it answers for the board. For one in `stops` the hub stops under it, which cuts its run off;
// for one in `ends` the hub stops the moment its tests end.
function runner(answers = {}, { stops = [], ends = [] } = {}) {
  const ran = [];
  const hub = new AbortController();
  const runTests = async (dir) => {
    const name = which(dir);
    ran.push(name);
    if (stops.includes(name)) { hub.abort(); hub.signal.throwIfAborted(); }
    if (ends.includes(name)) hub.abort();
    return answers[name] ?? passing;
  };
  return { ran, runTests, signal: hub.signal };
}
const night = (sites, { ran: _, ...run }, now = t(3)) => runNightlySuite({ now, settings: DEFAULTS, manifest: { sites }, eases, ...run });
const note = (now) => overnightJobs(undefined, now).find((j) => j.id === 'suite').note;

test('a hub that stops while the nightly run waits in line takes it out of the line, files nothing and counts no start, and the next check runs it', async (context) => {
  const sites = fresh('queued');
  const over = Promise.withResolvers();
  const began = Promise.withResolvers();
  const ahead = holdingTurn('#9', () => { began.resolve(null); return over.promise; });
  await began.promise;
  const lines = [];
  const suite = suiteRunner((line) => lines.push(line));
  // The run waits behind #9 once it watches that run's file.
  const waits = Promise.withResolvers();
  const { watch } = fs;
  const mocked = context.mock.method(fs, 'watch', (file, ...rest) => {
    if (String(file).includes('landtest.running')) { mocked.mock.restore(); waits.resolve(null); }
    return watch(file, ...rest);
  });
  const run = suite.run({ now: t(3), settings: DEFAULTS, manifest: { sites }, eases });
  await waits.promise;
  assert.equal((await waitingNow()).length, 1);
  suite.stop();
  await run;
  assert.deepEqual([(await waitingNow()).length, lines], [0, ['nightly suite stopped with the hub']]);
  over.resolve(null);
  await ahead;
  assert.deepEqual(state().tonight.runs, {});
  assert.equal(note(t(3, 30)), "tonight's is still waiting or running");
  assert.equal(note(t(9)), "last night's didn't finish");

  const next = runner();
  const r = await night(sites, next, t(3, 15));
  assert.deepEqual([next.ran, r.night, r.runs], [['queued'], '2026-10-14', [{ route: 'queued', ok: true }]]);
  assert.equal(state().tonight, undefined);
  assert.equal(state().last.at, t(3).toISOString(), 'the night is as it began');
  assert.equal(note(t(3, 30)), undefined);
  assert.equal(await night(sites, runner(), t(4)), null, 'the night is done');
});

// [A nightly run's result is saved before it gives its turn back](../docs/adr/2026-12-26-1207-a-nightly-runs-result-is-saved-before-it-gives-its-turn-back.md)
test("a hub restart waiting in line takes the turn as the tests end and finds the result saved, and the next hub doesn't run them again", async (context) => {
  const repo = makeRepo('gated');
  // The test script reads a pipe, so the tests run until this test closes it.
  const gate = path.join(home, 'gate');
  execFileSync('mkfifo', [gate]);
  fs.mkdirSync(path.join(repo, '.kickflip'));
  fs.writeFileSync(path.join(repo, '.kickflip', 'test'), `#!/bin/sh\ncat "${gate}"\n`, { mode: 0o755 });
  git(repo, 'add', '.kickflip');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'test script');
  fs.rmSync(suiteStateFile(), { force: true });
  const sites = Object.fromEntries([board('gated', repo)]);
  // The run removes its checkout after it gives its turn back and before it finishes the night. It waits there, on a
  // pipe too, until the restart has had the turn, so the night can't close first however late the restart hears of it.
  const removal = path.join(home, 'removal');
  execFileSync('mkfifo', [removal]);
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"worktree remove"*) cat "${removal}";; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${bin}${path.delimiter}${PATH}`;
  context.after(() => { process.env.PATH = PATH; });
  const hub = new AbortController();
  const cut = assert.rejects(runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, eases, signal: hub.signal }), { name: 'AbortError' });
  const tests = await fs.promises.open(gate, 'w'); // opens once the script reads it
  const queued = Promise.withResolvers();
  let found;
  const restart = holdingTurn('the hub', () => { found = state(); hub.abort(); }, { kind: 'restart', onWait: () => queued.resolve(null) });
  await queued.promise;
  await tests.close();
  await restart;
  await (await fs.promises.open(removal, 'w')).close();
  await cut;
  assert.deepEqual(Object.values(found.tonight.runs).map((x) => x.ok), [true], 'saved by the time the restart has the turn');

  const next = runner();
  await night(sites, next, t(3, 15));
  assert.deepEqual([next.ran, passed(sites.gated.dir).length], [[], 1]);
});

test("a hub that stops the moment the tests end keeps the result: the next hub tells the board and doesn't run it again", async () => {
  const sites = fresh('ended');
  const first = runner({ ended: failing }, { ends: ['ended'] });
  await assert.rejects(night(sites, first), { name: 'AbortError' });
  assert.equal(asks(sites.ended.dir).length, 0, 'a stopping hub tells no board');

  const next = runner();
  const r = await night(sites, next, t(3, 15));
  assert.deepEqual(next.ran, []);
  assert.equal(asks(sites.ended.dir).length, 1);
  assert.deepEqual(r.runs.map((x) => [x.route, x.ok]), [['ended', false]]);
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test('the nightly run waits for a busy host once its turn comes, before it counts a start', async () => {
  const sites = fresh('waits');
  const next = runner();
  const seen = [];
  await runNightlySuite({ now: t(3), settings: DEFAULTS, manifest: { sites }, ...next, eases: async () => { seen.push((await runningNow()).length, state().tonight.runs, [...next.ran]); } });
  assert.deepEqual([seen, next.ran], [[1, {}, []], ['waits']]);
});

test('a restart between two boards runs the second alone, and a restart mid-run is no failure', async () => {
  const sites = fresh('first', 'second');
  const cut = runner({}, { stops: ['second'] });
  await assert.rejects(night(sites, cut), { name: 'AbortError' });
  assert.deepEqual(cut.ran, ['first', 'second']);
  assert.equal(asks(sites.second.dir).length, 0, "the cut-off run's failure is the stop's own");

  const next = runner();
  const r = await night(sites, next, t(3, 15));
  assert.deepEqual(next.ran, ['second']);
  assert.deepEqual(r.runs, [{ route: 'first', ok: true }, { route: 'second', ok: true }]);
  assert.deepEqual([passed(sites.first.dir).length, passed(sites.second.dir).length], [1, 1]);
});

test('after three starts with no result the board is recorded and filed as failed, and the rest still run', async () => {
  const sites = fresh('hog', 'calm');
  for (let i = 0; i < 3; i++) await assert.rejects(night(sites, runner({}, { stops: ['hog'] })), { name: 'AbortError' });
  const next = runner();
  const r = await night(sites, next);
  assert.deepEqual(next.ran, ['calm']);
  const [filed] = asks(sites.hog.dir);
  assert.match(filed.data.text, /^Nightly full suite failed on main at [0-9a-f]{7,}: it started 3 times tonight with no result\./);
  assert.deepEqual(r.runs.map((x) => [x.route, x.ok]), [['hog', false], ['calm', true]]);
  assert.match(r.runs[0].href, /^\/hog\/#selectedCard=/);
});

test('boards on one ref are each told across a restart, and a failure is filed once', async () => {
  const repo = makeRepo('both');
  fs.rmSync(suiteStateFile(), { force: true });
  const sites = Object.fromEntries([board('early', repo), board('late', repo)]);
  const events = path.join(sites.late.dir, 'data/events.jsonl');
  fs.writeFileSync(events, '');
  const first = runner();
  await unreadable(events, () => assert.rejects(night(sites, first), /late: .*can't be read/));
  assert.deepEqual([passed(sites.early.dir).length, passed(sites.late.dir).length], [1, 0]);
  const next = runner();
  await night(sites, next);
  assert.deepEqual([first.ran, next.ran], [['both'], []], 'the shared run happens once');
  assert.deepEqual([passed(sites.early.dir).length, passed(sites.late.dir).length], [1, 1]);

  const broken = fresh('broken');
  await night(broken, runner({ broken: failing }));
  // The hub went down after filing and before it saved the night as done.
  const { last: _, ...saved } = state();
  const key = `${path.join(home, 'repos', 'broken')}\0refs/heads/main`;
  fs.writeFileSync(suiteStateFile(), JSON.stringify({ ...saved, tonight: { at: t(3).toISOString(), runs: { [key]: { route: 'broken', starts: 1, sha: 'abc1234', ok: false, text: 'x' } } } }));
  const r = await night(broken, runner());
  assert.equal(asks(broken.broken.dir).length, 1);
  assert.equal(r.runs[0].href, `/broken/#selectedCard=${encodeURIComponent(`ask:${asks(broken.broken.dir)[0].id}`)}`);
});

test("an unfinished night isn't run by day, and a new night starts clean", async () => {
  const sites = fresh('daily');
  for (let i = 0; i < 3; i++) await assert.rejects(night(sites, runner({}, { stops: ['daily'] })), { name: 'AbortError' });
  assert.equal(await night(sites, runner(), t(9)), null);
  const next = runner();
  const r = await night(sites, next, t(3, 0, 15));
  assert.deepEqual([next.ran, r.night, r.runs], [['daily'], '2026-10-15', [{ route: 'daily', ok: true }]]);
  assert.equal(asks(sites.daily.dir).length, 0);
});

test("a record kept before nights were resumed reads as that night finished", async () => {
  const sites = fresh('old');
  fs.writeFileSync(suiteStateFile(), JSON.stringify({ night: '2026-10-14' }));
  assert.equal(await night(sites, runner()), null);
});
