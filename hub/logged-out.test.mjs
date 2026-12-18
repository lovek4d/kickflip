import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('logged-out-'));
process.env.HOME = home;
const { loggedOutText, checkLoggedOut, loggedOutRoutes, loggedOutEpisodes } = await import('./logged-out.mjs');
const { siteStatus } = await import('./home.mjs');

const NOW = new Date('2026-11-14T12:00:00Z');
const logs = path.join(home, 'logs');
const stateFile = path.join(home, 'logged-out-state.json');
fs.mkdirSync(logs, { recursive: true });
const manifest = { sites: { orch: { route: 'orch', title: 'Orchestrator', hub: true, cmd: ['node', 'board/server.mjs'], dir: path.join(home, 'orch'), owner: { session: 's1', repo: home } } } };
const pane = (text) => (argv) => (argv[0] === 'has-session' ? { status: 0, stdout: '', stderr: '' } : { status: 0, stdout: text, stderr: '' });
const run = (tmux) => {
  const sent = [];
  return checkLoggedOut({ manifest, now: NOW, tmux, logDir: logs, stateFile, login: () => null, push: async (m, o) => { sent.push([m, o]); } }).then((r) => ({ ...r, sent }));
};

test('the matcher knows the login prompt and auth errors, not ordinary text', () => {
  for (const t of ['Not logged in · Please run /login', 'Invalid API key · Please run /login', 'OAuth token has expired', 'API Error: 401 authentication_error']) assert.ok(loggedOutText(t), t);
  assert.ok(!loggedOutText('All tests pass\n❯ '));
});

test('a hub pane at the login prompt pushes once and holds until the pane clears', async () => {
  const a = await run(pane('Not logged in · Please run /login'));
  assert.deepEqual(a.loggedOut, ['orch']);
  assert.equal(a.sent.length, 1);
  assert.equal(a.sent[0][0].title, 'Claude is logged out: tap Reauth');
  assert.equal(a.sent[0][0].url, '/', "the hub page, whose Claude login row's Reauth logs it back in");
  assert.equal(a.sent[0][1].kind, 'fault');
  assert.equal((await run(pane('Please run /login'))).sent.length, 0);
  assert.deepEqual([...loggedOutRoutes(stateFile)], ['orch']);
  assert.equal(loggedOutEpisodes(stateFile).orch.since, NOW.toISOString(), 'its status line counts from here');
  const c = await run(pane('❯ working'));
  assert.deepEqual(c.loggedOut, []);
  assert.deepEqual([...loggedOutRoutes(stateFile)], []);
  assert.equal((await run(pane('Please run /login'))).sent.length, 1);
  await run(pane('ok'));
});

test('a headless run that ended on an auth error pushes once; an old one does not', async () => {
  const none = () => ({ status: 1, stdout: '', stderr: '' });
  const log = path.join(logs, 'builder-T-1-x.log');
  fs.writeFileSync(log, `${JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })}\n`);
  fs.utimesSync(log, NOW, NOW);
  const a = await run(none);
  assert.deepEqual(a.loggedOut, ['headless']);
  assert.equal(a.sent.length, 1);
  assert.equal((await run(none)).sent.length, 0);
  const old = new Date(NOW.getTime() - 3_600_000);
  fs.utimesSync(log, old, old);
  assert.deepEqual((await run(none)).loggedOut, []);
});

test('a logged-out board row is red and says so', () => {
  assert.deepEqual(siteStatus({ state: 'up', working: true, listen: 'logged-out' }), { shape: 'dot', colour: 'red', word: 'logged out: tap Reauth on the hub page' });
});

test("a board whose open run's log ends on the login error holds the episode under its route, and a log its open run names is not headless", async () => {
  const none = () => ({ status: 1, stdout: '', stderr: '' });
  const other = { sites: { ...manifest.sites, app: { route: 'app', title: 'App', cmd: ['node', 'board/server.mjs'], dir: path.join(home, 'app') } } };
  fs.mkdirSync(path.join(home, 'app', 'data', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(home, 'app', 'data', 'board.json'), '{}');
  const log = path.join(logs, 'builder-T-9-x.log');
  fs.writeFileSync(log, `${JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })}\n`);
  fs.utimesSync(log, NOW, NOW);
  const record = path.join(home, 'app', 'data', 'agents', 'T9.json');
  fs.writeFileSync(record, JSON.stringify({ started: '2026-11-14T11:00:00Z', session: { log: 'builder-T-9-x.log' } }));
  const sent = [];
  const check = () => checkLoggedOut({ manifest: other, now: NOW, tmux: none, logDir: logs, stateFile, login: () => null, push: async (m) => { sent.push(m); } });
  assert.deepEqual((await check()).loggedOut, ['app']);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/');
  assert.deepEqual([...loggedOutRoutes(stateFile)], ['app']);
  fs.writeFileSync(record, JSON.stringify({ started: '2026-11-14T11:00:00Z', session: { log: 'builder-T-9-y.log' } }));
  assert.deepEqual((await check()).loggedOut, ['headless'], 'a recent log no open run names stays headless');
  fs.writeFileSync(record, JSON.stringify({ started: '2026-11-14T11:00:00Z', done: '2026-11-14T11:30:00Z', session: { log: 'builder-T-9-x.log' } }));
  fs.rmSync(log);
  assert.deepEqual((await check()).loggedOut, []);
});

// The login checks: no pane, no run logs, a fresh state and login record, and login() → the saved login's expiry.
const HOUR = 3_600_000;
const at = (ms) => new Date(NOW.getTime() + ms).toISOString();
function loginCheck() {
  const dir = fs.mkdtempSync(path.join(home, 'login-'));
  const files = { stateFile: path.join(dir, 'state.json'), loginFile: path.join(dir, 'login.json') };
  const sent = [];
  const ended = [];
  const check = ({ expires = null, now = NOW, failedAt = () => null } = {}) => checkLoggedOut({
    manifest, now, tmux: () => ({ status: 1, stdout: '', stderr: '' }), logDir: path.join(dir, 'logs'), ...files,
    login: () => (expires ? { expires_at: expires } : null), failedAt, endOutage: (route) => ended.push(route), push: async (m, o) => { sent.push([m, o]); },
  });
  return { check, sent, ended, ...files };
}

test('a login that runs out within a day pushes once that it runs out tomorrow, and again for the next login', async () => {
  const { check, sent } = loginCheck();
  await check({ expires: at(30 * HOUR) });
  assert.equal(sent.length, 0, 'more than a day out stays quiet');
  const a = await check({ expires: at(30 * HOUR), now: new Date(NOW.getTime() + 7 * HOUR) });
  assert.deepEqual(a.pushed, ['login-expiry']);
  assert.equal(sent[0][0].title, "Claude's login runs out tomorrow");
  assert.equal(sent[0][1].kind, 'action');
  assert.deepEqual(a.loggedOut, []);
  await check({ expires: at(30 * HOUR), now: new Date(NOW.getTime() + 8 * HOUR) });
  assert.equal(sent.length, 1, 'once per expiry');
  await check({ expires: at(10 * HOUR) });
  assert.equal(sent.length, 2, 'a new expiry warns again');
});

test('a passed expiry reads every board logged out under one push, with no failed turn', async () => {
  const { check, sent, stateFile, loginFile } = loginCheck();
  await check({ expires: at(-HOUR) });
  const a = await check({ expires: at(-HOUR) });
  assert.deepEqual(a.loggedOut, ['login', 'orch']);
  assert.deepEqual(sent.map(([m, o]) => [m.title, o.kind]), [["Claude's login ran out: tap Reauth", 'fault']]);
  assert.deepEqual([...loggedOutRoutes(stateFile)], ['login', 'orch']);
  assert.deepEqual(JSON.parse(fs.readFileSync(loginFile, 'utf8')), { expires_at: at(-HOUR), seen_at: null });
});

test('a new login ends the logged-out boards\' episodes and outages, so the next session check resumes them', async () => {
  const { check, ended, stateFile, loginFile } = loginCheck();
  await check({ expires: at(-HOUR) });
  const later = new Date(NOW.getTime() + HOUR);
  const a = await check({ expires: at(30 * 24 * HOUR), now: later });
  assert.deepEqual(a.resumed, ['orch']);
  assert.deepEqual(ended, ['orch']);
  assert.deepEqual(a.loggedOut, []);
  assert.deepEqual([...loggedOutRoutes(stateFile)], []);
  assert.equal(JSON.parse(fs.readFileSync(loginFile, 'utf8')).seen_at, later.toISOString());
  assert.deepEqual((await check({ expires: at(30 * 24 * HOUR), now: later })).resumed, [], 'once per new login');
});

test("an orchestrator whose last turn failed on the login reads logged out until a new login, by the transcript's error field", async () => {
  const { check, sent, ended } = loginCheck();
  const failedAt = () => NOW.getTime() - HOUR;
  const a = await check({ expires: at(30 * 24 * HOUR), failedAt });
  assert.deepEqual(a.loggedOut, ['orch']);
  assert.equal(sent[0][0].body, "Orchestrator's orchestrator hit the login prompt. Reauth on the hub page logs every board back in.");
  const b = await check({ expires: at(31 * 24 * HOUR), failedAt });
  assert.deepEqual([b.resumed, b.loggedOut, ended], [['orch'], [], ['orch']], 'a turn that failed before the new login no longer counts');
});

test("a transcript's last assistant entry carrying authentication_failed is when the session failed on the login", async () => {
  const { loginFailedAt } = await import('./session-activity.mjs');
  const dir = path.join(home, '.claude', 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const failed = { type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, timestamp: '2026-12-08T05:35:22.017Z', message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } };
  const write = (...events) => fs.writeFileSync(path.join(dir, 'sx.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  write({ type: 'user', timestamp: '2026-12-08T05:35:00Z' }, failed, { type: 'system', timestamp: '2026-12-08T05:36:00Z' });
  assert.equal(loginFailedAt(home, 'sx', { home }), Date.parse(failed.timestamp));
  write(failed, { type: 'assistant', timestamp: '2026-12-08T06:00:00Z', message: { content: [] } });
  assert.equal(loginFailedAt(home, 'sx', { home }), null, 'a later turn that worked');
  write({ type: 'assistant', timestamp: '2026-12-08T06:00:00Z', message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });
  assert.equal(loginFailedAt(home, 'sx', { home }), null, 'the text alone is not read');
});

test("the saved login's expiry is its refresh token's, from the Keychain on macOS, else the credentials file, and no token is kept", async () => {
  const { readLogin } = await import('./claude-login.mjs');
  const saved = (refresh) => JSON.stringify({ claudeAiOauth: { accessToken: 'sk-a', refreshToken: 'sk-r', expiresAt: Date.parse('2026-12-16T21:39:06Z'), refreshTokenExpiresAt: refresh } });
  const calls = [];
  const keychain = (status, stdout) => (cmd, args) => { calls.push([cmd, ...args]); return { status, stdout, stderr: '' }; };
  const dir = fs.mkdtempSync(path.join(home, 'creds-'));
  assert.deepEqual(readLogin({ platform: 'darwin', home: dir, run: keychain(0, saved(Date.parse('2027-01-08T10:18:53.582Z'))) }), { expires_at: '2027-01-08T10:18:53.582Z' });
  assert.deepEqual(calls[0], ['security', 'find-generic-password', '-s', 'Claude Code-credentials', '-w']);
  assert.equal(readLogin({ platform: 'darwin', home: dir, run: keychain(44, '') }), null, 'no Keychain item and no file');
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', '.credentials.json'), saved(Date.parse('2027-01-09T08:25:26.310Z')));
  assert.deepEqual(readLogin({ platform: 'darwin', home: dir, run: keychain(44, '') }), { expires_at: '2027-01-09T08:25:26.310Z' });
  assert.deepEqual(readLogin({ platform: 'linux', home: dir, run: () => assert.fail('no Keychain off macOS') }), { expires_at: '2027-01-09T08:25:26.310Z' });
});
