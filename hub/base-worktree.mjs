// [Each board on a hub repo copy works in its own base worktree](../docs/adr/2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md)
// [A board on your own folder works in its own worktree of it](../docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md)
// A board's base worktree: the folder a board works in, a worktree of its repo's one copy, on a branch of the board's own
// that follows its base branch. The copy is the one the hub keeps (repos.mjs) for a repo picked by name, or the folder
// the owner picked, which the record marks folder. The manifest site records it as base {path, branch, copy, folder?}.
// Its orchestrator runs there, its pulls and lands move it, and its task worktrees come from the same copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { gitAsync } from '../board/git.mjs';
import { cloneNodeModules } from '../board/node-modules-clone.mjs';
import { withFileLock } from './locks.mjs';

const execFileAsync = promisify(execFile);

// The base record of a board's first base worktree, named for its route then. A rename keeps the record, so a board that
// has one is read by it, never by its route. folder: copy is a folder the owner picked.
export const newBase = (route, copy, { folder = false } = {}) => ({ path: path.join(os.homedir(), '.claude', 'kickflip', 'bases', route), branch: `kickflip/base/${route}`, copy, ...(folder ? { folder: true } : {}) });

// The folder a site's repo work happens in: its base worktree, else the folder its orchestrator's session runs in.
export const folderOf = (site) => site.base?.path ?? site.owner?.repo;
// The checkout whose .git a site's worktrees share: the copy its base worktree came from, else its own folder.
export const copyOf = (site) => site.base?.copy ?? site.owner?.repo;

const settingsIn = (folder) => path.join(folder, '.claude', 'settings.local.json');
// The text of folder's .claude/settings.local.json, which holds the board's session permissions (board/permissions.mjs),
// or null with none.
export const localSettings = (folder) => { try { return fs.readFileSync(settingsIn(folder), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

async function must(cwd, ...args) {
  const r = await gitAsync(cwd, ...args);
  if (!r.ok) throw new Error(`git ${args[0]} failed in ${cwd}: ${r.err}`);
  return r.out;
}
const tipOf = async (cwd, ref) => (await gitAsync(cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)).out || null;
const holds = async (cwd, tip, commit) => (await gitAsync(cwd, 'merge-base', '--is-ancestor', commit, tip)).ok;

// The folder's repo keeps, for each branch boards land on, the newest landed commit while the folder's own branch is
// behind it, which every board on the folder follows; and, for each board, the commit its base worktree last followed,
// past which its commits are its own.
const landedRef = (branch) => `refs/kickflip/landed/${branch}`;
const followedRef = (base) => `refs/kickflip/followed/${base.branch}`;

// Makes the worktree a base record names, from its copy at ref, with settings as its settings.local.json. What a make cut
// short left at its path or on its branch goes first. → base
export async function makeBase(base, { ref, settings = null }) {
  const { copy } = base;
  const at = await must(copy, 'rev-parse', '--verify', `${ref}^{commit}`);
  await removeBase(base);
  fs.mkdirSync(path.dirname(base.path), { recursive: true });
  await must(copy, 'worktree', 'add', '--quiet', '--no-track', '-b', base.branch, base.path, at);
  if (base.folder) await must(copy, 'update-ref', followedRef(base), at);
  await cloneNodeModules(base.path);
  if (settings !== null) {
    fs.mkdirSync(path.dirname(settingsIn(base.path)), { recursive: true });
    fs.writeFileSync(settingsIn(base.path), settings);
  }
  return base;
}

// Moves the base worktree onto origin's branch as the copy last fetched it, for a board that changed its base branch. A
// copy that never fetched branch, as one kept in an old place (move-boards.mjs), fetches it first.
export async function followBranch(base, branch) {
  const origin = `refs/remotes/origin/${branch}`;
  if (!(await gitAsync(base.path, 'rev-parse', '--verify', '--quiet', origin)).ok) await must(base.path, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${origin}`);
  await must(base.path, 'checkout', '--quiet', '--force', '--no-track', '-B', base.branch, origin);
}

// Runs fn while no other board's pull or land moves the owner's folder at copy or a branch in its repo. The lock is in
// the repo's .git, so each way of naming the folder finds the same one.
export async function withFolder(copy, fn) {
  const dir = await must(copy, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return withFileLock(path.join(dir, 'kickflip-folder'), fn, { timeout: 60_000, heartbeat: true });
}

// Brings the base worktree of a board on the owner's folder level with the folder's branch, or with what landed on it
// while the folder is behind; with origin, also with origin's branch as last fetched. Then the folder itself is moved
// there (moveFolder). Commits made by hand in the base worktree go to the folder's branch the same way. It throws, moving
// nothing, when those and the branch have each moved on, when origin's branch has split from the folder's, or when an
// uncommitted edit in the base worktree is in the way.
// → {from, to, commits: how many are news to the board, behind: moveFolder's}
export const followFolder = (base, branch, { origin = false } = {}) => withFolder(base.copy, async () => {
  const { copy } = base;
  const own = await must(copy, 'rev-parse', '--verify', `refs/heads/${branch}^{commit}`);
  let to = own;
  const landed = await tipOf(copy, landedRef(branch));
  if (landed && await holds(copy, own, landed)) await must(copy, 'update-ref', '-d', landedRef(branch));
  else if (landed) to = landed;

  const on = (await gitAsync(base.path, 'symbolic-ref', '--quiet', '--short', 'HEAD')).out;
  if (on !== base.branch) throw new Error(`${base.path} is on ${on || 'a detached HEAD'}, not ${base.branch}; switch it back`);
  const from = await must(base.path, 'rev-parse', 'HEAD');
  const byHand = Number(await must(copy, 'rev-list', '--count', from, '--not', to, own, followedRef(base)));
  if (byHand) {
    if (!await holds(copy, from, to)) throw new Error(`${base.path} holds ${byHand} commit${byHand === 1 ? '' : 's'} of its own, and ${branch} moved on; run git -C ${base.path} rebase ${to.slice(0, 12)}`);
    to = from;
  }
  const theirs = origin ? await tipOf(copy, `refs/remotes/origin/${branch}`) : null;
  if (theirs && !await holds(copy, to, theirs)) {
    if (!await holds(copy, theirs, to)) throw new Error(`${branch} has split from origin`);
    to = theirs;
  }
  // --keep leaves uncommitted edits as they are, and refuses when one is in the way.
  if (from !== to) await must(base.path, 'reset', '--quiet', '--keep', to);
  await cloneNodeModules(base.path);
  return { from, to, commits: from === to ? 0 : Number(await must(copy, 'rev-list', '--count', `${from}..${to}`)), behind: await moveFolder(base, branch, to) };
});

// Within withFolder: moves branch in the owner's folder's repo forward to the commit to, which the board's base worktree
// is on. The worktree that has branch checked out, the folder as a rule, moves its files with it, unless git finds an
// uncommitted edit in the way; with none, only the branch moves. A folder that can't move is left as it is, and the
// landed ref keeps to for the next followFolder to try again.
// → null once branch holds to, or {split: branch has commits to lacks, files: the edited files in the way, why: git's reason}
export async function moveFolder(base, branch, to) {
  const { copy } = base;
  await must(copy, 'update-ref', followedRef(base), to);
  const own = await must(copy, 'rev-parse', '--verify', `refs/heads/${branch}^{commit}`);
  if (await holds(copy, own, to)) return null;
  await must(copy, 'update-ref', landedRef(branch), to);
  if (!await holds(copy, to, own)) return { split: true, files: [], why: `${branch} has commits of its own` };
  const at = (await must(copy, 'worktree', 'list', '--porcelain')).split('\n\n').map((entry) => entry.split('\n'))
    .find((lines) => lines.includes(`branch refs/heads/${branch}`))?.[0].slice('worktree '.length);
  // A merge overwrites a file git ignores, such as a .env, unless told not to. branch -f refuses a branch a rebase or
  // bisect in some worktree is working on.
  const moved = at ? await gitAsync(at, 'merge', '--quiet', '--ff-only', '--no-overwrite-ignore', to) : await gitAsync(copy, 'branch', '--quiet', '--no-track', '-f', branch, to);
  if (moved.ok) {
    await must(copy, 'update-ref', '-d', landedRef(branch));
    return null;
  }
  return { split: false, files: at ? await editsInTheWay(at, own, to) : [], why: moved.err };
}

// The files in the checkout at dir with uncommitted edits, or not in git yet, that the commits own..to change too.
async function editsInTheWay(dir, own, to) {
  const list = async (...args) => (await must(dir, ...args)).split('\0').filter(Boolean);
  const changed = new Set(await list('diff', '--name-only', '--no-renames', '-z', own, to));
  const edited = [...await list('diff', '--name-only', '--no-renames', '-z', 'HEAD'), ...await list('ls-files', '--others', '-z')];
  return [...new Set(edited)].filter((file) => changed.has(file));
}

// Removes the base worktree and its branch from the copy. -f -f takes one a kill left locked.
export async function removeBase(base) {
  const { path: dir, branch, copy } = base;
  await gitAsync(copy, 'worktree', 'remove', '-f', '-f', dir);
  fs.rmSync(dir, { recursive: true, force: true });
  await must(copy, 'worktree', 'prune');
  if ((await gitAsync(copy, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok) await must(copy, 'branch', '--quiet', '-D', branch);
  await must(copy, 'update-ref', '-d', followedRef(base));
}

// How many commits the base worktree's branch holds that nothing else has, neither a branch on origin nor, for a board on
// the owner's folder, its base branch follows there: a land whose push failed or that the folder is behind on. None once a
// close took the branch.
export async function unpushedOn({ branch, copy, folder }, follows) {
  if (!await tipOf(copy, `refs/heads/${branch}`)) return 0;
  const own = folder && await tipOf(copy, `refs/heads/${follows}`) ? [`refs/heads/${follows}`] : [];
  return Number(await must(copy, 'rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes', ...own));
}

// The refs that work saved aside from the base worktree goes under.
export const savedUnder = ({ branch }) => `refs/heads/${branch.replace(/^kickflip\/base\//, 'kickflip/kept/')}/`;

// [A reopen saves what a close kept on a branch of its own](../docs/adr/2026-12-31-1603-a-reopen-saves-what-a-close-kept-on-a-branch-of-its-own.md)
// Saves what the base worktree holds that nothing else has, the commits unpushedOn counts and the files uncommittedIn
// does, on a branch of its own, which no pull or remake moves. The branch is named by the commit and tree saved, so the
// same work saved again takes the same one. The worktree and its index stay as they are. → the branch, or null with
// nothing to save
export async function saveAside(base, follows) {
  const tip = await tipOf(base.copy, `refs/heads/${base.branch}`);
  if (!tip) return null;
  const files = await uncommittedIn(base);
  if (!files && !await unpushedOn(base, follows)) return null;
  const tree = files ? await treeOf(base.path) : await must(base.copy, 'rev-parse', `${tip}^{tree}`);
  let at = tip;
  if (files) {
    // The tip too when the worktree has another branch checked out, whose commits would else be all that is saved.
    const parents = new Set([await must(base.path, 'rev-parse', 'HEAD'), tip]);
    at = await must(base.path, '-c', 'user.name=kickflip', '-c', 'user.email=kickflip@localhost', 'commit-tree', tree,
      ...[...parents].flatMap((parent) => ['-p', parent]), '-m', 'chore: uncommitted work a close kept');
  }
  const ref = `${savedUnder(base)}${tip.slice(0, 8)}-${tree.slice(0, 8)}`;
  await must(base.copy, 'update-ref', ref, at);
  return ref.slice('refs/heads/'.length);
}

// The tree of the worktree at dir with its changed and new files, its permissions file as HEAD has it, built in an index
// of its own.
async function treeOf(dir) {
  const index = path.join(os.tmpdir(), `kickflip-index-${randomUUID()}`);
  const run = async (...args) => (await execFileAsync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: index }, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
  try {
    await run('read-tree', 'HEAD');
    await run('add', '-A');
    await run('reset', '--quiet', 'HEAD', '--', '.claude/settings.local.json');
    return await run('write-tree');
  } finally { fs.rmSync(index, { force: true }); }
}

// How many files of the base worktree hold changes no commit has, those git ignores aside. Its settings.local.json is the
// board's permissions, which a close records whole, so it is none of them. None once the worktree is gone.
export async function uncommittedIn({ path: dir }) {
  if (!fs.existsSync(path.join(dir, '.git'))) return 0;
  const changed = await must(dir, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':(exclude,top).claude/settings.local.json');
  return changed.split('\n').filter(Boolean).length;
}
