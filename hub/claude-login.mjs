// Claude's saved login, read by its stored expiry
// ([The hub reads Claude's login by its stored expiry](../docs/adr/2026-12-16-1211-the-hub-reads-claudes-login-by-its-stored-expiry.md)).
// Claude Code keeps the login in the Keychain item "Claude Code-credentials" on macOS, else in ~/.claude/.credentials.json,
// as JSON {claudeAiOauth: {accessToken, refreshToken, expiresAt, refreshTokenExpiresAt, …}}. expiresAt is the access
// token's, which Claude Code renews by itself every few hours; refreshTokenExpiresAt is when the login itself runs out,
// and a new login gives a new one. Only that field is kept: no token leaves this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { readJSON, saveJSON } from './boards.mjs';

const KEYCHAIN_ITEM = 'Claude Code-credentials';

// The saved login's JSON, as text: the Keychain item's on macOS when there is one, else the credentials file's. → string | null
async function savedLogin({ platform, home, run }) {
  if (platform === 'darwin') {
    const r = await run('security', ['find-generic-password', '-s', KEYCHAIN_ITEM, '-w']);
    if (r.status === 0 && r.stdout.trim()) return r.stdout;
  }
  try { return fs.readFileSync(path.join(home, '.claude', '.credentials.json'), 'utf8'); } catch { return null; }
}

// → {status: its exit code, null when it didn't start or ran over, stdout}
/** @param {string} cmd @param {string[]} args @param {NodeJS.ProcessEnv} [env] @returns {Promise<{status: number | null, stdout: string}>} */
const runRead = (cmd, args, env) => new Promise((resolve) => {
  execFile(cmd, args, { encoding: 'utf8', timeout: 10_000, env }, (e, stdout) => resolve({ status: !e ? 0 : typeof e.code === 'number' ? e.code : null, stdout }));
});

// security's exit code for an item that isn't in the Keychain; a locked or refused one exits with another.
const NO_ITEM = 44;
// [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
// Whether this account has no Claude login of any kind: no setup-token, no saved login in the Keychain or the credentials
// file, and Claude Code itself (bin, `claude auth status`), which also knows an API key or another provider, says
// loggedIn false. → true, false, or null when one of them couldn't be read
/** @param {{bin: string, platform?: string, home?: string, run?: (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => Ran | Promise<Ran>}} options @returns {Promise<boolean | null>} */
export async function noLogin({ bin, platform = process.platform, home = os.homedir(), run = runRead }) {
  if (fs.existsSync(tokenFile(home))) return false;
  if (platform === 'darwin') {
    const { status } = await run('security', ['find-generic-password', '-s', KEYCHAIN_ITEM, '-w']);
    if (status !== NO_ITEM) return status === 0 ? false : null;
  }
  if (fs.existsSync(path.join(home, '.claude', '.credentials.json'))) return false;
  const { stdout } = await run(bin, ['auth', 'status'], claudeEnv(process.env, { home }));
  try {
    const { loggedIn } = JSON.parse(stdout);
    return typeof loggedIn === 'boolean' ? !loggedIn : null;
  } catch { return null; }
}

// [Every Claude the hub starts reads kickflip's setup-token](../docs/adr/2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md):
// the hub page's Reauth (claude-reauth.mjs) saves a `claude setup-token` token to tokenFile, 0600, and its own record
// {saved_at, expires_at} to tokenRecordFile. Claude Code takes CLAUDE_CODE_OAUTH_TOKEN ahead of the Keychain's login.
export const tokenFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'oauth-token');
export const tokenRecordFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'oauth-token.json');
// Claude Code's docs and setup-token's own words give its token one year.
const TOKEN_LIFE_MS = 365 * 24 * 3_600_000;

// Writes token to tokenFile at 0600 through a 0600 temporary file, then the record. → the record
export function saveToken(token, { home = os.homedir(), now = new Date() } = {}) {
  const file = tokenFile(home);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  const record = { saved_at: now.toISOString(), expires_at: new Date(now.getTime() + TOKEN_LIFE_MS).toISOString() };
  saveJSON(tokenRecordFile(home), record);
  return record;
}

// A session's environment names its own session and parent; a claude started under it would take them as its own.
// KICKFLIP_ACTOR is a launched agent's own stamp (board/actor.mjs), which no process it starts may pass on as its own.
// The BASH_ limits are an orchestrator session's own (board/agents.mjs BG_SETTINGS), which a builder its shell launches
// must not run under.
const OWN = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'KICKFLIP_ACTOR', 'BASH_DEFAULT_TIMEOUT_MS', 'BASH_MAX_TIMEOUT_MS'];
export const inherited = (k) => OWN.includes(k) || k.startsWith('CLAUDE_CODE_');
// The environment of a claude the hub or a board starts: env without what inherited names, and CLAUDE_CODE_OAUTH_TOKEN
// from tokenFile while there is one, read at each start, since a Reauth replaces it.
export function claudeEnv(env = process.env, { home = os.homedir() } = {}) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !inherited(k)));
  let token = '';
  try { token = fs.readFileSync(tokenFile(home), 'utf8').trim(); } catch {}
  if (token) out.CLAUDE_CODE_OAUTH_TOKEN = token;
  return out;
}

// → {expires_at: ISO time the login runs out} | null when no login is saved or it records no expiry: the setup-token's
// record while its token is saved, else Claude Code's saved login.
/** @typedef {{status: number | null, stdout: string}} Ran */
/** @param {{platform?: string, home?: string, run?: (cmd: string, args: string[]) => Ran | Promise<Ran>}} [options] */
export async function readLogin({ platform = process.platform, home = os.homedir(), run = runRead } = {}) {
  const token = fs.existsSync(tokenFile(home)) ? readJSON(tokenRecordFile(home), null) : null;
  if (token?.expires_at) return { expires_at: token.expires_at };
  const text = await savedLogin({ platform, home, run });
  if (!text) return null;
  let at;
  try { at = JSON.parse(text)?.claudeAiOauth?.refreshTokenExpiresAt; } catch { return null; }
  return Number.isFinite(at) ? { expires_at: new Date(at).toISOString() } : null;
}

// logged-out-state.json {<route, 'headless' or 'login'>: {since}}: the open logged-out episodes (logged-out.mjs checkLoggedOut).
export const loggedOutFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'logged-out-state.json');
export const loggedOutEpisodes = (file = loggedOutFile()) => readJSON(file, {});
export const loggedOutRoutes = (file = loggedOutFile()) => new Set(Object.keys(loggedOutEpisodes(file)));
// The key that stands there alone, as {since}, while the account has no login yet. Its underscores keep it from being a
// route.
export const NEVER_SIGNED_IN = 'never_signed_in';
// Whether Claude has never been signed in here, as the hub's check last found. A setup-token saved since ends it at once.
export const neverSignedIn = (home = os.homedir()) => Boolean(loggedOutEpisodes(loggedOutFile(home))[NEVER_SIGNED_IN]) && !fs.existsSync(tokenFile(home));

// ~/.claude/kickflip/claude-login.json {expires_at, seen_at, warned?}: the login the hub last read, seen_at when it first
// read that expiry (null for the first login it ever read, unless the hub had found none before it), warned the expiry its
// day-ahead push went out for. {signed_in: true, seen_at?} for a login with no expiry to read, such as an API key.
export const loginRecordFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'claude-login.json');
