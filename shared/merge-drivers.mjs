// git reads a merge driver from config, never from the repo, so a checkout whose .gitattributes names one registers it
// in its repo's config before the board rebases or merges there (docs/adr/2026-12-10-1100-size-ceilings-merge-by-their-minimum.md).
// Worktrees share their repo's config, so one registration serves every worktree of the repo.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const CEILINGS_DRIVER = 'node scripts/merge-ceilings.mjs %O %A %B';

const execFileAsync = promisify(execFile);

// Registers the ceilings driver in the config of dir's repo when dir holds its script. → a promise of whether it changed
// the config
export async function registerMergeDrivers(dir) {
  if (!fs.existsSync(path.join(dir, 'scripts', 'merge-ceilings.mjs'))) return false;
  const config = async (...args) => (await execFileAsync('git', ['-C', dir, 'config', ...args], { encoding: 'utf8' })).stdout.trim();
  const registered = async () => await config('--get', 'merge.ceilings.driver').catch(() => '') === CEILINGS_DRIVER;
  if (await registered()) return false;
  try { await config('merge.ceilings.driver', CEILINGS_DRIVER); } catch (e) {
    // git refuses a second write of one config at once: another worktree of the repo registered it meanwhile.
    if (await registered()) return false;
    throw e;
  }
  return true;
}
