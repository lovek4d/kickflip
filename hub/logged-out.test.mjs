import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const home = fs.realpathSync(tempDir('logged-out-'));
process.env.HOME = home;
const { runLoggedOut } = await import('./login-error.mjs');
const { checkLoggedOut, loggedOutRoutes, loggedOutEpisodes } = await import('./logged-out.mjs');

const NOW = new Date('2026-11-14T12:00:00Z');
const logs = path.join(home, 'logs');
const stateFile = path.join(home, 'logged-out-state.json');
fs.mkdirSync(logs, { recursive: true });
const manifest = { sites: { orch: { route: 'orch', title: 'Orchestrator', cmd: ['node', 'board/server.mjs'], dir: path.join(home, 'orch'), owner: { session: 's1', repo: home } } } };
// failedAt is when the orchestrator's last turn failed on the login, by its transcript, or null.
const run = (failedAt = null) => {
  const sent = [];
  return checkLoggedOut({ manifest, now: NOW, failedAt: () => failedAt, logDir: logs, stateFile, login: () => null, signedOut: () => null, push: async (m, o) => { sent.push([m, o]); } }).then((r) => ({ ...r, sent }));
};

// The events a run Claude couldn't log in ends on, as its stream-json log holds them.
const said = (text, fields = {}) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, parent_tool_use_id: null, ...fields });
const loginFailure = [said('Not logged in · Please run /login', { error: 'authentication_failed' }), { type: 'result', is_error: true, result: 'Not logged in · Please run /login' }];
const jsonl = (events) => events.map((e) => `${JSON.stringify(e)}\n`).join('');

test("a run is logged out by Claude's own error field, never by words that read like the login prompt", () => {
  const dir = fs.mkdtempSync(path.join(home, 'field-'));
  let runs = 0;
  // A log of its own for each case: a run's log is only ever appended to.
  const reads = (...events) => { const log = path.join(dir, `run-${runs++}.log`); fs.writeFileSync(log, jsonl(events)); return runLoggedOut(log); };
  assert.equal(reads(...loginFailure), true);
  assert.equal(reads(said('Login reached its time limit', { error: 'authentication_failed' }), { type: 'result', is_error: true, result: '' }), true, 'whatever the words');
  assert.equal(reads(said('Not logged in · Please run /login'), { type: 'result', is_error: true, result: 'Not logged in · Please run /login' }), false, 'the words alone');
  assert.equal(reads(said('Overloaded', { error: 'overloaded' }), { type: 'result', is_error: true, result: 'Overloaded' }), false);
  assert.equal(reads(loginFailure[0], said('Done'), { type: 'result', is_error: false, result: 'Done' }), false, 'a later turn that worked');
  assert.equal(reads(said('Working'), { ...loginFailure[0], parent_tool_use_id: 'toolu_1' }, { type: 'result', is_error: true, result: '' }), false, "a subagent's");
});

test("a board's session failing on the login pushes once and holds until a turn works", async () => {
  const a = await run(NOW.getTime());
  assert.deepEqual(a.loggedOut, ['orch']);
  assert.equal(a.sent.length, 1);
  assert.equal(a.sent[0][0].title, 'Claude is logged out: tap Reauth');
  assert.equal(a.sent[0][0].url, '/', "the hub page, whose Claude login row's Reauth logs it back in");
  assert.equal(a.sent[0][1].kind, 'login');
  assert.equal((await run(NOW.getTime())).sent.length, 0);
  assert.deepEqual([...loggedOutRoutes(stateFile)], ['orch']);
  assert.equal(loggedOutEpisodes(stateFile).orch.since, NOW.toISOString(), 'its status line counts from here');
  const c = await run();
  assert.deepEqual(c.loggedOut, []);
  assert.deepEqual([...loggedOutRoutes(stateFile)], []);
  assert.equal((await run(NOW.getTime())).sent.length, 1);
  await run();
});

test('a headless run that ended on an auth error pushes once; an old one does not', async () => {
  const log = path.join(logs, 'builder-T-1-x.log');
  fs.writeFileSync(log, jsonl(loginFailure));
  fs.utimesSync(log, NOW, NOW);
  const a = await run();
  assert.deepEqual(a.loggedOut, ['headless']);
  assert.equal(a.sent.length, 1);
  assert.equal((await run()).sent.length, 0);
  const old = new Date(NOW.getTime() - 3_600_000);
  fs.utimesSync(log, old, old);
  assert.deepEqual((await run()).loggedOut, []);
});

test("a board whose open run's log ends on the login error holds the episode under its route, and a log its open run names is not headless", async () => {
  const other = { sites: { ...manifest.sites, app: { route: 'app', title: 'App', cmd: ['node', 'board/server.mjs'], dir: path.join(home, 'app') } } };
  fs.mkdirSync(path.join(home, 'app', 'data', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(home, 'app', 'data', 'board.json'), '{}');
  const log = path.join(logs, 'builder-T-9-x.log');
  fs.writeFileSync(log, jsonl(loginFailure));
  fs.utimesSync(log, NOW, NOW);
  const record = path.join(home, 'app', 'data', 'agents', 'T9.json');
  fs.writeFileSync(record, JSON.stringify({ started: '2026-11-14T11:00:00Z', session: { log: 'builder-T-9-x.log' } }));
  const sent = [];
  const check = () => checkLoggedOut({ manifest: other, now: NOW, logDir: logs, stateFile, login: () => null, signedOut: () => null, push: async (m) => { sent.push(m); } });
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

// [The logged-out check reads only what a log gained](../docs/adr/2026-12-26-0940-the-logged-out-check-reads-only-what-a-log-gained.md)
const freshLog = () => path.join(fs.mkdtempSync(path.join(home, 'gain-')), 'run.log');
const failed = jsonl(loginFailure);
const worked = jsonl([said('Working')]);
// The paths fs opens, and the bytes it reads from them, while work runs.
function reading(t, work) {
  const opened = [];
  let bytes = 0;
  const open = fs.openSync;
  const read = fs.readSync;
  const openSpy = t.mock.method(fs, 'openSync', (...args) => { opened.push(args[0]); return Reflect.apply(open, fs, args); });
  const readSpy = t.mock.method(fs, 'readSync', (...args) => { const n = Reflect.apply(read, fs, args); bytes += n; return n; });
  try { work(); } finally { openSpy.mock.restore(); readSpy.mock.restore(); }
  return { opened, bytes };
}

test('an unchanged log is opened no more, and a grown one is read only past where the last look ended', (t) => {
  const log = freshLog();
  fs.writeFileSync(log, worked);
  assert.equal(runLoggedOut(log), false);
  assert.deepEqual(reading(t, () => { for (let i = 0; i < 3; i++) assert.equal(runLoggedOut(log), false); }), { opened: [], bytes: 0 });
  fs.appendFileSync(log, failed);
  assert.deepEqual(reading(t, () => assert.equal(runLoggedOut(log), true, 'written after several unchanged looks')), { opened: [log], bytes: Buffer.byteLength(failed) });
  assert.deepEqual(reading(t, () => assert.equal(runLoggedOut(log), true)), { opened: [], bytes: 0 });
});

test("what a log's earlier part said still counts when its later part says nothing", () => {
  const log = freshLog();
  fs.writeFileSync(log, jsonl([loginFailure[0]]));
  assert.equal(runLoggedOut(log), false);
  fs.appendFileSync(log, jsonl([loginFailure[1]]));
  assert.equal(runLoggedOut(log), true, "the result's gain holds no assistant event");
  fs.appendFileSync(log, jsonl([{ type: 'system', subtype: 'status' }]));
  assert.equal(runLoggedOut(log), true);
  fs.appendFileSync(log, worked);
  assert.equal(runLoggedOut(log), false, 'a later turn without the error');
});

test('a final line cut in two by a look counts once it is whole', () => {
  const log = freshLog();
  const cut = failed.length - 20;
  fs.writeFileSync(log, failed.slice(0, cut));
  assert.equal(runLoggedOut(log), false);
  fs.appendFileSync(log, failed.slice(cut));
  assert.equal(runLoggedOut(log), true);
});

test('a log that got shorter, or was replaced, is read whole', () => {
  const log = freshLog();
  fs.writeFileSync(log, worked.repeat(20) + failed);
  assert.equal(runLoggedOut(log), true);
  fs.writeFileSync(log, worked);
  assert.equal(runLoggedOut(log), false, 'shorter: nothing of the longer log still counts');
  const replace = (text) => {
    const other = `${log}.new`;
    fs.writeFileSync(other, text);
    fs.renameSync(other, log);
  };
  replace(worked.repeat(20) + failed);
  assert.equal(runLoggedOut(log), true, 'longer, but another file');
  replace(worked.repeat(40));
  assert.equal(runLoggedOut(log), false);
  fs.rmSync(log);
  assert.equal(runLoggedOut(log), false, 'gone');
});

// One board with one agent record, its run logs in a folder of its own.
function oneRun() {
  const dir = fs.mkdtempSync(path.join(home, 'run-'));
  const site = path.join(dir, 'app');
  const logDir = path.join(dir, 'logs');
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  fs.mkdirSync(logDir);
  fs.writeFileSync(path.join(site, 'data', 'board.json'), '{}');
  const record = path.join(site, 'data', 'agents', 'T9.json');
  const log = path.join(logDir, 'builder-T-9-x.log');
  // By a rename, as every record is saved.
  const open = (fields = {}, file = record) => {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ started: '2026-11-14T11:00:00Z', session: { log: path.basename(log) }, ...fields }));
    fs.renameSync(`${file}.tmp`, file);
  };
  const written = (text, at = NOW) => { fs.appendFileSync(log, text); fs.utimesSync(log, at, at); };
  const check = () => checkLoggedOut({ manifest: { sites: { app: { route: 'app', title: 'App', cmd: ['node', 'board/server.mjs'], dir: site } } }, now: NOW, logDir, stateFile: path.join(dir, 'state.json'), loginFile: path.join(dir, 'login.json'), login: () => null, signedOut: () => null, push: async () => {} });
  return { record, log, logDir, open, written, check };
}

test('a run that logs out and ends between two looks is still seen, even one that was long silent', async () => {
  const { open, written, check } = oneRun();
  open();
  written(worked, new Date(NOW.getTime() - 3_600_000));
  assert.deepEqual((await check()).loggedOut, []);
  assert.deepEqual((await check()).loggedOut, []);
  written(failed);
  open({ done: '2026-11-14T12:00:00Z' });
  assert.deepEqual((await check()).loggedOut, ['headless']);
});

test('a look reads an agent record again only once it changes, and dates a long-unwritten log once', async (t) => {
  const { record, log, logDir, open, written, check } = oneRun();
  open({ done: '2026-11-14T11:30:00Z' });
  written(worked, new Date(NOW.getTime() - 3_600_000));
  await check();
  const read = t.mock.method(fs, 'readFileSync');
  const stat = t.mock.method(fs, 'statSync');
  await check();
  const paths = (spy) => spy.mock.calls.map((c) => c.arguments[0]).filter((f) => f === record || String(f).startsWith(logDir));
  assert.deepEqual([paths(read), paths(stat)], [[], [record]], `only the record is dated, not ${path.basename(log)}`);
  open();
  assert.deepEqual((await check()).loggedOut, []);
  written(failed);
  assert.deepEqual((await check()).loggedOut, ['app'], 'the changed record names it open again');
});

test('a look dates no agent record while their folder stays as it was, and never a past run’s', async (t) => {
  const { record, log, open, written, check } = oneRun();
  const past = record.replace('T9.json', 'T9@past-1.json');
  open({ done: '2026-11-14T11:30:00Z' });
  open({ done: '2026-11-14T10:30:00Z' }, past);
  written(worked);
  const stat = t.mock.method(fs, 'statSync');
  const dated = () => { const files = stat.mock.calls.map((c) => c.arguments[0]).filter((f) => f === record || f === past); stat.mock.resetCalls(); return files; };
  await check();
  await check();
  assert.deepEqual(dated(), [record, record], 'a folder that moved moments ago is read again');
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + 60_000);
  await check();
  assert.deepEqual(dated(), [record]);
  for (let n = 0; n < 5; n++) await check();
  assert.deepEqual(dated(), []);
  open();
  written(failed);
  assert.deepEqual((await check()).loggedOut, ['app'], `${path.basename(log)} is an open run's again`);
  assert.deepEqual(dated(), [record]);
});

test("the look for a headless run opens only logs, not the log folder's other files", async (t) => {
  const { logDir, check } = oneRun();
  const other = path.join(logDir, 'host-load.jsonl');
  fs.writeFileSync(other, failed);
  fs.utimesSync(other, NOW, NOW);
  const stat = t.mock.method(fs, 'statSync');
  assert.deepEqual((await check()).loggedOut, []);
  assert.ok(!stat.mock.calls.some((c) => c.arguments[0] === other));
});

// The login checks: no run logs, a fresh state and login record, and login() → the saved login's expiry.
const HOUR = 3_600_000;
const at = (ms) => new Date(NOW.getTime() + ms).toISOString();
function loginCheck() {
  const dir = fs.mkdtempSync(path.join(home, 'login-'));
  const files = { stateFile: path.join(dir, 'state.json'), loginFile: path.join(dir, 'login.json') };
  const sent = [];
  const ended = [];
  const check = ({ expires = null, now = NOW, failedAt = () => null, signedOut = () => null } = {}) => checkLoggedOut({
    manifest, now, logDir: path.join(dir, 'logs'), ...files, signedOut,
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
  assert.equal(sent[0][1].kind, 'login');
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
  assert.deepEqual(sent.map(([m, o]) => [m.title, o.kind]), [["Claude's login ran out: tap Reauth", 'login']]);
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

// [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
test('an account with no login yet is marked once with no push, an unread login leaves the mark, and the first login starts every board', async () => {
  const { check, sent, ended, stateFile, loginFile } = loginCheck();
  const later = new Date(NOW.getTime() + HOUR);
  const failedAt = () => NOW.getTime() - HOUR;
  assert.deepEqual((await check({ failedAt: () => null })).loggedOut, [], 'unread is not none');
  for (const [signedOut, now] of /** @type {[() => boolean | null, Date][]} */ ([[() => true, NOW], [() => true, later], [() => null, later]])) {
    assert.deepEqual((await check({ signedOut, now, failedAt })).loggedOut, ['never_signed_in']);
  }
  assert.deepEqual(loggedOutEpisodes(stateFile), { never_signed_in: { since: NOW.toISOString() } });
  const first = await check({ expires: at(30 * 24 * HOUR), now: later, failedAt, signedOut: () => assert.fail('a login was read') });
  assert.deepEqual([first.loggedOut, first.resumed, ended, sent], [[], ['orch'], ['orch'], []], 'a turn that failed before it no longer counts');
  assert.deepEqual(loggedOutEpisodes(stateFile), {});
  assert.deepEqual(JSON.parse(fs.readFileSync(loginFile, 'utf8')), { expires_at: at(30 * 24 * HOUR), seen_at: later.toISOString() });
  assert.deepEqual((await check({ signedOut: () => assert.fail('a hub that read a login is logged out, never new') })).loggedOut, []);
});

test('a login with no expiry to read ends the mark too, and is asked for once', async () => {
  const { check, ended, stateFile } = loginCheck();
  await check({ signedOut: () => true });
  await check({ signedOut: () => false });
  assert.deepEqual([loggedOutEpisodes(stateFile), ended], [{}, ['orch']]);
  await check({ signedOut: () => assert.fail('asked again') });
});

test('only a missing token, Keychain item and credentials file, with Claude Code saying so itself, is no login; what can\'t be read is unknown', async () => {
  const { noLogin } = await import('./claude-login.mjs');
  const dir = fs.mkdtempSync(path.join(home, 'none-'));
  const ask = (keychain, said, platform = 'darwin') => noLogin({ bin: 'claude', platform, home: dir, run: (cmd) => (cmd === 'security' ? { status: keychain, stdout: '' } : { status: 1, stdout: said }) });
  const none = '{"loggedIn": false}';
  assert.equal(await ask(44, none), true);
  assert.equal(await ask(0, none), false, 'a saved login');
  assert.equal(await ask(36, none), null, 'a Keychain SSH can\'t read');
  assert.equal(await ask(null, none), null);
  assert.equal(await ask(44, '{"loggedIn": true}'), false, 'an API key');
  assert.equal(await ask(44, 'error'), null);
  assert.equal(await ask(36, none, 'linux'), true, 'no Keychain off macOS');
  for (const file of ['.credentials.json', path.join('kickflip', 'oauth-token')]) {
    fs.mkdirSync(path.join(dir, '.claude', 'kickflip'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', file), '{}');
    assert.equal(await ask(44, none), false, file);
    fs.rmSync(path.join(dir, '.claude', file));
  }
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

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the logged-out record can't be read no second push goes out for the same logout", async () => {
  fs.rmSync(stateFile, { force: true });
  assert.equal((await run(NOW.getTime())).sent.length, 1);
  await unreadable(stateFile, () => assert.rejects(run(NOW.getTime()), /logged-out-state\.json can't be read, so this check waits for its next try: EACCES/));
  assert.deepEqual([...loggedOutRoutes(stateFile)], ['orch']);
  assert.equal((await run(NOW.getTime())).sent.length, 0);
  fs.rmSync(stateFile);
});

test("the saved login's expiry is its refresh token's, from the Keychain on macOS, else the credentials file, and no token is kept", async () => {
  const { readLogin } = await import('./claude-login.mjs');
  const saved = (refresh) => JSON.stringify({ claudeAiOauth: { accessToken: 'sk-a', refreshToken: 'sk-r', expiresAt: Date.parse('2026-12-16T21:39:06Z'), refreshTokenExpiresAt: refresh } });
  const calls = [];
  const keychain = (status, stdout) => (cmd, args) => { calls.push([cmd, ...args]); return { status, stdout, stderr: '' }; };
  const dir = fs.mkdtempSync(path.join(home, 'creds-'));
  assert.deepEqual(await readLogin({ platform: 'darwin', home: dir, run: keychain(0, saved(Date.parse('2027-01-08T10:18:53.582Z'))) }), { expires_at: '2027-01-08T10:18:53.582Z' });
  assert.deepEqual(calls[0], ['security', 'find-generic-password', '-s', 'Claude Code-credentials', '-w']);
  assert.equal(await readLogin({ platform: 'darwin', home: dir, run: keychain(44, '') }), null, 'no Keychain item and no file');
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', '.credentials.json'), saved(Date.parse('2027-01-09T08:25:26.310Z')));
  assert.deepEqual(await readLogin({ platform: 'darwin', home: dir, run: keychain(44, '') }), { expires_at: '2027-01-09T08:25:26.310Z' });
  assert.deepEqual(await readLogin({ platform: 'linux', home: dir, run: () => assert.fail('no Keychain off macOS') }), { expires_at: '2027-01-09T08:25:26.310Z' });
});
