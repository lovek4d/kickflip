// What a board's builds run, the newest commit of its base branch, which Main builds, and the worktrees it builds in
// (try.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mainRefOf } from './board-repo.mjs';
import { buildNameOf, scriptFileOf, scriptHomeOf } from '../board/build-script.mjs';

// The worktree Main builds route's base branch in: side -a or -b, or none for the single one a hub from before the pair left.
export const mainWorktree = (route, side = '') => path.join(os.homedir(), '.claude', 'kickflip', 'try', `${route}-main${side}`);
export const mainWorktrees = (route) => ['', '-a', '-b'].map((side) => mainWorktree(route, side));
// The board's build script a run in dir spawns: the board's kickflip-held one, else dir's .kickflip/ one
// (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md).
export const buildHomeOf = (board) => scriptHomeOf(board.dir, buildNameOf(board.build_target));
export const scriptAt = (board, dir) => scriptFileOf(board.dir, buildNameOf(board.build_target), dir);
// When the board's kickflip-held build script was last saved, which main's entry keeps so a save rebuilds main as a new
// commit would; none for a repo's script, which a commit changes. → mtime in ms, or undefined
const savedOf = (board) => {
  if (buildHomeOf(board) !== 'kickflip') return undefined;
  try { return fs.statSync(scriptAt(board, null)).mtimeMs; } catch { return undefined; }
};

// The newest commit of the base branch of source (board-repo.mjs boardRepo), and the script that builds it, as Main's
// entry in try.json keeps them; null when no script does. git runs git in a folder.
/** @typedef {{sha: string, at: string, branch: string, script: true, target?: string, saved?: number}} Tip */
/** @param {(dir: string, ...args: string[]) => Promise<string>} git @returns {Promise<Tip | null>} */
export async function newestMain(git, board, source) {
  const [sha, at] = (await git(source.repo, 'log', '-1', '--format=%H %cI', mainRefOf(source), '--')).split(' ');
  if (buildHomeOf(board) !== 'kickflip') {
    try { await git(source.repo, 'cat-file', '-e', `${sha}:.kickflip/${buildNameOf(board.build_target)}`); } catch { return null; }
  }
  const saved = savedOf(board);
  return { sha, at, branch: source.branch || 'main', script: true, ...(board.build_target ? { target: board.build_target } : {}), ...(saved ? { saved } : {}) };
}

// The board's branch can change under a run of Main, which starts again from its own source and metadata (try.mjs
// giveWay, handOverFailed): it takes the source of now, and branch where it builds that branch's tip.
export function followBranch(run, source, branch) {
  run.source = source;
  if (branch) run.metadata = { ...run.metadata, branch };
}

// Whether entry, Main's in try.json, builds or built tip: the same commit by the same script.
/** @param {any} entry @param {Tip} tip */
export const buildsTip = (entry, tip) => entry?.sha === tip.sha && (entry.target || null) === (tip.target || null) && (entry.saved || null) === (tip.saved || null);
