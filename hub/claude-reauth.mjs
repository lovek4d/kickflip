// The hub page's Claude login row and its Reauth
// ([Every Claude the hub starts reads kickflip's setup-token](../docs/adr/2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md)).
// Reauth runs Claude Code's own `claude setup-token` in a detached tmux session, since it draws its sign-in link and
// takes the code only in a terminal. The owner opens the link, signs in and pastes back the code; the token it prints
// goes to claude-login.mjs saveToken, and the new expiry resumes the logged-out boards through logged-out.mjs
// checkLoggedOut, which check() runs.
//   /_hub/claude-login/start   POST starts a login, ending any open one → {url} or 502 {error}
//   /_hub/claude-login/code    POST {code} (application/json) → {login: loginView(), restarting} once the token is
//                              saved, or 400 {error} with the earlier token left as it was
//   /_hub/claude-login/cancel  POST ends an open login → {}
import os from 'node:os';
import path from 'node:path';
import { readJSON } from './boards.mjs';
import { claudeBin, runTmux } from './sessions.mjs';
import { inherited, loggedOutFile, loginRecordFile, saveToken } from './claude-login.mjs';
import { withKickflip } from '../shared/board-cli.mjs';

// No route holds an underscore, so this never meets a board's tmuxName.
export const LOGIN_SESSION = 'kickflip_claude_login';
const target = `=${LOGIN_SESSION}:`;
const LINK_MS = 30_000;
const TOKEN_MS = 60_000;

// The one place the hub reads Claude's printed output: setup-token gives its sign-in link and its token only as text
// in its terminal. pane is the pane's text with wrapped lines joined. → {url, token}, each null until it shows
export function readSetupToken(pane) {
  return {
    url: /https:\/\/\S+\/oauth\/authorize\?\S+/.exec(pane)?.[0] ?? null,
    token: /\bsk-ant-[A-Za-z0-9_-]{20,}/.exec(pane)?.[0] ?? null,
  };
}

const day = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
// The row's words: logged out since the oldest open logged-out episode (logged-out-state.json), else logged in until the
// expiry the hub last read (claude-login.json). → {out, sub}
export function loginView() {
  const since = Object.values(readJSON(loggedOutFile(), {})).map((e) => e?.since).filter(Boolean).sort()[0];
  if (since) return { out: true, sub: `logged out since ${day(since)}` };
  const { expires_at: expires } = readJSON(loginRecordFile(), {});
  return { out: false, sub: expires ? `logged in, expires ${day(expires)}` : 'logged in' };
}

// tmux runs one tmux command (sessions.mjs runTmux); check() runs the hub's session check; sleep(ms) waits; poll is ms
// between reads of the pane. → {start, code, cancel}
export function reauth({ tmux = runTmux, check = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), poll = 500, home = os.homedir(), now = () => new Date() } = {}) {
  const pane = () => tmux(['capture-pane', '-p', '-J', '-S', '-', '-t', target]).stdout;
  // Whether claude has exited: remain-on-exit keeps its pane to read; a session gone reads exited too.
  const exited = () => {
    const r = tmux(['display-message', '-p', '-t', target, '#{pane_dead}']);
    return r.status !== 0 || r.stdout.trim() === '1';
  };
  const end = () => tmux(['kill-session', '-t', `=${LOGIN_SESSION}`]);
  // Reads the pane until want(read) holds, claude exits, or ms pass. → the read that held, else null
  async function until(want, ms) {
    for (let waited = 0; waited <= ms; waited += poll) {
      const read = readSetupToken(pane());
      if (want(read)) return read;
      if (exited()) return null;
      await sleep(poll);
    }
    return null;
  }
  // The pane's last line, which says why a login it ended without a token failed.
  const lastLine = () => pane().split('\n').map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? '';

  return {
    async start() {
      end();
      const bin = claudeBin();
      const unset = Object.keys(process.env).filter(inherited).flatMap((k) => ['-u', k]);
      // remain-on-exit is a window option, set on the session's shell window before respawn-pane runs claude in it, so
      // a claude that exits at once leaves its pane to read.
      const r = tmux(['new-session', '-d', '-s', LOGIN_SESSION, '-x', '1000', '-y', '50',
        ';', 'set-option', '-w', '-t', target, 'remain-on-exit', 'on',
        ';', 'respawn-pane', '-k', '-t', target, '/usr/bin/env', ...unset,
        `PATH=${path.isAbsolute(bin) ? `${path.dirname(bin)}:` : ''}${withKickflip(process.env.PATH)}`, bin, 'setup-token']);
      if (r.status !== 0) return { error: `tmux couldn't start it (${r.status}): ${(r.stderr || r.stdout).trim().slice(0, 200)}` };
      const read = await until((x) => x.url, LINK_MS);
      if (read) return { url: read.url };
      const why = lastLine();
      end();
      return { error: why || `Claude gave no sign-in link in ${LINK_MS / 1000} s.` };
    },
    async code(code) {
      if (exited()) { end(); return { error: 'This login closed: try again for a new one.' }; }
      tmux(['send-keys', '-t', target, '-l', code.trim()]);
      tmux(['send-keys', '-t', target, 'Enter']);
      const read = await until((x) => x.token, TOKEN_MS);
      const why = read ? '' : lastLine();
      end();
      if (!read) return { error: why || `Claude didn't finish the login in ${TOKEN_MS / 1000} s.` };
      const restarting = loginView().out;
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
