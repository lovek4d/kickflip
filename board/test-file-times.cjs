// docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md
// Writes when each test file of a run began and ended, a line each, in the run's KICKFLIP_TEST_TIMES (test-runs.mjs
// fileTimes), since the runner's TAP names no file for a passing test. The runner writes them from the file's process, so
// one that is killed has its end too: on Node 22 the per-test limit kills the whole file. test-runs.mjs testArgs gives it
// to the runner with --require, as node loads no --import module in a test runner. The runner passes the flag on to each
// test file's process, which writes nothing.
// [A stuck test file's process is killed](../docs/adr/2026-12-24-0442-a-stuck-test-files-process-is-killed.md)
// It also kills a test file's process that should have ended itself (exit-with-run.mjs) and hasn't, as one whose own code
// is blocked can't: once nothing has come from it, a finished test included, for its per-file limit and GONE_WITHIN more.
// [A test file the runner kills ends with what it started](../docs/adr/2026-12-24-1237-a-test-file-the-runner-kills-ends-with-what-it-started.md)
// Where the runner itself kills a test file's process, as Node 22 does at the per-test limit, what that started goes too.
const diagnostics = require('node:diagnostics_channel');
const fs = require('node:fs');

const times = process.env.KICKFLIP_TEST_TIMES;
if (times && process.execArgv.includes('--test')) {
  const cutOff = import('./test-cut-off.mjs');
  const endWithItsOwn = async (child) => {
    const { GONE_WITHIN, killTestFile, killedMessage, processesUnder } = await cutOff;
    if (child.exitCode !== null || child.signalCode !== null) return;
    // What the runner calls to end it. True tells the runner that the kill was sent.
    child.kill = () => { killTestFile(child.pid, processesUnder(child.pid)); return true; };
    const silent = Number(process.env.KICKFLIP_TEST_FILE_LIMIT) + GONE_WITHIN;
    const timer = setTimeout(() => {
      const under = processesUnder(child.pid);
      // Put into the file's own stderr, so the runner reports it as the file's words.
      child.stderr.unshift(killedMessage({ silent, waiting: under.map((p) => p.command) }));
      killTestFile(child.pid, under);
    }, silent);
    child.stdout.on('data', () => timer.refresh());
    child.once('exit', () => clearTimeout(timer));
  };
  diagnostics.subscribe('child_process', (message) => {
    const { process: child } = /** @type {{process: import('node:child_process').ChildProcess}} */ (message);
    const file = () => child.spawnargs.find((arg) => arg.endsWith('.test.mjs'));
    const tell = (state) => fs.appendFileSync(times, `${JSON.stringify({ file: file(), state, at: Date.now() })}\n`);
    child.once('spawn', () => {
      if (!file()) return;
      tell('began');
      child.once('exit', () => tell('ended'));
      endWithItsOwn(child);
    });
  });
}
