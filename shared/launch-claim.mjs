// docs/adr/2026-11-18-2030-a-launch-is-one-exclusive-claim.md
// The one claim every launch of a run or session takes before it spawns, so two processes that both decide to launch it
// (an old server and its restart, or two passes) launch it once: the claim is a file made with an exclusive create, and
// only the process whose create succeeds spawns.
// [A claim names a program, not just a number](../docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md)
// [Each launch claim has an id of its own](../docs/adr/2027-01-01-1549-each-launch-claim-has-an-id-of-its-own.md)
import fs from 'node:fs';
import path from 'node:path';
import { beforeBoot, processStarts, startedAs } from '../hub/live.mjs';

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// The claim file is made whole in a temp file and linked into place, so a process that finds it never reads half of it.
function create(file, record) {
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  fs.writeFileSync(temp, JSON.stringify(record));
  try { fs.linkSync(temp, file); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } finally { fs.rmSync(temp, { force: true }); }
}

// The claim at file, {id?, owner, pid?, agent?, at}, or null. id is the claim's own, kept as its pid is noted; owner and
// at can match between two claims, as one process can claim twice in a millisecond. at is when its process was claimed or
// launched; one written without it has its file's date.
export function readClaim(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...record, at: record.at ?? fs.statSync(file).mtime.toISOString() };
  } catch { return null; }
}

// The process a claim names: the one it launched, or, before its pid is known, its claimer.
const named = (record) => ({ pid: record.pid ?? record.owner, at: record.at });

// Claims name in dir, creating it. → {settle(pid, agent), release()} when this process won the claim, null when another
// holds it; agent is whether pid is an agent's session, as a land's own process isn't. A claim is held while the process
// it names is the one that had that pid then (hub/live.mjs startedAs), or ps gives no answer. Any other is stale: it is
// moved aside by a rename, which only one process wins, and claimed again through the same exclusive create. starts is
// processStarts.
/** @param {string} dir @param {string} name @param {{starts?: import('../hub/live.mjs').Starts}} [options] */
export async function claimLaunch(dir, name, { starts = processStarts } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, encodeURIComponent(name));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const id = crypto.randomUUID();
    if (create(file, { id, owner: process.pid, at: new Date().toISOString() })) {
      return {
        settle: (pid, agent = false) => { const temp = `${file}.${process.pid}`; fs.writeFileSync(temp, JSON.stringify({ id, owner: process.pid, pid, agent, at: new Date().toISOString() })); fs.renameSync(temp, file); },
        release: () => release(dir, name),
      };
    }
    const record = readClaim(file);
    if (record && await startedAs(named(record), starts) !== false) return null;
    const aside = `${file}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
    try { fs.renameSync(file, aside); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    // A claim made in the moment since it was read is another process's: it goes back.
    const moved = readClaim(aside);
    fs.rmSync(aside, { force: true });
    // A claim written without an id is told apart by owner and at alone.
    if (moved && (moved.id !== record?.id || moved.owner !== record?.owner || moved.at !== record?.at)) { create(file, moved); return null; }
  }
  return null;
}

// The claim on name, {pid, agent, at}, pid null while its launch is under way, or null when none holds it: its process
// is gone, or it was made before this boot. Whether a later program has the pid takes a ps, which a launch (claimLaunch)
// and whatever signals the pid ask (startedAs).
export function claimOf(dir, name) {
  const record = readClaim(path.join(dir, encodeURIComponent(name)));
  if (!record) return null;
  const { pid, at } = named(record);
  return !beforeBoot(at) && pidAlive(pid) ? { pid: record.pid ?? null, agent: Boolean(record.agent), at } : null;
}
// Whether a claim on name is held: its launch is under way, or the process it launched lives.
export const claimed = (dir, name) => claimOf(dir, name) !== null;

// Frees the claim on name of a run being stopped, unless its launch is under way: that launch still holds it, and a
// second launch would win it. The launch frees it once it finds its run stopped (board/headless.mjs launchClaimed).
export function releaseLaunched(dir, name) {
  const claim = claimOf(dir, name);
  if (!claim || claim.pid) release(dir, name);
}

// Frees the claim on name: the run it launched ended, or was stopped.
export function release(dir, name) {
  fs.rmSync(path.join(dir, encodeURIComponent(name)), { force: true });
}
