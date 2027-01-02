// kickflip's setup-token: the env every Claude the hub starts gets, the token file and its record, and the hub page's
// Claude login row with its Reauth (claude-login.mjs, claude-reauth.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('claude-login-'));
process.env.HOME = home;
const { claudeEnv, readLogin, saveToken, tokenFile, tokenRecordFile, loginRecordFile, loggedOutFile } = await import('./claude-login.mjs');
const { loginView, readSetupToken, reauth, terminalArgv } = await import('./claude-reauth.mjs');

const TOKEN = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AA';
const NOW = new Date('2026-12-16T22:00:00Z');
const clear = () => { for (const f of [tokenFile(), tokenRecordFile(), loginRecordFile(), loggedOutFile()]) fs.rmSync(f, { force: true }); };

test('the env of a Claude the hub starts carries the saved setup-token, read at each start, and none of the launching session\'s CLAUDE_CODE_* or command limits', () => {
  clear();
  const parent = { PATH: '/bin', BASH_DEFAULT_TIMEOUT_MS: '15000', BASH_MAX_TIMEOUT_MS: '15000',CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's-parent', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-the-hubs-own', KICKFLIP_ACTOR: 'x', HOME: home };
  assert.deepEqual(claudeEnv(parent), { PATH: '/bin', HOME: home }, 'no file: no token, and the hub\'s own CLAUDE_CODE_* stay stripped');
  saveToken(TOKEN, { now: NOW });
  assert.deepEqual(claudeEnv(parent), { PATH: '/bin', HOME: home, CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
  saveToken(`${TOKEN}B`, { now: NOW });
  assert.equal(claudeEnv(parent).CLAUDE_CODE_OAUTH_TOKEN, `${TOKEN}B`, 'a new Reauth reaches the next start');
});

test('a saved token is 0600 with its record beside it, and readLogin reads that record ahead of Claude Code\'s login', async () => {
  clear();
  const record = saveToken(TOKEN, { now: NOW });
  assert.equal(fs.statSync(tokenFile()).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.deepEqual(record, { saved_at: NOW.toISOString(), expires_at: '2027-12-16T22:00:00.000Z' });
  assert.deepEqual(JSON.parse(fs.readFileSync(tokenRecordFile(), 'utf8')), record);
  assert.deepEqual(await readLogin({ platform: 'darwin', run: () => assert.fail('the token file comes first') }), { expires_at: record.expires_at });
  fs.rmSync(tokenFile());
  const keychain = JSON.stringify({ claudeAiOauth: { refreshTokenExpiresAt: Date.parse('2027-01-08T10:18:53.582Z') } });
  assert.deepEqual(await readLogin({ platform: 'darwin', run: () => ({ status: 0, stdout: keychain }) }), { expires_at: '2027-01-08T10:18:53.582Z' }, 'no token file: the saved login');
});

test('setup-token\'s link and token are read from its terminal, each only once it shows whole', () => {
  const link = 'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz';
  assert.deepEqual(readSetupToken(link.slice(0, -2)), { url: null, token: null }, 'a link still arriving');
  assert.deepEqual(readSetupToken(`\u001b]8;id=1;${link.slice(0, -2)}`), { url: null, token: null }, 'one still arriving in its hyperlink');
  assert.deepEqual(readSetupToken(TOKEN.slice(0, -2)), { url: null, token: null }, 'a token still arriving');
  assert.deepEqual(readSetupToken(`\u001b]8;id=1;${link}\u0007\u001b[38;5;248m${link}\u001b[39m\u001b]8;;\u0007\r\r\n`), { url: link, token: null }, 'its escapes are no part of it');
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
  // [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
  clear();
  fs.writeFileSync(loggedOutFile(), JSON.stringify({ never_signed_in: { since: '2026-12-15T09:00:00Z' } }));
  assert.deepEqual(loginView(), { out: true, never: true, sub: 'not signed in yet' });
  saveToken(TOKEN, { now: NOW });
  assert.equal(loginView().out, false, 'a saved token signs in before the next check reads it');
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
  const newRow = loginRow({ out: true, never: true, sub: 'not signed in yet' }, closed);
  assert.match(newRow, /<span class="st down">not signed in yet<\/span>/);
  assert.match(newRow, /class="btn act" data-login="reauth" aria-expanded="false">Sign in</);
  const steps = loginRow({ out: false, sub: 'logged in' }, { ...closed, step: 'steps', url: 'https://claude.ai/oauth/authorize?a=1&b=2', code: 'abc' });
  assert.ok(steps.includes('href="https://claude.ai/oauth/authorize?a=1&amp;b=2" target="_blank"'));
  assert.ok(steps.includes('value="abc"') && steps.includes('data-login="submit"') && steps.includes('aria-expanded="true">Reauth'));
  const failed = (out) => loginRow({ out, sub: '' }, { ...closed, step: 'failed', error: 'OAuth error: <bad>' });
  assert.ok(failed(false).includes('Log in failed.</span> OAuth error: &lt;bad&gt;') && failed(false).includes('Your earlier login is kept'));
  assert.ok(!failed(true).includes('Your earlier login is kept'), 'logged out, there is no earlier login to keep');
  assert.ok(loginRow({ out: false, sub: '' }, { ...closed, step: 'done', restarting: true }).includes('The logged-out boards are restarting.'));
});

test('the sign-in\'s terminal is the system\'s script command: BSD\'s argv on macOS, util-linux\'s quoted command elsewhere', () => {
  const size = 'stty cols 1000 rows 50; exec "$@"';
  assert.deepEqual(terminalArgv(['/bin/claude', 'setup-token'], 'darwin'), ['script', '-q', '/dev/null', '/bin/sh', '-c', size, 'sh', '/bin/claude', 'setup-token']);
  assert.deepEqual(terminalArgv(["/o'b/claude", 'setup-token'], 'linux'), ['script', '-qfec', `'/bin/sh' '-c' '${size}' 'sh' '/o'\\''b/claude' 'setup-token'`, '/dev/null']);
});

const LINK = 'https://claude.ai/oauth/authorize?code=true&state=s1';
// A stand-in claude under the system's own script command: as setup-token does, it refuses to run off a terminal, draws
// its link in colour inside a hyperlink, with cursor moves for spaces, and reads the code there. It notes its pid.
const pidFile = path.join(home, 'claude.pid');
const claude = path.join(home, 'fake-claude');
function fakeClaude(script) {
  fs.writeFileSync(claude, `#!/bin/sh\necho $$ > '${pidFile}'\n[ "$1" = setup-token ] && [ -t 0 ] && [ -t 1 ] || exit 9\n${script}\n`, { mode: 0o755 });
  process.env.KICKFLIP_CLAUDE = claude;
}
const PROMPT = `printf '\\033[2GUse\\033[6Gthe URL\\r\\n\\033]8;id=1;${LINK}\\007\\033[38;5;248m${LINK}\\033[39m\\033]8;;\\007\\r\\n\\033[2GPaste code >'\nread code`;
after(() => { delete process.env.KICKFLIP_CLAUDE; });
const flow = (checks = []) => reauth({ check: () => checks.push('check'), poll: 10, now: () => NOW });
// Resolves once the stand-in claude no longer runs; each ps paces the loop.
async function claudeGone() {
  const pid = fs.readFileSync(pidFile, 'utf8').trim();
  const runs = () => new Promise((resolve) => { execFile('ps', ['-p', pid], (error) => resolve(!error)); });
  while (await runs());
}

test('a Reauth shows the sign-in link, saves the token at 0600 with its record, and runs the session check that resumes logged-out boards', async () => {
  clear();
  fs.mkdirSync(path.dirname(loggedOutFile()), { recursive: true });
  fs.writeFileSync(loggedOutFile(), JSON.stringify({ login: { since: '2026-12-15T09:00:00Z' } }));
  fakeClaude(`${PROMPT}\n[ "$code" = 'abc#s1' ] && printf 'Your OAuth token (valid for 1 year):\\r\\n\\033[33m${TOKEN}\\033[39m\\r\\n'\nread wait`);
  const checks = [];
  const login = flow(checks);
  assert.deepEqual(await login.start(), { url: LINK });
  const out = await login.code(' abc#s1 ');
  assert.deepEqual(out, { login: { out: true, sub: 'logged out since 15 Dec 2026' }, restarting: true }, 'the episodes end at the session check, which reads the new expiry');
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.equal(fs.statSync(tokenFile()).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(tokenRecordFile(), 'utf8')).expires_at, '2027-12-16T22:00:00.000Z');
  assert.deepEqual(await readLogin(), { expires_at: '2027-12-16T22:00:00.000Z' }, 'the new expiry, which checkLoggedOut takes as a new login');
  assert.deepEqual(checks, ['check']);
  await claudeGone();
});

test('a failed Reauth keeps the earlier token and says why, from where setup-token stopped', async () => {
  clear();
  saveToken(TOKEN, { now: NOW });
  const before = fs.readFileSync(tokenRecordFile(), 'utf8');
  fakeClaude(`${PROMPT}\nprintf '\\033[38;5;211mOAuth error: Invalid code\\033[39m\\r\\n'\nexit 1`);
  const checks = [];
  const login = flow(checks);
  await login.start();
  assert.deepEqual(await login.code('bad'), { error: 'OAuth error: Invalid code' });
  assert.deepEqual(await login.code('bad'), { error: 'This login closed: try again for a new one.' });
  assert.equal(fs.readFileSync(tokenFile(), 'utf8').trim(), TOKEN);
  assert.equal(fs.readFileSync(tokenRecordFile(), 'utf8'), before);
  assert.deepEqual(checks, []);
});

test('a claude that exits before its link fails the start with its own last line', async () => {
  fakeClaude('echo "fake claude failed"\nexit 3');
  assert.deepEqual(await flow().start(), { error: 'fake claude failed' });
});

test('cancel ends the open login, and a second start ends the one before it', async () => {
  fakeClaude(PROMPT);
  const login = flow();
  assert.deepEqual(await login.start(), { url: LINK });
  const gone = claudeGone();
  assert.deepEqual(await login.start(), { url: LINK });
  await gone;
  login.cancel();
  await claudeGone();
  assert.deepEqual(await login.code('abc'), { error: 'This login closed: try again for a new one.' });
});
