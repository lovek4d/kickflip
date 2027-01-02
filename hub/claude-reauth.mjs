// The hub page's Claude login row and its Reauth
// ([Every Claude the hub starts reads kickflip's setup-token](../docs/adr/2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md)).
// Reauth runs Claude Code's own `claude setup-token` under the system's `script` command, which gives it a terminal,
// since it draws its sign-in link and takes the code only in one
// ([Every board runs in the background, the hub board too](../docs/adr/2026-12-18-1130-every-board-runs-in-the-background-the-hub-board-too.md)).
// The owner opens the link, signs in and pastes back the code; the token it prints goes to claude-login.mjs saveToken,
// and the new expiry resumes the logged-out boards through logged-out.mjs checkLoggedOut, which check() runs.
//   /_hub/claude-login/start   POST starts a login, ending any open one → {url} or 502 {error}
//   /_hub/claude-login/code    POST {code} (application/json) → {login: loginView(), restarting} once the token is
//                              saved, or 400 {error} with the earlier token left as it was
//   /_hub/claude-login/cancel  POST ends an open login → {}
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readJSON } from './boards.mjs';
import { claudeBin } from './sessions.mjs';
import { NEVER_SIGNED_IN, inherited, loggedOutEpisodes, loginRecordFile, neverSignedIn, saveToken } from './claude-login.mjs';
import { withKickflip } from '../shared/board-cli.mjs';

const LINK_MS = 30_000;
const TOKEN_MS = 60_000;
// The end of a login's output that is kept: its spinner redraws for as long as it waits.
const KEPT = 64 * 1024;

// The command that runs argv in a terminal of its own, wide enough that the link never wraps: BSD's script on macOS,
// which takes the command as words, and util-linux's elsewhere, which takes it as one shell line.
export function terminalArgv(argv, platform = process.platform) {
  const sized = ['/bin/sh', '-c', 'stty cols 1000 rows 50; exec "$@"', 'sh', ...argv];
  if (platform === 'darwin') return ['script', '-q', '/dev/null', ...sized];
  return ['script', '-qfec', sized.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' '), '/dev/null'];
}
// The shell line that runs "$@" reading its input through cat: node's pipes are sockets, which BSD's script refuses.
// Whichever side ends first ends the process group, so claude's exit closes the login, and so does the hub's.
const PIPED = '{ cat; kill 0; } | { "$@"; kill 0; }';

// A terminal's output as lines of text: a cursor move along the line is the space it draws, the rest of the escapes go.
const plainText = (output) => output
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  .replace(/\x1b\[[0-?]*[ -/]*[CG]/g, ' ')
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  .replace(/\x1b[78=>]/g, '')
  .replaceAll('\r', '\n');

// The one place the hub reads Claude's printed output: setup-token gives its sign-in link and its token only as text
// in its terminal. → {url, token}, each null until it shows whole, with something printed after it
export function readSetupToken(output) {
  const text = plainText(output);
  return {
    url: /https:\/\/\S+\/oauth\/authorize\?\S+(?=\s)/.exec(text)?.[0] ?? null,
    token: /\bsk-ant-[A-Za-z0-9_-]{20,}(?=[^A-Za-z0-9_-])/.exec(text)?.[0] ?? null,
  };
}

const day = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
// The row's words: logged out since the oldest open logged-out episode (logged-out-state.json), else logged in until the
// expiry the hub last read (claude-login.json), and not signed in yet on an account with no login (claude-login.mjs
// neverSignedIn). → {out, sub, never?: true}
export function loginView() {
  if (neverSignedIn()) return { out: true, never: true, sub: 'not signed in yet' };
  const { [NEVER_SIGNED_IN]: _, ...episodes } = loggedOutEpisodes();
  const since = Object.values(episodes).map((e) => e?.since).filter(Boolean).sort()[0];
  if (since) return { out: true, sub: `logged out since ${day(since)}` };
  const { expires_at: expires } = readJSON(loginRecordFile(), {});
  return { out: false, sub: expires ? `logged in, expires ${day(expires)}` : 'logged in' };
}

// Starts `claude setup-token` in a terminal. → {output, closed, type(text), end()}: what it printed so far (its last
// KEPT characters), whether it has ended, text typed into it, and its end.
function openLogin() {
  const bin = claudeBin();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k)));
  env.PATH = `${path.isAbsolute(bin) ? `${path.dirname(bin)}:` : ''}${withKickflip(env.PATH)}`;
  env.TERM = 'xterm-256color';
  const child = spawn('/bin/sh', ['-c', PIPED, 'sh', ...terminalArgv([bin, 'setup-token'])], { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const login = {
    output: '',
    closed: false,
    type(text) { child.stdin.write(text); },
    end() { child.stdin.destroy(); },
  };
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { login.output = (login.output + text).slice(-KEPT); });
  // A write to a login that just ended: its close says so.
  child.stdin.on('error', () => {});
  child.on('close', () => { login.output += '\n'; login.closed = true; });
  return login;
}

// check() runs the hub's session check; sleep(ms) waits; poll is ms between reads of the output. → {start, code, cancel}
export function reauth({ check = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), poll = 500, home = os.homedir(), now = () => new Date() } = {}) {
  let open = null;
  const end = () => { open?.end(); open = null; };
  // Reads login's output until want(read) holds, claude exits, or ms pass. → the read that held, else null
  async function until(login, want, ms) {
    for (let waited = 0; waited <= ms; waited += poll) {
      const read = readSetupToken(login.output);
      if (want(read)) return read;
      if (login.closed) return null;
      await sleep(poll);
    }
    return null;
  }
  // The output's last line, which says why a login it ended without a token failed.
  const lastLine = (login) => plainText(login.output).split('\n').map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? '';

  return {
    async start() {
      end();
      const login = openLogin();
      open = login;
      const read = await until(login, (x) => x.url, LINK_MS);
      if (read) return { url: read.url };
      login.end();
      return { error: lastLine(login) || `Claude gave no sign-in link in ${LINK_MS / 1000} s.` };
    },
    async code(code) {
      const login = open;
      if (!login || login.closed) { end(); return { error: 'This login closed: try again for a new one.' }; }
      // Enter comes on its own, as a key: in one write with the code it reads as part of a paste.
      login.type(code.trim());
      await sleep(poll);
      login.type('\r');
      const read = await until(login, (x) => x.token, TOKEN_MS);
      login.end();
      if (!read) return { error: lastLine(login) || `Claude didn't finish the login in ${TOKEN_MS / 1000} s.` };
      const before = loginView();
      const restarting = before.out && !before.never;
      saveToken(read.token, { home, now: now() });
      check();
      return { login: loginView(), restarting };
    },
    cancel() { end(); },
  };
}

// flow is reauth()'s; readBody(req, limit) the hub's. → handle(req, res, p, sendJSON): answers one of the routes above
// and returns true, else false.
export function claudeLoginRoutes(flow, readBody) {
  return async (req, res, p, sendJSON) => {
    if (req.method !== 'POST') return false;
    if (p === '/_hub/claude-login/start') {
      const out = await flow.start();
      sendJSON(out.error ? 502 : 200, out);
    } else if (p === '/_hub/claude-login/code') {
      let code = '';
      try { code = String(JSON.parse(await readBody(req, 4 * 1024)).code || ''); } catch {}
      if (!code.trim()) { sendJSON(400, { error: 'Paste the code first.' }); return true; }
      const out = await flow.code(code);
      sendJSON(out.error ? 400 : 200, out);
    } else if (p === '/_hub/claude-login/cancel') {
      flow.cancel();
      sendJSON(200, {});
    } else return false;
    return true;
  };
}
