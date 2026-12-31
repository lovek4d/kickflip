import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = tempDir('overnight-');
process.env.HOME = home;
const { overnightOn, setOvernight, overnightJobs, migrateTriage } = await import('./overnight.mjs');
const { read: readSettingsFile, update } = await import('../shared/hub-settings.mjs');
const { DEFAULTS } = await import('./schedule.mjs');
const { settingsView } = await import('./views.mjs');

const t = (h, m = 0, day = 14) => new Date(2026, 9, day, h, m);
const st = (s = DEFAULTS) => ({ settings: s, hold: null, count: 0 });
const nightly = (overnight, s = DEFAULTS, now = t(19)) => JSON.parse(JSON.stringify(settingsView({ now, st: st(s), overnight }).nightly));

test('every overnight job is on by default, and a toggle off persists beside the other settings', async () => {
  await update(() => ({ rules: [{ id: 'r1', text: 'keep' }] }));
  assert.equal(overnightOn('suite'), true);
  await setOvernight('suite', false);
  assert.equal(overnightOn('suite'), false);
  assert.deepEqual(readSettingsFile().overnight, { suite: false });
  assert.deepEqual(readSettingsFile().rules, [{ id: 'r1', text: 'keep' }]);
  await setOvernight('suite', true);
  assert.equal(overnightOn('suite'), true);
  assert.equal(readSettingsFile().overnight, undefined, 'on is the default, so nothing is stored');
  await assert.rejects(() => setOvernight('nope', false), (e) => e.status === 400);
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
test('overnight work starts at the one nightly time, which the Overnight work modal shows and edits', () => {
  const view = nightly([]);
  assert.deepEqual([view.at, view.summary, view.title, view.sub], ['02:00', '2:00am', 'Nightly time', 'Overnight work starts here.']);
  assert.equal(view.hint, "checks every minute while you're here, every 5 when away");
  assert.equal(nightly([], { ...DEFAULTS, nightly: '23:30' }).summary, '11:30pm');
  const words = Object.fromEntries(overnightJobs([]).map((j) => [j.id, j.does({ at: '2:00am' })]));
  assert.deepEqual(Object.keys(words), ['triage', 'suite']);
  assert.match(words.triage, /^Once a night from 2:00am, /);
  assert.match(words.suite, /at 2:00am, one board at a time/);
});

test("each row reads its job's last run: never grey, ok green, failed red with its link, and off grey", () => {
  const suite = (over) => ({ id: 'suite', title: 'Nightly full suite', icon: 'tests', does: (w) => `Runs every board's tests at ${w.at}.`, on: true, last: null, ...over });
  const [never] = nightly([suite()]).jobs;
  assert.deepEqual(never, { id: 'suite', title: 'Nightly full suite', icon: 'tests', sub: "Runs every board's tests at 2:00am.", on: true, last: { tone: 'never', text: 'Never run' } });
  const [ok] = nightly([suite({ last: { at: t(8).toISOString(), failed: '' } })]).jobs;
  assert.deepEqual(ok.last, { tone: 'ok', text: 'Last run 8:00am · ok' });
  const [failed] = nightly([suite({ last: { at: t(8).toISOString(), failed: 'failed on alpha', href: '/alpha/' } })]).jobs;
  assert.deepEqual(failed.last, { tone: 'failed', text: 'Last run 8:00am · failed on alpha', href: '/alpha/' });
  const [off] = nightly([suite({ on: false, last: { at: t(8).toISOString(), failed: '' } })]).jobs;
  assert.deepEqual([off.on, off.last], [false, { tone: 'off', text: 'Off' }]);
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
