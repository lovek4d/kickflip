import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('overnight-');
process.env.HOME = home;
const { overnightOn, setOvernight, overnightJobs, migrateTriage } = await import('./overnight.mjs');
const { sendWakes } = await import('./github.mjs');
const { read: readSettingsFile, update } = await import('../shared/hub-settings.mjs');
const { DEFAULTS } = await import('./schedule.mjs');
const { settingsView } = await import('./views.mjs');

const web = path.join(home, '.claude', 'kickflip');
const wakeState = (value) => { fs.mkdirSync(web, { recursive: true }); fs.writeFileSync(path.join(web, 'wake-state.json'), JSON.stringify(value)); };
const t = (h, m = 0, day = 14) => new Date(2026, 9, day, h, m);
const st = (s = DEFAULTS) => ({ settings: s, hold: null, count: 0 });
const nightly = (overnight, s = DEFAULTS, now = t(19)) => JSON.parse(JSON.stringify(settingsView({ now, st: st(s), overnight }).nightly));

test('every overnight job is on by default, and a toggle off persists beside the other settings', async () => {
  await update(() => ({ rules: [{ id: 'r1', text: 'keep' }] }));
  assert.equal(overnightOn('wake'), true);
  await setOvernight('wake', false);
  assert.equal(overnightOn('wake'), false);
  assert.deepEqual(readSettingsFile().overnight, { wake: false });
  assert.deepEqual(readSettingsFile().rules, [{ id: 'r1', text: 'keep' }]);
  await setOvernight('wake', true);
  assert.equal(overnightOn('wake'), true);
  assert.equal(readSettingsFile().overnight, undefined, 'on is the default, so nothing is stored');
  await assert.rejects(() => setOvernight('nope', false), (e) => e.status === 400);
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
test('overnight work starts at the one nightly time, which the Overnight work modal shows and edits', () => {
  const view = nightly([]);
  assert.deepEqual([view.at, view.summary, view.title, view.sub], ['02:00', '2:00am', 'Nightly time', 'Overnight work and the daily wake start here.']);
  assert.equal(view.hint, "checks every minute while you're here, every 5 when away");
  assert.equal(nightly([], { ...DEFAULTS, nightly: '23:30' }).summary, '11:30pm');
  const words = Object.fromEntries(overnightJobs([]).map((j) => [j.id, j.does({ at: '2:00am' })]));
  assert.equal(words.wake, 'Wakes every board once at 2:00am.');
  assert.match(words.triage, /^Once a night from 2:00am, /);
  assert.match(words.suite, /at 2:00am, one board at a time/);
});

test("each row reads its job's last run: never grey, ok green, failed red with its link, and off grey", () => {
  const wake = (over) => ({ id: 'wake', title: 'Daily wake', icon: 'calendar', does: (w) => `Wakes every board once at ${w.at}.`, on: true, last: null, ...over });
  const [never] = nightly([wake()]).jobs;
  assert.deepEqual(never, { id: 'wake', title: 'Daily wake', icon: 'calendar', sub: 'Wakes every board once at 2:00am.', on: true, last: { tone: 'never', text: 'Never run' } });
  const [ok] = nightly([wake({ last: { at: t(8).toISOString(), failed: '' } })]).jobs;
  assert.deepEqual(ok.last, { tone: 'ok', text: 'Last run 8:00am · ok' });
  const [failed] = nightly([wake({ last: { at: t(8).toISOString(), failed: 'failed on alpha', href: '/alpha/' } })]).jobs;
  assert.deepEqual(failed.last, { tone: 'failed', text: 'Last run 8:00am · failed on alpha', href: '/alpha/' });
  const [off] = nightly([wake({ on: false, last: { at: t(8).toISOString(), failed: '' } })]).jobs;
  assert.deepEqual([off.on, off.last], [false, { tone: 'off', text: 'Off' }]);
});

test("the daily wake's row reads its last run from wake-state.json, a run where every board failed included", () => {
  fs.rmSync(path.join(web, 'wake-state.json'), { force: true });
  const wake = () => overnightJobs([]).find((j) => j.id === 'wake');
  assert.deepEqual([wake().on, wake().last], [true, null]);
  wakeState({ sent: {}, last: { at: '2026-10-14T08:00:00.000Z', due: ['08:00'], routes: ['a'], failed: [] } });
  assert.deepEqual(wake().last, { at: '2026-10-14T08:00:00.000Z', failed: '' });
  wakeState({ sent: {}, last: { at: '2026-10-14T08:00:00.000Z', due: ['08:00'], routes: [], failed: ['a', 'b'] } });
  assert.deepEqual(wake().last, { at: '2026-10-14T08:00:00.000Z', failed: 'failed on a, b' });
});

// docs/adr/2026-11-16-0100-one-hub-triage-overnight-switch-replaces-the-board-toggle.md
const board = (route, cfg, events = []) => {
  const dir = path.join(home, route);
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ items: 'data/items.json', ...cfg }));
  fs.writeFileSync(path.join(dir, 'data/events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
  return { route, dir };
};

test('Triage overnight is a job, on by default, whose last run is the newest overnight-triage event on any board', async () => {
  const boards = [
    board('one', {}, [{ kind: 'overnight-triage', ts: '2026-10-13T03:00:00.000Z' }, { kind: 'other', ts: '2026-10-20T00:00:00.000Z' }]),
    board('two', {}, [{ kind: 'overnight-triage', ts: '2026-10-14T03:00:00.000Z' }]),
    board('three', {}),
  ];
  const triage = () => overnightJobs(boards).find((j) => j.id === 'triage');
  assert.deepEqual([triage().title, triage().on, triage().last], ['Triage overnight', true, { at: '2026-10-14T03:00:00.000Z', failed: '' }]);
  assert.equal(overnightJobs([board('none', {})]).find((j) => j.id === 'triage').last, null);
  await setOvernight('triage', false);
  assert.deepEqual([overnightOn('triage'), triage().on], [false, false]);
  await setOvernight('triage', true);
});

test("migrating the boards' auto_triage: on at the hub if any board had it on, else off, and the key leaves every board.json", async () => {
  const stored = (b) => JSON.parse(fs.readFileSync(path.join(b.dir, 'board.json'), 'utf8'));
  const [a, b, c] = [board('ma', { auto_triage: false, title: 'A' }), board('mb', { auto_triage: true }), board('mc', {})];
  assert.deepEqual(await migrateTriage([a, b, c]), { on: true });
  assert.equal(overnightOn('triage'), true);
  assert.deepEqual([stored(a), stored(b)], [{ items: 'data/items.json', title: 'A' }, { items: 'data/items.json' }]);
  assert.equal(await migrateTriage([a, b, c]), null, 'with the keys gone there is nothing to migrate');
  const d = board('md', { auto_triage: false });
  assert.deepEqual(await migrateTriage([d]), { on: false });
  assert.equal(overnightOn('triage'), false);
  assert.equal(await migrateTriage([d]), null);
  await setOvernight('triage', true);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the record of sent wakes can't be read no board is woken again; the next check wakes only what is due", async () => {
  const dir = path.join(home, 'unread');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ items: 'data/items.json' }));
  fs.writeFileSync(path.join(dir, 'data/items.json'), JSON.stringify({ items: [] }));
  const manifest = { sites: { unread: { dir, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  wakeState({ sent: {} });
  const wake = () => sendWakes({ now: t(2, 1), settings: DEFAULTS, manifest });
  assert.equal((await wake()).events.length, 1);
  await unreadable(path.join(web, 'wake-state.json'), () => assert.rejects(wake(), /wake-state\.json can't be read, so this check waits for its next try: EACCES/));
  assert.equal(eventLog(dir).filter((e) => e.kind === 'check-github').length, 1);
  assert.deepEqual((await wake()).due, []);
});

test('with Daily wake off, the nightly time wakes no board', async () => {
  const dir = path.join(home, 'alpha');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ items: 'data/items.json' }));
  fs.writeFileSync(path.join(dir, 'data/items.json'), JSON.stringify({ items: [] }));
  const manifest = { sites: { alpha: { dir, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  wakeState({ sent: {} });
  await setOvernight('wake', false);
  assert.deepEqual(await sendWakes({ now: t(2, 1), settings: DEFAULTS, manifest }), { due: [], events: [], failed: [] });
  await setOvernight('wake', true);
  const woke = await sendWakes({ now: t(2, 1), settings: DEFAULTS, manifest });
  assert.deepEqual([woke.due, woke.events.map((e) => e.route)], [['02:00'], ['alpha']]);
});
