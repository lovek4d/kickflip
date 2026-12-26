// Claude Code's login error in a headless run's log (docs/adr/2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md).
import fs from 'node:fs';
import path from 'node:path';
import { keeper } from '../board/files.mjs';
import { logEnding } from '../shared/run-log.mjs';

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

// The logs, by file name, of the open runs recorded in a board's agents directory (data/agents/<id>.json, <id>@<agent>.json).
export const openRunLogs = (agentsDir) => {
  let names;
  try { names = fs.readdirSync(agentsDir); } catch { return []; }
  return names.filter((n) => n.endsWith('.json')).flatMap((n) => {
    try {
      const log = openLog(path.join(agentsDir, n));
      return log ? [log] : [];
    } catch { return []; }
  });
};
