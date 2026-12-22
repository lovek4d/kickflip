import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stalledMessage } from './test-cut-off.mjs';

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Loaded into every node process of a test run through NODE_OPTIONS (test-runs.mjs nodeTests): the runner, each test
// file, and every node process they start that keeps the environment, such as fake claude scripts, servers and
// keep-alive stand-ins. It exits the process once the process that started the run, KICKFLIP_TEST_RUN, is gone, so a
// run that is killed or cut off leaves nothing running. Its check never holds a process open.
const run = Number(process.env.KICKFLIP_TEST_RUN);
const alive = () => { try { process.kill(run, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
setInterval(() => { if (!alive()) process.exit(1); }, 1000).unref(); // poll: test-run-watch

// docs/adr/2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md
// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
// A test file's process, one the runner started for a *.test.mjs file, fails once KICKFLIP_TEST_FILE_LIMIT ms pass with
// no test of it finishing, counted from its start until a test finishes and from its last finished test after: held
// open after its tests by a handle they left, stuck in a test waiting on a child, or stuck before its tests, which the
// runner's per-test timeout never bounds. A file still finishing tests runs on however long it takes. It exits 1, which
// the runner reports as that file's failure, after the error (test-cut-off.mjs stalledMessage) naming the tests it is
// in, what holds it open and the commands its children still run. The root's beforeEach and afterEach hooks, which every
// test of the file runs, track them.
const fileLimit = Number(process.env.KICKFLIP_TEST_FILE_LIMIT);
if (process.env.NODE_TEST_CONTEXT && process.argv[1]?.endsWith('.test.mjs')) {
  const running = new Set();
  let finished = false;
  const stalled = setTimeout(() => {
    const holding = [...new Set(process.getActiveResourcesInfo())].join(', ');
    process.stderr.write(stalledMessage({ limit: fileLimit, finished, running: [...running].map((t) => t.fullName), holding, waiting: childCommands() }));
    process.exit(1);
  }, fileLimit).unref();
  // Its start and end, a line each in the run's KICKFLIP_TEST_TIMES (test-runs.mjs fileTimes): the TAP names no file for
  // a passing test. A run a test starts by hand has none.
  const times = process.env.KICKFLIP_TEST_TIMES;
  if (times) {
    const tell = (state) => fs.appendFileSync(times, `${JSON.stringify({ file: process.argv[1], state, at: Date.now() })}\n`);
    tell('began');
    process.once('exit', () => tell('ended'));
  }
  const { beforeEach, afterEach } = await import('node:test');
  beforeEach((t) => { running.add(t); });
  afterEach((t) => { running.delete(t); finished = true; stalled.refresh(); });
}

// The commands this process's descendants run, each cut to COMMAND_CAP characters, or none when ps can't answer. ps is
// cut off at an eighth of the per-file limit, so a ps that never answers adds little to it.
const COMMAND_CAP = 160;
const PS = process.env.KICKFLIP_PS ?? '/bin/ps';
const PS_TIMEOUT = Math.min(5000, fileLimit / 8);
function childCommands() {
  const r = spawnSync(PS, ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: PS_TIMEOUT });
  if (r.status !== 0) return [];
  const rows = r.stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, ppid, args]) => ({ pid: Number(pid), ppid: Number(ppid), args }));
  const mine = new Set([process.pid]);
  const found = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) if (mine.has(row.ppid) && !mine.has(row.pid) && row.pid !== r.pid) { mine.add(row.pid); found.push(row.args); grew = true; }
  }
  return found.map((args) => (args.length > COMMAND_CAP ? `${args.slice(0, COMMAND_CAP - 1)}…` : args));
}
