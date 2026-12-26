import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('main-ci-');
process.env.HOME = home;
const { runMainCI, mainCIFile } = await import('./main-ci.mjs');
const { runsVerdict } = await import('../shared/ci-runs.mjs');
// The stored faults, {} before the first.
const faults = () => (fs.existsSync(mainCIFile()) ? JSON.parse(fs.readFileSync(mainCIFile(), 'utf8')) : {});

const run = (id, workflowName, conclusion, createdAt, status = 'completed') => ({ databaseId: id, workflowName, status, conclusion, url: `https://github.com/o/r/actions/runs/${id}`, createdAt, headSha: `sha${id}` });
const LOG = [
  "test\tTest\t2026-12-17T03:10:35.9296Z not ok 2298 - the owner's last answer leaves it discussing",
  'test\tTest\t2026-12-17T03:10:35.9358Z   ---',
  "test\tTest\t2026-12-17T03:10:35.9360Z   location: '/home/runner/work/kickflip/kickflip/board/server.test.mjs:148:1'",
].join('\n');

// Two boards on o/r's main and one on o/other, and an exec standing in for gh (runs by repo, logs by run id), with no
// fault standing.
function world() {
  fs.rmSync(path.join(home, '.claude', 'kickflip', 'main-ci.json'), { force: true });
  const runs = { 'o/r': [], 'o/other': [] };
  const logs = {};
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (args[0] === 'run' && args[1] === 'list') return JSON.stringify(runs[args[args.indexOf('--repo') + 1]]);
    if (args[0] === 'run' && args[1] === 'view') return logs[args[2]] ?? '';
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  const boards = [
    { route: 'app', github: 'o/r', branch: 'main' },
    { route: 'app-two', github: 'o/r', branch: 'main' },
    { route: 'other', github: 'o/other', branch: 'main' },
    { route: 'local', branch: 'main' },
  ];
  const check = async () => { const failed = []; await runMainCI(boards, failed, { exec, now: new Date('2026-12-17T03:20:00Z') }); return failed; };
  return { runs, logs, calls, check };
}

// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
test("the newest run of each workflow decides: none, running while one is going, failed when one failed, else passed", () => {
  assert.deepEqual(runsVerdict([]), { state: 'none' });
  const passed = run(1, 'test', 'success', '2026-12-17T01:00:00Z');
  const failed = run(2, 'test', 'failure', '2026-12-17T02:00:00Z');
  const going = run(3, 'test', '', '2026-12-17T03:00:00Z', 'in_progress');
  assert.deepEqual(runsVerdict([passed]), { state: 'passed', run: passed });
  assert.deepEqual(runsVerdict([failed, passed]), { state: 'failed', run: failed });
  assert.deepEqual(runsVerdict([passed, failed, going]), { state: 'running', run: going });
  const other = run(4, 'lint', 'success', '2026-12-17T04:00:00Z');
  assert.deepEqual(runsVerdict([other, failed]), { state: 'failed', run: failed }, 'a passing workflow never hides a failed one');
});

// [A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)
test("a cancelled run is no result: the newest run that wasn't cancelled speaks for its workflow, and a workflow with only cancelled runs never reads as passed", () => {
  const passed = run(1, 'test', 'success', '2026-12-17T01:00:00Z');
  const failed = run(2, 'test', 'failure', '2026-12-17T02:00:00Z');
  const cancelled = run(3, 'test', 'cancelled', '2026-12-17T03:00:00Z');
  const going = run(4, 'test', '', '2026-12-17T04:00:00Z', 'in_progress');
  assert.deepEqual(runsVerdict([cancelled, passed]), { state: 'passed', run: passed });
  assert.deepEqual(runsVerdict([cancelled, failed]), { state: 'failed', run: failed });
  assert.deepEqual(runsVerdict([cancelled, going]), { state: 'running', run: going });
  assert.deepEqual(runsVerdict([cancelled]), { state: 'cancelled', run: cancelled });
  const lint = (conclusion, status) => run(5, 'lint', conclusion, '2026-12-17T05:00:00Z', status);
  assert.deepEqual(runsVerdict([cancelled, lint('success')]), { state: 'cancelled', run: cancelled }, 'a passing workflow never hides a cancelled one');
  assert.equal(runsVerdict([cancelled, lint('failure')]).state, 'failed');
  assert.equal(runsVerdict([cancelled, lint('', 'queued')]).state, 'running');
  for (const conclusion of ['timed_out', 'startup_failure', 'action_required']) assert.equal(runsVerdict([run(6, 'test', conclusion, '2026-12-17T06:00:00Z')]).state, 'failed', conclusion);
});

test('a cancelled run on main opens no fault, keeps one that stands, and a run that passed before it still clears one', async () => {
  const w = world();
  const cancelled = run(61, 'test', 'cancelled', '2026-12-17T03:12:00Z');
  w.runs['o/r'] = [cancelled, run(62, 'test', '', '2026-12-17T03:13:00Z', 'in_progress')];
  assert.deepEqual(await w.check(), []);
  assert.deepEqual(faults(), {}, 'the run that took over is still going');

  const failed = run(60, 'test', 'failure', '2026-12-17T03:10:00Z');
  w.runs['o/r'] = [failed];
  await w.check();
  const red = faults();
  assert.equal(red['o/r@main'].url, failed.url);
  w.runs['o/r'] = [cancelled, failed];
  await w.check();
  assert.deepEqual(faults(), red, 'the failure before it still speaks');
  w.runs['o/r'] = [cancelled];
  await w.check();
  assert.deepEqual(faults(), red, 'no run with a result in what was read');
  w.runs['o/r'] = [cancelled, run(59, 'test', 'success', '2026-12-17T03:11:00Z'), failed];
  await w.check();
  assert.deepEqual(faults(), {});
  assert.equal(w.calls.filter((c) => c.includes('run view 61')).length, 0);
});

test("a failed run on a board repo's main opens one fault naming the run and its first failing test, however many boards share it, and a green run clears it", async () => {
  const w = world();
  w.runs['o/r'] = [run(10, 'test', 'success', '2026-12-17T01:00:00Z')];
  assert.deepEqual(await w.check(), []);
  assert.deepEqual(w.calls.filter((c) => c.includes('run list')), [
    'gh run list --repo o/r --branch main --event push --limit 20 --json databaseId,workflowName,headSha,status,conclusion,url,createdAt',
    'gh run list --repo o/other --branch main --event push --limit 20 --json databaseId,workflowName,headSha,status,conclusion,url,createdAt',
  ], 'once per repo and branch, however many boards share it; none for a board with no GitHub repo');
  assert.deepEqual(faults(), {});

  w.runs['o/r'].push(run(11, 'test', 'failure', '2026-12-17T03:10:00Z'));
  w.logs['11'] = LOG;
  assert.deepEqual(await w.check(), []);
  const red = { repo: 'o/r', branch: 'main', workflow: 'test', url: 'https://github.com/o/r/actions/runs/11', failure: "the owner's last answer leaves it discussing (board/server.test.mjs:148)", since: '2026-12-17T03:20:00.000Z', failed_since: '2026-12-17T03:20:00.000Z', board: 'app' };
  assert.deepEqual(faults(), { 'o/r@main': red });

  w.runs['o/r'].push(run(12, 'test', '', '2026-12-17T03:30:00Z', 'in_progress'));
  await w.check();
  assert.equal(faults()['o/r@main'].url, red.url, 'a run still going leaves the last result standing');
  w.runs['o/r'].push(run(13, 'test', 'failure', '2026-12-17T03:40:00Z'));
  await w.check();
  assert.equal(faults()['o/r@main'].url, 'https://github.com/o/r/actions/runs/13', 'a newer failed run takes its place');
  assert.equal(faults()['o/r@main'].failure, null, 'its log names no test');
  const logReads = w.calls.filter((c) => c.includes('run view')).length;
  await w.check();
  assert.equal(w.calls.filter((c) => c.includes('run view')).length, logReads, "a run's log is read once");

  w.runs['o/r'].push(run(14, 'test', 'success', '2026-12-17T04:00:00Z'));
  await w.check();
  assert.deepEqual(faults(), {}, 'a green run clears it');
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a faults file that can't be read is left as it is, and the next check updates it", async () => {
  const w = world();
  w.runs['o/r'] = [run(30, 'test', 'failure', '2026-12-17T03:10:00Z')];
  await w.check();
  const before = faults();
  w.runs['o/r'] = [run(31, 'test', 'success', '2026-12-17T03:15:00Z')];
  const failed = await unreadable(mainCIFile(), () => w.check());
  assert.match(failed.join('\n'), /^main-ci\.json can't be read, so this check waits for its next try: EACCES/);
  assert.deepEqual(faults(), before);
  assert.deepEqual(await w.check(), []);
  assert.deepEqual(faults(), {});
});

test("a gh that can't read the runs says so and leaves the fault as it stood", async () => {
  const w = world();
  w.runs['o/r'] = [run(20, 'test', 'failure', '2026-12-17T03:10:00Z')];
  await w.check();
  const before = faults();
  assert.deepEqual(Object.keys(before), ['o/r@main']);
  const exec = async () => { throw new Error('gh run failed: HTTP 502'); };
  const failed = [];
  await runMainCI([{ route: 'app', github: 'o/r', branch: 'main' }, { route: 'app-two', github: 'o/r', branch: 'main' }], failed, { exec, now: new Date('2026-12-17T03:30:00Z') });
  assert.deepEqual(failed, ["o/r: could not read main's runs: gh run failed: HTTP 502"]);
  assert.deepEqual(faults(), before);
});

// [A failing main waits on one board's orchestrator](../docs/adr/2026-12-25-1700-a-failing-main-waits-on-one-boards-orchestrator.md)
// A check of boards (routes, all on o/r) whose newest run is world w's, at 03:<min>. → the fault
const checked = async (w, min, routes = ['app']) => {
  const exec = async (cmd, args) => (args[1] === 'list' ? JSON.stringify(w.runs['o/r']) : w.logs[args[2]] ?? '');
  await runMainCI(routes.map((route) => ({ route, github: 'o/r' })), [], { exec, now: new Date(`2026-12-17T03:${min}:00Z`) });
  return faults()['o/r@main'];
};

test('a newer run of the same failing test keeps when it began, and another failing test begins again', async () => {
  const w = world();
  for (const [id, name] of Object.entries({ 40: 'a', 41: 'a', 42: 'b' })) w.logs[id] = LOG.replace("the owner's last answer leaves it discussing", name);
  const after = async (id, min) => { w.runs['o/r'] = [run(id, 'test', 'failure', `2026-12-17T03:${min}:00Z`)]; return checked(w, min); };
  await after(40, 20);
  assert.equal((await after(41, 25)).failed_since, '2026-12-17T03:20:00.000Z');
  const fault = await after(42, 30);
  assert.deepEqual([fault.failed_since, fault.since], ['2026-12-17T03:30:00.000Z', '2026-12-17T03:20:00.000Z']);
});

test('one board is told of a repo: the first the hub lists, kept while it is still on the repo', async () => {
  const w = world();
  w.runs['o/r'] = [run(50, 'test', 'failure', '2026-12-17T03:10:00Z')];
  const told = async (...routes) => (await checked(w, 20, routes)).board;
  assert.equal(await told('app', 'app-two'), 'app');
  assert.equal(await told('new', 'app'), 'app');
  assert.equal(await told('new', 'app-two'), 'new');
});
