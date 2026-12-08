// A builder's git worktree for a site or skill card (docs/adr/2026-10-30-1654-every-builder-works-in-a-worktree.md):
// A build's `board.mjs builder start` (with or without --worktree) and the board server's Build tap make it, and `board.mjs land` brings its branch into the live repo's main.
// Worktrees resolve under $HOME and the repo defaults to the running clone, so a scratch HOME and --repo stand in for
// the real ones.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { BoardError, nothingToLand } from './checks.mjs';
import { opensPRs, settingsOf, storedTickets } from './settings.mjs';
import { ticketSlug } from '../tickets/tickets.mjs';
import { readLandTests, readTestMinutes, readTestsNormalPriority } from '../shared/hub-settings.mjs';
import { inTurns, turnAfter } from '../shared/turns.mjs';
import { boardAt, readJSON, readManifest, samePath } from '../hub/boards.mjs';
import { boardRepo } from '../hub/board-repo.mjs';
import { cloneRoot } from '../shared/repos.mjs';
import { nodeBin, storedPath } from '../bin/install.mjs';
import { squashMessage, subjectFault } from './commit-message.mjs';
import { checkRelease, landRelease } from './release.mjs';
import { affectedTests, ownTests } from './affected.mjs';
import { sweepOrphanChromes } from '../shared/chrome.mjs';
import { readMachineState } from '../shared/machine-gate.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { testSuiteArgv } from './background.mjs';
import { buildScriptError, scriptFileOf, scriptHomeOf } from './build-script.mjs';
import { DETAIL_CAP } from './hub-lines.mjs';
import { heard } from './heard.mjs';

export const skillRepo = cloneRoot;
export const worktreesDir = () => path.join(os.homedir(), '.claude', 'kickflip', 'worktrees');
// Where card id's worktree lives: worktrees/<route>/<id> for a card on the board at site, so two boards' tasks with the
// same id never share a path; worktrees/<id> with no board at site.
export const worktreePath = (site, id) => path.join(worktreesDir(), ...[site ? boardAt(site)?.route : null].filter(Boolean), id);
const fail = (msg) => { throw new BoardError(msg); };
const execFileAsync = promisify(execFile);

export function git(cwd, ...args) {
  // core.commentChar=';' keeps a message line starting with # (an older "#N: ..." subject, or a ref wrapped to a line's
  // start): git's default cleanup strips such lines when it rewrites a message.
  const r = spawnSync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim().split('\n')[0] || killedWords(r) };
}
// A git killed by a signal writes nothing: its error is the signal, as node saw it, or as a shell's exit code over 128
// gives it.
const killedWords = ({ signal, status }) => {
  const name = signal ?? Object.keys(os.constants.signals).find((s) => os.constants.signals[s] === status - 128);
  return name ? `git killed by ${name}` : '';
};
const short = (repo, ref) => git(repo, 'rev-parse', '--short', ref).out;

// → {path, branch, repo, remade, reattached}: a builder branch from base, checked out outside the shared clone. A worktree
// an earlier build left at the path is remade when it holds no work (removeLeftover), and remade is the line saying so,
// else null. With reattach (a task one of whose builds made it), one holding work is kept as it stands, on its branch,
// and reattached is the line saying so, else null.
// The worktree is built under staging and moved to its path whole (buildAside), so the path holds nothing or all of it
// (docs/adr/2026-11-28-0359-a-worktree-is-built-aside-and-moved-into-place-whole.md).
export function makeWorktree(id, { site, repo = skillRepo(), base = 'main', remote = false, busy = [], branch = id, reattach = false } = {}) {
  const root = path.resolve(repo);
  if (!git(root, 'rev-parse', '--git-dir').ok) fail(`--repo ${root} is not a git repo`);
  if (!git(root, 'check-ref-format', '--branch', branch).ok) fail(`--worktree: "${branch}" can't be a branch name`);
  if (!git(root, 'check-ref-format', '--branch', base).ok) fail('--worktree: invalid base branch');
  const ref = remote ? `refs/remotes/origin/${base}` : `refs/heads/${base}`;
  // The shared clone is fetched only when a board picks it; offline, the last fetched tip still serves.
  if (remote) git(root, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:${ref}`);
  if (!git(root, 'rev-parse', '--verify', '--quiet', ref).ok) fail(`--worktree: ${root} has no ${base} branch`);
  const dir = worktreePath(site, id);
  clearCutOffBuilds();
  const left = fs.existsSync(dir) ? removeLeftover(root, dir, [id, branch], { ref, base, busy, reattach }) : null;
  if (left?.reattached) return { path: storedPath(dir), branch: left.branch, repo: storedPath(root), remade: null, reattached: left.reattached };
  const remade = left?.remade ?? null;
  remakeLeftoverBranch(root, branch, ref);
  refuseNesting(root, branch);
  const aside = buildAside({ id, repo: root, branch, ref });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const moved = git(root, 'worktree', 'move', path.join(aside, id), dir);
  if (!moved.ok) { clearBuild(aside); fail(`--worktree: git worktree move failed: ${moved.err}`); }
  fs.rmSync(aside, { recursive: true, force: true });
  return { path: storedPath(dir), branch, repo: storedPath(root), remade, reattached: null };
}

// A branch an earlier build left with its worktree gone: git worktree prune drops the entries of worktrees whose folder
// is gone, then a branch with no commits past ref and no worktree is deleted, for the build to make it again
// (docs/adr/2026-12-08-0700-a-build-remakes-a-leftover-branch-whose-worktree-is-gone.md). A branch still checked out in
// a worktree, or holding commits, refuses, naming its path or its commits.
function remakeLeftoverBranch(root, branch, ref) {
  git(root, 'worktree', 'prune');
  const made = `refs/heads/${branch}`;
  if (!git(root, 'rev-parse', '--verify', '--quiet', made).ok) return;
  const entry = git(root, 'worktree', 'list', '--porcelain').out.split('\n\n').find((e) => e.split('\n').includes(`branch ${made}`));
  const at = entry?.split('\n')[0].slice('worktree '.length);
  if (at) fail(`--worktree: branch ${branch} already exists in ${root}, checked out at ${at}; remove that worktree first`);
  const commits = Number(git(root, 'rev-list', '--count', `${ref}..${made}`).out);
  if (commits) fail(`--worktree: branch ${branch} already exists in ${root} and holds ${count(commits, 'commit')} beyond ${ref.replace(/^refs\/(heads|remotes)\//, '')}; land or remove it first`);
  const deleted = git(root, 'branch', '--quiet', '-D', branch);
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
// whole. A step that fails clears the build and refuses. → the build's staging folder
function buildAside(card) {
  const aside = path.join(stagingDir(), randomUUID());
  fs.mkdirSync(aside, { recursive: true });
  fs.writeFileSync(path.join(aside, 'card.json'), JSON.stringify({ ...card, pid: process.pid }));
  const tree = path.join(aside, card.id);
  for (const [step, cwd, ...args] of [
    ['worktree add', card.repo, 'worktree', 'add', '--quiet', '--detach', tree, card.ref],
    ['switch', tree, 'switch', '--quiet', '-c', card.branch, card.ref],
  ]) {
    const r = git(cwd, ...args);
    if (r.ok) continue;
    clearBuild(aside);
    fail(`--worktree: git ${step} failed: ${r.err}`);
  }
  return aside;
}

// Clears what builds cut off by a kill left under staging: each whose pid no longer runs, and one with no card.json
// (cut off between its folder and its file) once an hour old. A build still running elsewhere keeps its folder.
function clearCutOffBuilds() {
  let names = [];
  try { names = fs.readdirSync(stagingDir()); } catch { return; }
  for (const name of names) {
    const aside = path.join(stagingDir(), name);
    const card = readCard(aside);
    // A folder another build cleared since the listing is gone, so its age reads 0.
    const age = Date.now() - (fs.statSync(aside, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
    if (card ? lives(card.pid) : age < STAGING_NAMELESS) continue;
    clearBuild(aside);
  }
}

// Removes the build at aside unjudged: its worktree (-f -f takes one a kill left locked "initializing"), git's entry for
// it, and the branch it made when the tree is on it and it holds no commits past its ref.
function clearBuild(aside) {
  const card = readCard(aside);
  if (!card) { fs.rmSync(aside, { recursive: true, force: true }); return; }
  const tree = path.join(aside, card.id);
  const made = `refs/heads/${card.branch}`;
  const onBranch = git(tree, 'symbolic-ref', '--quiet', 'HEAD').out === made;
  git(card.repo, 'worktree', 'remove', '-f', '-f', tree);
  fs.rmSync(aside, { recursive: true, force: true });
  git(card.repo, 'worktree', 'prune');
  if (onBranch && git(card.repo, 'rev-list', '--count', `${card.ref}..${made}`).out === '0') git(card.repo, 'branch', '--quiet', '-D', card.branch);
}

// Git can't hold both a/b and a/b/c as branches: a branch that is a prefix of name, or that name is a prefix of, refuses.
function refuseNesting(root, name) {
  const parts = name.split('/');
  const prefixes = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
  const taken = prefixes.find((p) => git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${p}`).ok);
  if (taken) fail(`--worktree: branch ${taken} already exists in ${root}, so git can't make ${name}; rename or delete ${taken}`);
  const under = git(root, 'for-each-ref', '--count=1', '--format=%(refname:short)', `refs/heads/${name}/`).out;
  if (under) fail(`--worktree: branch ${under} already exists in ${root}, so git can't make ${name}; rename or delete ${under}`);
}

// The worktree at dir, on one of branches (the card id of an earlier build, or the branch this one names) of root, that an earlier build left: removed with its branch when it holds no commits
// beyond ref and no changes and no path in busy (the other open builder records' worktrees) names it; anything else at
// dir refuses, naming the work it holds (docs/adr/2026-11-03-1653-a-build-remakes-a-leftover-worktree-that-holds-no-work.md),
// unless reattach keeps one holding work for the task's next build
// (docs/adr/2026-12-08-0129-a-tasks-next-build-re-attaches-its-worktree-that-holds-work.md).
// → {remade: the line saying so} or {reattached: the line saying so, branch}
function removeLeftover(root, dir, branches, { ref, base, busy, reattach }) {
  const refuse = (why) => fail(`--worktree: ${dir} ${why}; land or remove it first`);
  if (busy.includes(storedPath(dir))) refuse('already exists and another open builder record uses it');
  const real = fs.realpathSync(dir);
  const id = git(root, 'worktree', 'list', '--porcelain').out.split('\n\n').flatMap((entry) => {
    const lines = entry.split('\n');
    const at = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    try { return fs.realpathSync(at) === real ? branches.filter((b) => lines.includes(`branch refs/heads/${b}`)) : []; } catch { return []; }
  })[0];
  if (!id) refuse('already exists');
  const commits = Number(git(root, 'rev-list', '--count', `${ref}..refs/heads/${id}`).out);
  const changed = git(dir, 'status', '--porcelain').out.split('\n').filter(Boolean).length;
  const work = workWords(commits, changed, `beyond ${base}`);
  if (work && reattach) return { reattached: `Re-attached the worktree ${storedPath(dir)} on ${id}: it holds ${work}.`, branch: id };
  if (work) refuse(`holds ${work}`);
  // --force takes the ignored files (node_modules and the like) with it; status has shown nothing else is there.
  const removed = git(root, 'worktree', 'remove', '--force', dir);
  if (!removed.ok) fail(`--worktree: could not remove the leftover ${dir}: ${removed.err}`);
  const deleted = git(root, 'branch', '--quiet', '-D', id);
  if (!deleted.ok) fail(`--worktree: could not delete the leftover branch ${id}: ${deleted.err}`);
  return { remade: `Remade the leftover worktree ${storedPath(dir)} from ${base}: it held no commits or changes.` };
}

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
// The work a worktree holds that removing it would lose, in words: commits, followed by words, and changed files not
// committed. → "2 commits beyond main and 1 changed file", or '' when it holds none.
const workWords = (commits, changed, words) => [...(commits ? [`${count(commits, 'commit')} ${words}`] : []), ...(changed ? [count(changed, 'changed file')] : [])].join(' and ');

// git as git() runs it, without holding the event loop while it runs, for the hub (hub/leftovers.mjs). → a promise of
// {ok, out, err}
export async function gitAsync(cwd, ...args) {
  const r = await execFileAsync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8' }).then((x) => ({ ...x, ok: true }), (e) => ({ ok: false, stdout: e.stdout, stderr: e.stderr || e.message }));
  return { ok: r.ok, out: (r.stdout || '').trim(), err: (r.stderr || '').trim().split('\n')[0] };
}

// A closed card's worktree tree ({path, branch, repo}), removed with its branch and tested ref (prepareLand) when it
// holds no work its card's base lacks: no commits that neither the base here nor origin's holds (landed counts them as
// landed, as a PR merged on GitHub has them) and no uncommitted changes. force removes it whatever it holds; --force takes the ignored files
// (node_modules and the like) with it. Every git call and file check is async, so the hub's sweep never holds its
// event loop. → a promise of null once it is gone, or why it was kept: "1 commit never landed and 2 changed files".
export async function removeClosedWorktree(tree, { base, landed = false, force = false }) {
  const { path: dir, branch, repo } = tree;
  if (!await fs.promises.stat(dir).then(() => true, () => false)) return null;
  if (!force) {
    const refs = [];
    for (const ref of [`refs/heads/${base}`, `refs/remotes/origin/${base}`]) if ((await gitAsync(repo, 'rev-parse', '--verify', '--quiet', ref)).ok) refs.push(ref);
    const commits = landed ? 0 : Number((await gitAsync(repo, 'rev-list', '--count', `refs/heads/${branch}`, '--not', ...refs)).out);
    const changed = (await gitAsync(dir, 'status', '--porcelain')).out.split('\n').filter(Boolean).length;
    const work = workWords(commits, changed, 'never landed');
    if (work) return work;
  }
  const removed = await gitAsync(repo, 'worktree', 'remove', '--force', dir);
  if (!removed.ok) return `git could not remove it (${removed.err})`;
  await gitAsync(repo, 'branch', '--quiet', '-D', branch);
  await gitAsync(repo, 'update-ref', '-d', testedRef(branch));
  return null;
}

// Where the board at site's builders branch from and land (hub/board-repo.mjs boardRepo): a board on GitHub or a plain
// git remote from its branch of its shared clone, fetched first; a local board from its repo's local copy of its
// recorded branch (`kickflip join` saves the folder's default branch), else main. The hub board is local while its
// Landing is Merge; on Draft PR or Ready PR (settings.mjs opensPRs) it branches from origin's branch, fetched first, and
// finishes with a PR, still in its folder (docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md).
// With no site, or a site that isn't a board, the running kickflip clone's main. repo stands in for the board's folder.
// id names a card: on a board whose finish pushes (remote), the card's own base (item set --base) stands over the
// board's branch (docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md).
// → {repo, base, remote}
export function builderRepo(site, { repo, id, manifest = readManifest() } = {}) {
  const board = site ? boardAt(site, manifest) : null;
  if (!board) return { repo: repo ?? skillRepo(), base: 'main', remote: false };
  const chosen = boardRepo(board.route, manifest);
  const folder = repo ?? (chosen.repo || fail(`/${board.route} has no folder recorded for its session; rejoin it from its repo folder`));
  const prs = opensPRs(chosen, settingsOf(readJSON(path.join(board.dir, 'board.json'), {}), chosen));
  const remote = !chosen.local || prs;
  const own = remote && id ? board.files.flatMap(({ itemFile }) => itemFile.items).find((it) => it?.id === id)?.base : null;
  return { repo: folder, base: own || chosen.branch || 'main', remote };
}

// The worktree of card id on the board at site, from builderRepo. → as makeWorktree
export const boardWorktree = (site, id, { repo, busy, reattach } = {}) => makeWorktree(id, { ...builderRepo(site, { repo, id }), site, busy, reattach, branch: branchName(site, id) });

// gh's signed-in user, read once per process: it can't change while a hub or board server runs. Null while gh has none,
// which isn't kept, so a login made later is found.
let ghLogin;
const signedInLogin = () => {
  if (ghLogin) return ghLogin;
  const r = spawnSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8' });
  const login = r.status === 0 ? r.stdout.trim() : '';
  if (login) ghLogin = login;
  return login || null;
};

// The branch a card's build works on: <login>/<board name>/<ticket id>, lower case, the board's title with spaces as _.
// The login is the board's github_login setting, else gh's signed-in user, and is left out with neither. The ticket id
// follows the board's ticket setting: a GitHub issue's number, a Linear key, else the card id. With no board at site the card id is
// the branch.
// docs/adr/2026-11-18-1220-builder-branches-are-named-by-user-board-and-ticket.md
export function branchName(site, id) {
  const board = site ? boardAt(site) : null;
  return board ? boardBranch(board, id) : id;
}

// branchName for a board already read (hub/boards.mjs boardOf).
export function boardBranch(board, id) {
  const item = board.files.flatMap(({ itemFile }) => itemFile.items).find((it) => it?.id === id);
  const tickets = storedTickets(board.tickets);
  const ticket = (item && ticketSlug(tickets, item.ticket)) || id;
  const login = board.githubLogin ?? signedInLogin();
  return [login, board.title.trim().replace(/\s+/g, '_'), ticket].filter(Boolean).join('/').toLowerCase();
}

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// The worktree of helper name on card id: branch <id>-<name> from base, the card's branch, in repo. → as makeWorktree
export const helperWorktree = (site, id, name, { repo, base, busy }) => makeWorktree(`${id}-${name}`, { site, repo, base, busy });

// `agent merge`: brings a helper's branch (helper {path, branch}) into the card's worktree (card {path}), then removes
// the helper's worktree and branch. A branch already in the card's history skips the merge, so a run after a conflict
// the builder resolved and committed only cleans up. A conflict is left for the builder, naming its files. A merge
// commit follows the commit standard, naming the card's ref.
// → {lines}
export function mergeHelper(card, helper, ref) {
  const lines = [];
  if (git(card.path, 'merge-base', '--is-ancestor', helper.branch, 'HEAD').ok) lines.push(`${helper.branch} is already merged`);
  else {
    const merged = git(card.path, 'merge', '--no-edit', '-m', `chore: merge the ${helper.branch} helper branch\n\nRefs: ${ref}`, helper.branch);
    if (!merged.ok) {
      const files = git(card.path, 'diff', '--name-only', '--diff-filter=U').out.split('\n').filter(Boolean);
      fail(files.length
        ? `merging ${helper.branch} conflicts in ${files.join(', ')}: resolve them, commit, and run agent merge again`
        : `could not merge ${helper.branch}: ${merged.err}`);
    }
    lines.push(`merged ${helper.branch} into ${git(card.path, 'rev-parse', '--abbrev-ref', 'HEAD').out}`);
  }
  if (fs.existsSync(helper.path)) {
    const removed = git(card.path, 'worktree', 'remove', helper.path);
    if (!removed.ok) fail(`merged, but could not remove ${helper.path}: ${removed.err}`);
    lines.push(`worktree removed: ${helper.path}`);
  }
  const deleted = git(card.path, 'branch', '--quiet', '-d', helper.branch);
  if (deleted.ok) lines.push(`branch deleted: ${helper.branch}`);
  return { lines };
}

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// The worktree of card id for its open PR's branch, fetched from origin, for a rebase run on a PR no build of the board
// made (a PR linked by hand). The local branch is made from origin's, or checked out as it is when it already exists.
// → as makeWorktree
export function prWorktree(site, id, branch) {
  const { repo } = builderRepo(site);
  const root = path.resolve(repo);
  if (!git(root, 'check-ref-format', '--branch', branch).ok) fail(`"${branch}" can't be a branch name`);
  const ref = `refs/remotes/origin/${branch}`;
  const fetched = git(root, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`);
  if (!fetched.ok) fail(`could not fetch ${branch} from origin: ${fetched.err}`);
  const dir = worktreePath(site, id);
  if (fs.existsSync(dir)) fail(`${storedPath(dir)} already exists; land or remove it first`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const exists = git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).ok;
  const r = exists ? git(root, 'worktree', 'add', '--quiet', dir, branch) : git(root, 'worktree', 'add', '--quiet', '--track', '-b', branch, dir, ref);
  if (!r.ok) fail(`git worktree add failed: ${r.err}`);
  return { path: storedPath(dir), branch, repo: storedPath(root), remade: null };
}

function testFiles(dir) {
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === '.repos' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (e.name.endsWith('.test.mjs')) found.push(path.join(d, e.name));
    }
  };
  walk(dir);
  return found.sort();
}

const EXIT_WITH_RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'exit-with-run.mjs');

// The test files a run starts at once: half the host's cores, at least two, so several suites at a time don't pile their
// files up on a loaded Mac (docs/adr/2026-11-12-1600-the-test-runner-caps-concurrency-to-half-the-cores.md,
// docs/adr/2026-11-18-0400-builds-run-at-background-priority.md). runs is how many runs share that half, each at least
// one file (docs/adr/2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md).
export const testConcurrency = (runs = 1) => Math.max(1, Math.floor(Math.max(2, Math.floor(os.availableParallelism() / 2)) / runs));

// The `node --test` arguments of a run over files.
export const testArgs = (testLimit, files, concurrency = testConcurrency()) => ['--test', '--test-reporter=tap', `--test-concurrency=${concurrency}`, `--test-timeout=${testLimit}`, ...files];

// The worktree's tests, as a promise, at Hub settings' Test Suites priority (inGroup): files, repo-relative, else every
// *.test.mjs file in it, concurrency of them at once (testArgs). NODE_TEST_CONTEXT is dropped, since a run started from inside a test would otherwise report to that test's runner instead of exiting with its own result. KICKFLIP_TAILSCALE is a failing
// stub, so a test's hub never reaches the host's Tailscale; a test with its own stub names it. Every node process of the
// run loads exit-with-run.mjs, which exits it once this process is gone. Each test fails once it runs past
// testLimit; each test file's process ends once fileLimit passes with no test of it finishing, failed by name with the
// tests it is in, what holds it open and the commands it waits on, whether a handle its tests left holds it open, a
// child it awaits runs on, or it is stuck before its tests start, which testLimit never bounds
// (docs/adr/2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md); and the whole run is cut off
// once limit passes with no test of any file finishing, or once cutoff, when given, resolves (inGroup), so a run still
// finishing tests runs on however long a busy host makes it
// (docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md): its process group is killed, so a hung
// file's child dies with it, and → {hung: {after, files}} naming the files still running, with the partial output and
// those processes saved to the log (docs/adr/2026-11-05-0725-land-suites-run-side-by-side-under-a-time-limit.md).
// Whatever the run's tests left running in its process group is killed as the run exits, headless Chromes its files
// left behind are swept at the run's start and end (docs/adr/2026-11-22-2350-a-test-files-headless-chrome-ends-with-it.md),
// and the temp folder its TMPDIR names is removed.
export function nodeTests(dir, { files: chosen, limit = runLimit(), testLimit = 5 * 60 * 1000, fileLimit = 10 * 60 * 1000, cutoff, clock, report, every = REPORT_EVERY, concurrency } = {}) {
  sweepOrphanChromes().catch(() => {}); // a ps that fails leaves the sweep for the next run
  const files = chosen ? chosen.map((f) => path.join(dir, f)) : testFiles(dir);
  if (!files.length) return Promise.resolve({ ok: true, pass: 0, fail: 0 });
  const began = Date.now();
  const said = [report?.start(chosen ? `${files.length} test files` : `full suite, ${files.length} test files`)];
  // The runner's TAP lists every test of every file at the top level, each with its own "ok" or "not ok" line, and
  // names no total before the run ends, so progress counts the tests that have run.
  const testsDone = (tap) => [...tap.matchAll(new RegExp(TEST_DONE, 'gm'))].map((m) => Boolean(m[1]));
  const ticker = report && setInterval(() => { // poll: test-progress
    const done = testsDone(run.stdout);
    said.push(report.update(`${done.length} tests run, ${done.filter(Boolean).length} failing`));
  }, every);
  const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
  // A run started from inside a run's test has an import already, maybe another checkout's copy, which would read this
  // run's settings by its own rules, so this run's copy replaces it.
  const exitWithRun = `--import=${JSON.stringify(EXIT_WITH_RUN)}`;
  const options = [rest.NODE_OPTIONS?.replace(/\s*--import="[^"]*\/exit-with-run\.mjs"/g, '').trim(), exitWithRun].filter(Boolean).join(' ');
  // The run's own temp folder, its TMPDIR, removed as it ends: a test file killed outright leaves its temp dirs there.
  // Its name is short, as a unix socket path under it (Chrome's, a test's) has room for about 100 characters.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-'));
  const env = { ...rest, TMPDIR: tmp, KICKFLIP_TAILSCALE: '/usr/bin/false', KICKFLIP_TEST_RUN: String(process.pid), KICKFLIP_TEST_FILE_LIMIT: String(fileLimit), NODE_OPTIONS: options };
  const run = inGroup([nodeBin(), ...testArgs(testLimit, files, concurrency)], { cwd: dir, env, limit, cutoff, clock, progress: TEST_DONE });
  return run.closed.then(async ({ status, signal }) => {
    await sweepOrphanChromes().catch(() => {});
    const { stdout, stderr, left } = run;
    clearInterval(ticker);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
    const count = (name) => Number(stdout.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? 0);
    const result = { ok: status === 0, pass: count('pass'), fail: count('fail') };
    const failed = result.ok ? [] : tapFailures(stdout, dir);
    const seconds = Math.round((Date.now() - began) / 1000);
    said.push(report?.end(`${result.pass} passed, ${result.fail} failed in ${minutes(seconds)}`, { failed: result.fail }));
    await Promise.all(said);
    if (result.ok) return result;
    Object.assign(result, saveLog(stdout + stderr, left, 'tap'));
    // The runner's own args name every file, so only its children's name the files still running.
    const children = left?.filter((line) => Number(line.split(/\s+/)[1]) !== run.pid);
    if (left) result.hung = { after: duration(limit), files: files.filter((f) => children.some((p) => p.includes(f))).map((f) => path.relative(dir, f)) };
    result.failures = failed.map((f) => f.text);
    // The test files holding a failing test, by the location the runner reports for it, each with its failures' keys.
    result.failedFiles = files.map((f) => path.relative(dir, f)).filter((rel) => failed.some((f) => f.location?.includes(`/${rel}:`)));
    result.signatures = Object.fromEntries(result.failedFiles.map((rel) => [rel, failed.filter((f) => f.location?.includes(`/${rel}:`)).map((f) => f.key)]));
    const firstErr = stderr.trim().split('\n')[0];
    result.error = `${signal ? `test runner killed by ${signal}` : `test runner exited ${status}`}${firstErr ? `: ${firstErr}` : ''}`;
    return result;
  });
}
// Hub settings' Test time limit in ms, read as each run starts
// (docs/adr/2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md).
const runLimit = () => readTestMinutes() * 60 * 1000;
// A test's line in the runner's TAP, once it finished: "ok" or "not ok", its number and name.
const TEST_DONE = /^(not )?ok \d+ /m;
// How often a run's progress is reported.
const REPORT_EVERY = 2 * 60 * 1000;
const duration = (ms) => ms % 60000 ? `${ms / 1000} seconds` : `${ms / 60000} minutes`;
const minutes = (seconds) => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

// SIGKILL to the process group pgid. macOS answers EPERM, not ESRCH, for a group whose processes have all died but
// aren't yet reaped, so both mean the group is already gone.
export function killGroup(pgid) {
  try { process.kill(-pgid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH' && e.code !== 'EPERM') throw e; }
}

// A test run's argv run at Hub settings' Test Suites priority (background.mjs testSuiteArgv) in dir, in a process group
// of its own, killed with its group as it exits, and at its cutoff with whatever of the group still runs. The cutoff is at limit, counted again from each new
// stdout line matching progress when that is given, on clock's setTimeout (the global one unless a test gives its own,
// docs/adr/2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md); or, when cutoff is given, once the
// promise cutoff({heard}) returns resolves; heard(pattern) resolves once the run's stdout matches pattern
// (docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md).
// → {pid, stdout, stderr, both, left, closed}: the output so far, stdout and stderr each and both as they came; left,
// null unless the run was cut off, the group's processes then; closed, a promise of {status, signal}.
function inGroup(argv, { cwd, env, limit, cutoff, clock = globalThis, progress }) {
  const [wrapper, ...wrapped] = testSuiteArgv(argv, { normal: readTestsNormalPriority() });
  const child = spawn(wrapper, wrapped, { cwd, env, detached: true });
  child.once('exit', () => killGroup(child.pid));
  const run = { pid: child.pid, stdout: '', stderr: '', both: '', left: null };
  let ended = false;
  let timer;
  let checked = 0; // where stdout's last whole line ends, past which progress hasn't been looked for
  child.stdout.setEncoding('utf8').on('data', (d) => {
    run.stdout += d;
    run.both += d;
    if (progress && timer && progress.test(run.stdout.slice(checked, run.stdout.lastIndexOf('\n') + 1))) timer.refresh();
    checked = run.stdout.lastIndexOf('\n') + 1;
  });
  child.stderr.setEncoding('utf8').on('data', (d) => { run.stderr += d; run.both += d; });
  const cutOff = () => {
    if (ended) return;
    run.left = spawnSync('ps', ['-A', '-o', 'pgid=,pid=,args='], { encoding: 'utf8' }).stdout.split('\n')
      .filter((line) => Number(line.trim().split(/\s+/)[0]) === child.pid).map((line) => line.trim());
    if (run.left.length) killGroup(child.pid);
    // A process outside the group can still hold the output pipes open.
    const release = () => { child.stdout.destroy(); child.stderr.destroy(); };
    if (child.exitCode === null && child.signalCode === null) child.once('exit', release); else release();
  };
  if (cutoff) cutoff({ heard: (pattern) => heard(child.stdout, pattern) }).then(cutOff);
  else timer = clock.setTimeout(cutOff, limit);
  run.closed = new Promise((resolve) => child.on('close', (status, signal) => { ended = true; clock.clearTimeout(timer); resolve({ status, signal }); }));
  return run;
}

// A failed run's output, with the processes still running at its cutoff, saved to ~/.claude/kickflip/logs as
// land-<uuid>.tap or .log, which LAND_LOG matches. → {log: the file} or {logError}
export const LAND_LOG = /^land-[0-9a-f-]{36}\.(?:tap|log)$/;
function saveLog(output, left, extension) {
  const logs = path.join(os.homedir(), '.claude', 'kickflip', 'logs');
  try {
    fs.mkdirSync(logs, { recursive: true });
    const log = path.join(logs, `land-${randomUUID()}.${extension}`);
    fs.writeFileSync(log, output + (left ? `\n# processes still running at the cutoff\n${left.join('\n')}\n` : ''), { mode: 0o600 });
    return { log };
  } catch (e) { return { logError: `Could not save the full test output: ${e.message}` }; }
}

// docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md
// A repo's tests as passTests' runTests, for a run in a worktree or checkout: the board's test script, found as its
// release script is (build-script.mjs scriptFileOf: the board in site's scripts/test, else the run's `.kickflip/test`), run
// whole and handed base when there is one; else nodeRun, the node test files the change since base affects
// (affectedRun), or every one with no base; else a refusal naming where the script goes. A script that exits 0 having
// run nothing opts a repo out.
export const repoRun = ({ site, base, say = console.log, limit, nodeRun = base ? affectedRun(base, say) : (dir, opts) => nodeTests(dir, opts) }) => (dir, opts = {}) => {
  const file = scriptFileOf(site, 'test', dir);
  if (fs.existsSync(file)) {
    say(`testing with ${testShown(site)}${base ? `, handed ${base}` : ''}`);
    return scriptTests(dir, { site, file, args: base ? [base] : [], limit, ...opts });
  }
  if (!testFiles(dir).length) {
    const name = path.basename(path.dirname(git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').out));
    fail(`no test command for ${name}: add an executable .kickflip/test, or write kickflip's with board.mjs script set test, handed the base; one that exits 0 lands untested`);
  }
  return nodeRun(dir, opts);
};
// How a run's lines name the board's test script.
const testShown = (site) => (scriptHomeOf(site, 'test') === 'kickflip' ? 'scripts/test in kickflip' : '.kickflip/test');
const SCRIPT_LINES = 20;

// The board's test script file run in dir with args and no shell, checked as a build script is (build-script.mjs
// buildScriptError), under nodeTests' limit and process-group kill, at Hub settings' Test Suites priority. report, when
// given, is told its start and result, the result ending with its last line. → {ok, pass: 0, fail: 0, passed: the words a pass says}, and on a failure
// {failures: its exit and last lines, log, logError, hung: {after, files: [the script]}, error}. A failure names no
// test file, so passTests never reruns it on the base.
async function scriptTests(dir, { site, file, args, limit = runLimit(), clock, report }) {
  const shown = testShown(site);
  const invalid = buildScriptError(file);
  if (invalid) fail(invalid.replace(/^Build script( \S+(?= must))?/, shown));
  const began = Date.now();
  await report?.start(shown);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const run = inGroup([file, ...args], { cwd: dir, env, limit, clock });
  const { status, signal } = await run.closed;
  const printed = run.both.split('\n').map((line) => line.trimEnd()).filter(Boolean);
  const last = printed.at(-1) ?? '';
  const ok = status === 0 && !run.left;
  const head = `${shown} ${ok ? 'passed' : 'failed'} in ${minutes(Math.round((Date.now() - began) / 1000))}`;
  const line = last ? `${head}: ${last}` : head;
  await report?.end(line.length > DETAIL_CAP ? `${line.slice(0, DETAIL_CAP - 1)}…` : line, { failed: ok ? 0 : 1 });
  if (ok) return { ok, pass: 0, fail: 0, passed: last ? `${shown} passed: ${last}` : `${shown} passed` };
  const exit = signal ? `${shown} was killed by ${signal}` : `${shown} exited ${status}`;
  return {
    ok, pass: 0, fail: 0, error: exit, failures: [exit, ...printed.slice(-SCRIPT_LINES)],
    ...(run.left ? { hung: { after: duration(limit), files: [shown] } } : {}),
    ...saveLog(run.both, run.left, 'log'),
  };
}

// Each failing test of a TAP run in dir: {text, the name, location and error excerpt a refusal shows; location; key,
// its name and diagnostic without the location, duration and stack, and dir read as ".", so the same failure in another
// checkout of the repo has the same key}.
const UNKEYED = ['location', 'duration_ms', 'stack'];
function tapFailures(tap, dir) {
  // The longer first, so a symlinked tmp's real path (/private/var/…) isn't half replaced through its link (/var/…).
  const here = [...new Set([dir, fs.realpathSync(dir)])].sort((a, b) => b.length - a.length);
  const lines = tap.split('\n');
  const parents = [];
  const failures = [];
  const scalar = (s) => s.startsWith("'") ? s.slice(1, -1).replaceAll("''", "'") : s.startsWith('"') ? JSON.parse(s) : s;
  for (let i = 0; i < lines.length; i++) {
    const subtest = /^(\s*)# Subtest: (.*)$/.exec(lines[i]);
    if (subtest) {
      const indent = subtest[1].length;
      while (parents.length && parents.at(-1).indent >= indent) parents.pop();
      parents.push({ indent, name: subtest[2] });
    }
    const failed = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]);
    if (!failed || / # (?:TODO|SKIP)\b/i.test(failed[2])) continue;
    const indent = failed[1].length;
    const name = [...parents.filter((p) => p.indent < indent).map((p) => p.name), failed[2]].join(' > ');
    const diagnostic = [];
    for (let j = i + 1; j < lines.length && lines[j].startsWith(' '.repeat(indent + 2)); j++) diagnostic.push(lines[j]);
    const field = (key) => diagnostic.find((line) => line.startsWith(`${' '.repeat(indent + 2)}${key}: `))?.slice(indent + key.length + 4);
    const location = field('location');
    const error = field('error');
    let excerpt = [];
    if (error && /^[|>]/.test(error)) {
      const start = diagnostic.findIndex((line) => line.startsWith(`${' '.repeat(indent + 2)}error: `)) + 1;
      for (let j = start; j < diagnostic.length && diagnostic[j].startsWith(' '.repeat(indent + 4)); j++) excerpt.push(diagnostic[j].slice(indent + 4));
    } else if (error) excerpt = scalar(error).split('\n');
    if (excerpt[0] === 'test failed') {
      const output = [];
      let j = i - 1;
      if (lines[j]?.startsWith('# Subtest: ')) j--;
      for (; j >= 0 && lines[j].startsWith('# ') && !lines[j].startsWith('# Subtest: '); j--) output.unshift(lines[j].slice(2));
      const start = output.findIndex((line) => /^\w*Error(?: \[[^\]]+\])?:/.test(line));
      if (start >= 0) excerpt = output.slice(start);
    }
    const kept = [];
    let dropping = false;
    for (const line of diagnostic) {
      const key = line.startsWith(' '.repeat(indent + 2)) && !line.startsWith(' '.repeat(indent + 3)) && /^\s*([\w-]+):/.exec(line)?.[1];
      if (key) dropping = UNKEYED.includes(key);
      else if (line.slice(indent + 2).startsWith('...') || line.slice(indent + 2).startsWith('---')) dropping = false;
      if (!dropping) kept.push(line.slice(indent + 2));
    }
    failures.push({
      text: `${name}\n  ${location ? scalar(location) : 'file not reported by test runner'}${excerpt.length ? '\n' + excerpt.slice(0, 3).map((line) => `  ${line}`).join('\n') : ''}`,
      location: location && scalar(location),
      key: here.reduce((k, d) => k.split(d).join('.'), [name, ...kept].join('\n')),
    });
  }
  return failures;
}

// Brings a checked worktree's branch into the live repo's base branch (builderRepo's base), saying each step: refuses
// unless the repo has base checked out, naming it, or while the worktree has uncommitted changes or the branch adds
// nothing; squashes it into one commit and rebases that onto base when base moved, refusing on a conflict with the
// rebase undone; runs the repo's tests unless that commit passed them already (prepareLand); fast-forwards base
// (landPrepared); pushes it when the caller asks (push). The worktree and branch go once its card is closed
// (removeClosedWorktree). It restarts nothing: the hub restarts what runs new code once idle
// (docs/adr/2026-11-15-2221-new-server-code-waits-behind-a-restart-row-and-restarts-itself-once-idle.md).
// One land at a time on the host: ~/.claude/kickflip/land.lock
// {card, pid, at} names the card landing. A land that finds it held waits its turn across every process, in a file per
// ask in ~/.claude/kickflip/land.queue, named <asked ms>-<count>-<pid> and holding {card, site, key, first}, calling
// onWait(card) with the card it waits for. The queue goes in the hub's turns (queuedAsks): bumped first, the earliest
// bump (first) ahead, then the boards in turn, each board's first in first out by asked, when the land was asked for, so
// a land that lets go of the lock to test again keeps its place
// (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md,
// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md). A bump never stops the land holding the
// lock. A waiter wakes when its own ask is moved, the queue's turn moves, or the one file it waits on goes: the lock,
// or the nearest ask ahead of it. A lock or ask whose process is gone is taken over, found by a slow recheck since a process that dies removes
// neither.
const kickflipDir = () => path.join(os.homedir(), '.claude', 'kickflip');
const landing = () => path.join(kickflipDir(), 'landing');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const RECHECK_MS = 5000;
// Resolves once any of files is removed or replaced, or after RECHECK_MS; at once if one is already gone. On macOS a
// file's watch is a kqueue note the event loop registers on its next poll, so the files are checked again once a poll
// has run (two immediates on, since one can fall in the check phase right after the poll that ran this): a file removed
// before the note was live is caught there (docs/adr/2026-11-05-2159-a-land-waits-on-one-file-and-a-hub-event-is-written-once.md).
async function untilGone(files) {
  const watched = [];
  let timer;
  try {
    for (const file of files) {
      try { watched.push({ file, ino: fs.statSync(file).ino, watcher: fs.watch(file) }); } catch { return; }
    }
    await new Promise((resolve) => {
      for (const { watcher } of watched) watcher.on('change', resolve).on('error', resolve);
      timer = setTimeout(resolve, RECHECK_MS);
      setImmediate(() => setImmediate(() => {
        for (const { file, ino } of watched) {
          let now = null;
          try { now = fs.statSync(file).ino; } catch {}
          if (now !== ino) resolve();
        }
      }));
    });
  } finally { clearTimeout(timer); for (const { watcher } of watched) watcher.close(); }
}
const queueDir = (name) => path.join(kickflipDir(), `${name}.queue`);
const ticketPid = (ticket) => Number(ticket.split('-')[2]);
const readTicket = (queue, ticket) => { try { return JSON.parse(fs.readFileSync(path.join(queue, ticket), 'utf8')); } catch { return {}; } };
// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// <name>.turn {last}: the board the queue's last turn went to.
const turnOf = (name) => path.join(kickflipDir(), `${name}.turn`);
const lastTurn = (name) => { try { return JSON.parse(fs.readFileSync(turnOf(name), 'utf8')).last ?? null; } catch { return null; } };
// The live asks of queue name (a dead process's ticket is removed as it is read), in the hub's turn order (shared/turns.mjs inTurns), each board's by name, which starts
// with asked, each {ticket, card, site, key, first}.
export function queuedAsks(name) {
  const queue = queueDir(name);
  let tickets = [];
  try { tickets = fs.readdirSync(queue).filter((t) => !t.endsWith('.tmp')).sort(); } catch {}
  for (const t of tickets) if (!alive(ticketPid(t))) fs.rmSync(path.join(queue, t), { force: true });
  return inTurns(tickets.filter((t) => alive(ticketPid(t))).map((ticket) => ({ ticket, ...readTicket(queue, ticket) })), lastTurn(name));
}
// The ask that takes queue name's next place moves its turn on (turnAfter), which wakes every ask waiting there to
// read its place again. The turn file is there before any ask waits on it.
function takeTurn(name, ask) {
  const last = lastTurn(name);
  const next = turnAfter([ask], last);
  if (next !== last) writeJSON(turnOf(name), { last: next });
}
const turnKept = (name) => { if (!fs.existsSync(turnOf(name))) writeJSON(turnOf(name), { last: null }); };
const writeJSON = (file, content) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(content));
  fs.renameSync(tmp, file);
};
const writeTicket = (queue, ticket, content) => writeJSON(path.join(queue, ticket), content);
let asks = 0;
// The lock named name (<name>.lock, queue in <name>.queue) held while fn runs; onWait(card) names who it waits for.
// site and key name the board card the ask is for, and first its standing bump, so a bump can move it.
async function holdingQueuedLock(name, card, fn, { onWait, onTurn, asked = Date.now(), site = null, key = null, first = null } = {}) {
  const file = path.join(kickflipDir(), `${name}.lock`);
  const queue = queueDir(name);
  fs.mkdirSync(queue, { recursive: true });
  const ticket = `${String(asked).padStart(15, '0')}-${String(asks++).padStart(6, '0')}-${process.pid}`;
  writeTicket(queue, ticket, { card, site, key, first });
  turnKept(name);
  let waitingFor = null;
  try {
    for (;;) {
      const all = queuedAsks(name);
      const mine = all.findIndex((a) => a.ticket === ticket);
      const ahead = all.slice(0, mine);
      let held = null;
      if (!ahead.length) {
        try { fs.writeFileSync(file, JSON.stringify({ card, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' }); takeTurn(name, all[mine]); break; }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
          if (!(Number.isInteger(held?.pid) && alive(held.pid))) { fs.rmSync(file, { force: true }); continue; }
        }
      }
      const who = held?.card ?? (ahead.length ? `the ${name} ahead` : null);
      if (who && who !== waitingFor) { waitingFor = who; await onWait?.(who); }
      await untilGone([ahead.length ? path.join(queue, ahead.at(-1).ticket) : file, path.join(queue, ticket), turnOf(name)]);
    }
  } finally {
    fs.rmSync(path.join(queue, ticket), { force: true });
    if (waitingFor) await onTurn?.();
  }
  try { return await fn(); } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.rmSync(file, { force: true }); } catch {}
  }
}
export const holdingLandLock = (card, fn, opts) => holdingQueuedLock('land', card, fn, opts);

// docs/adr/2026-11-16-0700-land-test-runs-take-turns-on-the-host.md
// fn run in one of slots test slots on the host, a file per run in ~/.claude/kickflip/landtest.running named like its
// ask in landtest.queue, which orders the asks as the land queue does (bumped, then the boards in turn). The ask at the head
// of the queue starts once fewer than slots runs are live; onWait(card) names the run it waits for. A run whose process
// is gone is not counted.
export async function holdingTestSlot(card, fn, { slots, onWait, onTurn, asked = Date.now(), site = null, key = null, first = null } = {}) {
  const queue = queueDir('landtest');
  const running = path.join(kickflipDir(), 'landtest.running');
  fs.mkdirSync(queue, { recursive: true });
  fs.mkdirSync(running, { recursive: true });
  const ticket = `${String(asked).padStart(15, '0')}-${String(asks++).padStart(6, '0')}-${process.pid}`;
  writeTicket(queue, ticket, { card, site, key, first });
  turnKept('landtest');
  let waitingFor = null;
  try {
    for (;;) {
      const all = queuedAsks('landtest');
      const mine = all.findIndex((a) => a.ticket === ticket);
      const ahead = all.slice(0, mine);
      const live = [];
      for (const name of fs.readdirSync(running).filter((t) => !t.endsWith('.tmp'))) {
        if (alive(ticketPid(name))) live.push(name);
        else fs.rmSync(path.join(running, name), { force: true });
      }
      if (!ahead.length && live.length < slots) { writeTicket(running, ticket, { card }); takeTurn('landtest', all[mine]); break; }
      const who = ahead.length ? ahead.at(-1).card : readTicket(running, live[0]).card;
      if (who && who !== waitingFor) { waitingFor = who; await onWait?.(who); }
      await untilGone([...(ahead.length ? [path.join(queue, ahead.at(-1).ticket)] : live.map((t) => path.join(running, t))), path.join(queue, ticket), turnOf('landtest')]);
    }
  } finally {
    fs.rmSync(path.join(queue, ticket), { force: true });
    if (waitingFor) await onTurn?.();
  }
  try { return await fn(); } finally { fs.rmSync(path.join(running, ticket), { force: true }); }
}

// A bump of the card key on the board at site moves its queued lands and their test runs: first, the bump's time,
// puts them ahead of every ask not bumped and behind the ones bumped earlier; null puts them back in ask order.
// → how many asks it moved
export function moveQueuedLand(site, key, first) {
  let moved = 0;
  for (const name of ['land', 'landtest']) {
    const queue = queueDir(name);
    const mine = queuedAsks(name).filter((a) => a.key === key && a.site && samePath(a.site, site));
    for (const { ticket, ...content } of mine) writeTicket(queue, ticket, { ...content, first });
    moved += mine.length;
  }
  return moved;
}

// The host's land queue in its order: the land holding the lock, running, then the asks waiting, each {card, running,
// first}.
export function landQueue() {
  const holder = landLock();
  return [
    ...(holder ? [{ card: holder.card, running: true, first: null }] : []),
    ...queuedAsks('land').map(({ card, first }) => ({ card, running: false, first: first ?? null })),
  ];
}

// The live land lock {card, pid, at}, or null.
export function landLock() {
  try {
    const held = JSON.parse(fs.readFileSync(path.join(kickflipDir(), 'land.lock'), 'utf8'));
    return Number.isInteger(held?.pid) && alive(held.pid) ? held : null;
  } catch { return null; }
}

// One land per card: ~/.claude/kickflip/landing/<card> {pid, at, merge?} while fn runs, merge marking the land a held
// card's Merge tap started (finish.mjs landHeld). A land asked for a card already landing joins that land instead: it
// waits for it to end and → {joined: true}, so the caller reads what became of the card. A marker whose process is gone
// is taken over.
export async function joiningLand(card, fn, { merge = false } = {}) {
  const dir = landing();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, encodeURIComponent(card));
  let joined = false;
  for (;;) {
    if (joined && !fs.existsSync(file)) return { joined: true };
    try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), ...(merge ? { merge } : {}) }), { flag: 'wx' }); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let held = null;
      try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      if (!(Number.isInteger(held?.pid) && alive(held.pid))) { fs.rmSync(file, { force: true }); continue; }
      joined = true;
      await untilGone([file]);
    }
  }
  try { return await fn(); } finally { fs.rmSync(file, { force: true }); }
}

// The live land of card, its landing marker {pid, at, merge?}, or null.
export function runningLand(card) {
  try {
    const held = JSON.parse(fs.readFileSync(path.join(landing(), encodeURIComponent(card)), 'utf8'));
    return Number.isInteger(held?.pid) && alive(held.pid) ? held : null;
  } catch { return null; }
}

// After a stop: card's landing marker and the queued asks whose process was one of pids leave, so neither reads as
// waiting.
export function clearStoppedLand(card, pids) {
  const marker = path.join(landing(), encodeURIComponent(card));
  try { if (pids.includes(JSON.parse(fs.readFileSync(marker, 'utf8')).pid)) fs.rmSync(marker, { force: true }); } catch {}
  let tickets = [];
  try { tickets = fs.readdirSync(queueDir('land')); } catch {}
  for (const t of tickets.filter((t) => pids.includes(ticketPid(t)))) fs.rmSync(path.join(queueDir('land'), t), { force: true });
}

// An ADR is named by the minute it was written, docs/adr/YYYY-MM-DD-HHMM-<slug>.md, so parallel builds never take the same name.
// A branch adding one named with a number instead (0181-<slug>.md) is refused.
function refuseNumberedAdr(repo, base, branch) {
  const added = git(repo, 'diff', '--name-only', '--no-renames', '--diff-filter=A', `${base}...${branch}`, '--', 'docs/adr').out.split('\n');
  const numbered = added.find((f) => /^docs\/adr\/\d{4}-(?!\d{2}-\d{2}-\d{4}-)/.test(f));
  if (numbered) fail(`land: ${numbered} is named with a number; name it docs/adr/YYYY-MM-DD-HHMM-${path.basename(numbered).replace(/^\d{4}-/, '')}, the time you wrote it, and land again`);
}

// docs/adr/2026-11-11-2318-every-land-squashes-the-branch-into-one-commit.md
// The commits branch adds since it left base made one commit in the worktree dir, its message squashMessage's (with
// commit, the card's store.commitRefs: its ticket ending the subject and its Refs trailers; title the builder's
// --title), its author and date the branch's first commit's. Refuses, changing nothing, a message with an empty
// subject, one still holding the "# Conflicts:" note a `rebase --continue` under core.commentChar=';' keeps as message
// text, or on a card a subject off the commit standard
// (docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md) or a message citing a
// task key (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md),
// naming the first commit, where the subject and detail come from. A branch already one commit with that message is
// left as it is.
function squash(dir, repo, base, branch, { commit, title }) {
  const from = git(repo, 'merge-base', base, branch).out;
  const first = git(repo, 'rev-list', '--first-parent', '--reverse', `${from}..${branch}`).out.split('\n')[0];
  const commits = git(repo, 'rev-list', '--reverse', `${from}..${branch}`).out.split('\n');
  const messageOf = (c) => git(repo, 'log', '-1', '--format=%B', c).out;
  const message = squashMessage([first, ...commits.filter((c) => c !== first)].map(messageOf), { refs: commit?.refs, ticket: commit?.ticket, title, body: commit?.body });
  const subject = message.split('\n')[0];
  const named = `commit ${short(repo, first)} "${subject}"`;
  if (!subject) fail(`${branch} has a commit with an empty subject (${short(repo, first)}); reword it in ${dir} and land again`);
  if (/^# Conflicts:/m.test(message)) fail(`land: ${named} still holds a "# Conflicts:" note in its message; amend it out and land again`);
  const fault = commit && (subjectFault(subject) || commit.cites(message));
  if (fault) fail(`land: ${named} ${fault}; reword it to the commit standard and land again`);
  if (commits.length === 1 && messageOf(first) === message) return;
  if (git(repo, 'diff', '--quiet', from, branch).ok) nothingToLand(`${branch}'s commits change nothing beyond ${base}; nothing to land`);

  const [author, date] = git(repo, 'log', '-1', '--format=%an <%ae>%x00%aI', first).out.split('\0');
  const head = git(repo, 'rev-parse', branch).out;
  git(dir, 'reset', '--quiet', '--soft', from);
  const made = git(dir, 'commit', '--quiet', '--no-verify', '--cleanup=verbatim', `--author=${author}`, `--date=${date}`, '-m', message);
  if (!made.ok) {
    git(dir, 'reset', '--quiet', '--soft', head);
    fail(`squashing ${branch} into one commit failed: ${made.err}`);
  }
}

// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md
// A Merge upstream task's land in place of squash and the rebase: the branch, which merged upstream's tag (upstream.tag)
// and may have fixed things after, made one merge commit in the worktree dir whose parents are base and the tag's
// commit, so upstream's history stays reachable and the next release's merge starts from this tag. Its tree is the
// branch's, with what base gained since the branch left it merged in (git merge-tree); a conflict there is refused, naming
// the files. Its message is squashMessage's over the branch's own (first-parent) commits, titled upstream.title, the
// task's. A branch already that merge commit is left as it is.
function landUpstreamMerge(dir, repo, base, branch, { commit }) {
  const { tag, title } = commit.upstream;
  const tagged = git(repo, 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`).out;
  if (!tagged) fail(`land: ${tag} isn't a tag in ${repo}; fetch it with git fetch upstream tag ${tag} and land again`);
  if (!git(repo, 'merge-base', '--is-ancestor', tagged, branch).ok) fail(`land: ${branch} hasn't merged ${tag}; run git merge ${tag} in ${dir} and land again`);
  const from = git(repo, 'merge-base', base, branch).out;
  const own = git(repo, 'rev-list', '--first-parent', '--reverse', `${from}..${branch}`).out.split('\n').filter(Boolean);
  const message = squashMessage(own.map((c) => git(repo, 'log', '-1', '--format=%B', c).out), { refs: commit.refs, ticket: commit.ticket, title, body: commit.body });
  const fault = subjectFault(message.split('\n')[0]) || commit.cites(message);
  if (fault) fail(`land: the merge commit "${message.split('\n')[0]}" ${fault}; retitle the task and land again`);
  const head = git(repo, 'rev-parse', branch).out;
  const baseCommit = git(repo, 'rev-parse', base).out;
  if (git(repo, 'log', '-1', '--format=%P', head).out === `${baseCommit} ${tagged}` && git(repo, 'log', '-1', '--format=%B', head).out === message) return;
  const merged = git(repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', base, branch);
  if (!merged.ok) {
    const [, ...conflicted] = merged.out.split('\n').filter(Boolean);
    fail(`merging ${branch} with ${base} conflicts in ${conflicted.join(', ') || merged.err}; resolve it in ${dir} and land again`);
  }
  const made = git(dir, 'commit-tree', merged.out.split('\n')[0], '-p', baseCommit, '-p', tagged, '-m', message);
  if (!made.ok) fail(`making ${branch}'s merge commit failed: ${made.err}`);
  git(dir, 'reset', '--quiet', '--hard', made.out);
}

// A shared clone's base brought up to origin's before a land into it, on a board on GitHub whose PRs are off: fetched,
// then fast-forwarded while the clone has base checked out (land refuses any other branch, naming it).
export function syncBase(repo, base) {
  const fetched = git(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  if (!fetched.ok) fail(`could not fetch ${base} from origin into ${repo}: ${fetched.err}`);
  if (git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD').out !== base) return;
  const moved = git(repo, 'merge', '--quiet', '--ff-only', `refs/remotes/origin/${base}`);
  if (!moved.ok) fail(`${base} in ${repo} doesn't fast-forward to origin's (${moved.err}); bring it level with origin/${base} and land again`);
}

// The tests the change in a worktree since base affects (affected.mjs), as passTests' runTests, saying which run.
// [A land runs the change's own tests first](../docs/adr/2026-12-05-2330-a-land-runs-the-changes-own-tests-first.md):
// the test files the change adds or edits among them (ownTests) run first, and only once they pass do the others, the
// two runs answering as one: the counts summed, the rest the failing run's. A change with no test files of its own, or
// only its own, runs them at once. Each stage's report starts with its name, so the card's live line says which runs.
export const affectedRun = (base, say = console.log) => async (dir, { report, concurrency } = {}) => {
  const { files, full, touched } = affectedTests(dir, base);
  const own = ownTests(dir, base).filter((f) => files.includes(f));
  if (!own.length || own.length === files.length) {
    say(full ? `testing every test file, as ${full}` : `testing the ${files.length} test files the change affects`);
    return { ...await nodeTests(dir, { files, report, concurrency }), touched };
  }
  const stage = (name) => report && { ...report, start: (words, opts) => report.start(`${name}, ${words}`, opts) };
  say(`testing the change's ${own.length} own test files first`);
  const first = await nodeTests(dir, { files: own, report: stage('own tests'), concurrency });
  if (!first.ok) return { ...first, touched };
  const rest = files.filter((f) => !own.includes(f));
  say(full ? `testing every other test file, as ${full}` : `testing the other ${rest.length} test files the change affects`);
  const second = await nodeTests(dir, { files: rest, report: stage('other tests'), concurrency });
  return { ...second, pass: first.pass + second.pass, fail: first.fail + second.fail, touched };
};
// docs/adr/2026-11-14-1530-a-land-reruns-an-untouched-failing-test-on-main.md
// Runs test files on base's commit in a checkout of its own (onCheckout). → {failedFiles: the files among them that
// fail there too, signatures: each one's failures' keys (nodeTests)}.
export function failingOnBase(repo, base, files, { concurrency } = {}) {
  return onCheckout(repo, base, `to rerun ${files.join(', ')}`, async (dir) => {
    const rerun = await nodeTests(dir, { files: files.filter((f) => fs.existsSync(path.join(dir, f))), concurrency });
    return rerun.ok ? { failedFiles: [], signatures: {} } : { failedFiles: rerun.failedFiles, signatures: rerun.signatures };
  });
}

// Removes repo's kickflip-base worktrees no running process holds: a checkout's folder is named with its process's id
// (kickflip-base-<pid>-…), so one whose process is gone, or an older one with no id, was left by a killed run.
function pruneLeftBaseCheckouts(repo) {
  const folders = git(repo, 'worktree', 'list', '--porcelain').out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  for (const folder of folders) {
    const named = path.basename(folder).match(/^kickflip-base-(?:(\d+)-)?/);
    if (!named || (named[1] && pidAlive(Number(named[1])))) continue;
    git(repo, 'worktree', 'remove', '--force', folder);
    fs.rmSync(folder, { recursive: true, force: true });
  }
  git(repo, 'worktree', 'prune');
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// fn(dir) on a detached checkout of ref in repo, in a temp folder removed once fn settles (and, as it starts, those a
// killed run left); refuses when ref can't be checked out, naming why it was wanted ("to rerun …"). → fn's answer
export async function onCheckout(repo, ref, why, fn) {
  pruneLeftBaseCheckouts(repo);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kickflip-base-${process.pid}-`));
  const added = git(repo, 'worktree', 'add', '--quiet', '--detach', dir, ref);
  if (!added.ok) { fs.rmSync(dir, { recursive: true, force: true }); fail(`could not check out ${ref} ${why}: ${added.err}`); }
  try {
    return await fn(dir);
  } finally {
    git(repo, 'worktree', 'remove', '--force', dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Resolves once the host doesn't read busy by the rule that holds new work (shared/machine-gate.mjs readMachineState:
// the sidebar's busy dot and a launch's hold), saying HOST_BUSY once, to say and to report's live line, when it has to
// wait. wait(ms) is the pause between reads.
export const HOST_BUSY = 'waiting: the host is busy';
const HOST_RECHECK_MS = 30_000;
export async function untilHostEases({ say = console.log, report, wait = sleep } = {}) {
  if (readMachineState().state !== 'busy') return;
  say(HOST_BUSY);
  await report?.update(HOST_BUSY, { busy: true });
  do await wait(HOST_RECHECK_MS); while (readMachineState().state === 'busy');
}

// docs/adr/2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md
// A land's turn to run its tests on the host: fn runs holding one of the host's land-tests locks (hub/locks.mjs), as
// many as Maximum parallel test suites says (hub-settings.mjs readLandTests), and is handed {concurrency}, that run's
// share of the cores (testConcurrency). A land finding every turn held waits for a run to end. The wait has no time
// limit, and a holder that died hands its turn on at once. The first wait says TEST_TURN, to say and to report's live
// line. A land inside a test run (inTest: the run's KICKFLIP_TEST_RUN, or a node --test file's NODE_TEST_CONTEXT)
// takes no turn, since the runs around it may hold them all. wait(ms) is the pause between tries.
export const TEST_TURN = 'waiting: another land is running its tests';
export function landTurn(fn, { say = console.log, report, home = os.homedir(), wait = sleep, inTest = Boolean(process.env.KICKFLIP_TEST_RUN || process.env.NODE_TEST_CONTEXT) } = {}) {
  if (inTest) return fn();
  let told;
  const waitTurn = async (ms) => {
    told ??= Promise.all([say(TEST_TURN), report?.update(TEST_TURN, { busy: true })]);
    await told;
    await wait(ms);
  };
  const slots = readLandTests(home);
  return withFileLock(path.join(home, '.claude', 'kickflip', 'land-tests'), () => fn({ concurrency: testConcurrency(slots) }), { slots, timeout: Infinity, heartbeat: true, wait: waitTurn });
}

// Runs the worktree's tests (runTests, else the full suite) in its turn (turn: a land's landTurn, else at once), and
// there once the host eases (untilHostEases), at once for a bumped card's run
// (docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md), refusing on a failure with each failing
// test, or on a run cut off at its time limit with the files still running, and outcome, what the refusal left undone.
// report, when given, is told the run's start, progress and result ({start, update, end}, each taking words; nodeTests).
// A turn that hands over {concurrency} (landTurn) sets how many test files the run and the base's rerun start at once.
// onBaseRun, when given, runs the failing test files on base (failingOnBase's answer) once the run fails
// (docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md). When every one fails there too,
// and each is one the change doesn't reach (the run's touched; a run with none touched every file) or fails there with
// the same failures (signatures), the run passes, answering {failingOnBase: those files}, and the land goes on, the
// failure left to a Found: call, not the card.
// When every one fails there too but a touched one fails differently, the refusal carries failsOnBase, the failing
// files, so the land waits on main's fix rather than the card's.
export async function passTests(dir, { say = console.log, runTests = nodeTests, outcome, report, onBaseRun, wait, bumped = false, turn = (fn) => fn() }) {
  const { tests, failsOnBase, excused } = await turn(async ({ concurrency } = {}) => {
    if (!bumped) await untilHostEases({ say, report, wait });
    const tests = await runTests(dir, { report, concurrency });
    if (tests.ok || tests.hung || !onBaseRun || !tests.failedFiles?.length) return { tests };
    const onBase = await onBaseRun(tests.failedFiles, { concurrency });
    if (!tests.failedFiles.every((f) => onBase.failedFiles.includes(f))) return { tests };
    const same = (f) => tests.touched?.includes(f) === false
      || JSON.stringify([...tests.signatures[f]].sort()) === JSON.stringify([...onBase.signatures[f]].sort());
    return tests.failedFiles.every(same) ? { tests, excused: tests.failedFiles } : { tests, failsOnBase: tests.failedFiles };
  });
  if (excused) {
    say(`${excused.join(', ')} fail on the base too, so the change didn't break them`);
    return { failingOnBase: excused };
  }
  const log = tests.log ? [`Full test output: ${tests.log}`] : tests.logError ? [tests.logError] : [];
  if (tests.hung) fail([`tests hung past ${tests.hung.after} in ${tests.hung.files.join(', ') || 'the test runner'}; ${outcome}`, ...log].join('\n'));
  if (!tests.ok) throw Object.assign(new BoardError([
    `tests failed in ${dir}${tests.fail ? ` (${tests.fail} failing)` : ''}; ${outcome}`,
    ...(tests.failures?.length ? tests.failures : [tests.error || 'test runner failed without test diagnostics']),
    ...log,
  ].join('\n')), failsOnBase ? { failsOnBase, log: tests.log } : {});
  say(tests.passed ?? `tests passed: ${tests.pass}`);
}

// docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md
// The part of a land that runs outside the land lock: the checks, the squash of the branch into one commit (squash),
// or a Merge upstream task's one merge commit on base (landUpstreamMerge, when commit.upstream names its tag), the rebase
// of that commit onto base when base moved, a release's check (release.mjs checkRelease), and the repo's
// tests (repoRun: its test script, else the node tests the change affects).
// title is the builder's --title, the squash commit's subject, and commit the card's store.commitRefs. → the commit it tested. refs/kickflip/tested/<branch> keeps that commit, so a branch whose head is
// still it, with base not moved past it, is not tested again; a branch whose tested commit an earlier land already
// fast-forwarded base to is answered as it is, for its land to finish
// (docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md). site is the card's board, whose release script the
// check runs.
async function prepareLand({ path: dir, branch, repo, base, commit, title, site }, { say = console.log, runTests = repoRun({ site, base, say }), report, found = () => {}, bumped = false } = {}) {
  if (!fs.existsSync(dir)) fail(`no worktree at ${dir}`);
  onBase(repo, base);
  if (git(dir, 'status', '--porcelain').out) fail(`${dir} has uncommitted changes; commit them there first`);
  if (Number(git(repo, 'rev-list', '--count', `${base}..${branch}`).out) === 0) {
    const tip = git(repo, 'rev-parse', branch).out;
    if (git(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch)).out !== tip) nothingToLand(`${branch} has no commits beyond ${base}; nothing to land`);
    say(`${branch} is on ${base} already, tested; finishing its land`);
    return tip;
  }
  const fault = title !== undefined && subjectFault(title);
  if (fault) fail(`--title "${title}" ${fault}; pass --title "<type>(<scope>): <summary>", at most 100 characters`);
  refuseNumberedAdr(repo, base, branch);
  if (commit?.upstream) landUpstreamMerge(dir, repo, base, branch, { commit });
  else squash(dir, repo, base, branch, { commit, title });

  if (!git(repo, 'merge-base', '--is-ancestor', base, branch).ok) {
    const rebased = git(dir, 'rebase', '--quiet', base);
    if (!rebased.ok) {
      const conflicted = git(dir, 'diff', '--name-only', '--diff-filter=U').out.split('\n').filter(Boolean);
      git(dir, 'rebase', '--abort');
      if (!conflicted.length) fail(`rebasing ${branch} onto ${base} failed: ${rebased.err}`);
      fail(`rebasing ${branch} onto ${base} conflicts in ${conflicted.join(', ')}; resolve it in ${dir} and land again`);
    }
    say(`rebased ${branch} onto ${base} (${short(repo, base)})`);
  }

  const head = git(repo, 'rev-parse', branch).out;
  checkRelease(repo, dir, head, site);
  if (git(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch)).out === head) {
    say(`${branch} was tested on ${base} as it is now; not testing it again`);
    return head;
  }
  const passed = await passTests(dir, { say, runTests, outcome: 'nothing landed', report, bumped, onBaseRun: (files, opts) => failingOnBase(repo, base, files, opts), turn: (fn) => landTurn(fn, { say, report }) });
  if (passed?.failingOnBase) await found(`Found: ${passed.failingOnBase.join(', ')} fails on ${base} too (flaky or already broken); the land went on`);
  git(repo, 'update-ref', testedRef(branch), head);
  return head;
}
const testedRef = (branch) => `refs/kickflip/tested/${branch}`;

// docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md
// Whether a land fast-forwarded base to branch's tested commit and stopped before origin had it: the commit is on base
// and not on origin's base as the repo last saw it, and the branch, when it is still there, has nothing past it.
// → a promise of true or false
export async function unpushedLand({ repo, branch }, base) {
  const tested = await gitAsync(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch));
  if (!tested.ok) return false;
  const tip = await gitAsync(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
  if (tip.ok && tip.out !== tested.out) return false;
  const on = async (ref) => (await gitAsync(repo, 'merge-base', '--is-ancestor', tested.out, ref)).ok;
  return await on(`refs/heads/${base}`) && !await on(`refs/remotes/origin/${base}`);
}
function onBase(repo, base) {
  const head = git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD').out;
  if (head !== base) fail(`${repo} is on ${head || 'a detached HEAD'}, not ${base}; switch it to ${base} (git -C ${repo} switch ${base}) and land again`);
}

// A whole land: prepareLand, then, under the land lock, the fast-forward (landPrepared). When base moved while the
// branch was prepared, the lock is let go and the branch is prepared again. hold stops once the tests pass, before the
// fast-forward: the verified branch waits in its worktree for the owner's Merge
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). sync runs under the lock before the fast-forward. queue
// {site, key, first} names the board card the land is for and its standing bump, for its place in the land queue, and
// a bumped land's tests don't wait for a busy host (passTests).
// → landPrepared's {release, commit} once it landed.
// The whole turn runs in a test slot (holdingTestSlot): the rebase onto base as it is when the turn starts, the tests
// and the fast-forward, so with one slot nothing else moves base in between and each land tests once, in queue order
// (docs/adr/2026-11-18-2300-a-land-rebases-when-its-test-turn-starts-and-keeps-it-through-the-fast-forward.md). A land
// that finds base moved anyway tests again at once, in its own slot. A hold gives the slot up once the tests pass.
// The hub's land test runs at once (hub-settings.mjs readLandTests), and onTestWait(card) names the run a land waits for;
// onTurn and onTestTurn run once its wait for the land lock or a test slot ends, when it had one, whether it got its
// turn or its land stopped.
export async function landInTurn(tree, { hold = false, onWait, onTurn, onTestWait, onTestTurn, slots = readLandTests(), sync = () => {}, queue = {}, ...opts } = {}) {
  const { say = console.log } = opts;
  const asked = Date.now();
  const card = tree.ref ?? tree.branch;
  return holdingTestSlot(card, async () => {
    for (;;) {
      const tested = await prepareLand(tree, { ...opts, bumped: Boolean(queue.first) });
      if (hold) return;
      const landed = await holdingLandLock(card, () => { sync(); return landPrepared(tree, tested, opts); }, { onWait, asked, ...queue });
      if (landed) return landed;
      say(`${tree.base} moved while ${tree.branch} was tested; testing it on ${tree.base} again`);
    }
  }, { slots, onWait: onTestWait, onTurn: onTestTurn, asked, ...queue });
}

// The land as one step with its cleanup, for a caller that holds the land lock already.
export async function land(tree, { hold = false, ...opts } = {}) {
  const tested = await prepareLand(tree, opts);
  if (hold) return;
  if (!landPrepared(tree, tested, opts)) fail(`${tree.base} moved while ${tree.branch} was tested; land again`);
  await removeClosedWorktree(tree, tree);
}

// Under the land lock: fast-forwards base to tested, the commit prepareLand tested, unless an earlier land did, takes its
// release when it is one (release.mjs landRelease) and runs push, which throws when base didn't reach origin. The
// worktree, branch and tested ref stay, so a land that stops before its card closes is finished by the card's next land
// (docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md). → {release, commit}, landRelease's release
// the commit it landed and whether this land fast-forwarded base, or false, changing nothing, when base moved past tested or the branch moved.
function landPrepared({ branch, repo, base }, tested, { say = console.log, push = () => {} } = {}) {
  onBase(repo, base);
  if (git(repo, 'rev-parse', branch).out !== tested) return false;
  let fastForwarded = false;
  if (!git(repo, 'merge-base', '--is-ancestor', tested, base).ok) {
    if (!git(repo, 'merge-base', '--is-ancestor', base, tested).ok) return false;
    const merged = git(repo, 'merge', '--quiet', '--ff-only', tested);
    if (!merged.ok) fail(`could not fast-forward ${base} in ${repo}: ${merged.err}`);
    fastForwarded = true;
    say(`${base} fast-forwarded to ${short(repo, base)} in ${repo}`);
  }

  // docs/adr/2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md: the release is the commit as it landed.
  const release = landRelease(repo, tested);
  push();
  return { release, commit: tested, fastForwarded };
}
