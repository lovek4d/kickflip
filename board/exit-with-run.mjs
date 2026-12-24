import './exit-with-starter.cjs';
import { GONE_WITHIN, killTestFile, processesUnder, stalledMessage } from './test-cut-off.mjs';

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Loaded through NODE_OPTIONS (test-runs.mjs nodeTests) into each test file's process of a run and every node process
// they start that keeps the environment, such as fake claude scripts, servers and keep-alive stand-ins. It exits the
// process once the process that started the run is gone (exit-with-starter.cjs), so a run that is killed or cut off
// leaves nothing running.

// docs/adr/2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md
// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
// A test file's process, one the runner started for a *.test.mjs file, fails once KICKFLIP_TEST_FILE_LIMIT ms pass with
// no test of it finishing, counted from its start until a test finishes and from its last finished test after: held
// open after its tests by a handle they left, stuck in a test waiting on a child, or stuck before its tests, which the
// runner's per-test timeout never bounds. A file still finishing tests runs on however long it takes. It writes the
// error (test-cut-off.mjs stalledMessage) naming the tests it is in, what holds it open and the commands its children
// still run, then kills itself with them (killTestFile), which the runner reports as that file's failure. The root's
// beforeEach and afterEach hooks, which every test of the file runs, track them.
// [A stuck test file's process is killed](../docs/adr/2026-12-24-0442-a-stuck-test-files-process-is-killed.md)
// A test the runner timed out can leave what it waited on, which holds the file open: from then on the file has
// GONE_WITHIN, not the whole limit, whenever no test of it is running.
const fileLimit = Number(process.env.KICKFLIP_TEST_FILE_LIMIT);
if (process.env.NODE_TEST_CONTEXT && process.argv[1]?.endsWith('.test.mjs')) {
  const running = new Set();
  let finished = false;
  let timedOut = false;
  const endAfter = (limit) => setTimeout(() => {
    const holding = [...new Set(process.getActiveResourcesInfo())].join(', ');
    const under = processesUnder(process.pid);
    process.stderr.write(stalledMessage({ limit, finished, running: [...running].map((t) => t.fullName), holding, waiting: under.map((p) => p.command) }));
    killTestFile(process.pid, under);
  }, limit).unref();
  const stalled = endAfter(fileLimit);
  let leftover;
  const { beforeEach, afterEach } = await import('node:test');
  beforeEach((t) => { running.add(t); clearTimeout(leftover); });
  afterEach((t) => {
    running.delete(t);
    finished = true;
    stalled.refresh();
    timedOut ||= t.signal.aborted;
    clearTimeout(leftover);
    if (timedOut && !running.size) leftover = endAfter(GONE_WITHIN);
  });
}
