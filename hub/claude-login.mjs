// Claude's saved login, read by its stored expiry
// ([The hub reads Claude's login by its stored expiry](../docs/adr/2026-12-16-1211-the-hub-reads-claudes-login-by-its-stored-expiry.md)).
// Claude Code keeps the login in the Keychain item "Claude Code-credentials" on macOS, else in ~/.claude/.credentials.json,
// as JSON {claudeAiOauth: {accessToken, refreshToken, expiresAt, refreshTokenExpiresAt, …}}. expiresAt is the access
// token's, which Claude Code renews by itself every few hours; refreshTokenExpiresAt is when the login itself runs out,
// and a new login gives a new one. Only that field is kept: no token leaves this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readJSON } from './boards.mjs';

const KEYCHAIN_ITEM = 'Claude Code-credentials';

// The saved login's JSON, as text: the Keychain item's on macOS when there is one, else the credentials file's. → string | null
function savedLogin({ platform, home, run }) {
  if (platform === 'darwin') {
    const r = run('security', ['find-generic-password', '-s', KEYCHAIN_ITEM, '-w']);
    if (r.status === 0 && r.stdout.trim()) return r.stdout;
  }
  try { return fs.readFileSync(path.join(home, '.claude', '.credentials.json'), 'utf8'); } catch { return null; }
}

const runSecurity = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 10_000 });

// → {expires_at: ISO time the saved login runs out} | null when no login is saved or it records no expiry.
/** @param {{platform?: string, home?: string, run?: (cmd: string, args: string[]) => {status: number | null, stdout: string}}} [options] */
export function readLogin({ platform = process.platform, home = os.homedir(), run = runSecurity } = {}) {
  const text = savedLogin({ platform, home, run });
  if (!text) return null;
  let at;
  try { at = JSON.parse(text)?.claudeAiOauth?.refreshTokenExpiresAt; } catch { return null; }
  return Number.isFinite(at) ? { expires_at: new Date(at).toISOString() } : null;
}

// logged-out-state.json {<route, 'headless' or 'login'>: {since}}: the open logged-out episodes (logged-out.mjs checkLoggedOut).
export const loggedOutFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'logged-out-state.json');
export const loggedOutRoutes = (file = loggedOutFile()) => new Set(Object.keys(readJSON(file, {})));

// ~/.claude/kickflip/claude-login.json {expires_at, seen_at, warned?}: the login the hub last read, seen_at when it first
// read that expiry (null for the first login it ever read), warned the expiry its day-ahead push went out for.
export const loginRecordFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'claude-login.json');
