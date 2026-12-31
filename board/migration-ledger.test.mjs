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
const { limitOf } = await import('./test-limits.mjs');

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
const BOARD_RETIRED = ['followups', 'statuses', 'phases', 'clear-build-phases', 'created', 'gates', 'discussing', 'staging', 'recheck-staging',
  'blocked-ready-staging', 'split-notes', 'no-next-gate', 'return-helper-cards', 'dead-fields', 'grill-briefs', 'final-visual-briefs',
  'drop-board-idle-notification', 'event-days', 'publish-staged'];
const HUB_RETIRED = ['board-github', 'hub-local', 'wave-names', 'drop-waves', 'drop-idle-default', 'home-stamp'];

test('the retired migrations are the ones 0.29.2, the last release to run them, records', () => {
  assert.deepEqual(RETIRED, { release: '0.29.2', hub: HUB_RETIRED, board: BOARD_RETIRED });
  assert.deepEqual(MIGRATIONS.filter((m) => RETIRED[m.scope].includes(m.id)), []);
});

test("a new board, one with no ledger, starts with every retired board migration and the Landing one on its ledger, and starts again as it is", async () => {
  const site = path.join(sites, 'new');
  write(path.join(site, 'board.json'), { title: 'New', items: 'data/items.json', slug: 'new' });
  await requireMigrated('board', { site });
  assert.deepEqual(read(ledger('new')), { migrated: [...BOARD_RETIRED, 'drop-hub-flag'] });
  write(ledger('new'), { migrated: [...BOARD_RETIRED, 'later'] });
  await requireMigrated('board', { site });
  assert.deepEqual(read(ledger('new')), { migrated: [...BOARD_RETIRED, 'later'] });
});

test('a board whose ledger lacks a retired migration is refused, naming the release that still runs it, and its ledger is left as it was', async () => {
  const site = path.join(sites, 'behind');
  write(ledger('behind'), { migrated: BOARD_RETIRED.filter((id) => id !== 'event-days' && id !== 'publish-staged') });
  await assert.rejects(requireMigrated('board', { site }), (e) => {
    assert.equal(e.message, `${site}: this board's data is older than this kickflip can read: its ledger, data/migrated.json, lacks the migrations event-days, publish-staged. `
      + 'Install the last release that runs them, npm i -g @lovek4d/kickflip@0.29.2, start the board once under it, then update kickflip again.');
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
  write(manifestFile, { sites: { a: board('a') }, migrated: ['hub-flag', 'board-github'] });
  await assert.rejects(requireMigrated('hub'), {
    message: "this hub's data is older than this kickflip can read: its manifest's migrated list lacks the migrations hub-local, wave-names, drop-waves, drop-idle-default, home-stamp. "
      + 'Install the last release that runs them, npm i -g @lovek4d/kickflip@0.29.2, start the hub once under it, then update kickflip again.',
  });
  assert.deepEqual(read(manifestFile).migrated, ['hub-flag', 'board-github']);
});

test('the board server and the hub check their ledger, then run their migrations only through runMigrations; the server checks before it takes its port', () => {
  const server = fs.readFileSync(path.join(root, 'board', 'server.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(root, 'hub', 'hub.mjs'), 'utf8');
  assert.ok(server.indexOf("requireMigrated('board'") > 0 && server.indexOf("requireMigrated('board'") < server.indexOf('server.listen(port'), 'server checks before it listens');
  assert.ok(server.indexOf("requireMigrated('board'") < server.indexOf("runMigrations('board'"));
  assert.ok(hub.indexOf("requireMigrated('hub'") > 0 && hub.indexOf("requireMigrated('hub'") < hub.indexOf("runMigrations('hub'"));
});

// docs/adr/2026-12-17-0500-no-board-pushes-when-it-goes-idle.md
test("the drop-idle-notification hub migration removes the stored idleNotification and leaves the other settings", async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const m = MIGRATIONS.find((x) => x.id === 'drop-idle-notification');
  assert.equal(m.scope, 'hub');
  write(settings, { idleNotification: false, testMinutes: 20 });
  assert.deepEqual(await m.run({}), ['settings.json: dropped idleNotification']);
  assert.deepEqual(read(settings), { testMinutes: 20 });
  assert.deepEqual(await m.run({}), []);
  assert.deepEqual(read(settings), { testMinutes: 20 });
});

// docs/adr/2026-12-17-2340-no-push-fires-on-time-passing-alone.md
test("the drop-push-minutes hub migration removes the stored pushMinutes and leaves the other settings", async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const m = MIGRATIONS.find((x) => x.id === 'drop-push-minutes');
  assert.equal(m.scope, 'hub');
  write(settings, { pushMinutes: 30, testMinutes: 20 });
  assert.deepEqual(await m.run({}), ['settings.json: dropped pushMinutes']);
  assert.deepEqual(read(settings), { testMinutes: 20 });
  assert.deepEqual(await m.run({}), []);
  assert.deepEqual(read(settings), { testMinutes: 20 });
});

// [One test suite runs at a time on the host](../docs/adr/2026-12-22-0555-one-test-suite-runs-at-a-time-on-the-host.md)
test('the drop-land-tests hub migration removes the stored landTests and leaves the other settings', async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const m = MIGRATIONS.find((x) => x.id === 'drop-land-tests');
  assert.equal(m.scope, 'hub');
  write(settings, { landTests: 2, testMinutes: 20 });
  assert.deepEqual(await m.run({ site: null }), ['settings.json: dropped landTests']);
  assert.deepEqual(read(settings), { testMinutes: 20 });
  assert.deepEqual(await m.run({ site: null }), []);
});

// docs/adr/2026-12-21-1655-a-task-serves-only-on-its-button.md
test('the Auto serve migrations remove auto_build from the hub’s Board defaults and from a board.json, and leave the rest', async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const site = path.join(sites, 'serves');
  const hub = MIGRATIONS.find((x) => x.id === 'drop-auto-serve-default');
  assert.equal(hub.scope, 'hub');
  write(settings, { boardDefaults: { auto_build: true, auto_merge: true }, testMinutes: 20 });
  assert.deepEqual(await hub.run({ site }), ['settings.json: dropped boardDefaults auto_build']);
  assert.deepEqual(read(settings), { boardDefaults: { auto_merge: true }, testMinutes: 20 });
  assert.deepEqual(await hub.run({ site }), []);
  write(settings, { testMinutes: 20 });
  assert.deepEqual(await hub.run({ site }), []);
  assert.deepEqual(read(settings), { testMinutes: 20 });

  const file = path.join(site, 'board.json');
  const own = MIGRATIONS.find((x) => x.id === 'drop-auto-serve');
  assert.equal(own.scope, 'board');
  write(file, { title: 'Serves', auto_build: false, auto_merge: true });
  assert.deepEqual(await own.run({ site }), ['board.json: dropped auto_build']);
  assert.deepEqual(read(file), { title: 'Serves', auto_merge: true });
  assert.deepEqual(await own.run({ site }), []);
});

// [Auto Review comes out until it is designed again](../docs/adr/2026-12-25-1400-auto-review-comes-out-until-it-is-designed-again.md)
test("the Auto Review migrations remove the hub's default and cached PR files, and a board's switch, PR list and reviews, a held one included, and leave the rest", async () => {
  const kickflip = path.join(home, '.claude', 'kickflip');
  const settings = path.join(kickflip, 'settings.json');
  const hub = MIGRATIONS.find((x) => x.id === 'drop-auto-review-hub');
  assert.equal(hub.scope, 'hub');
  write(settings, { boardDefaults: { auto_review: true, auto_merge: true }, testMinutes: 20 });
  write(path.join(kickflip, 'incoming-files.json'), { 'o/r#7': { head: 'abc', files: ['a.txt'] } });
  assert.deepEqual(await hub.run({ site: null }), ['settings.json: dropped boardDefaults auto_review', 'incoming-files.json: removed']);
  assert.deepEqual(read(settings), { boardDefaults: { auto_merge: true }, testMinutes: 20 });
  assert.equal(fs.existsSync(path.join(kickflip, 'incoming-files.json')), false);
  assert.deepEqual(await hub.run({ site: null }), []);

  const site = path.join(sites, 'reviewed');
  const own = MIGRATIONS.find((x) => x.id === 'drop-auto-review-board');
  assert.equal(own.scope, 'board');
  write(path.join(site, 'board.json'), { title: 'Reviewed', auto_review: true, auto_merge: true });
  write(path.join(site, 'data', 'incoming.json'), { at: 'x', repo: 'o/r', prs: [] });
  write(path.join(site, 'data', 'reviews.json'), { 7: { number: 7, state: 'needs', text: 'Clashes.' } });
  write(path.join(site, 'data', 'items.json'), { items: [] });
  assert.deepEqual(await own.run({ site }), ['board.json: dropped auto_review', 'incoming.json: removed', 'reviews.json: removed']);
  assert.deepEqual(read(path.join(site, 'board.json')), { title: 'Reviewed', auto_merge: true });
  assert.deepEqual(['incoming.json', 'reviews.json', 'items.json'].filter((f) => fs.existsSync(path.join(site, 'data', f))), ['items.json']);
  assert.deepEqual(await own.run({ site }), []);
});

// [Landing shows on every board on a Git repo](../docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md)
const folder = (route) => ({ ...board(route), github: 'o/r', local: true });
const clone = (route) => ({ ...board(route), github: 'o/r' });
const cfg = (route) => path.join(sites, route, 'board.json');
const older = { migrated: BOARD_RETIRED };
// What a board server does with its ledger as it starts, and the hub with its own.
const boardStarts = async (route) => {
  const out = quiet();
  await requireMigrated('board', { site: path.join(sites, route) });
  await runMigrations('board', { site: path.join(sites, route), list: MIGRATIONS.filter((m) => m.id === 'drop-hub-flag'), ...out });
  return out;
};
const hubStarts = async () => { await requireMigrated('hub'); await runMigrations('hub', quiet()); };
const pickPRs = async (route) => (await import('./settings.mjs')).saveBoardSettings(path.join(sites, route), { prs: true });

test("the drop-hub-flag board migration takes the flag off the board and keeps its landing, and a second start changes nothing", async () => {
  const { settingsOf } = await import('./settings.mjs');
  const { listBoards } = await import('../hub/boards.mjs');
  // Each board's entry and stored prs, with whether its tasks opened PRs while the flag was read.
  const boards = {
    'flag-folder': [{ ...folder('flag-folder'), hub: true }, undefined, false], 'flag-folder-prs': [{ ...folder('flag-folder-prs'), hub: true }, true, true],
    'flag-clone': [{ ...clone('flag-clone'), hub: true }, undefined, false], clone: [clone('clone'), undefined, true], 'clone-merge': [clone('clone-merge'), false, false],
    folder: [folder('folder'), undefined, false], 'folder-prs': [folder('folder-prs'), true, false],
  };
  for (const [route, [, prs]] of Object.entries(boards)) { write(cfg(route), { title: route, ...(prs === undefined ? {} : { prs }) }); write(ledger(route), older); }
  // A board whose board.json is missing loses only the flag.
  write(ledger('gone'), older);
  const page = { dir: path.join(home, 'page'), cmd: ['echo'], port: 4701 };
  write(manifestFile, { sites: { ...Object.fromEntries(Object.entries(boards).map(([route, [site]]) => [route, site])), gone: { ...board('gone'), hub: true }, page }, migrated: HUB_RETIRED });

  assert.deepEqual((await boardStarts('flag-clone')).lines, ['board.json: Landing stays on Merge', 'manifest: dropped the hub flag']);
  for (const route of [...Object.keys(boards), 'gone']) assert.deepEqual((await boardStarts(route)).errors, []);
  assert.deepEqual(Object.values(read(manifestFile).sites).filter((s) => 'hub' in s), []);
  assert.equal(fs.existsSync(cfg('gone')), false);
  for (const [route, [, , opened]] of Object.entries(boards)) {
    assert.equal(settingsOf(read(cfg(route)), listBoards().find((b) => b.route === route)).prs, opened, route);
  }

  const files = () => [manifestFile, ...Object.keys(boards).map(cfg)].map((file) => fs.readFileSync(file, 'utf8'));
  const stored = files();
  for (const route of Object.keys(boards)) await boardStarts(route);
  assert.deepEqual(files(), stored);
});

test('a Draft PR picked on the first board of a hub that started with none survives every later start', async () => {
  fs.rmSync(manifestFile, { force: true });
  await hubStarts();
  write(cfg('first'), { title: 'First' });
  write(manifestFile, { sites: { first: folder('first') } });
  // Picked before its server ever started, then with the hub and the server started again and again.
  await pickPRs('first');
  for (let i = 0; i < 2; i++) { await hubStarts(); await boardStarts('first'); }
  assert.equal(read(cfg('first')).prs, true);

  write(cfg('second'), { title: 'Second' });
  write(manifestFile, { ...read(manifestFile), sites: { first: folder('first'), second: folder('second') } });
  await boardStarts('second');
  await pickPRs('second');
  await hubStarts();
  await boardStarts('second');
  assert.equal(read(cfg('second')).prs, true);
});

test('a closed board lands as it did once reopened, and a Draft PR picked before its first start stays', async () => {
  const { reopenBoard } = await import('../hub/close-board.mjs');
  const shut = { 'shut-flag': { ...clone('shut-flag'), hub: true }, 'shut-folder': folder('shut-folder'), 'shut-picked': folder('shut-picked') };
  write(manifestFile, { sites: {}, closed: Object.fromEntries(Object.entries(shut).map(([route, site], i) => [route, { site: { ...site, port: 4700 + i, owner: { session: null, repo: home } }, title: route, closed_at: '2026-11-01T00:00:00Z' }])), migrated: HUB_RETIRED });
  for (const route of Object.keys(shut)) { write(cfg(route), { title: route, ...(route === 'shut-flag' ? {} : { prs: true }) }); write(ledger(route), older); }
  await hubStarts();
  for (const route of Object.keys(shut)) await reopenBoard(route);
  await pickPRs('shut-picked');
  for (const route of Object.keys(shut)) await boardStarts(route);
  assert.deepEqual(Object.keys(shut).map((route) => read(cfg(route)).prs), [false, undefined, true]);
  assert.deepEqual(Object.values(read(manifestFile).sites).filter((s) => 'hub' in s), []);
});

test("a board.json that can't be read stops the drop-hub-flag migration with nothing changed, and the next start runs it", async () => {
  write(manifestFile, { sites: { torn: { ...clone('torn'), hub: true } }, migrated: HUB_RETIRED });
  write(ledger('torn'), older);
  fs.writeFileSync(cfg('torn'), '{ "title": ');
  const out = await boardStarts('torn');
  assert.match(out.errors[0], /^drop-hub-flag migration failed:/);
  assert.deepEqual([read(manifestFile).sites.torn.hub, read(ledger('torn')), fs.readFileSync(cfg('torn'), 'utf8')], [true, older, '{ "title": ']);
  // A failure that isn't the file's words, such as a folder in its place.
  fs.rmSync(cfg('torn'));
  fs.mkdirSync(cfg('torn'));
  assert.match((await boardStarts('torn')).errors[0], /EISDIR/);
  assert.equal(read(manifestFile).sites.torn.hub, true);
  fs.rmdirSync(cfg('torn'));
  write(cfg('torn'), { title: 'Torn' });
  assert.deepEqual((await boardStarts('torn')).errors, []);
  assert.deepEqual([read(manifestFile).sites.torn.hub, read(cfg('torn')).prs], [undefined, false]);
});

// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
test('the drop-limbo-waits board migration removes the last-word log, each day of it, and nothing else', async () => {
  const site = path.join(sites, 'limbo');
  const m = MIGRATIONS.find((x) => x.id === 'drop-limbo-waits');
  assert.equal(m.scope, 'board');
  assert.deepEqual(await m.run({ site }), [], 'a board with no data folder');
  for (const name of ['limbo-waits.jsonl', 'limbo-waits-2026-12-07.jsonl', 'waits-history-2026-12-07.jsonl']) write(path.join(site, 'data', name), {});
  assert.deepEqual(await m.run({ site }), ['limbo-waits: removed']);
  assert.deepEqual(fs.readdirSync(path.join(site, 'data')), ['waits-history-2026-12-07.jsonl']);
  assert.deepEqual(await m.run({ site }), []);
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

// [Codex is Off or On](../docs/adr/2026-12-25-2200-codex-is-off-or-on.md)
test('the Codex migration stores On for a stored auto or always, and leaves Off, On and no choice as they are', async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const m = MIGRATIONS.find((x) => x.id === 'codex-share-on');
  assert.equal(m.scope, 'hub');
  for (const old of ['auto', 'always']) {
    write(settings, { pauseAt: 70, codexShare: old });
    assert.deepEqual(await m.run({ site: null }), [`settings.json: codexShare ${old} is now on`]);
    assert.deepEqual(read(settings), { pauseAt: 70, codexShare: 'on' });
  }
  for (const kept of [{ codexShare: 'off' }, { codexShare: 'on' }, {}]) {
    write(settings, kept);
    assert.deepEqual(await m.run({ site: null }), []);
    assert.deepEqual(read(settings), kept);
  }
});

// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
test("the test minutes migrations start a repo's limits from its boards' saved numbers, the larger of two, and drop the hub's own", async () => {
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const hub = MIGRATIONS.find((x) => x.id === 'drop-test-minutes');
  assert.equal(hub.scope, 'hub');
  write(settings, { testMinutes: 30, codexShare: 'off' });
  assert.deepEqual(await hub.run({ site: null }), ['settings.json: dropped testMinutes']);
  assert.deepEqual(read(settings), { codexShare: 'off' });

  const own = MIGRATIONS.find((x) => x.id === 'test-minutes-to-repo');
  assert.equal(own.scope, 'board');
  write(manifestFile, { sites: Object.fromEntries([['one', 'o/r'], ['two', 'o/r'], ['none', 'o/none']].map(([route, github]) => [route, { ...board(route), github }])) });
  const cfg = (route) => path.join(sites, route, 'board.json');
  write(cfg('one'), { title: 'One', test_minutes_land: 40, test_minutes_nightly: 60 });
  write(cfg('two'), { title: 'Two', test_minutes_land: 25 });
  write(cfg('none'), { title: 'None' });
  assert.deepEqual(await own.run({ site: path.join(sites, 'one') }), ["board.json: moved test_minutes_land to its repo's limit", "board.json: moved test_minutes_nightly to its repo's limit"]);
  assert.deepEqual(await own.run({ site: path.join(sites, 'two') }), ["board.json: moved test_minutes_land to its repo's limit"]);
  assert.deepEqual(await own.run({ site: path.join(sites, 'none') }), []);
  assert.deepEqual([read(cfg('one')), read(cfg('two'))], [{ title: 'One' }, { title: 'Two' }]);
  assert.deepEqual([limitOf('o/r', 'land').minutes, limitOf('o/r', 'nightly').minutes], [40, 60]);
  assert.equal(limitOf('o/none', 'land').minutes, 5, "the hub's 30 doesn't carry over");
});

// docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md
test('the drop-prompts hub migration removes prompts.json', async () => {
  const file = path.join(home, '.claude', 'kickflip', 'prompts.json');
  const m = MIGRATIONS.find((x) => x.id === 'drop-prompts');
  assert.equal(m.scope, 'hub');
  write(file, { prompts: {}, remembered: {} });
  assert.deepEqual(await m.run({}), ['prompts.json: removed']);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(await m.run({}), []);
});

test('kickflip migrations prints each migration with the ledgers that lack it, and nothing while there are none', async () => {
  write(manifestFile, { sites: { a: board('a') }, migrated: HUB_RETIRED });
  write(ledger('a'), { migrated: BOARD_RETIRED });
  const r = spawnSync(process.execPath, [path.join(root, 'bin', 'kickflip.mjs'), 'migrations'], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), MIGRATIONS.length ? MIGRATIONS.map((m) => `${m.id} (${m.scope}): not yet on ${m.scope === 'hub' ? 'the hub' : '/a'}`).join('\n') : '');
});
