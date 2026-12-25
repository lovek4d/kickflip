import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { inOneNow, makeRunDir } from './run-dir.mjs';

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// A test's temp dir under os.tmpdir(), named prefix and six random characters. Every dir made here goes as the test
// process exits, after every test's own cleanup has stopped what used it, or as SIGTERM or SIGINT ends it: the signal is
// raised again once the dirs are gone, so the process still ends by it unless another listener of the process takes
// it. A process killed outright leaves its dirs in its run folder (run-dir.mjs), which goes with its test run
// (board/test-runs.mjs nodeTests) or by the hub's sweep. board/temp-dirs.test.mjs fails a test source that makes a temp
// dir any other way.
const made = [];
// A test file run by hand, outside a test run or an agent, has a run folder of its own as its TMPDIR.
if (!inOneNow()) {
  process.env.TMPDIR = makeRunDir();
  made.push(process.env.TMPDIR);
}
// What a test starts stays in the run folder: with this kept, a land would go back to the host's temp dir (run-dir.mjs hostTmpEnv).
delete process.env.KICKFLIP_HOST_TMPDIR;
// Only a test makes a dir here, so a process that does has no board of the live ones to share a port with: the hub's
// freePort (hub/board-site.mjs) starts from this port, in a range no live board uses, and child processes inherit it
// (docs/adr/2026-12-18-1500-a-board-refuses-an-event-meant-for-another-board.md).
process.env.KICKFLIP_FIRST_SITE_PORT ||= '14600';
// A dir that will not go is named with what is left in it, and the process exits 1. The run folder goes last.
const removeMade = () => {
  for (const dir of made.splice(0).reverse()) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      let left;
      try { left = fs.readdirSync(dir, { recursive: true }).join(', '); } catch (listError) { left = listError.message; }
      console.error(`temp dir ${dir} would not go (${error.code}); left in it: ${left}`);
      process.exitCode = 1;
    }
  }
};
process.on('exit', removeMade);
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    removeMade();
    if (!process.listenerCount(signal)) process.kill(process.pid, signal);
  });
}

export function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

// docs/adr/2026-12-24-1822-a-test-process-has-a-home-of-its-own.md
// A test process has a scratch HOME, so it reads none of the account's usage, settings or machine state, with a git
// identity of its own. KICKFLIP_TEST_HOME, which the processes it starts inherit, keeps them in the HOME they are given.
if (!process.env.KICKFLIP_TEST_HOME) {
  process.env.HOME = process.env.KICKFLIP_TEST_HOME = fs.realpathSync(tempDir('home-'));
  fs.writeFileSync(path.join(process.env.HOME, '.gitconfig'), '[user]\n\tname = kickflip test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n');
}
