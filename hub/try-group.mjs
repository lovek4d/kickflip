// Whether a Build of a hub that died still runs: try.json's record of it against the processes there are now.
import fs from 'node:fs';
import path from 'node:path';
import { startedBy } from '../shared/process-tree.mjs';

// Whether something the build script pgid started still runs, and is that Build's: its pid may have been reused since,
// so some process must work in the Build's worktree. run is what reads their folders, ps the process table.
/** @param {{pgid: number, worktree: string}} group @param {{run: any, ps?: import('../shared/process-tree.mjs').Ps}} by */
export async function stillRuns({ pgid, worktree }, { run, ps }) {
  const members = (await startedBy([pgid], { ps })).map((p) => ({ pid: String(p.pid), command: p.args, cwd: '' }));
  if (!members.length) return false;
  await readCwds(members, ['-a', '-d', 'cwd', '-Fpn', '-p', members.map((m) => m.pid).join(',')], run);
  return members.some((member) => inWorktree(member, worktree));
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
const inWorktree = (member, worktree) => insideDir(member.cwd, worktree) || member.command.includes(worktree + path.sep) || member.command.endsWith(worktree);
