// The process group a try run's build script leads: stopping it whole, and reading which of its processes run in a worktree.
import fs from 'node:fs';
import path from 'node:path';

const signalGroup = (pgid, signal) => { try { process.kill(-pgid, signal); } catch {} };
export const groupUp = (pgid) => { try { process.kill(-pgid, 0); return true; } catch { return false; } };
// SIGTERM to a process group, SIGKILL after grace ms, then up to 1s more until the kernel has removed it.
/** @type {(pgid: number, grace: number) => Promise<void>} */
export const endGroup = (pgid, grace) => new Promise((resolve) => {
  const finish = () => { clearTimeout(timer); clearInterval(check); resolve(); };
  signalGroup(pgid, 'SIGTERM');
  let timer = setTimeout(() => { signalGroup(pgid, 'SIGKILL'); timer = setTimeout(finish, 1000); }, grace);
  const check = setInterval(() => { if (!groupUp(pgid)) finish(); }, 20); // poll: try-group-wait
});
// The pids of a process group, each with its command and its working directory.
export async function groupMembers(pgid, run) {
  const { stdout } = await run('ps', ['-axo', 'pid=,pgid=,command='], { encoding: 'utf8', timeout: 5000 });
  const members = stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter((m) => m && Number(m[2]) === pgid)
    .map((m) => ({ pid: m[1], command: m[3], cwd: '' }));
  if (!members.length) return members;
  await readCwds(members, ['-a', '-d', 'cwd', '-Fpn', '-p', members.map((m) => m.pid).join(',')], run);
  return members;
}
// Fills each process's cwd from lsof; lsof exits 1 when it can't read some process, so its output is read either way.
async function readCwds(processes, args, run) {
  let out = '';
  try { out = (await run('lsof', args, { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024 })).stdout; }
  catch (e) { out = e.stdout || ''; }
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  let current;
  for (const line of out.split('\n')) {
    if (line[0] === 'p') current = byPid.get(line.slice(1));
    else if (line[0] === 'n' && current) current.cwd = line.slice(1);
  }
  // Linux names a removed cwd "<path> (deleted)", and /proc reads it where lsof is missing.
  for (const p of processes) {
    if (!p.cwd && fs.existsSync('/proc')) { try { p.cwd = fs.readlinkSync(`/proc/${p.pid}/cwd`); } catch {} }
    p.cwd = p.cwd.replace(/ \(deleted\)$/, '');
  }
}
const insideDir = (value, dir) => value === dir || value.startsWith(dir + path.sep);
export const inWorktree = (member, worktree) => insideDir(member.cwd, worktree) || member.command.includes(worktree + path.sep) || member.command.endsWith(worktree);
