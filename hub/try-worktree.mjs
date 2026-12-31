// The worktree a card's build runs in, and the git the try manager runs (try.mjs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { recordedWorktree } from '../board/runs.mjs';
import { itemSources } from '../board/files.mjs';
import { recordedWorktrees } from '../board/recorded-worktrees.mjs';
import { cardPRs, prKeyOf } from '../shared/card-prs.mjs';
import { fileMark } from '../shared/file-mark.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// The commands the try manager runs: run(command, args, options) → {stdout}, as execFile's, which a test
// replaces. A local git has no time limit: only a slow host makes it slow
// (docs/adr/2026-11-13-2215-the-try-manager-settles-and-takes-a-runner.md).
export const execFileAsync = promisify(execFile);
export const gitBy = (run) => async (dir, ...args) => (await run('git', ['-C', dir, ...args], { encoding: 'utf8' })).stdout.trim();

// [The hub looks at a task's worktree only once its commits moved](../docs/adr/2026-12-31-1020-the-hub-looks-at-a-tasks-worktree-only-once-its-commits-moved.md)
// commits(worktree, ref) → {head, ahead}: the worktree's newest commit and how many it has past ref, a full ref name such as
// board-repo.mjs mainRefOf gives. Git is asked again only once a file those come from moved: the worktree's logs/HEAD, to
// which git adds a line on each commit, amend, rebase and reset, and ref's own, loose or packed.
export function worktreeCommits(git) {
  const kept = new Map();
  const marksOf = (files) => files.map(fileMark).join('\n');
  return async (worktree, ref) => {
    const was = kept.get(worktree);
    if (was?.ref === ref && marksOf(was.files) === was.marks) return was.found;
    kept.delete(worktree);
    const [own, shared] = (await git(worktree, 'rev-parse', '--git-dir', '--git-common-dir')).split('\n').map((dir) => path.resolve(worktree, dir));
    const log = path.join(own, 'logs', 'HEAD');
    const files = [log, path.join(shared, ref), path.join(shared, 'packed-refs')];
    // Marked before git reads, so a commit made meanwhile shows on the next look.
    const marks = marksOf(files);
    const head = await git(worktree, 'rev-parse', 'HEAD');
    let ahead;
    try { ahead = Number(await git(worktree, 'rev-list', '--count', `${ref}..HEAD`)); } catch { return { head, ahead: 0 }; }
    const found = { head, ahead };
    // A repo that keeps no such log says nothing when it moves, so git is asked each time.
    if (fs.existsSync(log)) kept.set(worktree, { ref, files, marks, found });
    return found;
  };
}

// The board's tasks not Done and with no PR, or one still open, as {slug, item, key}. prs: the poll's PRs by prKeyOf.
export const unfinishedTasks = (board, prs) => board.files.flatMap(({ slug, itemFile }) => itemFile.items.filter((item) => {
  const states = cardPRs(item, board.github || itemFile.repo).map((p) => prs[prKeyOf(p)]);
  return item.lane !== 'done' && !(states.length && states.every((pr) => ['MERGED', 'CLOSED'].includes(pr?.state)));
}).map((item) => ({ slug, item, key: `${slug}/${item.id}` })));

// Which of tasks ({slug, item, key}) have a worktree, as {key, recorded}: what their records name, else their item. One
// listing of each agents folder, and nothing read for a task with none. Throws when they can't be read.
/** @param {any} board @param {{slug: string, item: any, key: string}[]} tasks @returns {Promise<{key: string, recorded: any}[]>} */
export const worktreesOf = (board, tasks) => sureRead('its tasks’ worktrees aren’t known', async () => {
  const found = [];
  for (const source of await itemSources(board.dir)) {
    const own = tasks.filter((t) => t.slug === source.slug);
    if (!own.length) continue;
    const recorded = await recordedWorktrees(path.join(source.dir, 'agents'), own.map((t) => t.item.id));
    for (const { item, key } of own) {
      const worktree = recorded.get(item.id) ?? item.worktree;
      if (worktree) found.push({ key, recorded: worktree });
    }
  }
  return found;
});

// The folder of card key's worktree, where it is one of the hub's or the repo's own, else ''. recorded: the worktree its
// records or its item name (board/recorded-worktrees.mjs), read here when the caller has none.
/** @param {any} board @param {string} key @param {any} manifest @param {{run?: any, recorded?: any}} [options] */
export async function installWorktree(board, key, manifest, { run = execFileAsync, recorded } = {}) {
  const git = gitBy(run);
  const record = recorded ?? await recordedWorktree(board.dir, key);
  const [slug, id] = key.split('/');
  const itemFile = board.files.find((w) => w.slug === slug)?.itemFile;
  const candidate = record?.path || itemFile?.items.find((it) => it.id === id)?.worktree;
  if (typeof candidate !== 'string' || !candidate || candidate.split(path.sep).includes('..')) return '';
  let repo = record?.repo;
  const github = (board.github || itemFile?.repo || '').toLowerCase();
  if (!repo && github) {
    const dirs = [board.owner?.repo, board.dir, ...Object.values(manifest?.sites || {}).map((s) => s.owner?.repo)];
    for (const dir of new Set(dirs.filter((d) => typeof d === 'string' && path.isAbsolute(d)))) {
      try {
        const remote = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(await git(dir, 'remote', 'get-url', 'origin'));
        if (remote?.[1].toLowerCase() === github) {
          repo = await git(dir, 'rev-parse', '--show-toplevel');
          break;
        }
      } catch {}
    }
  }
  if (!record?.path && !repo) return '';
  if (record?.path && !path.isAbsolute(candidate)) return '';
  try {
    const roots = [path.join(fs.realpathSync(os.homedir()), '.claude', 'kickflip', 'worktrees')];
    if (typeof repo === 'string' && path.isAbsolute(repo)) {
      try { roots.push(path.join(fs.realpathSync(repo), '.claude', 'worktrees')); } catch {}
    }
    const absolute = path.resolve(repo || '/', candidate);
    const resolved = fs.realpathSync(absolute);
    return roots.some((root) => absolute.startsWith(root + path.sep) && resolved.startsWith(root + path.sep))
      && fs.statSync(resolved).isDirectory() ? resolved : '';
  } catch { return ''; }
}
