// [A folder with no .git never blocks a worktree](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// A folder at a worktree's path that is no checkout, such as one a test run wrote into once its worktree had gone. One
// with a .git, whatever is in it, may be the owner's own clone or a worktree whose repo moved, so nothing here touches it.
import fs from 'node:fs/promises';
import path from 'node:path';

// Whether dir has a .git, a file or a folder. A look that fails for any reason but there being none throws.
export const hasGit = (dir) => fs.lstat(path.join(dir, '.git')).then(() => true, (e) => {
  if (['ENOENT', 'ENOTDIR'].includes(e.code)) return false;
  throw e;
});

// Moves the folder at dir to a name beside it when it has no .git. It is dated now, as the hub's sweep
// (../hub/leftovers.mjs) deletes such a folder once it is a day old. → where it went, or null with nothing moved
export async function moveAside(dir) {
  if (!await fs.lstat(dir).then(() => true, () => false) || await hasGit(dir)) return null;
  const to = `${dir}.leftover-${Date.now()}`;
  await fs.rename(dir, to);
  const now = new Date();
  await fs.utimes(to, now, now);
  return to;
}
