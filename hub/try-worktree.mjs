// The worktree a card's build runs in, and the git the try manager runs (try.mjs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { recordedWorktree } from '../board/runs.mjs';

// The commands the try manager runs: run(command, args, options) → {stdout}, as execFile's, which a test
// replaces. A local git has no time limit: only a slow host makes it slow
// (docs/adr/2026-11-13-2215-the-try-manager-settles-and-takes-a-runner.md).
export const execFileAsync = promisify(execFile);
export const gitBy = (run) => async (dir, ...args) => (await run('git', ['-C', dir, ...args], { encoding: 'utf8' })).stdout.trim();

export async function installWorktree(board, key, manifest, { run = execFileAsync } = {}) {
  const git = gitBy(run);
  const record = await recordedWorktree(board.dir, key);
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
