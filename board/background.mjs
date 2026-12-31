// docs/adr/2026-11-18-0400-builds-run-at-background-priority.md
// The one seam every process the board starts for building goes through: agents (agents.mjs launchAgent, which skips it
// while Hub settings' Agents priority is Normal) and the jobs that take the host's turn, test runs (test-runs.mjs),
// Builds (hub/try.mjs) and `turn` commands (turn.mjs), each through turn-line.mjs turnArgv at Hub settings' Builds and
// test suites priority, whatever the priority of the process starting it
// (docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md). Each wrapper execs the
// command, so the process keeps the pid and process group spawn gives it. It reads no setting, as the shared test
// helpers reach it (shared/chrome.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

// → the executable file command names, a path or a name looked up on PATH, or null when there is none
export function onPath(command, PATH = process.env.PATH || '') {
  const runnable = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  if (command.includes('/')) return runnable(command) ? command : null;
  for (const dir of PATH.split(':').filter(Boolean)) {
    const file = path.join(dir, command);
    if (runnable(file)) return file;
  }
  return null;
}

/** @returns {Promise<boolean>} */
const scopeStarts = (options) => new Promise((resolve) => {
  execFile('systemd-run', ['--user', '--scope', '-q', ...options, 'true'], { timeout: 3000 }, (error) => resolve(!error));
});

// → the options a systemd user scope on this host needs to hand its command the arguments as they are, or false where
// no scope starts. A current systemd-run expands $ in them unless told not to; one before 254 refuses the flag and
// expands nothing in a scope. starts: whether a scope running `true` with these options exits 0, which needs
// systemd-run and a user manager to reach.
// [A systemd scope passes a command's arguments as they are](../docs/adr/2026-12-21-2105-a-systemd-scope-passes-a-commands-arguments-as-they-are.md)
export async function scopeOptions(starts = scopeStarts) {
  for (const options of [['--expand-environment=no'], []]) if (await starts(options)) return options;
  return false;
}

// scopeOptions, asked once per process.
/** @type {ReturnType<typeof scopeOptions> | undefined} */
let scopes;
export function userScopes() {
  scopes ??= scopeOptions();
  return scopes;
}

// argv wrapped to run at background priority on platform: macOS's background QoS (efficiency cores, throttled disk),
// a systemd user scope at a fifth of the default CPU and IO weight where one starts (scopes), else nice 19.
// → the argv to spawn
export async function backgroundArgv(argv, { platform = process.platform, scopes = userScopes } = {}) {
  if (platform === 'darwin') return ['taskpolicy', '-b', ...argv];
  const options = platform === 'linux' && await scopes();
  if (options) return ['systemd-run', '--user', '--scope', '-q', ...options, '-p', 'CPUWeight=20', '-p', 'IOWeight=20', ...argv];
  return ['nice', '-n', '19', ...argv];
}

// setpriority(PRIO_DARWIN_PROCESS, self, 0), by syscall number, which node has no call for, then exec of the command.
// macOS lets only a process lift the background priority it inherited: taskpolicy -B on its pid leaves it there.
const LIFT = 'syscall(96, 4, 0, 0) == 0 or die "cannot leave background priority: $!\\n"; exec { $ARGV[0] } @ARGV; die "cannot run $ARGV[0]: $!\\n"';

// argv wrapped to run at a chosen priority on platform: background (backgroundArgv), or normal, where on macOS it first
// leaves the background priority a Background agent starting it passes down, and elsewhere it runs at its starter's
// priority. atLaunchPriority: the process starting it was itself launched at the priority asked for (agents.mjs
// launchAgent for a Codex builder, whose sandbox refuses the lift), so it runs bare.
// → the argv to spawn
export async function priorityArgv(argv, { normal, platform = process.platform, scopes = userScopes, atLaunchPriority = false }) {
  if (atLaunchPriority) return argv;
  if (!normal) return backgroundArgv(argv, { platform, scopes });
  return platform === 'darwin' ? ['/usr/bin/perl', '-e', LIFT, ...argv] : argv;
}
