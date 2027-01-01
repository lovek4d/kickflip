// The process group of each live Build, as try.json records it, so a hub that died hard can stop what it left running at
// its next startup.
import fs from 'node:fs';
import path from 'node:path';
import { startedBy, stopAll } from '../shared/process-tree.mjs';
import { appendStatus } from '../board/cards.mjs';
import { isCard } from './try-state.mjs';

// stateOf and persist: try-state.mjs tryStates's. saved(run, error): takes persist's answer for a running build. lingers:
// whether a port still answers. run, ps and grace: try.mjs createTryManager's.
export function groupRecords({ stateOf, persist, saved, lingers, run: exec, ps, grace, log }) {
  function recordGroup(run) {
    const { state } = stateOf(run.board);
    run.group = { pgid: run.child.pid, key: run.key, worktree: run.worktree };
    (state.groups ||= []).push(run.group);
    saved(run, persist(run.board));
  }
  function forgetGroup(run) {
    const { state } = stateOf(run.board);
    if (!state.groups?.includes(run.group)) return;
    state.groups = state.groups.filter((group) => group !== run.group);
    if (!state.groups.length) delete state.groups;
    persist(run.board);
  }
  const stopScript = (pid, board, key) => stopAll([pid], { grace, ps, unread: (why) => log(`build /${board.route} ${key}: ${why}`) });
  // Stops what runs of each recorded build: a leftover of a hub that died before it stopped its tries.
  async function sweepGroups(board) {
    const { state } = stateOf(board);
    const recorded = state.groups || [];
    delete state.groups;
    persist(board);
    for (const group of recorded) {
      if (!await stillRuns(group, { run: exec, ps }).catch((e) => log(`try startup sweep: pgid ${group.pgid}: ${e.message}`))) continue;
      await stopScript(group.pgid, board, group.key);
      log(`stopped leftover try /${board.route} ${group.key} (pgid ${group.pgid})`);
      await checkQuiet(board, group.key, group.port);
    }
  }
  // After a stop, a port that still answers is a server the stop couldn't find: a red fault on the card, else the log.
  async function checkQuiet(board, key, port) {
    if (!port || !await lingers(port)) return;
    if (isCard(key)) await appendStatus(board.dir, key, 'port-left', { port }).catch((e) => log(`build /${board.route} ${key}: ${e.message}`));
    log(`build /${board.route} ${key}: port ${port} still answers after its build was stopped`);
  }
  return { recordGroup, forgetGroup, stopScript, sweepGroups, checkQuiet };
}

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
