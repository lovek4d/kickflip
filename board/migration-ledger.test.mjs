import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-11-17-0601-migrations-run-once-per-ledger-from-one-list.md
const home = fs.realpathSync(tempDir('migration-ledger-'));
process.env.HOME = home;
const { MIGRATIONS, RETIRED, requireMigrated, runMigrations, migrationsLeft } = await import('./migrations.mjs');

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sites = path.join(home, '.claude', 'kickflip', 'sites');
const manifestFile = path.join(home, '.claude', 'kickflip', 'manifest.json');
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const board = (route) => ({ dir: path.join(sites, route), port: 4700, cmd: [process.execPath, path.join(home, 'kickflip', 'board', 'server.mjs'), path.join(sites, route)] });
const ledger = (route) => path.join(sites, route, 'data', 'migrated.json');
const quiet = () => { const lines = []; const errors = []; return { lines, errors, log: (l) => lines.push(l), error: (...e) => errors.push(e.join(' ')) }; };

// A migration that counts its runs, or throws while fail() says so.
const counted = (id, scope, { lines = [], fail = () => false } = {}) => {
  const m = { id, scope, runs: 0, run: async (ctx) => { m.runs++; m.ctx = ctx; if (fail()) throw new Error(`${id} broke`); return lines; } };
  return m;
};

test('a board runs each board migration once, recording its id in data/migrated.json, and skips what its ledger lists', async () => {
  const site = path.join(sites, 'once');
  const one = counted('one', 'board', { lines: ['one: 2 tasks moved'] });
  const two = counted('two', 'board');
  const hubOnly = counted('hub-only', 'hub');
  const list = [one, hubOnly, two];
  const out = quiet();

  assert.deepEqual(await runMigrations('board', { site, archived: 'reader', list, ...out }), ['one', 'two']);
  assert.deepEqual([one.runs, two.runs, hubOnly.runs], [1, 1, 0]);
  assert.deepEqual([one.ctx.site, one.ctx.archived], [site, 'reader']);
  assert.deepEqual(out.lines, ['one: 2 tasks moved']);
  assert.deepEqual(read(ledger('once')), { migrated: ['one', 'two'] });

  assert.deepEqual(await runMigrations('board', { site, list, ...out }), []);
  assert.deepEqual([one.runs, two.runs], [1, 1]);
});

test("a board migration that throws is reported and left off the ledger, the next still runs, and it runs again at the next start", async () => {
  const site = path.join(sites, 'broken');
  let broken = true;
  const bad = counted('bad', 'board', { fail: () => broken });
  const after = counted('after', 'board');
  const out = quiet();

  assert.deepEqual(await runMigrations('board', { site, list: [bad, after], ...out }), ['after']);
  assert.deepEqual(out.errors, ['bad migration failed: bad broke']);
  assert.deepEqual(read(ledger('broken')).migrated, ['after']);

  broken = false;
  assert.deepEqual(await runMigrations('board', { site, list: [bad, after], ...out }), ['bad']);
  assert.deepEqual([bad.runs, after.runs], [2, 1]);
  assert.deepEqual(read(ledger('broken')).migrated, ['after', 'bad']);
});

test('a board whose ledger does not parse is refused, runs no migration and keeps its ledger as it was', async () => {
  const site = path.join(sites, 'garbled');
  write(ledger('garbled'), {});
  fs.writeFileSync(ledger('garbled'), '{ "migrated": [');
  const m = counted('one', 'board');
  const out = quiet();
  await assert.rejects(requireMigrated('board', { site }), /migrated\.json doesn't parse/);
  assert.deepEqual(await runMigrations('board', { site, list: [m], ...out }), []);
  assert.equal(m.runs, 0);
  assert.match(out.errors[0], /^one migration failed: migrated\.json doesn't parse/);
  assert.equal(fs.readFileSync(ledger('garbled'), 'utf8'), '{ "migrated": [');
});

test('two servers of one board starting at once run a migration once', async () => {
  const site = path.join(sites, 'twice');
  const m = counted('one', 'board');
  const ran = await Promise.all([1, 2].map(() => runMigrations('board', { site, list: [m], ...quiet() })));
  assert.deepEqual([ran.flat(), m.runs], [['one'], 1]);
  assert.deepEqual(read(ledger('twice')), { migrated: ['one'] });
});

test("the hub runs each hub migration once on the manifest it holds locked, recording its id in the manifest's migrated list", async () => {
  write(manifestFile, { sites: { a: board('a') }, migrated: ['older'] });
  const mark = { id: 'mark', scope: 'hub', run: async ({ manifest }) => { manifest.sites.a.marked = true; return ['manifest: /a marked']; } };
  const boardOnly = counted('board-only', 'board');
  const out = quiet();

  assert.deepEqual(await runMigrations('hub', { list: [mark, boardOnly], ...out }), ['mark']);
  assert.deepEqual([read(manifestFile).sites.a.marked, read(manifestFile).migrated, boardOnly.runs], [true, ['older', 'mark'], 0]);
  assert.deepEqual(out.lines, ['manifest: /a marked']);

  const again = counted('mark', 'hub');
  assert.deepEqual(await runMigrations('hub', { list: [again], ...out }), []);
  assert.equal(again.runs, 0);
});

test('a hub with no boards in its manifest runs no hub migration and records none, so the first board it gets runs them', async () => {
  fs.rmSync(manifestFile, { force: true });
  const m = counted('first', 'hub');
  assert.deepEqual(await runMigrations('hub', { list: [m], ...quiet() }), []);
  assert.deepEqual([m.runs, fs.existsSync(manifestFile)], [0, false]);
});

test('migrationsLeft names, for each migration, the boards whose ledger lacks it, closed ones included, and the hub while the manifest does', async () => {
  write(manifestFile, { sites: { a: board('a'), b: board('b') }, closed: { old: { site: board('old'), title: 'Old', closed_at: '2026-11-01T00:00:00Z' } }, migrated: ['h1'] });
  write(ledger('a'), { migrated: ['b1', 'b2', 'b3'] });
  write(ledger('b'), { migrated: ['b1', 'b3'] });
  write(ledger('old'), { migrated: ['b1', 'b2'] });
  const list = [{ id: 'h1', scope: 'hub' }, { id: 'h2', scope: 'hub' }, { id: 'b1', scope: 'board' }, { id: 'b2', scope: 'board' }, { id: 'b3', scope: 'board' }];
  assert.deepEqual(await migrationsLeft(list), [
    { id: 'h1', scope: 'hub', left: [] },
    { id: 'h2', scope: 'hub', left: ['hub'] },
    { id: 'b1', scope: 'board', left: [] },
    { id: 'b2', scope: 'board', left: ['b'] },
    { id: 'b3', scope: 'board', left: ['old (closed)'] },
  ]);
});

test('the migration list has one entry per id, each a hub or board one', () => {
  assert.equal(new Set(MIGRATIONS.map((m) => m.id)).size, MIGRATIONS.length);
  assert.deepEqual(MIGRATIONS.filter((m) => !['hub', 'board'].includes(m.scope) || typeof m.run !== 'function'), []);
});

// docs/adr/2026-12-10-2030-a-ledger-without-the-retired-migrations-is-refused.md
// What 0.34.0 leaves on a board's ledger and on the hub's.
const BOARD_RETIRED = ['followups', 'statuses', 'phases', 'clear-build-phases', 'created', 'gates', 'discussing', 'staging', 'recheck-staging',
  'blocked-ready-staging', 'split-notes', 'no-next-gate', 'return-helper-cards', 'dead-fields', 'grill-briefs', 'final-visual-briefs',
  'drop-board-idle-notification', 'event-days', 'publish-staged', 'hub-reviewers', 'drop-ready-main', 'land-state', 'main-fix-bases',
  'run-figures', 'owner-asks', 'triaging', 'stored-state', 'rereview-asks', 'backlog', 'done-clears-ready', 'bell-field',
  'drop-auto-serve', 'auto-start-board', 'test-minutes-to-repo', 'drop-served-prototypes', 'reader', 'drop-arch-reviews',
  'news-to-told', 'working-to-delivered', 'stored-messages', 'stored-kinds', 'drop-working', 'drop-board-pause', 'drop-limbo-waits',
  'drop-hub-flag', 'go-aheads', 'prototype-options', 'drop-auto-review-board', 'drop-late-nexts', 'skill-to-reader', 'no-ticket',
  'visual-requests', 'stopped-planners'];
const HUB_RETIRED = ['board-github', 'hub-local', 'wave-names', 'drop-waves', 'drop-idle-default', 'home-stamp', 'drop-idle-notification',
  'drop-push-minutes', 'drop-auto-serve-default', 'drop-prompts', 'drop-land-tests', 'auto-start-hub', 'drop-test-minutes',
  'drop-prototype-worktrees', 'scripts-to-repo', 'drop-auto-review-hub', 'codex-share-on'];

test('the retired migrations are the ones 0.34.0, the last release to run them, records', () => {
  assert.deepEqual(RETIRED, { release: '0.34.0', hub: HUB_RETIRED, board: BOARD_RETIRED });
  assert.deepEqual(MIGRATIONS.filter((m) => RETIRED[m.scope].includes(m.id)), []);
});

test("a new board, one with no ledger, starts with every retired board migration on its ledger and keeping its messages' records, and starts again as it is", async () => {
  const site = path.join(sites, 'new');
  write(path.join(site, 'board.json'), { title: 'New', items: 'data/items.json', slug: 'new' });
  await requireMigrated('board', { site });
  assert.deepEqual(read(ledger('new')), { migrated: BOARD_RETIRED });
  const messages = read(path.join(site, 'data', 'messages.json'));
  assert.deepEqual([typeof messages.since, messages.messages], ['string', {}]);
  write(ledger('new'), { migrated: [...BOARD_RETIRED, 'later'] });
  await requireMigrated('board', { site });
  assert.deepEqual(read(ledger('new')), { migrated: [...BOARD_RETIRED, 'later'] });
  assert.deepEqual(read(path.join(site, 'data', 'messages.json')), messages);
});

test('a hub and a board that last ran on 0.34.0 start, and run the migrations added since', async () => {
  const site = path.join(sites, 'from-34');
  write(manifestFile, { sites: { 'from-34': board('from-34') }, migrated: HUB_RETIRED });
  write(path.join(site, 'board.json'), { title: 'From 0.34.0', items: 'data/items.json', slug: 'from-34' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'T-1', title: 'fix: one', lane: 'todo', phase: 'ready', created: '2026-12-20T10:00:00.000Z' }] });
  write(ledger('from-34'), { migrated: BOARD_RETIRED });
  const since = (scope) => MIGRATIONS.filter((m) => m.scope === scope).map((m) => m.id);
  for (const [scope, ids, ran] of /** @type {['hub' | 'board', string[], () => string[]][]} */ ([
    ['hub', HUB_RETIRED, () => read(manifestFile).migrated], ['board', BOARD_RETIRED, () => read(ledger('from-34')).migrated],
  ])) {
    const out = quiet();
    await requireMigrated(scope, { site });
    assert.deepEqual([await runMigrations(scope, { site, ...out }), out.errors], [since(scope), []]);
    assert.deepEqual(ran(), [...ids, ...since(scope)]);
  }
  assert.equal(read(path.join(site, 'data', 'items.json')).items[0].phase, 'ready');
});

test('a board whose ledger lacks a retired migration is refused, naming the release that still runs it, and its ledger is left as it was', async () => {
  const site = path.join(sites, 'behind');
  write(ledger('behind'), { migrated: BOARD_RETIRED.filter((id) => id !== 'event-days' && id !== 'stopped-planners') });
  await assert.rejects(requireMigrated('board', { site }), (e) => {
    assert.equal(e.message, `${site}: this board's data is older than this kickflip can read: its ledger, data/migrated.json, lacks the migrations event-days, stopped-planners. `
      + 'Install the last release that runs them, npm i -g @lovek4d/kickflip@0.34.0, start the board once under it, then update kickflip again.');
    return true;
  });
  assert.equal(read(ledger('behind')).migrated.length, BOARD_RETIRED.length - 2);
});

test("a hub whose manifest has boards and no migrated list starts with every retired hub migration on it, as does an older list with no boards; no boards and no list writes nothing", async () => {
  fs.rmSync(manifestFile, { force: true });
  await requireMigrated('hub');
  assert.equal(fs.existsSync(manifestFile), false);
  write(manifestFile, { sites: {}, migrated: ['hub-flag'] });
  await requireMigrated('hub');
  assert.deepEqual(read(manifestFile).migrated, ['hub-flag', ...HUB_RETIRED]);
  write(manifestFile, { sites: { a: board('a') } });
  await requireMigrated('hub');
  assert.deepEqual(read(manifestFile), { sites: { a: board('a') }, migrated: HUB_RETIRED });
  await requireMigrated('hub');
  assert.deepEqual(read(manifestFile).migrated, HUB_RETIRED);
});

test("a hub whose manifest's migrated list lacks a retired hub migration is refused, naming the release that still runs it", async () => {
  const older = HUB_RETIRED.filter((id) => id !== 'home-stamp' && id !== 'codex-share-on');
  write(manifestFile, { sites: { a: board('a') }, migrated: older });
  await assert.rejects(requireMigrated('hub'), {
    message: "this hub's data is older than this kickflip can read: its manifest's migrated list lacks the migrations home-stamp, codex-share-on. "
      + 'Install the last release that runs them, npm i -g @lovek4d/kickflip@0.34.0, start the hub once under it, then update kickflip again.',
  });
  assert.deepEqual(read(manifestFile).migrated, older);
});

test('the board server and the hub check their ledger, then run their migrations only through runMigrations; the server checks before it takes its port', () => {
  const server = fs.readFileSync(path.join(root, 'board', 'server.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(root, 'hub', 'hub.mjs'), 'utf8');
  assert.ok(server.indexOf("requireMigrated('board'") > 0 && server.indexOf("requireMigrated('board'") < server.indexOf('server.listen(port'), 'server checks before it listens');
  assert.ok(server.indexOf("requireMigrated('board'") < server.indexOf("runMigrations('board'"));
  assert.ok(hub.indexOf("requireMigrated('hub'") > 0 && hub.indexOf("requireMigrated('hub'") < hub.indexOf("runMigrations('hub'"));
});

// [A change on a pull request wakes the orchestrator only through its own wait](../docs/adr/2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md)
test('the drop-daily-wake hub migration drops the Daily wake choice and the record of its sends, and leaves the other jobs', async () => {
  const web = path.join(home, '.claude', 'kickflip');
  const settings = path.join(web, 'settings.json');
  const m = MIGRATIONS.find((x) => x.id === 'drop-daily-wake');
  assert.equal(m.scope, 'hub');
  write(settings, { pauseAt: 70, overnight: { wake: false, suite: false } });
  write(path.join(web, 'wake-state.json'), { sent: { '02:00': '2026-12-30' } });
  assert.deepEqual(await m.run({ site: null }), ['settings.json: dropped the Daily wake choice', 'wake-state.json: removed']);
  assert.deepEqual([read(settings), fs.existsSync(path.join(web, 'wake-state.json'))], [{ pauseAt: 70, overnight: { suite: false } }, false]);
  assert.deepEqual(await m.run({ site: null }), []);
  write(settings, { pauseAt: 70, overnight: { wake: false } });
  await m.run({ site: null });
  assert.deepEqual(read(settings), { pauseAt: 70 }, 'a job is on by default, so nothing is stored');
});

// [A site gets its icon color once, as it joins the hub](../docs/adr/2026-12-31-1547-a-site-gets-its-icon-color-once-as-it-joins-the-hub.md)
test('the icon-colors hub migration stores the color each site shows, open or closed, and keeps one set by hand', async () => {
  write(manifestFile, { sites: {
    shop: board('shop'), notes: { dir: 'n' }, mine: { dir: 'm', color: '#f97316' }, zz: { dir: 'z', color: 'teal' },
  }, closed: { old: { site: board('old') } }, migrated: HUB_RETIRED });
  const list = MIGRATIONS.filter((m) => m.id === 'icon-colors');
  const out = quiet();
  assert.deepEqual([await runMigrations('hub', { list, ...out }), out.errors], [['icon-colors'], []]);
  const { sites: open, closed } = read(manifestFile);
  assert.deepEqual(Object.fromEntries(Object.entries(open).map(([route, s]) => [route, s.color])), { shop: '#4f46e5', notes: '#7c3aed', mine: '#f97316', zz: '#2563eb' });
  assert.equal(closed.old.site.color, '#b45309');
  assert.deepEqual(out.lines, ['manifest: stored the icon color of /shop, /notes, /zz, /old']);
});

test('kickflip migrations prints each migration with the ledgers that lack it, and nothing while there are none', async () => {
  write(manifestFile, { sites: { a: board('a') }, migrated: HUB_RETIRED });
  write(ledger('a'), { migrated: BOARD_RETIRED });
  const r = spawnSync(process.execPath, [path.join(root, 'bin', 'kickflip.mjs'), 'migrations'], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), MIGRATIONS.length ? MIGRATIONS.map((m) => `${m.id} (${m.scope}): not yet on ${m.scope === 'hub' ? 'the hub' : '/a'}`).join('\n') : '');
});
