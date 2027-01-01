// The checkouts the hub's builds run in (try.mjs), each of one commit on no branch: Main's pair, and a copy for each task
// that was built, so its build never holds what its builder hasn't committed.
// [A task's build runs in a clean copy of its commit](../docs/adr/2027-01-01-1433-a-tasks-build-runs-in-a-clean-copy-of-its-commit.md)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloneNodeModules } from '../board/node-modules-clone.mjs';

// The folder of the copies of the board at route, and one task's. No board's Main builds under this name (try-main.mjs).
export const taskCopiesDir = (route) => path.join(os.homedir(), '.claude', 'kickflip', 'try', `${route}-tasks`);
const copyName = (key) => key.replace('/', '__');
export const taskCopy = (route, key) => path.join(taskCopiesDir(route), copyName(key));
// Each copy the board at route has on disk.
export const taskCopiesOf = (route) => {
  const dir = taskCopiesDir(route);
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => path.join(dir, name)) : [];
};

// A change to one of these at the repo's top is a change to its packages.
const LOCK_FILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];

// Removes the checkout at dir, even one git only half made, which it keeps locked. Git is asked only where dir is a
// checkout of its own, as elsewhere it would answer for a repo above dir.
async function removeCheckout(git, dir) {
  if (fs.existsSync(path.join(dir, '.git'))) await git(dir, 'worktree', 'remove', '--force', '--force', dir).catch(() => {});
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 });
}

// Puts the checkout at dir on the commit sha of repo, rewriting only the files that differ, so a build's cache there
// holds. One that isn't there, or can't be moved, such as one a dying hub left half made, is made anew. git runs git in a
// folder.
/** @param {(dir: string, ...args: string[]) => Promise<string>} git @param {string} repo @param {string} dir @param {string} sha */
export async function checkoutAt(git, repo, dir, sha) {
  if (fs.existsSync(path.join(dir, '.git'))) {
    try { await git(dir, 'checkout', '--detach', '--force', sha); return; } catch {}
  }
  await removeCheckout(git, dir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // Forced twice, git takes a path it still lists for a checkout that is gone, locked or not.
  await git(repo, 'worktree', 'add', '--force', '--force', '--detach', dir, sha);
}

// The tasks' copies, each made at the task's first build, moved to the commit of each later one and removed once its task
// is over.
/** @param {(dir: string, ...args: string[]) => Promise<string>} git */
export function taskCopies(git) {
  // A copy being removed: its path → the removal
  const going = new Map();
  return {
    // Task key's copy, on the commit sha of its worktree at tree, holding what git has there, what it ignores, such as a
    // build's cache, and the packages of tree. Nothing may run in it meanwhile. → its path
    /** @param {string} route @param {string} key @param {string} tree @param {string} sha */
    async prepare(route, key, tree, sha) {
      const dir = taskCopy(route, key);
      await going.get(dir)?.catch(() => {});
      if (fs.existsSync(path.join(dir, '.git'))) {
        // Before the move, so a hub that dies between them leaves no old packages beside a new lock file.
        const moved = await git(dir, 'diff', '--name-only', 'HEAD', sha, '--', ...LOCK_FILES).catch(() => 'unknown');
        if (moved) await fs.promises.rm(path.join(dir, 'node_modules'), { recursive: true, force: true, maxRetries: 3 });
      }
      await checkoutAt(git, tree, dir, sha);
      await git(dir, 'clean', '--quiet', '-fd');
      await cloneNodeModules(dir, { from: tree });
      return dir;
    },
    // Removes each copy of the board at route but those of the tasks kept() names, asked again before each.
    /** @param {string} route @param {() => string[]} kept */
    async clear(route, kept) {
      for (const dir of taskCopiesOf(route)) {
        if (kept().some((key) => taskCopy(route, key) === dir)) continue;
        const gone = removeCheckout(git, dir).finally(() => going.delete(dir));
        going.set(dir, gone);
        await gone;
      }
    },
  };
}
