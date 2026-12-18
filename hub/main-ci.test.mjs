import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = tempDir('main-ci-');
process.env.HOME = home;
const { runMainCI, mainRedRoutes } = await import('./main-ci.mjs');
const { runsVerdict } = await import('../shared/ci-runs.mjs');
const { sidebarSites, heldSite } = await import('./home.mjs');

const run = (id, workflowName, conclusion, createdAt, status = 'completed') => ({ databaseId: id, workflowName, status, conclusion, url: `https://github.com/o/r/actions/runs/${id}`, createdAt, headSha: `sha${id}` });
const LOG = [
  "test\tTest\t2026-12-17T03:10:35.9296Z not ok 2298 - the owner's last answer leaves it discussing",
  'test\tTest\t2026-12-17T03:10:35.9358Z   ---',
  "test\tTest\t2026-12-17T03:10:35.9360Z   location: '/home/runner/work/kickflip/kickflip/board/server.test.mjs:148:1'",
].join('\n');

// Two boards on o/r's main and one on o/other, an exec standing in for gh (runs by repo, logs by run id) and a push that
// records what it sends, with no fault standing.
function world() {
  fs.rmSync(path.join(home, '.claude', 'kickflip', 'main-ci.json'), { force: true });
  const runs = { 'o/r': [], 'o/other': [] };
  const logs = {};
  const calls = [];
  const pushes = [];
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (args[0] === 'run' && args[1] === 'list') return JSON.stringify(runs[args[args.indexOf('--repo') + 1]]);
    if (args[0] === 'run' && args[1] === 'view') return logs[args[2]] ?? '';
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  const push = async (payload, options) => { pushes.push({ payload, options }); };
  const boards = [
    { route: 'app', github: 'o/r', branch: 'main' },
    { route: 'app-two', github: 'o/r', branch: 'main' },
    { route: 'other', github: 'o/other', branch: 'main' },
    { route: 'local', branch: 'main' },
  ];
  const check = async () => { const failed = []; await runMainCI(boards, failed, { exec, push, now: new Date('2026-12-17T03:20:00Z') }); return failed; };
  return { runs, logs, calls, pushes, check };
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

test("a failed run on a board repo's main reddens each of its boards' rows naming the run and its first failing test, pushes once, and a green run clears it", async () => {
  const w = world();
  w.runs['o/r'] = [run(10, 'test', 'success', '2026-12-17T01:00:00Z')];
  assert.deepEqual(await w.check(), []);
  assert.deepEqual(w.calls.filter((c) => c.includes('run list')), [
    'gh run list --repo o/r --branch main --event push --limit 20 --json databaseId,workflowName,headSha,status,conclusion,url,createdAt',
    'gh run list --repo o/other --branch main --event push --limit 20 --json databaseId,workflowName,headSha,status,conclusion,url,createdAt',
  ], 'once per repo and branch, however many boards share it; none for a board with no GitHub repo');
  assert.deepEqual(mainRedRoutes(), new Map());

  w.runs['o/r'].push(run(11, 'test', 'failure', '2026-12-17T03:10:00Z'));
  w.logs['11'] = LOG;
  assert.deepEqual(await w.check(), []);
  const red = { repo: 'o/r', branch: 'main', routes: ['app', 'app-two'], workflow: 'test', url: 'https://github.com/o/r/actions/runs/11', failure: "the owner's last answer leaves it discussing (board/server.test.mjs:148)", since: '2026-12-17T03:20:00.000Z' };
  assert.deepEqual(mainRedRoutes(), new Map([['app', red], ['app-two', red]]));
  assert.equal(w.pushes.length, 1);
  assert.deepEqual(w.pushes[0].options, { kind: 'fault', immediate: true, at: new Date('2026-12-17T03:20:00Z') });
  assert.deepEqual(w.pushes[0].payload, {
    title: "o/r's main failed its test run",
    body: `First failing test: ${red.failure}. ${red.url}`,
    url: '/app/', tag: 'main-ci-o/r@main',
  });

  const sites = sidebarSites([{ route: 'app', title: 'App', state: 'up' }, { route: 'other', title: 'Other', state: 'up' }], new Map(), new Set(['app', 'other']), new Map(), new Map(), new Map(), mainRedRoutes());
  assert.deepEqual(sites[0].sub.status, { shape: 'dot', colour: 'red', word: `main failed test: ${red.failure}`, since: red.since });
  assert.equal(sites[1].sub, null, 'a board on another repo stays calm');
  assert.equal(heldSite(sites[0], true, null).sub.status.colour, 'red', "a pause never hides it (AGENTS.md's colour order)");

  w.runs['o/r'].push(run(12, 'test', '', '2026-12-17T03:30:00Z', 'in_progress'));
  await w.check();
  assert.equal(mainRedRoutes().get('app')?.url, red.url, 'a run still going leaves the last result standing');
  w.runs['o/r'].push(run(13, 'test', 'failure', '2026-12-17T03:40:00Z'));
  await w.check();
  assert.equal(mainRedRoutes().get('app')?.url, 'https://github.com/o/r/actions/runs/13', 'a newer failed run takes its place');
  assert.equal(mainRedRoutes().get('app')?.failure, null, 'its log names no test');
  assert.equal(w.pushes.length, 1, 'one push while main stays red');
  const logReads = w.calls.filter((c) => c.includes('run view')).length;
  await w.check();
  assert.equal(w.calls.filter((c) => c.includes('run view')).length, logReads, "a run's log is read once");

  w.runs['o/r'].push(run(14, 'test', 'success', '2026-12-17T04:00:00Z'));
  await w.check();
  assert.deepEqual(mainRedRoutes(), new Map(), 'a green run clears it');
  assert.equal(w.pushes.length, 1, 'nothing pushes on clearing');
  w.runs['o/r'].push(run(15, 'test', 'failure', '2026-12-17T05:00:00Z'));
  await w.check();
  assert.equal(w.pushes.length, 2, 'main going red again pushes again');
});

test("a gh that can't read the runs says so and leaves the fault as it stood", async () => {
  const w = world();
  w.runs['o/r'] = [run(20, 'test', 'failure', '2026-12-17T03:10:00Z')];
  await w.check();
  const before = mainRedRoutes();
  assert.equal(before.size, 2);
  const exec = async () => { throw new Error('gh run failed: HTTP 502'); };
  const failed = [];
  await runMainCI([{ route: 'app', github: 'o/r', branch: 'main' }, { route: 'app-two', github: 'o/r', branch: 'main' }], failed, { exec, push: async () => {}, now: new Date('2026-12-17T03:30:00Z') });
  assert.deepEqual(failed, ["o/r: could not read main's runs: gh run failed: HTTP 502"]);
  assert.deepEqual(mainRedRoutes(), before);
});
