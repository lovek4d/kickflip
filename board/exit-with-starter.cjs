// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Exits the process once the process that started the test run, KICKFLIP_TEST_RUN, is gone. The test runner takes it
// with --require (test-runs.mjs testArgs), as node loads no --import module in a test runner, and every other node
// process of the run through exit-with-run.mjs. Its check never holds a process open.
const run = Number(process.env.KICKFLIP_TEST_RUN);
const alive = () => { try { process.kill(run, 0); return true; } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'; } };
setInterval(() => { if (!alive()) process.exit(1); }, 1000).unref(); // poll: test-run-watch
