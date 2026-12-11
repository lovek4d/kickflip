// docs/adr/2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md
// The hub's automatic restarts: a board session running but not listening (sessions.mjs checkSessions) and a board
// server running but not answering (hub.mjs reconcile). Each one appends to auto-restarts beside
// ~/.claude/kickflip/auto-restarts.jsonl, one file per local day kept RETENTION['auto-restarts'] days (shared/retention.mjs),
// {at, board, what: 'session' | 'server', why, outcome}, outcome 'restarted' or 'failed' as it happens, then 'back' or
// 'not back' once the hub knows whether it worked, so the owner can audit how often the boards needed one.
import os from 'node:os';
import path from 'node:path';
import { RETENTION, appendDayLine, readDayLines } from '../shared/retention.mjs';
import { landQueue } from '../board/land-queue.mjs';
import { openBoardBuilders } from '../board/runs.mjs';

export const autoRestartsFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'auto-restarts.jsonl');
// How long a board's Hub row says it was restarted.
export const ROW_FOR = 24 * 60 * 60_000;

export function logRestart({ board, what, why, outcome, error }, { now = new Date() } = {}) {
  appendDayLine(autoRestartsFile(), { at: now.toISOString(), board, what, why, outcome, ...(error ? { error } : {}) }, { now });
}

export const readRestarts = ({ now = new Date() } = {}) => readDayLines(autoRestartsFile(), { days: RETENTION['auto-restarts'], now });

// Each board's newest automatic restart within ROW_FOR, as its Hub row line: Map route → {link, detail ("the session"), at (when, which the page words and counts on), why}.
export function restartLines(now = Date.now(), entries = readRestarts({ now: new Date(now) })) {
  const lines = new Map();
  for (const e of entries) {
    if (e.outcome !== 'restarted' || now - Date.parse(e.at) > ROW_FOR) continue;
    lines.set(e.board, { link: 'restarted', detail: `the ${e.what}`, at: e.at, why: e.why });
  }
  return lines;
}

// docs/adr/2026-11-16-1500-new-code-restarts-on-a-busy-board-once-no-land-is-landing.md
// Why a restart for new code waits: a land is landing on the host, moving the code the restart would load and pushing,
// and it holds for as long as it runs, each land being bounded by its own run. A busy session, an open builder and a
// queued land never hold it, since each runs in a process of its own that the restart leaves running. → the reason, or
// null.
export function codeRestartHeld({ lands = landQueue } = {}) {
  return lands().some((l) => l.running) ? 'a land is landing' : null;
}

// Why an automatic restart of the board at dir waits: its session is busy (record, its live session record), a builder
// of the board is open, or a land is queued or landing on the host. → the reason, or null when nothing holds it.
export async function restartHeld({ dir, record = null, builders = openBoardBuilders, lands = landQueue }) {
  if (record?.status === 'busy') return 'its session is busy';
  if ((await builders(dir)).length) return 'a builder is open';
  if (lands().length) return 'a land is queued or landing';
  return null;
}
