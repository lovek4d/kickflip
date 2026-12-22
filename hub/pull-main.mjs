// How a board's main follows its origin, on the hub's poll and Main's refresh icon (try.mjs pullMain).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { followFolder, moveFolder, withFolder } from './base-worktree.mjs';
import { gitReachFault, remoteGitEnv } from './repos.mjs';

// Git that reaches a board repo's origin, GitHub or a remote board's: git's own credential with its prompts off
// (repos.mjs remoteGitEnv), so a credential it can't get fails with git's error instead of waiting, and 10 s for a
// fetch from a private https origin, which waits on two round trips and the keychain.
export const ORIGIN_TIMEOUT_MS = 10_000;
export const originGitBy = (run) => async (dir, ...args) => (await run('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: ORIGIN_TIMEOUT_MS, env: remoteGitEnv() })).stdout;
const originGit = originGitBy(promisify(execFile));

const cantPull = (reason) => `can’t pull: ${reason}`;
const reachReason = (e, repo) => (e.killed ? `git fetch timed out after ${ORIGIN_TIMEOUT_MS / 1000} s` : gitReachFault(e.stderr, { repo }).error);

// Brings the main of the board whose repo is source (board-repo.mjs boardRepo) up to date: a board on the hub's copy or
// a GitHub board's own clone is reset to origin's branch (resetBranch), one on the owner's folder follows the folder
// (pullFolder), and one still working in its folder fast-forwards it (pullBranch). run is originGitBy's.
// → {from, to, commits, error?, origin?}, or null when the repo has no origin and nothing else to follow
export async function pullSource(source, branch, { run = originGit } = {}) {
  const base = { path: source.repo, branch: source.on, copy: source.copy };
  if (source.local) return source.folder ? pullFolder(base, branch, { run }) : pullBranch(source.repo, branch, { run });
  const pulled = await resetBranch(source.repo, branch, { run, on: source.on });
  const behind = source.folder ? await withFolder(source.copy, () => moveFolder(base, branch, pulled.to)) : null;
  return { ...pulled, ...(behind ? { error: behindWords(source.copy, branch, behind) } : {}) };
}

// Why the owner's folder is behind its branch, from moveFolder's answer, as Main's refresh icon shows it.
const behindWords = (folder, branch, { files, why }) => `${folder} is behind ${branch}: ${files.length ? `your edits are in the way in ${files.join(', ')}` : why}`;

// Fetches origin's branch into the owner's folder's repo when it has an origin, then brings the board's base worktree and
// the folder up to date (base-worktree.mjs followFolder). An origin git can't reach is the answer's error, and the board
// still follows the folder. Throws "can’t pull: <reason>" when it can't follow it. origin false: the repo has none.
async function pullFolder(base, branch, { run }) {
  const origin = await run(base.copy, 'config', '--get', 'remote.origin.url').then(() => true, () => false);
  let error;
  if (origin) await run(base.copy, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`).catch((e) => { error = cantPull(reachReason(e, base.copy)); });
  try {
    const { behind, ...followed } = await followFolder(base, branch, { origin });
    if (behind) error = behindWords(base.copy, branch, behind);
    return { ...followed, ...(error ? { error } : {}), origin };
  } catch (e) { throw new Error(cantPull(e.message)); }
}

// Makes on, the branch repo has checked out, a clone's or a board's base worktree's (base-worktree.mjs), exactly
// origin's branch: fetched, then checked out forced and cleaned. Throws "can’t pull: <reason>" when either fails.
// → {from, to, commits}, from being on before the reset (origin's old tip when there was none yet)
async function resetBranch(repo, branch, { run, on = branch }) {
  const git = async (...args) => (await run(...args)).trim();
  const tip = (ref) => git(repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).catch(() => '');
  const origin = `refs/remotes/origin/${branch}`;
  const before = await tip(`refs/heads/${on}`) || await tip(origin);
  try {
    await git(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${origin}`);
    await git(repo, 'checkout', '--quiet', '--force', '-B', on, origin);
    await git(repo, 'clean', '--quiet', '-fd');
  } catch (e) { throw new Error(cantPull(reachReason(e, repo))); }
  const to = await tip(origin);
  const commits = before && before !== to ? Number(await git(repo, 'rev-list', '--count', `${before}..${to}`)) : 0;
  return { from: before || to, to, commits };
}

// Fast-forwards branch in repo to origin's: fetched first, then merged --ff-only in the worktree that has
// it checked out, refusing while that worktree has uncommitted changes, or moved in place when no worktree has it. A
// branch ahead of origin stays as it is. Throws "can’t pull: <reason>" when it can't fast-forward or the fetch fails.
// → {from, to, commits}, commits 0 when nothing is new, or null when repo has no origin
async function pullBranch(repo, branch, { run }) {
  const git = async (...args) => (await run(...args)).trim();
  const refuse = (reason) => { throw Object.assign(new Error(cantPull(reason)), { refused: true }); };
  try { await git(repo, 'config', '--get', 'remote.origin.url'); } catch { return null; }
  try { await git(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`); }
  catch (e) { refuse(reachReason(e, repo)); }
  try {
    const from = await git(repo, 'rev-parse', '--verify', `refs/heads/${branch}^{commit}`);
    const to = await git(repo, 'rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`);
    const isAncestor = (a, b) => git(repo, 'merge-base', '--is-ancestor', a, b).then(() => true, (e) => { if (e.code === 1) return false; throw e; });
    if (from === to || await isAncestor(to, from)) return { from, to: from, commits: 0 };
    if (!await isAncestor(from, to)) refuse(`${branch} has split from origin`);
    const commits = Number(await git(repo, 'rev-list', '--count', `${from}..${to}`));
    const worktree = (await git(repo, 'worktree', 'list', '--porcelain')).split('\n\n')
      .map((block) => block.split('\n')).find((lines) => lines.includes(`branch refs/heads/${branch}`))?.[0].slice('worktree '.length);
    if (worktree) {
      if (await git(worktree, 'status', '--porcelain', '--untracked-files=no')) refuse('local changes');
      await git(worktree, 'merge', '--ff-only', '--quiet', to);
    } else await git(repo, 'update-ref', `refs/heads/${branch}`, to, from);
    return { from, to, commits };
  } catch (e) {
    if (e.refused) throw e;
    refuse(String(e.stderr || e.message).trim().split('\n').at(-1));
  }
}
