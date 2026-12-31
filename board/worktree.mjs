// A builder's git worktree for a site or skill card (docs/adr/2026-10-30-1654-every-builder-works-in-a-worktree.md):
// A build's `board.mjs builder start` (with or without --worktree) and the board server's pull make it, and `board.mjs land` brings its branch into the live repo's main (land.mjs).
// Worktrees resolve under $HOME, and a repo is the board's or the one named, so a scratch HOME and --repo stand in for
// the real ones.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { gh } from '../shared/gh.mjs';
import { BoardError } from './checks.mjs';
import { settingsOf, storedTickets } from './settings.mjs';
import { ticketSlug } from '../tickets/tickets.mjs';
import { boardAt, boardFiles, readJSON, readManifest, samePath, withTasks } from '../hub/boards.mjs';
import { hasGit, moveAside } from './leftover-folder.mjs';
import { boardRepo } from '../hub/board-repo.mjs';
import { followFolder } from '../hub/base-worktree.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { cloneRoot } from '../shared/repos.mjs';
import { storedPath } from '../bin/install.mjs';
import { cloneNodeModules } from './node-modules-clone.mjs';
import { registerMergeDrivers } from '../shared/merge-drivers.mjs';
// A worktree's git runs in its own process group (git.mjs gitApart).
import { gitApart as git, gitAsync } from './git.mjs';

export const skillRepo = cloneRoot;
// The repo of a command with no board and no --repo, the running clone. A test process (shared/temp-dir.mjs) has none:
// its running clone is the owner's checkout, or a worktree of it.
const offBoardRepo = () => (process.env.KICKFLIP_TEST_HOME ? fail('a test names its repo: with none, this would work in the kickflip clone the tests run from') : skillRepo());
export const worktreesDir = () => path.join(os.homedir(), '.claude', 'kickflip', 'worktrees');
// Where card id's worktree lives: worktrees/<route>/<id> for a card on the board at site, so two boards' tasks with the
// same id never share a path; worktrees/<id> with no board at site.
export const worktreePath = (site, id) => path.join(worktreesDir(), ...[site ? boardAt(site)?.route : null].filter(Boolean), id);
const fail = (msg) => { throw new BoardError(msg); };

// → {path, branch, repo, remade, reattached, aside}: a builder branch from base, checked out outside the shared clone. A worktree
// an earlier build left at the path is remade when it holds no work (removeLeftover), and remade is the line saying so,
// else null. With reattach (a task one of whose builds made it), one holding work is kept as it stands, on its branch,
// and reattached is the line saying so, else null. A folder there with no .git is moved aside (leftover-folder.mjs), and
// aside is where it went, else null.
// The worktree is built under staging and moved to its path whole (buildAside), so the path holds nothing or all of it
// (docs/adr/2026-11-28-0359-a-worktree-is-built-aside-and-moved-into-place-whole.md).
// Nothing here holds the event loop, so the board answers while it is made. The worktrees of one repo are made one at a
// time (inTurn). undo, on one not reattached, takes the worktree back for a start that ended meanwhile
// (start-turn.mjs unlessEnded).
/** @param {string} id @param {{repo: string, site?: any, base?: string, remote?: boolean, lands?: {branch: string}, busy?: string[], branch?: string, reattach?: boolean}} of */
export async function makeWorktree(id, { site, repo, base = 'main', remote = false, lands = { branch: base }, busy = [], branch = id, reattach = false }) {
  const root = path.resolve(repo);
  if (!(await git(root, 'rev-parse', '--git-dir')).ok) fail(`--repo ${root} is not a git repo`);
  if (!(await git(root, 'check-ref-format', '--branch', branch)).ok) fail(`--worktree: "${branch}" can't be a branch name`);
  if (!(await git(root, 'check-ref-format', '--branch', base)).ok) fail('--worktree: invalid base branch');
  const ref = startRef({ base, remote, lands });
  // The shared clone is fetched only when a board picks it; offline, the last fetched tip still serves.
  if (remote) await git(root, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:${ref}`);
  if (!(await git(root, 'rev-parse', '--verify', '--quiet', ref)).ok) fail(`--worktree: ${root} has no ${base} branch`);
  const dir = worktreePath(site, id);
  return inTurn(root, async () => {
    await clearCutOffBuilds();
    const aside = busy.includes(storedPath(dir)) ? null : await moveAside(dir);
    const left = fs.existsSync(dir) ? await removeLeftover(root, dir, [id, branch], { ref, base, busy, reattach }) : null;
    if (left?.reattached) {
      await cloneNodeModules(dir);
      return { path: storedPath(dir), branch: left.branch, repo: storedPath(root), remade: null, reattached: left.reattached, aside };
    }
    await remakeLeftoverBranch(root, branch, ref);
    await refuseNesting(root, branch);
    const made = await buildInto(dir, { id, repo: root, branch, ref });
    return { ...made, remade: left?.remade ?? null, reattached: null, aside };
  });
}

// Runs fn while no other worktree of root's repo is made: one start's prune, branch and config steps would meet
// another's midway. The lock is in the repo's .git, so every folder of the repo finds the same one. A waiter outlasts a
// copy of a big project's packages on a disk that can't clone.
async function inTurn(root, fn) {
  const { out } = await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return withFileLock(path.join(out, 'kickflip-worktrees'), fn, { timeout: 600_000, heartbeat: true });
}

// Builds card's worktree aside and moves it to dir whole. → {path, branch, repo, undo}
async function buildInto(dir, card) {
  const aside = await buildAside(card);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const moved = await git(card.repo, 'worktree', 'move', path.join(aside, card.id), dir);
  if (!moved.ok) { await clearBuild(aside); fail(`--worktree: git worktree move failed: ${moved.err}`); }
  await remove(aside);
  const undo = () => inTurn(card.repo, async () => {
    const gone = await git(card.repo, 'worktree', 'remove', '--force', dir);
    if (!gone.ok) fail(`--worktree: could not remove ${dir}: ${gone.err}`);
    if (!card.reuse) await git(card.repo, 'branch', '--quiet', '-D', card.branch);
  });
  return { path: storedPath(dir), branch: card.branch, repo: storedPath(card.repo), undo };
}
const remove = (at) => fs.promises.rm(at, { recursive: true, force: true });

// A branch an earlier build left with its worktree gone: git worktree prune drops the entries of worktrees whose folder
// is gone, then a branch with no commits past ref and no worktree is deleted, for the build to make it again
// (docs/adr/2026-12-08-0700-a-build-remakes-a-leftover-branch-whose-worktree-is-gone.md). A branch still checked out in
// a worktree, or holding commits, refuses, naming its path or its commits.
async function remakeLeftoverBranch(root, branch, ref) {
  await git(root, 'worktree', 'prune');
  const made = `refs/heads/${branch}`;
  if (!(await git(root, 'rev-parse', '--verify', '--quiet', made)).ok) return;
  const entry = (await git(root, 'worktree', 'list', '--porcelain')).out.split('\n\n').find((e) => e.split('\n').includes(`branch ${made}`));
  const at = entry?.split('\n')[0].slice('worktree '.length);
  if (at) fail(`--worktree: branch ${branch} already exists in ${root}, checked out at ${at}; remove that worktree first`);
  const commits = Number((await git(root, 'rev-list', '--count', `${ref}..${made}`)).out);
  if (commits) fail(`--worktree: branch ${branch} already exists in ${root} and holds ${count(commits, 'commit')} beyond ${ref.replace(/^refs\/(heads|remotes)\//, '')}; land or remove it first`);
  const deleted = await git(root, 'branch', '--quiet', '-D', branch);
  if (!deleted.ok) fail(`--worktree: could not delete the leftover branch ${branch}: ${deleted.err}`);
}

// Where a worktree is built before it moves to its path: <uuid>/<id>, so git's entry for it is named by the card as
// before, beside <uuid>/card.json naming the card's id, repo, branch and base ref and the pid building it, written
// first, so a build cut off at any step is known by it.
const stagingDir = () => path.join(worktreesDir(), '.staging');
const STAGING_NAMELESS = 3600_000;
const readCard = (aside) => { try { return JSON.parse(fs.readFileSync(path.join(aside, 'card.json'), 'utf8')); } catch { return null; } };
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// Builds card's worktree under staging: a detached checkout of its ref, then its branch, made only once the checkout is
// whole; with reuse, the branch it already has. A step that fails clears the build and refuses. → the build's staging
// folder
async function buildAside(card) {
  const aside = path.join(stagingDir(), randomUUID());
  fs.mkdirSync(aside, { recursive: true });
  fs.writeFileSync(path.join(aside, 'card.json'), JSON.stringify({ ...card, pid: process.pid }));
  const tree = path.join(aside, card.id);
  for (const [step, cwd, ...args] of [
    ['worktree add', card.repo, 'worktree', 'add', '--quiet', '--detach', tree, card.ref],
    ['switch', tree, 'switch', '--quiet', ...(card.reuse ? [card.branch] : [...(card.track ? ['--track'] : []), '-c', card.branch, card.ref])],
  ]) {
    const r = await git(cwd, ...args);
    if (r.ok) continue;
    await clearBuild(aside);
    fail(`--worktree: git ${step} failed: ${r.err}`);
  }
  try { await cloneNodeModules(tree); } catch (e) { await clearBuild(aside); fail(`--worktree: ${e.message}`); }
  await registerMergeDrivers(tree);
  return aside;
}

// Clears what builds cut off by a kill left under staging: each whose pid no longer runs, and one with no card.json
// (cut off between its folder and its file) once an hour old. A build still running elsewhere keeps its folder.
async function clearCutOffBuilds() {
  let names = [];
  try { names = fs.readdirSync(stagingDir()); } catch { return; }
  for (const name of names) {
    const aside = path.join(stagingDir(), name);
    const card = readCard(aside);
    // A folder another build cleared since the listing is gone, so its age reads 0.
    const age = Date.now() - (fs.statSync(aside, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
    if (card ? lives(card.pid) : age < STAGING_NAMELESS) continue;
    await clearBuild(aside);
  }
}

// Removes the build at aside unjudged: its worktree (-f -f takes one a kill left locked "initializing"), git's entry for
// it, and the branch it made, not one it reused, when the tree is on it and it holds no commits past its ref.
async function clearBuild(aside) {
  const card = readCard(aside);
  if (!card) return remove(aside);
  const tree = path.join(aside, card.id);
  const made = `refs/heads/${card.branch}`;
  const onBranch = (await git(tree, 'symbolic-ref', '--quiet', 'HEAD')).out === made;
  await git(card.repo, 'worktree', 'remove', '-f', '-f', tree);
  await remove(aside);
  await git(card.repo, 'worktree', 'prune');
  if (onBranch && !card.reuse && (await git(card.repo, 'rev-list', '--count', `${card.ref}..${made}`)).out === '0') await git(card.repo, 'branch', '--quiet', '-D', card.branch);
}

// Git can't hold both a/b and a/b/c as branches: a branch that is a prefix of name, or that name is a prefix of, refuses.
async function refuseNesting(root, name) {
  const parts = name.split('/');
  for (const taken of parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'))) {
    if ((await git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${taken}`)).ok) fail(`--worktree: branch ${taken} already exists in ${root}, so git can't make ${name}; rename or delete ${taken}`);
  }
  const under = (await git(root, 'for-each-ref', '--count=1', '--format=%(refname:short)', `refs/heads/${name}/`)).out;
  if (under) fail(`--worktree: branch ${under} already exists in ${root}, so git can't make ${name}; rename or delete ${under}`);
}

// The worktree at dir, on one of branches (the card id of an earlier build, or the branch this one names) of root, that an earlier build left: removed with its branch when it holds no commits
// beyond ref and no changes and no path in busy (the other open builder records' worktrees) names it; anything else at
// dir refuses, naming the work it holds (docs/adr/2026-11-03-1653-a-build-remakes-a-leftover-worktree-that-holds-no-work.md),
// unless reattach keeps one holding work for the task's next build
// (docs/adr/2026-12-08-0129-a-tasks-next-build-re-attaches-its-worktree-that-holds-work.md).
// → {remade: the line saying so} or {reattached: the line saying so, branch}
async function removeLeftover(root, dir, branches, { ref, base, busy, reattach }) {
  const refuse = (why) => fail(`--worktree: ${dir} ${why}; land or remove it first`);
  if (busy.includes(storedPath(dir))) refuse('already exists and another open builder record uses it');
  const real = fs.realpathSync(dir);
  const id = (await git(root, 'worktree', 'list', '--porcelain')).out.split('\n\n').flatMap((entry) => {
    const lines = entry.split('\n');
    const at = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    try { return fs.realpathSync(at) === real ? branches.filter((b) => lines.includes(`branch refs/heads/${b}`)) : []; } catch { return []; }
  })[0];
  if (!id) refuse('already exists');
  const commits = Number((await git(root, 'rev-list', '--count', `${ref}..refs/heads/${id}`)).out);
  const changed = (await git(dir, 'status', '--porcelain')).out.split('\n').filter(Boolean).length;
  const work = workWords(commits, changed, `beyond ${base}`);
  if (work && reattach) return { reattached: `Re-attached the worktree ${storedPath(dir)} on ${id}: it holds ${work}.`, branch: id };
  if (work) refuse(`holds ${work}`);
  // --force takes the ignored files with it; status has shown nothing else is there.
  const removed = await git(root, 'worktree', 'remove', '--force', dir);
  if (!removed.ok) fail(`--worktree: could not remove the leftover ${dir}: ${removed.err}`);
  const deleted = await git(root, 'branch', '--quiet', '-D', id);
  if (!deleted.ok) fail(`--worktree: could not delete the leftover branch ${id}: ${deleted.err}`);
  return { remade: `Remade the leftover worktree ${storedPath(dir)} from ${base}: it held no commits or changes.` };
}

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
// The work a worktree holds that removing it would lose, in words: commits, followed by words, and changed files not
// committed. → "2 commits beyond main and 1 changed file", or '' when it holds none.
const workWords = (commits, changed, words) => [...(commits ? [`${count(commits, 'commit')} ${words}`] : []), ...(changed ? [count(changed, 'changed file')] : [])].join(' and ');

// refs/kickflip/tested/<branch> keeps the commit whose whole set of tests passed last (test-gate.mjs markTested, testedAsIs). It lives here, beside the worktree it was tested in, since removeClosedWorktree deletes it with its
// branch ([The worktree module splits into git, lifecycle, test runs, land queue and land](../docs/adr/2026-12-10-1911-the-worktree-module-splits-into-git-lifecycle-test-runs-land-queue-and-land.md)).
export const testedRef = (branch) => `refs/kickflip/tested/${branch}`;

// The refs that hold what landed on a board's base, from builderRepo's answer: the base here, the branch it lands on and
// origin's base.
export const baseRefs = ({ base, lands }) => [`refs/heads/${base}`, `refs/heads/${lands.branch}`, `refs/remotes/origin/${base}`];
const holds = async (repo, commit) => (await gitAsync(repo, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`)).ok;
// Whether repo holds the head of PR number, fetched from origin when it doesn't, as after GitHub's "Update branch".
export async function holdsHead(repo, { number, head }) {
  if (await holds(repo, head)) return true;
  return Boolean(number) && (await gitAsync(repo, 'fetch', '--quiet', '--no-tags', 'origin', `refs/pull/${number}/head`)).ok && holds(repo, head);
}

// Whether worktree tree is on disk to work in: false once it is gone, or with a folder there that has no .git, which
// making it again moves aside. One with a .git that is no worktree of its repo refuses, naming it.
/** @param {{path: string, repo: string}} tree */
export async function isThere({ path: dir, repo }) {
  if (!await hasGit(dir)) return false;
  const [own, of] = await Promise.all([dir, repo].map((at) => gitAsync(at, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  if (!own.ok || !of.ok || !samePath(own.out, of.out)) fail(`${storedPath(dir)} has a .git but is no worktree of ${storedPath(repo)}; move it away first`);
  return true;
}

// What git args print in the worktree at dir. One that fails throws, since what the worktree holds isn't known then.
async function readIn(dir, ...args) {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) fail(`git ${args[0]} failed in ${storedPath(dir)}: ${r.err}`);
  return r.out;
}
// How many commits of tips, in worktree tree, neither refs nor landed, the heads of its card's PRs [{number?, head}],
// hold. A ref or head the repo lacks holds nothing.
async function neverLanded({ path: dir, repo }, tips, refs, landed) {
  const known = [];
  for (const ref of refs) if (await holds(repo, ref)) known.push(ref);
  const beyond = async () => Number(await readIn(dir, 'rev-list', '--count', ...tips, '--not', ...known));
  const commits = await beyond();
  if (!commits || !landed.length) return commits;
  for (const pr of landed) if (await holdsHead(repo, pr)) known.push(pr.head);
  return beyond();
}
// The branch of worktree tree as the refs to read it by: [its full name], or [] once the repo has none.
const ownRef = async ({ path: dir, branch }) => (await readIn(dir, 'for-each-ref', '--format=%(refname)', `refs/heads/${branch}`)).split('\n').filter((ref) => ref === `refs/heads/${branch}`);

// The work worktree tree ({path, branch, repo}) holds, in words, or '' for none: the commits of its branch and of its
// HEAD, which a detached one has alone, that never landed (neverLanded), and its uncommitted changes.
export async function heldWork(tree, refs, landed = []) {
  const commits = await neverLanded(tree, ['HEAD', ...await ownRef(tree)], refs, landed);
  const changed = (await readIn(tree.path, 'status', '--porcelain')).split('\n').filter(Boolean).length;
  return workWords(commits, changed, 'never landed');
}

// [After 14 days a closed task's folder goes and its branch stays](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// Before worktree tree's folder goes, the commits only its detached HEAD has get a branch, <branch>-detached.
// → whether its own branch holds commits that never landed, and so stays
async function keepCommits(tree, refs, landed) {
  const own = await ownRef(tree);
  const detached = !(await gitAsync(tree.path, 'symbolic-ref', '--quiet', 'HEAD')).ok;
  if (detached && await neverLanded(tree, ['HEAD'], [...refs, ...own], landed)) await readIn(tree.path, 'branch', '--force', `${tree.branch}-detached`, 'HEAD');
  return own.length > 0 && await neverLanded(tree, own, refs, landed) > 0;
}

// A closed card's worktree tree ({path, branch, repo}), removed with its branch and tested ref (land.mjs prepareLand) when it
// holds no work that never landed: no commits that neither the base here, the branch it lands on (builderRepo's lands),
// origin's base nor landed, the heads its card's PRs merged at (shared/card-prs.mjs mergedHeads), hold, and no uncommitted
// changes. One git can't read is kept. A folder with no .git is no worktree any more, so nothing is removed.
// force 'folder' removes the worktree whatever it holds, its branch staying with commits that never landed (keepCommits);
// 'all' removes the branch too. --force takes the ignored files (node_modules and the like) with it. Every git call and
// file check is async, so the hub's sweep never holds its event loop.
// → a promise of null once it is gone, or why it was kept: "1 commit never landed and 2 changed files".
/** @param {{path: string, branch: string, repo: string}} tree @param {{base: string, lands?: {branch: string}, landed?: {number?: number, head: string}[], force?: 'folder' | 'all'}} of */
export async function removeClosedWorktree(tree, { base, lands = { branch: base }, landed = [], force }) {
  const { path: dir, branch, repo } = tree;
  if (!await hasGit(dir)) return null;
  const refs = baseRefs({ base, lands });
  let branchStays = false;
  try {
    if (force === 'folder') branchStays = await keepCommits(tree, refs, landed);
    const work = force ? '' : await heldWork(tree, refs, landed);
    if (work) return work;
  } catch (e) { return e.message; }
  const removed = await gitAsync(repo, 'worktree', 'remove', '--force', dir);
  if (!removed.ok) return `git could not remove it (${removed.err})`;
  if (branchStays) return null;
  await gitAsync(repo, 'branch', '--quiet', '-D', branch);
  await gitAsync(repo, 'update-ref', '-d', testedRef(branch));
  return null;
}

// Where the board at site's builders branch from and land (hub/board-repo.mjs boardRepo): a board on GitHub or a plain
// git remote from its branch of its shared clone, fetched first; a local board from its repo's local copy of its
// recorded branch (`kickflip join` saves the folder's default branch), else main. A local board on GitHub
// whose Landing is Draft PR or Ready PR (settings.mjs opensPRs) branches from origin's branch, fetched first, and
// finishes with a PR, still in its folder
// ([Landing shows on every board on a Git repo](../docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md)).
// With no site, the running kickflip clone's main (offBoardRepo); a site the manifest doesn't list refuses. repo stands
// in for the board's folder, and for either of those.
// id names a card: on a board whose finish pushes (remote), the card's own base (item set --base) stands over the
// board's branch (docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md), and with dir, the worktree in repo that is
// asked about, one the card has for a PR alone (pr-run-tree.mjs), or repo the clone of another repo it has a PR in, the
// answer is that PR's.
// lands is where a land goes: the folder it fast-forwards and the branch checked out there, which its push sends to base.
// A board with a base worktree (hub/base-worktree.mjs) lands there, its repo being the copy that worktree came from;
// any other lands in repo, on base. lands.folder is the owner's folder that copy is, which a land then moves forward too.
// → {repo, base, remote, lands: {dir, branch, folder?}}
/** @param {any} site @param {{repo?: string, id?: string, dir?: string, manifest?: any}} [opts] @returns {{repo: string, base: any, remote: boolean, lands: {dir: string, branch: string, folder?: string}}} */
export function builderRepo(site, { repo, id, dir, manifest = readManifest() } = {}) {
  const board = site ? boardAt(site, manifest) : null;
  if (!board) {
    const folder = repo ?? (site ? fail(`${site} is no board the manifest lists, so its builds have no repo`) : offBoardRepo());
    return { repo: folder, base: 'main', remote: false, lands: { dir: folder, branch: 'main' } };
  }
  const chosen = boardRepo(board.route, manifest);
  const home = chosen.copy || chosen.repo;
  const folder = repo ?? (home || fail(`/${board.route} has no folder recorded; run kickflip join in a clone of its repo`));
  const { prs } = settingsOf(readJSON(path.join(board.dir, 'board.json'), {}), chosen);
  const remote = !chosen.local || prs;
  const item = id ? boardFiles(board.dir).flatMap(({ itemFile }) => itemFile.items).find((it) => it?.id === id) : null;
  // A rebase or fix run's worktree for a PR alone (pr-run-tree.mjs), whose finish pushes to that PR.
  const other = item?.repo_worktrees?.findLast((t) => t.path === dir || (samePath(t.repo, folder) && !(home && samePath(folder, home))));
  if (other) return { repo: folder, base: other.base, remote: true, lands: { dir: folder, branch: other.base } };
  const base = (remote && item?.base) || chosen.branch || 'main';
  const inBase = chosen.copy && samePath(folder, chosen.copy) && base === (chosen.branch || 'main');
  return { repo: folder, base, remote, lands: inBase ? { dir: chosen.repo, branch: chosen.on, ...(chosen.folder ? { folder: chosen.copy } : {}) } : { dir: folder, branch: base } };
}

// The ref a build starts from and is measured against, from builderRepo's answer: origin's base on a board whose finish
// pushes, else the branch it lands on.
export const startRef = ({ base, remote, lands }) => (remote ? `refs/remotes/origin/${base}` : `refs/heads/${lands.branch}`);
// startRef as a person or an agent types it: "origin/main".
export const startName = (at) => startRef(at).replace(/^refs\/(heads|remotes)\//, '');
// The base as an agent's git names it in a card's worktree, from builderRepo's answer: startName on a board with a base
// worktree, since the copy's own branch of the base's name can be behind.
export const baseRef = (at) => (at.lands.branch === at.base ? at.base : startName(at));

// Brings the base worktree of a board on the owner's folder level with the folder's base branch (hub/base-worktree.mjs
// followFolder), from builderRepo's answer; nothing on any other board, and nothing on one whose finish pushes, which
// goes by origin's branch.
export async function followOwnFolder({ base, remote, lands }) {
  if (!lands.folder || remote) return;
  try { await followFolder({ path: lands.dir, branch: lands.branch, copy: lands.folder }, base); } catch (e) { fail(e.message); }
}

// The worktree of card id on the board at site, from builderRepo. → a promise of makeWorktree's answer
export async function boardWorktree(site, id, { repo, busy, reattach } = {}) {
  const at = builderRepo(site, { repo, id });
  await followOwnFolder(at);
  return makeWorktree(id, { ...at, site, busy, reattach, branch: await branchName(site, id) });
}

// gh's signed-in user, asked once per process, whoever asks meanwhile sharing the answer: it can't change while a hub or
// board server runs. Null while gh has none, which isn't kept, so a login made later is found. A gh stopped by a signal
// answered nothing, so it fails rather than naming a branch without the user.
let ghLogin;
const signedInLogin = () => (ghLogin ??= gh(['api', 'user', '--jq', '.login']).then((r) => {
  const login = r.status === 0 ? r.stdout.trim() : '';
  if (!login) ghLogin = undefined;
  if (r.unanswered) fail('--worktree: gh was stopped while asked for your GitHub name');
  return login || null;
}));

// The branch a card's build works on: <login>/<board name>/<ticket id>, lower case, the board's title with spaces as _.
// The login is the board's github_login setting, else gh's signed-in user, and is left out with neither. The ticket id
// follows the board's ticket setting: a GitHub issue's number, a Linear key, else the card id. A card reworked after it
// landed (reworks, lane-of.mjs) ends it -<reworks>, so it never meets the landed branch or its PR. With no board at site
// the card id is the branch. → a promise of it
// docs/adr/2026-11-18-1220-builder-branches-are-named-by-user-board-and-ticket.md
export async function branchName(site, id) {
  const board = site ? boardAt(site) : null;
  return board ? boardBranch(withTasks(board), id) : id;
}

// branchName for a board already read with its tasks (hub/boards.mjs listBoards).
export async function boardBranch(board, id) {
  const item = board.files.flatMap(({ itemFile }) => itemFile.items).find((it) => it?.id === id);
  const tickets = storedTickets(board.tickets);
  const ticket = (item && ticketSlug(tickets, item.ticket)) || id;
  const login = board.githubLogin ?? await signedInLogin();
  const name = [login, board.title.trim().replace(/\s+/g, '_'), ticket].filter(Boolean).join('/').toLowerCase();
  return item?.reworks ? `${name}-${item.reworks}` : name;
}

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// The worktree of helper name on card id: branch <id>-<name> from base, the card's branch, in repo. → as makeWorktree
export const helperWorktree = (site, id, name, { repo, base, busy }) => makeWorktree(`${id}-${name}`, { site, repo, base, busy });

// `agent merge`: brings a helper's branch (helper {path, branch}) into the card's worktree (card {path}), then removes
// the helper's worktree and branch. A branch already in the card's history skips the merge, so a run after a conflict
// the builder resolved and committed only cleans up. A conflict is left for the builder, naming its files. A merge
// commit follows the commit standard, naming the card's ref.
// → {lines}
export async function mergeHelper(card, helper, ref) {
  const lines = [];
  if ((await git(card.path, 'merge-base', '--is-ancestor', helper.branch, 'HEAD')).ok) lines.push(`${helper.branch} is already merged`);
  else {
    const merged = await git(card.path, 'merge', '--no-edit', '-m', `chore: merge the ${helper.branch} helper branch\n\nRefs: ${ref}`, helper.branch);
    if (!merged.ok) {
      const files = (await git(card.path, 'diff', '--name-only', '--diff-filter=U')).out.split('\n').filter(Boolean);
      fail(files.length
        ? `merging ${helper.branch} conflicts in ${files.join(', ')}: resolve them, commit, and run agent merge again`
        : `could not merge ${helper.branch}: ${merged.err}`);
    }
    lines.push(`merged ${helper.branch} into ${(await git(card.path, 'rev-parse', '--abbrev-ref', 'HEAD')).out}`);
  }
  if (fs.existsSync(helper.path)) {
    const removed = await git(card.path, 'worktree', 'remove', helper.path);
    if (!removed.ok) fail(`merged, but could not remove ${helper.path}: ${removed.err}`);
    lines.push(`worktree removed: ${helper.path}`);
  }
  const deleted = await git(card.path, 'branch', '--quiet', '-d', helper.branch);
  if (deleted.ok) lines.push(`branch deleted: ${helper.branch}`);
  return { lines };
}

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// The worktree of card id for its open PR's branch, fetched from origin, for a rebase run on a PR no build of the board
// made (a PR linked by hand), in repo, by default the board's. The local branch is made from origin's, or checked out as it
// is when it already exists. → as makeWorktree
/** @param {string} site @param {string} id @param {string} branch @param {{repo?: string}} [of] */
export async function prWorktree(site, id, branch, { repo = builderRepo(site).repo } = {}) {
  const root = path.resolve(repo);
  if (!(await git(root, 'check-ref-format', '--branch', branch)).ok) fail(`"${branch}" can't be a branch name`);
  const ref = `refs/remotes/origin/${branch}`;
  const fetched = await git(root, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`);
  if (!fetched.ok) fail(`could not fetch ${branch} from origin: ${fetched.err}`);
  return onBranch(site, id, root, { branch, ref });
}

// Moves the worktree at dir, on branch, on to origin's when only origin has moved, such as by an update of the PR's branch
// on GitHub. One with commits of its own, or whose branch origin lacks, stays as it is.
export async function catchUp(dir, branch) {
  const ref = `refs/remotes/origin/${branch}`;
  const fetched = await git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`);
  if (fetched.ok) await git(dir, 'merge', '--quiet', '--ff-only', ref);
}

// Card id's worktree on branch: the repo at root's own as it is, else one made from ref, which it tracks.
async function onBranch(site, id, root, { branch, ref }) {
  const dir = worktreePath(site, id);
  return inTurn(root, async () => {
    await clearCutOffBuilds();
    // Git holds a branch as checked out in a worktree whose folder is gone until its entry is pruned.
    await git(root, 'worktree', 'prune');
    const aside = await moveAside(dir);
    if (fs.existsSync(dir)) fail(`${storedPath(dir)} already exists; land or remove it first`);
    const reuse = (await git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok;
    return { ...await buildInto(dir, { id, repo: root, branch, ref, reuse, track: true }), remade: null, reattached: null, aside };
  });
}

// [Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)
// The worktree of card id, whose own is gone, made again on branch: the repo's own, else origin's on a board whose
// finish pushes. → makeWorktree's answer, or null when the branch is gone too
/** @param {string} site @param {string} id @param {{branch: string, repo?: string}} from */
export async function branchWorktree(site, id, { branch, repo }) {
  const at = builderRepo(site, { repo, id });
  const root = path.resolve(at.repo);
  const ref = `refs/heads/${branch}`;
  if ((await git(root, 'rev-parse', '--verify', '--quiet', ref)).ok) return onBranch(site, id, root, { branch, ref });
  if (!at.remote) return null;
  const listed = await git(root, 'ls-remote', '--heads', 'origin', ref);
  if (!listed.ok) fail(`could not ask origin for ${branch}: ${listed.err}`);
  return listed.out ? prWorktree(site, id, branch) : null;
}
