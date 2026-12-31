// Claude Code's login error in a headless run's log (docs/adr/2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md).
import fs from 'node:fs';
import path from 'node:path';
import { folderKeeper, keeper } from '../board/files.mjs';
import { logEnding } from '../shared/run-log.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';

// Whether a run's stream-json log ends on Claude's own login failure: an error result after an assistant event that
// carries error "authentication_failed", the field a transcript's entry carries too (session-activity.mjs loginFailedAt).
export const runLoggedOut = (file) => {
  const { failed, error } = logEnding(file);
  return Boolean(failed) && error === 'authentication_failed';
};

// The log each agent record names while its run is open, else null, kept until the record's file moves.
const records = keeper();
const openLog = (file) => records.readSync(file, () => {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  return (r?.started && !r.done && r.session?.log) || null;
});

// The logs, by file name, of the open runs recorded in a board's agents directory (data/agents/<id>.json, <id>@<agent>.json),
// kept until the folder moves, as each record's save moves it. A past run's record (board/past-run.mjs) is of one that ended.
// With a record that couldn't be read, nothing is kept, so the next look reads it again.
const folders = folderKeeper();
export const openRunLogs = (agentsDir) => {
  const found = [];
  const look = () => {
    let unread = null;
    for (const n of fs.readdirSync(agentsDir)) {
      if (!n.endsWith('.json') || n.includes('@past-')) continue;
      try {
        const log = openLog(path.join(agentsDir, n));
        if (log) found.push(log);
      } catch (e) { if (isFailedRead(e)) unread = e; }
    }
    if (unread) throw unread;
    return found;
  };
  try { return folders.readSync(agentsDir, look); } catch { return found; }
};
