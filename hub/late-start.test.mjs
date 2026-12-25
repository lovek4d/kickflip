// [A start's session is known by its short id until its record shows](../docs/adr/2026-12-25-1547-a-starts-session-is-known-by-its-short-id-until-its-record-shows.md)
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const originalHome = process.env.HOME;
const home = fs.realpathSync(tempDir('late-start-'));
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude-config');
after(() => { process.env.HOME = originalHome; });
const { checkSessions, hubStarted, resumeSession, startOrchestrator } = await import('./sessions.mjs');
const { requestCourse, resumeCourse, pagesHome } = await import('./new-course.mjs');
const { dismissBoard } = await import('./new-board.mjs');
const { closeBoard } = await import('./close-board.mjs');
const { exitOrchestrator } = await import('./exit-orchestrator.mjs');
const { readManifest, saveJSON } = await import('./boards.mjs');

const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const sessionsDir = path.join(home, '.claude', 'sessions');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const shopDir = path.join(home, 'sites', 'shop');
const shopData = (file) => path.join(shopDir, 'data', file);
const owner = () => readManifest().sites.shop.owner;
const idOf = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const OLD = '99999999-1111-4111-8111-111111111111';
const UNCONFIRMED = /no session record names it yet/;

beforeEach(() => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  fs.rmSync(path.join(home, 'sites'), { recursive: true, force: true });
  for (const dir of [sessionsDir, process.env.CLAUDE_CONFIG_DIR, path.join(shopDir, 'data')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json'), '{}');
  saveJSON(path.join(shopDir, 'board.json'), { title: 'Shop' });
  fs.writeFileSync(shopData('events.jsonl'), '');
  shop({ repo: home });
});
const shop = (record) => saveJSON(web('manifest.json'), { sites: { shop: { dir: shopDir, port: 1, cmd: [process.execPath, 'board/server.mjs', shopDir], title: 'Shop', owner: record } } });

// A stand-in Claude whose sessions, 1, 2, 3…, write no record until show(id). stop answers a stop, which ends the
// session unless it fails, and known is whether `claude agents` still lists every session it started.
function claude({ stop = { status: 0, stdout: '', stderr: '' }, known = true } = {}) {
  const calls = [];
  const shown = new Map();
  const ids = [];
  const run = async (argv) => {
    if (argv[0] === 'agents') return { status: 0, stdout: JSON.stringify([OLD, ...(known ? ids : [])].map((id) => ({ id: id.slice(0, 8), sessionId: id, kind: 'background' }))), stderr: '' };
    calls.push(argv[0] === 'stop' ? argv.join(' ') : argv[0]);
    if (argv[0] === 'stop') return stop;
    ids.push(idOf(ids.length + 1));
    return { status: 0, stdout: `backgrounded · ${ids.at(-1).slice(0, 8)} · Shop\n`, stderr: '' };
  };
  const show = (id) => {
    const record = { pid: 4242, sessionId: id, jobId: id.slice(0, 8), kind: 'bg', status: 'busy' };
    saveJSON(path.join(sessionsDir, `${id}.json`), record);
    shown.set(id, record);
  };
  return { calls, show, run, live: () => new Map(shown), pause: async () => {} };
}
const T0 = Date.parse('2026-12-25T16:00:00.000Z');
const start = (c, more = {}) => startOrchestrator('shop', { ...c, now: T0, lastTurn: () => null, ...more });
const intake = [{ key: 'b/T-1', kind: 'intake', since: new Date(T0).toISOString(), picked: null }];
const check = (c, { ms = 0, waits = intake, listening = false } = {}) => checkSessions({
  now: new Date(T0 + ms), live: c.live, listening: () => listening, waits: () => waits, lastTurn: () => T0 + ms, loggedOut: new Set(), gateOf: () => /** @type {any} */ ({}),
  start: (route, options) => startOrchestrator(route, { ...c, now: T0 + ms, lastTurn: () => null, ...options }),
});

test('a start looks 15 seconds for its session’s record, then is refused as unconfirmed with the short id kept', async () => {
  const c = claude();
  let looked = 0;
  await assert.rejects(start(c, { pause: async (ms) => { looked += ms; } }), UNCONFIRMED);
  assert.equal(looked, 15_000);
  assert.deepEqual(owner(), { repo: home, pending: '11111111' });
});

test('the short id is saved before the look, so a hub that ends during it still knows the session', async () => {
  const c = claude();
  let during;
  await start(c, { pause: async () => { during ??= owner(); c.show(idOf(1)); } });
  assert.deepEqual(during, { repo: home, pending: '11111111' });
  assert.deepEqual([owner().session, owner().pending], [idOf(1), undefined]);
});

test('a late session is taken up by the next check: owner, start mark, handshake, and a new wait starts nothing', async () => {
  const c = claude();
  saveJSON(shopData('.watch-start.json'), { 'data/events.jsonl': 0 });
  assert.equal((await check(c)).failed.length, 1);
  assert.ok(read(web('resume-state.json')).shop.error);
  assert.deepEqual((await check(c, { ms: 15_000 })).lost, ['shop'], 'no record yet: the check leaves it be');
  assert.deepEqual([owner().pending, c.calls], ['11111111', ['--bg']]);
  c.show(idOf(1));
  await check(c, { ms: 30_000 });
  assert.deepEqual([owner().session, owner().repo, owner().label, owner().pending], [idOf(1), home, 'Shop', undefined]);
  assert.equal(hubStarted('shop', idOf(1)), true);
  assert.deepEqual(read(shopData(`.watch-cursor-${idOf(1)}.json`))['data/events.jsonl'], 0);
  assert.equal(fs.existsSync(shopData('.watch-start.json')), false);
  assert.equal(read(shopData('handshake.json')).ping.session, idOf(1));
  const { error, lost_at: lost, started_at: at } = read(web('resume-state.json')).shop;
  assert.deepEqual([error, lost, at], [undefined, undefined, new Date(T0 + 30_000).toISOString()], 'its outage waits for it to listen, as after any start');
  await check(c, { ms: 45_000, listening: true });
  await check(c, { ms: 60_000 });
  assert.deepEqual(c.calls, ['--bg']);
});

test('a start by hand takes a late session up and is refused as live', async () => {
  const c = claude();
  await assert.rejects(start(c), UNCONFIRMED);
  c.show(idOf(1));
  await assert.rejects(start(c), { reason: 'live' });
  assert.deepEqual([owner().session, c.calls], [idOf(1), ['--bg']]);
});

test('a session that never shows is stopped by its short id before another starts', async () => {
  const c = claude();
  await assert.rejects(start(c), UNCONFIRMED);
  const r = await start(c, { pause: async () => { c.show(idOf(2)); } });
  assert.deepEqual([r.session, owner().session, owner().pending, c.calls], [idOf(2), idOf(2), undefined, ['--bg', 'stop 11111111', '--bg']]);
});

test('a stop that fails starts nothing and keeps the id; one for a session Claude no longer knows counts as stopped', async () => {
  const stop = { status: 1, stdout: '', stderr: 'daemon is not answering' };
  const c = claude({ stop });
  await assert.rejects(start(c), UNCONFIRMED);
  await assert.rejects(start(c), /claude stop failed: daemon is not answering/);
  assert.deepEqual([owner().pending, c.calls], ['11111111', ['--bg', 'stop 11111111']]);
  await assert.rejects(start({ ...c, run: async (argv) => (argv[0] === 'agents' ? { status: 1, stdout: '[]', stderr: '' } : c.run(argv)) }), /claude stop failed/, 'no list says nothing');
  await assert.rejects(start(c, { live: () => null }), { reason: 'unknown' });
  assert.equal(owner().pending, '11111111');
  const gone = claude({ stop, known: false });
  await assert.rejects(start(gone), UNCONFIRMED);
  assert.deepEqual(gone.calls, ['stop 11111111', '--bg']);
});

test('a resume that comes back as a copy keeps the copy’s short id, and the copy is taken up with the old session’s place in the events', async () => {
  const c = claude();
  shop({ session: OLD, repo: home, label: 'Shop' });
  saveJSON(shopData(`.watch-cursor-${OLD}.json`), { 'data/events.jsonl': 7 });
  await assert.rejects(resumeSession('shop', { ...c, mark: { 'data/events.jsonl': 5 } }), UNCONFIRMED);
  assert.deepEqual(owner(), { repo: home, label: 'Shop', pending: '11111111' });
  c.show(idOf(1));
  await check(c);
  assert.deepEqual([owner().session, c.calls], [idOf(1), ['--resume']]);
  assert.deepEqual(read(shopData(`.watch-cursor-${idOf(1)}.json`)), { 'data/events.jsonl': 5 });
});

test('a new course’s late session is kept on its Starting record and taken up there, which clears its failure', async () => {
  const c = claude();
  const { started } = await requestCourse({ name: 'Rust', learn: 'Rust' }, c);
  assert.match((await started).error, UNCONFIRMED);
  assert.deepEqual([readManifest().starting.rust.pending, Boolean(readManifest().starting.rust.error)], ['11111111', true]);
  c.show(idOf(1));
  await check(c, { waits: [] });
  const { session, pending, error } = readManifest().starting.rust;
  assert.deepEqual([session, pending, error], [idOf(1), undefined, undefined]);
});

test('dismissing a course that failed to start stops its session first', async () => {
  const c = claude();
  await (await requestCourse({ name: 'Rust', learn: 'Rust' }, c)).started;
  await dismissBoard('rust', c);
  assert.deepEqual([c.calls, readManifest().starting], [['--bg', 'stop 11111111'], undefined]);
});

test('a course page’s resume that comes back as a copy is recorded as the page’s session', async () => {
  const c = claude();
  const dir = path.join(pagesHome(), 'rust');
  fs.mkdirSync(dir, { recursive: true });
  saveJSON(web('manifest.json'), { sites: { rust: { dir, title: 'Rust', owner: { session: OLD, label: 'Rust' } } } });
  await assert.rejects(resumeCourse('rust', c), UNCONFIRMED);
  assert.equal(readManifest().sites.rust.owner.pending, '11111111');
  c.show(idOf(1));
  await check(c, { waits: [] });
  assert.equal(readManifest().sites.rust.owner.session, idOf(1));
});

test('an exit and a close stop a start’s session that has not shown yet', async () => {
  const c = claude();
  await assert.rejects(start(c), UNCONFIRMED);
  await exitOrchestrator('shop', c);
  assert.deepEqual([owner(), c.calls], [{ repo: home }, ['--bg', 'stop 11111111']]);
  await assert.rejects(start(c), UNCONFIRMED);
  await closeBoard('shop', 'Shop', c);
  assert.deepEqual([readManifest().closed.shop.site.owner, c.calls.at(-1)], [{ repo: home }, 'stop 22222222']);
});
