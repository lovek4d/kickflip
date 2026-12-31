// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// Every temp folder kickflip makes is under ~/.claude/kickflip/tmp, in a run folder named by the process it belongs to:
// run-<pid>-<six characters>. The process removes it as it ends, or the board an agent's (removeRunDirs), and the hub's
// sweep (hub/temp-sweep.mjs) removes one whose process is gone, however it ended. Names are short, as a unix socket path in a run folder (Chrome's, a test's)
// has room for about 100 characters.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const tmpHome = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'tmp');
const NAME = /^run-(\d+)-\w{6}$/;
export const isRunDir = (dir) => NAME.test(path.basename(dir)) && path.dirname(dir).endsWith(path.join('/', '.claude', 'kickflip', 'tmp'));

const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// Whether the process a run folder is named by is gone.
export const isDeadRunDir = (dir) => isRunDir(dir) && !lives(Number(NAME.exec(path.basename(dir))[1]));

// → the run folders under home whose process is gone
export function deadRunDirs(home = os.homedir()) {
  let names = [];
  try { names = fs.readdirSync(tmpHome(home)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.map((name) => path.join(tmpHome(home), name)).filter(isDeadRunDir);
}

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
// Removes the run folders of pids, but for a process that lives. One that can't be removed is left to the hub's sweep.
/** @param {number[]} pids @param {string} [home] */
export async function removeRunDirs(pids, home) {
  const theirs = deadRunDirs(home).filter((dir) => pids.includes(Number(NAME.exec(path.basename(dir))[1])));
  await Promise.all(theirs.map((dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 })
    .catch((e) => console.error(`${dir} is left to the hub's sweep: ${e.message}`))));
}

// → a new run folder of this process's, which the caller removes
export function makeRunDir() {
  fs.mkdirSync(tmpHome(), { recursive: true });
  return fs.mkdtempSync(path.join(tmpHome(), `run-${process.pid}-`));
}

// Whether this process's temp dir is a run folder: its own, or that of the test run or agent it runs in. A process that
// outlived its agent can have one the sweep has removed.
export const inOneNow = () => isRunDir(os.tmpdir()) && fs.existsSync(os.tmpdir());

// → the run folder this process puts its temp folders in: the one it runs in, else one of its own, made once and
// removed as the process exits.
let own;
export function runDir() {
  if (inOneNow()) return os.tmpdir();
  if (!own) {
    own = makeRunDir();
    process.on('exit', () => fs.rmSync(own, { recursive: true, force: true }));
  }
  return own;
}

// argv wrapped to run with a run folder of its own as its TMPDIR, for an agent, whose every Chrome and scratch folder
// then goes with it. The shell names the folder by its own pid and execs the command, which keeps that pid.
// KICKFLIP_HOST_TMPDIR holds the TMPDIR the starter had, empty for none. → the argv to spawn
const IN_RUN_DIR = 'if d=$(mktemp -d "$0/run-$$-XXXXXX"); then export KICKFLIP_HOST_TMPDIR="${KICKFLIP_HOST_TMPDIR-$TMPDIR}" TMPDIR="$d"; fi; exec "$@"';
export function inRunDir(argv) {
  fs.mkdirSync(tmpHome(), { recursive: true });
  return ['/bin/sh', '-c', IN_RUN_DIR, tmpHome(), ...argv];
}

// env with the TMPDIR from before inRunDir: for a land, which outlives the agent that started it, and for a repo's own
// test script, whose tools keep caches in the host's temp dir from run to run.
/** @param {NodeJS.ProcessEnv} env @returns {NodeJS.ProcessEnv} */
export function hostTmpEnv({ KICKFLIP_HOST_TMPDIR: host, ...env }) {
  if (host === undefined) return env;
  const { TMPDIR: _, ...rest } = env;
  return host ? { ...rest, TMPDIR: host } : rest;
}
