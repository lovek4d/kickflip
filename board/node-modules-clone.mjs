// A worktree's own node_modules, copied from the checkout's it was made from, copy-on-write where the disk allows, so an
// install in the worktree leaves the checkout's packages alone
// ([A worktree clones its checkout's node_modules](../docs/adr/2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md)).
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// Tells of each copy as it starts: 'copy', with the cp process, so a test holds or stops one midway without timing it.
export const copies = new EventEmitter();

// cp by its full path on macOS, where a GNU cp on PATH has no -c. Both copy a link inside as a link.
const CP = process.platform === 'darwin' ? ['/bin/cp', '-cR'] : ['cp', '-R', '--reflink=auto'];
// The copy is made beside node_modules as this name and <pid>-<uuid>, the pid making it, and renamed once whole.
const PARTIAL = 'node_modules.cloning-';
const EXCLUDED = ['/node_modules', `/${PARTIAL}*`];

const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const makerOf = (name) => Number(/^\d+/.exec(name.slice(PARTIAL.length))?.[0]);
const remove = (at) => fs.promises.rm(at, { recursive: true, force: true });

// What dir needs copied, after clearing what stands in the way: the board's old link to the checkout's node_modules, and
// what a copy cut off by a kill left. Null when dir isn't a git checkout, already has node_modules (its own folder, or a
// link to anywhere else), or the checkout it copies from, from or else the one whose .git it shares, has none. The copy is
// excluded in the repo's info/exclude, which every worktree shares, so a repo whose .gitignore names no node_modules
// doesn't count it as a change.
async function plan(dir, from) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const target = path.join(dir, 'node_modules');
  const there = () => fs.lstatSync(target, { throwIfNoEntry: false });
  const own = there();
  if (own && !own.isSymbolicLink()) return null;
  const [common, exclude] = (await execFileAsync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir', '--git-path', 'info/exclude'], { encoding: 'utf8' })).stdout.trim().split('\n');
  const modules = path.join(from ?? path.dirname(common), 'node_modules');
  // Looked at again, with no wait before the unlink: another copy into dir may have replaced the link meanwhile.
  const link = there();
  if (link) {
    if (!link.isSymbolicLink() || path.resolve(dir, fs.readlinkSync(target)) !== modules) return null;
    fs.unlinkSync(target);
  }
  for (const name of fs.readdirSync(dir)) if (name.startsWith(PARTIAL) && !lives(makerOf(name))) await remove(path.join(dir, name));
  if (!fs.statSync(modules, { throwIfNoEntry: false })?.isDirectory()) return null;
  const lines = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  const missing = EXCLUDED.filter((line) => !lines.split('\n').includes(line));
  if (missing.length) {
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${lines && !lines.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  }
  const partial = path.join(dir, `${PARTIAL}${process.pid}-${randomUUID()}`);
  // The real folder, since a checkout's node_modules that is a link would be copied as one.
  return { args: [...CP.slice(1), fs.realpathSync(modules), partial], partial, target };
}

// Gives dir its copy without holding the event loop, since tens of thousands of files take seconds. Of two copies into
// dir at once, the first to finish stands and the other goes. from: another checkout of the repo to copy them from.
/** @param {string} dir @param {{from?: string}} [options] */
export async function cloneNodeModules(dir, { from } = {}) {
  const copy = await plan(dir, from);
  if (!copy) return;
  try {
    const copying = execFileAsync(CP[0], copy.args, { maxBuffer: 16 * 1024 * 1024 });
    copies.emit('copy', copying.child);
    await copying;
  } catch (e) {
    await remove(copy.partial);
    throw new Error(`could not copy node_modules to ${dir}: ${String(e.stderr || e.message).trim()}`);
  }
  try { fs.renameSync(copy.partial, copy.target); } catch (e) {
    await remove(copy.partial);
    if (!['ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e;
  }
}
