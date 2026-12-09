// A worktree's node_modules, linked to the checkout's it was made from
// ([A worktree links node_modules to its checkout's](../docs/adr/2026-12-09-2140-a-worktree-links-node-modules-to-its-checkouts.md)).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Links the worktree dir's node_modules to the node_modules of the checkout whose .git it shares, so the tests and type
// check run in dir see the packages that checkout installed. Nothing when dir isn't a git checkout, already has
// node_modules (its own, or the link from an earlier call), or the checkout has none. The link is excluded in the repo's
// info/exclude, which every worktree shares, since a .gitignore's "node_modules/" matches a folder and not a link.
export function linkNodeModules(dir) {
  const link = path.join(dir, 'node_modules');
  if (!fs.existsSync(path.join(dir, '.git')) || fs.lstatSync(link, { throwIfNoEntry: false })) return;
  const revParse = (...args) => execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', ...args], { encoding: 'utf8' }).trim();
  const modules = path.join(path.dirname(revParse('--git-common-dir')), 'node_modules');
  if (!fs.statSync(modules, { throwIfNoEntry: false })?.isDirectory()) return;
  fs.symlinkSync(modules, link);
  const exclude = revParse('--git-path', 'info/exclude');
  const lines = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (lines.split('\n').includes('/node_modules')) return;
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.appendFileSync(exclude, `${lines && !lines.endsWith('\n') ? '\n' : ''}/node_modules\n`);
}
