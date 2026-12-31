// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// The hub's sweep of temp folders, part of its leftovers sweep (leftovers.mjs): the run folders under
// ~/.claude/kickflip/tmp whose process is gone. It runs in the hub's process, so all but one folder listing is async.
import fs from 'node:fs/promises';
import { deadRunDirs } from '../shared/run-dir.mjs';

// Removes each run folder whose process is gone. → {removed, failed: ["<folder>: why"]}
export async function sweepRunDirs() {
  const removed = [];
  const failed = [];
  for (const dir of deadRunDirs()) {
    try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }); removed.push(dir); } catch (e) { failed.push(`${dir}: ${e.message}`); }
  }
  return { removed, failed };
}
