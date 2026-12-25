import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { freePorts, boardListening } from '../shared/test-helpers.mjs';
import { MIGRATIONS, RETIRED } from '../board/migrations.mjs';

// docs/adr/2026-12-09-1430-an-upgrade-test-installs-the-last-npm-release-and-reads-its-board.md
// A board the last npm release made reads the same once this checkout runs it: the release is installed from npm into a
// scratch folder, makes a board with a task, a thread and a rule under a scratch HOME, and its server runs; then this
// checkout's board server takes the same folder, runs the board migrations the release hadn't, and its commands print
// what the release's printed. It needs the network, so it runs only with KICKFLIP_UPGRADE_TEST=1, which the release
// check (.kickflip/release) and the nightly suite (hub/nightly-suite.mjs) set. The release check also sets
// KICKFLIP_UPGRADE_REQUIRED, which makes an install that fails a failure, not a skip. It sets no time limit of its own:
// a run's file limit and the release script's bound a hang (board/timer-free.test.mjs).
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let home;
let siteDir;
const env = () => {
  const { KICKFLIP_ACTOR, KICKFLIP_ROUTE, PREFIX, PORT, ...rest } = process.env;
  return { ...rest, HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_RENDER_CHECK: 'off' };
};
const boardCli = (root, ...args) => {
  const r = spawnSync(process.execPath, [path.join(root, 'board', 'bin', 'board.mjs'), '--site', 'demo', ...args], { env: env(), encoding: 'utf8' });
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
// Runs root's board server on the site folder until stop() is called, which ends it as the hub's restart does.
async function serve(root) {
  const [port] = await freePorts();
  const child = spawn(process.execPath, [path.join(root, 'board', 'server.mjs'), siteDir], { env: { ...env(), PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  await boardListening(child);
  return {
    log: () => log,
    stop: () => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); }),
  };
}
const ledger = () => JSON.parse(fs.readFileSync(path.join(siteDir, 'data', 'migrated.json'), 'utf8')).migrated;
const thread = (root) => boardCli(root, 'item', 'thread', 'hub/T-1');
// This checkout's settings gain keys the published release never printed, and a release must not be blocked by its own
// newer keys: the settings are read as the keys the release prints (`only`), and the checkout's other keys are left out.
// A setting this checkout dropped on purpose is listed in DROPPED_SETTINGS and left out too
// (docs/adr/2026-12-21-2230-the-upgrade-test-names-each-setting-dropped-on-purpose.md).
const DROPPED_SETTINGS = ['auto_build', 'auto_implement', 'auto_review','stage_splits', 'test_minutes_land', 'test_minutes_nightly'];
const readings = (root, only) => {
  const settings = JSON.parse(boardCli(root, 'settings'));
  const keys = only ?? Object.keys(settings).filter((k) => !DROPPED_SETTINGS.includes(k));
  return { thread: thread(root), rules: boardCli(root, 'rules', 'list'), settings: Object.fromEntries(keys.map((k) => [k, settings[k]])) };
};

// Needs no network, so it fails as a dropped setting lands, not at the nightly suite after it.
test('each setting a migration drops with dropBoardKey or dropBoardDefault is listed in DROPPED_SETTINGS', () => {
  const source = fs.readFileSync(path.join(ROOT, 'board', 'migrations.mjs'), 'utf8');
  const dropped = [...source.matchAll(/\bdropBoard(?:Key\(site, |Default\()'(\w+)'/g)].map((m) => m[1]);
  assert.ok(dropped.includes('auto_build'), 'the pattern still finds the migrations\' drops');
  assert.deepEqual(dropped.filter((k) => !DROPPED_SETTINGS.includes(k)), []);
});

test("a board the last npm release made reads the same under this checkout's server, which runs the migrations the release lacked", { skip: process.env.KICKFLIP_UPGRADE_TEST === '1' ? false : 'set KICKFLIP_UPGRADE_TEST=1 to run it: it installs the last npm release' }, async (t) => {
  const scratch = fs.realpathSync(tempDir('kickflip-upgrade-'));
  const installed = path.join(scratch, 'release');
  fs.mkdirSync(installed);
  const npm = spawnSync('npm', ['install', '--prefix', installed, '@lovek4d/kickflip@latest', '--no-audit', '--no-fund', '--ignore-scripts'], { encoding: 'utf8' });
  if (npm.status !== 0 && !process.env.KICKFLIP_UPGRADE_REQUIRED) return t.skip(`npm could not install @lovek4d/kickflip@latest: ${(npm.stderr || npm.error?.message || '').trim().split('\n').at(-1)}`);
  assert.equal(npm.status, 0, `npm could not install @lovek4d/kickflip@latest: ${npm.stderr}`);
  const release = path.join(installed, 'node_modules', '@lovek4d', 'kickflip');
  home = path.join(scratch, 'home');
  siteDir = path.join(home, '.claude', 'kickflip', 'sites', 'demo');
  fs.mkdirSync(path.join(siteDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(siteDir, 'board.json'), JSON.stringify({ title: 'Demo', items: 'data/items.json', slug: 'hub' }));
  // The release files a task of its own only against a task it came from, so the board starts with one finished task.
  fs.writeFileSync(path.join(siteDir, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'T-0', title: 'chore(demo): seed', state: 'done' }] }));

  const before = await serve(release);
  boardCli(release, 'item', 'add', 'hub/T-1', '--title', 'feat(demo): first task', '--notes', 'Notes.', '--phase', 'discussing', '--text', 'Hello there', '--parent', 'hub/T-0');
  boardCli(release, 'thread', 'hub/T-1', '--text', 'A line');
  boardCli(release, 'rules', 'add', '--text', 'Keep it small.');
  const released = readings(release);
  const itemsBefore = JSON.parse(fs.readFileSync(path.join(siteDir, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'T-1');
  const ranBefore = ledger();
  await before.stop();
  assert.match(released.thread, /A line/);
  assert.match(released.rules, /Keep it small\./);

  const after = await serve(ROOT);
  try {
    const upgraded = ledger();
    assert.deepEqual(upgraded.filter((id) => ranBefore.includes(id)), ranBefore, 'the release\'s migrations stay recorded');
    assert.deepEqual(RETIRED.board.filter((id) => !ranBefore.includes(id)), [], 'the release ran every retired migration, so this checkout takes its board');
    const boardIds = MIGRATIONS.filter((m) => m.scope === 'board').map((m) => m.id);
    assert.deepEqual(boardIds.filter((id) => !upgraded.includes(id)), [], `this checkout's board migrations all ran; its log: ${after.log()}`);
    assert.doesNotMatch(after.log(), /migration failed/);
    assert.deepEqual(readings(ROOT, Object.keys(released.settings)), released);
    const itemsAfter = JSON.parse(fs.readFileSync(path.join(siteDir, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'T-1');
    assert.equal(itemsAfter.title, itemsBefore.title);
    assert.equal(itemsAfter.created, itemsBefore.created);
  } finally {
    await after.stop();
  }
});
