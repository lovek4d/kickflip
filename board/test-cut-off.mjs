// Ending a test file's process that is stuck, and the words it fails with: exit-with-run.mjs ends its own process,
// test-file-times.cjs one of its run's.
import { spawnAndWait } from '../shared/waiting-command.mjs';

// [A stuck test file's process is killed](../docs/adr/2026-12-24-0442-a-stuck-test-files-process-is-killed.md)
// How long a test file's process has to end once a limit of its own should have ended it: the per-test limit, for one
// with no test left to run, and the per-file limit, for one that can't end itself.
export const GONE_WITHIN = 60_000;

const spanOf = (ms) => {
  if (ms % 60000) return `${ms / 1000} seconds`;
  return ms === 60000 ? '1 minute' : `${ms / 60000} minutes`;
};
const waitingOn = (commands) => (commands.length ? `, waiting on ${commands.join('; ')}` : '');

// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
// The error exit-with-run.mjs writes as it ends a test file's process that went limit ms, its per-file limit, with no
// test finishing: from its start when finished is false, else from its last finished test. running names the tests it
// is in, holding what holds it open and waiting the commands its children run.
export function stalledMessage({ limit, finished, running, holding, waiting }) {
  return `Error: test file still running ${finished ? `${spanOf(limit)} after its last finished test` : `after ${spanOf(limit)}`}`
    + `${running.length ? `, in ${running.map((name) => `"${name}"`).join(', ')}` : ''}`
    + `, held open by ${holding}${waitingOn(waiting)}\n`;
}
// The error test-file-times.cjs gives a test file's process it kills, silent ms after it last reported anything.
export const killedMessage = ({ silent, waiting }) => `Error: test file killed ${spanOf(silent)} after it last reported anything: it was stuck and couldn't end itself${waitingOn(waiting)}\n`;

// The processes under pid, each {pid, command: cut to COMMAND_CAP characters}, or none when ps can't answer. ps is cut
// off at an eighth of the per-file limit, so a ps that never answers adds little to it.
const COMMAND_CAP = 160;
const PS = process.env.KICKFLIP_PS ?? '/bin/ps';
const PS_TIMEOUT = Math.min(5000, Number(process.env.KICKFLIP_TEST_FILE_LIMIT) / 8);
export function processesUnder(pid) {
  const r = spawnAndWait(PS, ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: PS_TIMEOUT });
  if (r.status !== 0) return [];
  const rows = r.stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, id, ppid, args]) => ({ pid: Number(id), ppid: Number(ppid), args }));
  const mine = new Set([pid]);
  const found = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) if (mine.has(row.ppid) && !mine.has(row.pid) && row.pid !== r.pid) { mine.add(row.pid); found.push(row); grew = true; }
  }
  return found.map(({ pid: id, args }) => ({ pid: id, command: args.length > COMMAND_CAP ? `${args.slice(0, COMMAND_CAP - 1)}…` : args }));
}

// Ends a test file's process, pid, and those under it (processesUnder), which can hold its output open. SIGKILL, since
// an exit waits for every thread of the process, one blocked reading a pipe included. Each by its pid: a test file is in
// its run's own process group, which shared/process-tree.mjs stopAll would stop whole.
export function killTestFile(pid, under) {
  for (const id of [...under.map((p) => p.pid), pid]) {
    try { process.kill(id, 'SIGKILL'); } catch { /* it has ended */ }
  }
}
