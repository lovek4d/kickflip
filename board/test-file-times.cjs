// docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md
// Writes when each test file of a run began and ended, a line each, in the run's KICKFLIP_TEST_TIMES (test-runs.mjs
// fileTimes), since the runner's TAP names no file for a passing test. The runner writes them from the file's process, so
// one that is killed has its end too: on Node 22 the per-test limit kills the whole file. test-runs.mjs testArgs gives it
// to the runner with --require, as node loads no --import module in a test runner. The runner passes the flag on to each
// test file's process, which writes nothing.
const diagnostics = require('node:diagnostics_channel');
const fs = require('node:fs');

const times = process.env.KICKFLIP_TEST_TIMES;
if (times && process.execArgv.includes('--test')) {
  diagnostics.subscribe('child_process', (message) => {
    const { process: child } = /** @type {{process: import('node:child_process').ChildProcess}} */ (message);
    const tell = (state) => {
      const file = child.spawnargs.find((arg) => arg.endsWith('.test.mjs'));
      if (file) fs.appendFileSync(times, `${JSON.stringify({ file, state, at: Date.now() })}\n`);
    };
    child.once('spawn', () => tell('began'));
    child.once('exit', () => tell('ended'));
  });
}
