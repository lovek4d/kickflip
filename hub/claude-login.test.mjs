// kickflip's setup-token: the env every Claude the hub starts gets, the token file and its record, and the hub page's
// Claude login row with its Reauth (claude-login.mjs, claude-reauth.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('claude-login-'));
process.env.HOME = home;
const { claudeEnv, readLogin, saveToken, tokenFile, tokenRecordFile, TOKEN_SHELL, loginRecordFile, loggedOutFile } = await import('./claude-login.mjs');
const { loginView, readSetupToken, reauth, LOGIN_SESSION } = await import('./claude-reauth.mjs');

const TOKEN = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AA';
const NOW = new Date('2026-12-16T22:00:00Z');
const clear = () => { for (const f of [tokenFile(), tokenRecordFile(), loginRecordFile(), loggedOutFile()]) fs.rmSync(f, { force: true }); };

test('the env of a Claude the hub starts carries the saved setup-token, read at each start, and none of the launching session\'s CLAUDE_CODE_*', () => {
  clear();
  const parent = { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's-parent', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-the-hubs-own', KICKFLIP_ACTOR: 'x', HOME: home };
  assert.deepEqual(claudeEnv(parent), { PATH: '/bin', HOME: home }, 'no file: no token, and the hub\'s own CLAUDE_CODE_* stay stripped');
  saveToken(TOKEN, { now: NOW });
  assert.deepEqual(claudeEnv(parent), { PATH: '/bin', HOME: home, CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
  saveToken(`${TOKEN}B`, { now: NOW });
  assert.equal(claudeEnv(parent).CLAUDE_CODE_OAUTH_TOKEN, `${TOKEN}B`, 'a new Reauth reaches the next start');
});

test('a saved token is 0600 with its record beside it, and readLogin reads that record ahead of Claude Code\'s login', () => {
  clear();
  const record = saveToken(TOKEN, { now: NOW });
  assert.equal(fs.statSync(tokenFile()).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.deepEqual(record, { saved_at: NOW.toISOString(), expires_at: '2027-12-16T22:00:00.000Z' });
  assert.deepEqual(JSON.parse(fs.readFileSync(tokenRecordFile(), 'utf8')), record);
  assert.deepEqual(readLogin({ platform: 'darwin', run: () => assert.fail('the token file comes first') }), { expires_at: record.expires_at });
  fs.rmSync(tokenFile());
  const keychain = JSON.stringify({ claudeAiOauth: { refreshTokenExpiresAt: Date.parse('2027-01-08T10:18:53.582Z') } });
  assert.deepEqual(readLogin({ platform: 'darwin', run: () => ({ status: 0, stdout: keychain }) }), { expires_at: '2027-01-08T10:18:53.582Z' }, 'no token file: the saved login');
});

test("the hub board's pane shell exports the token from the file and runs claude, and runs it bare with no file", () => {
  clear();
  const run = () => execFileSync('/bin/sh', ['-c', TOKEN_SHELL, 'sh', tokenFile(), '/bin/sh', '-c', 'echo "${CLAUDE_CODE_OAUTH_TOKEN-unset} $1"', 'x', 'arg'], { encoding: 'utf8' }).trim();
  assert.equal(run(), 'unset arg');
  saveToken(TOKEN, { now: NOW });
  assert.equal(run(), `${TOKEN} arg`);
});

test('setup-token\'s link and token are read from its pane, each only once it shows', () => {
  const link = 'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz';
  assert.deepEqual(readSetupToken(` Browser didn't open? Use the URL below to sign in\n\n${link}\n\n Paste code here if prompted\n >`), { url: link, token: null });
  assert.deepEqual(readSetupToken(`${link}\n✓ Long-lived authentication token created successfully!\n\nYour OAuth token (valid for 1 year):\n\n${TOKEN}\n`), { url: link, token: TOKEN });
});

test('the row reads logged in until the expiry the hub last read, or logged out since the oldest open episode', () => {
  clear();
  assert.deepEqual(loginView(), { out: false, sub: 'logged in' });
  fs.mkdirSync(path.dirname(loginRecordFile()), { recursive: true });
  fs.writeFileSync(loginRecordFile(), JSON.stringify({ expires_at: '2027-12-16T12:00:00Z', seen_at: null }));
  assert.deepEqual(loginView(), { out: false, sub: 'logged in, expires 16 Dec 2027' });
  fs.writeFileSync(loggedOutFile(), JSON.stringify({ orch: { since: '2026-12-16T09:00:00Z' }, login: { since: '2026-12-15T09:00:00Z' } }));
  assert.deepEqual(loginView(), { out: true, sub: 'logged out since 15 Dec 2026' });
});

test('the row draws a green subtitle and a plain Reauth logged in, a red one and the orange Reauth logged out, and its steps under it', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL('../board/public/ui-hub.js', import.meta.url), 'utf8'), context);
  const { loginRow } = context.HubUI;
  const closed = { step: null, url: '', code: '', error: '', restarting: false };
  const inRow = loginRow({ out: false, sub: 'logged in, expires 16 Dec 2027' }, closed);
  assert.match(inRow, /<span class="title">Claude login<\/span><span class="sub"><span class="st ok">logged in, expires 16 Dec 2027<\/span>/);
  assert.match(inRow, /<button type="button" class="btn quiet" data-login="reauth" aria-expanded="false">Reauth<\/button>/);
  assert.match(inRow, /--c:var\(--color-quiet\)/);
  const outRow = loginRow({ out: true, sub: 'logged out since 15 Dec 2026' }, closed);
  assert.match(outRow, /<span class="st down">logged out since 15 Dec 2026<\/span>/);
  assert.match(outRow, /class="btn act" data-login="reauth" aria-expanded="false">Reauth</);
  assert.match(outRow, /--c:var\(--color-danger\)/);
  const steps = loginRow({ out: false, sub: 'logged in' }, { ...closed, step: 'steps', url: 'https://claude.ai/oauth/authorize?a=1&b=2', code: 'abc' });
  assert.ok(steps.includes('href="https://claude.ai/oauth/authorize?a=1&amp;b=2" target="_blank"'));
  assert.ok(steps.includes('value="abc"') && steps.includes('data-login="submit"') && steps.includes('aria-expanded="true">Reauth'));
  const failed = (out) => loginRow({ out, sub: '' }, { ...closed, step: 'failed', error: 'OAuth error: <bad>' });
  assert.ok(failed(false).includes('Log in failed.</span> OAuth error: &lt;bad&gt;') && failed(false).includes('Your earlier login is kept'));
  assert.ok(!failed(true).includes('Your earlier login is kept'), 'logged out, there is no earlier login to keep');
  assert.ok(loginRow({ out: false, sub: '' }, { ...closed, step: 'done', restarting: true }).includes('The logged-out boards are restarting.'));
});

// A stand-in tmux for one setup-token: the pane shows the link once started, then, once a code is sent, what answer()
// gives for that code: the token, or a failure with the pane dead.
function fakeTmux(answer) {
  const calls = [];
  let pane = '';
  let dead = false;
  let typed = '';
  const tmux = (argv) => {
    calls.push(argv);
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    if (argv[0] === 'new-session') { pane = 'Use the URL below to sign in\nhttps://claude.ai/oauth/authorize?code=true&state=s1\nPaste code here if prompted >'; dead = false; return ok(); }
    if (argv[0] === 'capture-pane') return ok(pane);
    if (argv[0] === 'display-message') return ok(dead ? '1\n' : '0\n');
    if (argv[0] === 'send-keys' && argv.includes('-l')) { typed = argv.at(-1); return ok(); }
    if (argv[0] === 'send-keys') { ({ pane, dead } = answer(typed, pane)); return ok(); }
    return ok();
  };
  return { tmux, calls };
}
const flow = (tmux, checks = []) => reauth({ tmux, check: () => checks.push('check'), sleep: async () => {}, now: () => NOW });

test('a Reauth shows the sign-in link, saves the token at 0600 with its record, and runs the session check that resumes logged-out boards', async () => {
  clear();
  fs.mkdirSync(path.dirname(loggedOutFile()), { recursive: true });
  fs.writeFileSync(loggedOutFile(), JSON.stringify({ login: { since: '2026-12-15T09:00:00Z' } }));
  const { tmux, calls } = fakeTmux((code, pane) => ({ pane: code === 'abc#s1' ? `${pane}\nYour OAuth token (valid for 1 year):\n${TOKEN}\n` : pane, dead: false }));
  const checks = [];
  const login = flow(tmux, checks);
  assert.deepEqual(await login.start(), { url: 'https://claude.ai/oauth/authorize?code=true&state=s1' });
  const started = calls.find((c) => c[0] === 'new-session');
  assert.deepEqual(started.slice(0, 4), ['new-session', '-d', '-s', LOGIN_SESSION]);
  assert.ok(started.includes('setup-token') && started.includes('remain-on-exit'));
  assert.ok(started[started.indexOf('set-option') + 2] === '-t' && started[started.indexOf('set-option') + 3].endsWith(':'), 'a window option takes a target with its colon');
  assert.ok(started.indexOf('set-option') < started.indexOf('respawn-pane') && started.indexOf('respawn-pane') < started.indexOf('setup-token'), 'remain-on-exit is set before claude runs');
  const out = await login.code(' abc#s1 ');
  assert.deepEqual(out, { login: { out: true, sub: 'logged out since 15 Dec 2026' }, restarting: true }, 'the episodes end at the session check, which reads the new expiry');
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.equal(fs.statSync(tokenFile()).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(tokenRecordFile(), 'utf8')).expires_at, '2027-12-16T22:00:00.000Z');
  assert.deepEqual(readLogin(), { expires_at: '2027-12-16T22:00:00.000Z' }, 'the new expiry, which checkLoggedOut takes as a new login');
  assert.deepEqual(checks, ['check']);
  assert.ok(calls.at(-1)[0] === 'kill-session', 'the login session ends');
});

test('a failed Reauth keeps the earlier token and says why, from where setup-token stopped', async () => {
  clear();
  saveToken(TOKEN, { now: NOW });
  const before = fs.readFileSync(tokenRecordFile(), 'utf8');
  const { tmux } = fakeTmux((code, pane) => ({ pane: `${pane}\nOAuth error: Invalid code\n`, dead: true }));
  const checks = [];
  const login = flow(tmux, checks);
  await login.start();
  assert.deepEqual(await login.code('bad'), { error: 'OAuth error: Invalid code' });
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.equal(fs.readFileSync(tokenRecordFile(), 'utf8'), before);
  assert.deepEqual(checks, []);
});

function tmuxInstalled() { try { execFileSync('tmux', ['-V']); return true; } catch { return false; } }

// The real tmux, on a socket of its own, given a claude that exits at once: start() keeps the pane, so the error is
// the pane's, not tmux's "no such window".
test('start() against a real tmux starts claude and keeps the pane of one that exits at once', { skip: !tmuxInstalled() }, async () => {
  const claude = path.join(home, 'fake-claude');
  fs.writeFileSync(claude, '#!/bin/sh\necho "fake claude failed"\nexit 3\n', { mode: 0o755 });
  const wrapper = path.join(home, 'tmux-on-test-socket');
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec tmux -L kickflip-login-test-${process.pid} "$@"\n`, { mode: 0o755 });
  process.env.KICKFLIP_CLAUDE = claude;
  process.env.KICKFLIP_TMUX = wrapper;
  const { runTmux } = await import('./sessions.mjs');
  try {
    const out = await reauth({ tmux: runTmux, sleep: async () => {}, poll: 10 }).start();
    assert.match(out.error, /^Pane is dead \(status 3/, 'tmux kept the exited pane; its last line is tmux\'s own');
  } finally {
    runTmux(['kill-server']);
    delete process.env.KICKFLIP_CLAUDE;
    delete process.env.KICKFLIP_TMUX;
  }
});
