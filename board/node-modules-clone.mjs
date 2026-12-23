// A worktree's own node_modules, copied from the checkout's it was made from, copy-on-write where the disk allows, so an
// install in the worktree leaves the checkout's packages alone
// ([A worktree clones its checkout's node_modules](../docs/adr/2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md)).
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

// cp by its full path on macOS, where a GNU cp on PATH has no -c. Both copy a link inside as a link.
const CP = process.platform === 'darwin' ? ['/bin/cp', '-cR'] : ['cp', '-R', '--reflink=auto'];
// The copy is made under this name beside node_modules, ending in the pid making it, and renamed once whole.
const PARTIAL = 'node_modules.cloning-';
const EXCLUDED = ['/node_modules', `/${PARTIAL}*`];

const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// What dir needs copied, after clearing what stands in the way: the board's old link to the checkout's node_modules, and
// what a copy cut off by a kill left. Null when dir isn't a git checkout, already has node_modules (its own folder, or a
// link to anywhere else), or the checkout whose .git it shares has none. The copy is excluded in the repo's info/exclude,
// which every worktree shares, so a repo whose .gitignore names no node_modules doesn't count it as a change.
function plan(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const target = path.join(dir, 'node_modules');
  const there = fs.lstatSync(target, { throwIfNoEntry: false });
  if (there && !there.isSymbolicLink()) return null;
  const revParse = (...args) => execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', ...args], { encoding: 'utf8' }).trim();
  const modules = path.join(path.dirname(revParse('--git-common-dir')), 'node_modules');
  if (there) {
    if (path.resolve(dir, fs.readlinkSync(target)) !== modules) return null;
    fs.unlinkSync(target);
  }
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(PARTIAL) && !lives(Number(name.slice(PARTIAL.length)))) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
  if (!fs.statSync(modules, { throwIfNoEntry: false })?.isDirectory()) return null;
  const exclude = revParse('--git-path', 'info/exclude');
  const lines = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  const missing = EXCLUDED.filter((line) => !lines.split('\n').includes(line));
  if (missing.length) {
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${lines && !lines.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  }
  const partial = path.join(dir, `${PARTIAL}${process.pid}`);
  // The real folder, since a checkout's node_modules that is a link would be copied as one.
  return { args: [...CP.slice(1), fs.realpathSync(modules), partial], partial, target };
}

function failed(partial, e) {
  fs.rmSync(partial, { recursive: true, force: true });
  return new Error(`could not copy node_modules to ${path.dirname(partial)}: ${String(e.stderr || e.message).trim()}`);
}

export function cloneNodeModules(dir) {
  const copy = plan(dir);
  if (!copy) return;
  try { execFileSync(CP[0], copy.args, { stdio: 'pipe' }); } catch (e) { throw failed(copy.partial, e); }
  fs.renameSync(copy.partial, copy.target);
}

// cloneNodeModules without holding the event loop while the files copy: tens of thousands take seconds.
export async function cloneNodeModulesAsync(dir) {
  const copy = plan(dir);
  if (!copy) return;
  try { await promisify(execFile)(CP[0], copy.args, { maxBuffer: 16 * 1024 * 1024 }); } catch (e) { throw failed(copy.partial, e); }
  fs.renameSync(copy.partial, copy.target);
}
