// git reads a merge driver from config, never from the repo, so a checkout whose .gitattributes names one registers it
// in its repo's config before the board rebases or merges there (docs/adr/2026-12-10-1100-size-ceilings-merge-by-their-minimum.md).
// Worktrees share their repo's config, so one registration serves every worktree of the repo.
import fs from 'node:fs';
import path from 'node:path';
import { execFileAndWait } from './waiting-command.mjs';

export const CEILINGS_DRIVER = 'node scripts/merge-ceilings.mjs %O %A %B';

// Registers the ceilings driver in the config of dir's repo when dir holds its script. → whether it changed the config
export function registerMergeDrivers(dir) {
  if (!fs.existsSync(path.join(dir, 'scripts', 'merge-ceilings.mjs'))) return false;
  const config = (...args) => execFileAndWait('git', ['-C', dir, 'config', ...args], { encoding: 'utf8' }).trim();
  let current = '';
  try { current = config('--get', 'merge.ceilings.driver'); } catch {}
  if (current === CEILINGS_DRIVER) return false;
  config('merge.ceilings.driver', CEILINGS_DRIVER);
  return true;
}
