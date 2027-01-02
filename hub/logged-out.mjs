// A logged-out Claude shows red and pushes once per episode (docs/adr/2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md).
// A board's orchestrator is read by its transcript's error field and every board by the saved login's expiry (checkLoggedOut).
// The logs of headless runs are read for a final auth error: a board's open runs name theirs, so its route holds the
// episode and its row goes red; other recent ones count as 'headless'.
// logged-out-state.json {<route, 'headless' or 'login'>: {since}} holds each open episode; it clears when its finding is gone.
// An account with no login yet is no episode: NEVER_SIGNED_IN stands there alone, and nothing is pushed
// (docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md).
import fs from 'node:fs';
import path from 'node:path';
import { listBoards, readState, saveJSON } from './boards.mjs';
import { claudeBin, clearOutage } from './sessions.mjs';
import { deliver } from './push.mjs';
import { openRunLogs, runLoggedOut } from './login-error.mjs';
import { NEVER_SIGNED_IN, loggedOutFile, loginRecordFile, noLogin, readLogin } from './claude-login.mjs';
import { loginFailedAt } from './session-activity.mjs';
import { logsDir } from '../shared/run-log.mjs';

export { loggedOutEpisodes, loggedOutRoutes } from './claude-login.mjs';
const HEADLESS_RECENT_MS = 10 * 60_000;
const WARN_AHEAD_MS = 24 * 3_600_000;

// The logs of each log folder found unwritten for longer than HEADLESS_RECENT_MS. A run's log is written only while its
// run goes, so their dates aren't read again. A log an open run names leaves the set, so it is dated once more when that
// run ends.
const quietLogs = new Map();

// Whether a log written in the last HEADLESS_RECENT_MS, other than those in open (the logs a board's open runs name),
// ends on Claude's login failure.
function headlessLoggedOut(dir, now, open) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return false; }
  const quiet = quietLogs.get(dir) ?? new Set();
  quietLogs.set(dir, quiet);
  for (const name of open) quiet.delete(name);
  return names.some((name) => {
    // Every run log ends ".log" (run-log.mjs logName).
    if (!name.endsWith('.log') || open.has(name) || quiet.has(name)) return false;
    try {
      const file = path.join(dir, name);
      if (now.getTime() - fs.statSync(file).mtimeMs <= HEADLESS_RECENT_MS) return runLoggedOut(file);
      quiet.add(name);
      return false;
    } catch { return false; }
  });
}

// → {loggedOut: [route, 'headless' or 'login'], pushed: [.., 'login-expiry' for the day-ahead push], resumed: [route], failed: [message]}
// [The hub reads Claude's login by its stored expiry](../docs/adr/2026-12-16-1211-the-hub-reads-claudes-login-by-its-stored-expiry.md):
// login() reads the saved login's expiry (claude-login.mjs readLogin), kept in loginFile. A day before it, one push says
// so; once it passes, every board reads logged out under one push, keyed 'login'. failedAt(board) is when its
// orchestrator's last turn failed on the login (session-activity.mjs loginFailedAt), which counts once it is newer than
// the login the hub last read. A new expiry is a new login: each board logged out before it has its episode and its
// outage record ended (sessions.mjs clearOutage), so the next session check resumes it as Restart does.
// With no login read, now or before, signedOut() (claude-login.mjs noLogin) says whether the account has none at all, and
// null leaves what stood. While it has none nothing else is looked for, and its first login ends every board's outage.
/** @param {{manifest?: any, now?: Date, logDir?: string, stateFile?: string, push?: Function, login?: () => ({expires_at: string} | null | Promise<{expires_at: string} | null>), signedOut?: () => (boolean | null | Promise<boolean | null>), loginFile?: string, failedAt?: (board: any) => number | null, endOutage?: (route: string) => void}} [options] */
export async function checkLoggedOut({
  manifest, now = new Date(), logDir = logsDir(), stateFile = loggedOutFile(), push = deliver,
  login = readLogin, signedOut = () => noLogin({ bin: claudeBin() }), loginFile = loginRecordFile(), failedAt = (board) => loginFailedAt(board.owner?.repo, board.owner?.session),
  endOutage = clearOutage,
} = {}) {
  const current = await login();
  const saved = readState(loginFile, {});
  const none = current || saved.expires_at || saved.signed_in ? false : await signedOut();
  const state = readState(stateFile, {});
  const stored = JSON.stringify(state);
  const next = {};
  const out = { loggedOut: [], pushed: [], resumed: [], failed: [] };
  if (none ?? state[NEVER_SIGNED_IN]) {
    if (!state[NEVER_SIGNED_IN]) saveJSON(stateFile, { [NEVER_SIGNED_IN]: { since: now.toISOString() } });
    return { ...out, loggedOut: [NEVER_SIGNED_IN] };
  }
  const first = Boolean(state[NEVER_SIGNED_IN]);
  const found = [];
  const boards = listBoards(manifest);
  let record = none === false && !current && !saved.expires_at ? { ...saved, signed_in: true, ...(first && { seen_at: now.toISOString() }) } : saved;
  if (first || (current && current.expires_at !== saved.expires_at)) {
    if (current) record = { expires_at: current.expires_at, seen_at: first || saved.expires_at || saved.signed_in ? now.toISOString() : null };
    for (const board of boards) {
      if (!first && !state[board.route]) continue;
      endOutage(board.route);
      delete state[board.route];
      out.resumed.push(board.route);
    }
  }
  const left = record.expires_at ? Date.parse(record.expires_at) - now.getTime() : null;
  if (left !== null && left > 0 && left <= WARN_AHEAD_MS && record.warned !== record.expires_at) {
    try {
      await push({ title: "Claude's login runs out tomorrow", body: `It runs out at ${record.expires_at}. Reauth on the hub page renews it.`, url: '/', tag: 'login-expiry' }, { kind: 'login', at: now });
      record = { ...record, warned: record.expires_at };
      out.pushed.push('login-expiry');
    } catch (e) { out.failed.push(`login: could not push that Claude's login runs out tomorrow (${e.message})`); }
  }
  if (JSON.stringify(record) !== JSON.stringify(saved)) saveJSON(loginFile, record);
  if (left !== null && left <= 0) {
    found.push({ key: 'login', title: "Claude's login ran out: tap Reauth", body: `It ran out at ${record.expires_at}. Reauth on the hub page logs every board back in.` });
    for (const board of boards) found.push({ key: board.route, quiet: true });
  }
  // A board whose open run's log ends on the login error is found under its route (it reddens that board's row),
  // a recent log no board's open run names under 'headless'.
  const named = new Set();
  const since = record.seen_at ? Date.parse(record.seen_at) : -Infinity;
  for (const board of boards) {
    const logs = openRunLogs(path.join(board.dir, 'data', 'agents'));
    logs.forEach((l) => named.add(l));
    if (logs.some((l) => runLoggedOut(path.join(logDir, l)))) found.push({ key: board.route, who: `${board.title}'s run` });
    else if ((failedAt(board) ?? -Infinity) > since) found.push({ key: board.route, who: `${board.title}'s orchestrator` });
  }
  if (headlessLoggedOut(logDir, now, named)) found.push({ key: 'headless', who: 'a background run' });
  // A key found twice keeps its first finding: a passed expiry's quiet one ahead of a run's push.
  for (const f of found) {
    if (out.loggedOut.includes(f.key)) continue;
    out.loggedOut.push(f.key);
    if (state[f.key]) { next[f.key] = state[f.key]; continue; }
    if (f.quiet) { next[f.key] = { since: now.toISOString() }; continue; }
    try {
      // Each push opens the hub page, whose Claude login row comes first (claude-reauth.mjs).
      await push({ title: f.title ?? 'Claude is logged out: tap Reauth', body: f.body ?? `${f.who} hit the login prompt. Reauth on the hub page logs every board back in.`, url: '/', tag: `logged-out-${f.key}` }, { kind: 'login', at: now });
      next[f.key] = { since: now.toISOString() };
      out.pushed.push(f.key);
    } catch (e) { out.failed.push(`${f.key}: could not push that Claude is logged out (${e.message})`); }
  }
  if (JSON.stringify(next) !== stored) saveJSON(stateFile, next);
  return out;
}
