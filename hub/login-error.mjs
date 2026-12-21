// Claude Code's login error in a headless run's log (docs/adr/2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md).
import fs from 'node:fs';
import path from 'node:path';
import { lastMatch, lastResult } from '../shared/run-log.mjs';

// Whether a run's stream-json log ends on Claude's own login failure: an error result after an assistant event that
// carries error "authentication_failed", the field a transcript's entry carries too (session-activity.mjs loginFailedAt).
export const runLoggedOut = (file) => Boolean(lastResult(file)?.is_error)
  && lastMatch(file, '"type":"assistant"', (e) => (e?.type === 'assistant' && !e.parent_tool_use_id ? e : null))?.error === 'authentication_failed';

// The logs, by file name, of the open runs recorded in a board's agents directory (data/agents/<id>.json, <id>@<agent>.json).
export const openRunLogs = (agentsDir) => {
  let names;
  try { names = fs.readdirSync(agentsDir); } catch { return []; }
  return names.filter((n) => n.endsWith('.json')).flatMap((n) => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(agentsDir, n), 'utf8'));
      return r?.started && !r.done && r.session?.log ? [r.session.log] : [];
    } catch { return []; }
  });
};
