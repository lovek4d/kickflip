// [Every file in the logs folder goes past its days but the named ones](../docs/adr/2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md)
// What ages out of the logs folder (shared/run-log.mjs logsDir), as an agent launches (headless.mjs launchClaimed) and
// in the hub's sweep (hub/leftovers.mjs): each file last written more than its days in the retention table
// (shared/retention.mjs) ago, a script run's log and pid (board/scripts.mjs scriptLogName, scriptPidName) by
// 'script-logs' and every other file by 'run-logs'. It leaves each site's server log (<route>.log, which the sweep
// trims), the host-load files (hub/host-load-log.mjs deletes its own), the log a board's live run writes
// (run-figures.mjs liveLogs) and folders.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isBoardSite, readManifest } from '../hub/boards.mjs';
import { liveLogs } from './run-figures.mjs';
import { RETENTION } from '../shared/retention.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const DAY = 86400_000;
const HOST_LOAD = /^host-load(?:-\d{4}-\d{2}-\d{2})?\.jsonl$/;

// Launches run this side by side, so a file may go between the list and its stat. → the names deleted
export const expireLogs = ({ manifest = null, now = Date.now() } = {}) => sureRead('old logs stay for now', async () => {
  const logs = logsDir();
  const sites = (manifest ?? readManifest()).sites || {};
  const kept = new Set(Object.keys(sites).map((route) => `${route}.log`));
  for (const site of Object.values(sites).filter(isBoardSite)) {
    for (const name of await liveLogs(site.dir)) kept.add(name);
  }
  const gone = (e) => { if (e.code !== 'ENOENT') throw e; return null; };
  const expired = [];
  for (const entry of await fs.readdir(logs, { withFileTypes: true }).catch(gone) ?? []) {
    const { name } = entry;
    if (!entry.isFile() || kept.has(name) || HOST_LOAD.test(name)) continue;
    const file = path.join(logs, name);
    const stat = await fs.stat(file).catch(gone);
    if (!stat || now - stat.mtimeMs <= RETENTION[name.startsWith('script-') ? 'script-logs' : 'run-logs'] * DAY) continue;
    await fs.rm(file, { force: true });
    expired.push(name);
  }
  return expired;
});
