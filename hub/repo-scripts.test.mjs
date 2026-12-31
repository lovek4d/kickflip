// [Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)
import { baseBoardOn, boardOn, commit, copyOfOrigin, git, home, manifestFile, originRepo, read, readManifest, reposDir, runRepo, saveJSON, siteOf, web, write } from './base-boards-fixture.mjs';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { boardRepo, mainRefOf } = await import('./board-repo.mjs');
const { closeBoard, deleteClosedBoard } = await import('./close-board.mjs');
const { requestBoard } = await import('./new-board.mjs');
const { repoScriptsDir } = await import('./repo-scripts.mjs');
const { repoService } = await import('./repos.mjs');
const { MIGRATIONS, runMigrations } = await import('../board/migrations.mjs');
const { buildScriptError, kickflipScripts, savedScriptLines, scriptFileOf, scriptsDirOf, writeScript } = await import('../board/build-script.mjs');
const { scriptsRequest } = await import('../board/script-homes.mjs');
const { readPermissions, setPermission, settingsFile } = await import('../board/permissions.mjs');

const sh = (text) => `#!/bin/sh\necho ${text}\n`;
const scriptsHome = (...parts) => path.join(reposDir(), '.scripts', ...parts);
const dirOf = (route) => siteOf(route).dir;
// GET api/scripts for the board at route, or a POST of body.
const scripts = (route, body = null) => {
  const source = boardRepo(route);
  return scriptsRequest(dirOf(route), { folder: source.repo, ref: mainRefOf(source), board: route, body });
};
// A git repo in the scratch home with one commit, holding files executable.
let made = 0;
function folderRepo(files = []) {
  const dir = path.join(home, `folder-${++made}`);
  fs.mkdirSync(dir);
  git(dir, 'init', '--quiet', '-b', 'main');
  for (const file of files) { write(path.join(dir, file), sh('repo')); fs.chmodSync(path.join(dir, file), 0o755); }
  commit(dir, 'first');
  return dir;
}
// A board at route on a folder of the owner's, by what its site record says of the repo.
const folderBoard = (route, folder, more = {}) => boardOn(route, {}, folder, { local: true, github: undefined, ...more });

beforeEach(() => { fs.rmSync(web('sites'), { recursive: true, force: true }); saveJSON(manifestFile, { version: 1, sites: {} }); });

test('two boards on one repo run one script, a board on the owner’s own folder of it too, and one with kickflip’s copy off runs the repo’s', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  await baseBoardOn('one', origin, copy);
  await baseBoardOn('two', origin, copy);
  folderBoard('own', folderRepo(), { github: origin.github.toUpperCase() });
  await baseBoardOn('apart', originRepo(), copy);
  const file = await writeScript(dirOf('one'), 'test', sh('shared'));
  assert.equal(file, scriptsHome('acme', origin.name, 'test'));
  assert.equal(buildScriptError(file), null);
  const runs = (route) => scriptFileOf(dirOf(route), 'test', '/w');
  assert.deepEqual(['one', 'two', 'own', 'apart'].map(runs), [file, file, file, '/w/.kickflip/test']);
  assert.equal(git(copy, 'status', '--porcelain'), '', "the shared copy's git tree is untouched");
  await scripts('two', { name: 'test', use_kickflip: false });
  assert.deepEqual([runs('one'), scriptFileOf(dirOf('two'), 'test', siteOf('two').base.path)], [file, path.join(siteOf('two').base.path, '.kickflip', 'test')], 'the switch is each board’s own');
});

test('a repo with no remote keeps its scripts by its folder, which its linked worktrees share; another host’s goes by its link, however it is written', () => {
  const folder = folderRepo();
  const linked = path.join(home, 'linked');
  git(folder, 'worktree', 'add', '--quiet', '-b', 'side', linked);
  fs.mkdirSync(path.join(folder, 'inner'));
  const at = (repo) => repoScriptsDir({ owner: { repo } });
  assert.match(at(folder), new RegExp(`/repos/\\.scripts/\\.folders/${path.basename(folder)}-[0-9a-f]{12}$`));
  assert.deepEqual([at(linked), at(path.join(folder, 'inner')), repoScriptsDir({ base: { copy: folder }, owner: { repo: '/elsewhere' } })], [at(folder), at(folder), at(folder)]);
  assert.notEqual(at(folderRepo()), at(folder));
  const remote = (link) => repoScriptsDir({ remote: link });
  assert.equal(remote('https://git.example.com/Team/App.git'), scriptsHome('git.example.com', 'team', 'app'));
  assert.equal(remote('git@git.example.com:team/app.git'), remote('https://git.example.com/Team/App.git'));
  assert.equal(repoScriptsDir({ remote: '/srv/git/app.git', owner: { repo: folder } }), at(folder), 'a remote that is a path names no host, so the folder does');
  assert.equal(repoScriptsDir({}), null);
});

test('a new board on a repo that has its scripts files no script task, and one on a repo without them does', async () => {
  const onboarding = async (name, origin) => {
    const { route, started } = await requestBoard({ name, github: origin.github, branch: 'main', purpose: 'Tests.' }, { repos: repoService({ run: runRepo }) });
    assert.deepEqual(await started, {});
    return { route, filed: read(path.join(dirOf(route), 'data', 'items.json')).items.map((it) => it.onboarding) };
  };
  const origin = originRepo();
  // The fixture's repo has a test script of its own and no build.
  const first = await onboarding('First', origin);
  assert.deepEqual(first.filed, ['build', 'docs']);
  await writeScript(dirOf(first.route), 'build-web', sh('web'));
  const second = await onboarding('Second', origin);
  assert.deepEqual(second.filed, ['docs']);
  assert.equal(read(path.join(dirOf(second.route), 'board.json')).build_target, 'web', 'the one target it finds is its Build target');
});

test('a save or a Delete from one board reaches every board on the repo, names the others, and is refused where it would leave one with no script', async () => {
  const folder = folderRepo(['.kickflip/build']);
  git(folder, 'branch', 'bare', git(folder, 'commit-tree', '-m', 'empty', git(folder, 'hash-object', '-t', 'tree', '-w', '/dev/null')));
  folderBoard('one', folder);
  folderBoard('two', folder);
  write(path.join(dirOf('two'), 'board.json'), { title: 'Second', items: 'data/items.json' });
  assert.deepEqual((await scripts('one')).shared, ['Second']);
  await scripts('one', { name: 'build', text: sh('v1') });
  assert.equal((await scripts('two')).scripts[0].text, sh('v1'));
  await scripts('two', { name: 'build', text: sh('v2') });
  assert.equal((await scripts('one')).scripts[0].text, sh('v2'));
  assert.deepEqual(savedScriptLines(dirOf('one'), 'build', 'f').slice(2), ['every board on the repo shares it: /two too', "main's build started; log data/try/main.log"]);

  await scripts('two', { name: 'build', use_kickflip: false });
  const manifest = readManifest();
  manifest.sites.two.branch = 'bare';
  saveJSON(manifestFile, manifest);
  await assert.rejects(scripts('one', { name: 'build', delete: true }), /^Error: Second shares kickflip's build and its main has no \.kickflip\/build, so it stays/);
  manifest.sites.two.branch = 'main';
  saveJSON(manifestFile, manifest);
  await scripts('one', { name: 'build', delete: true });
  assert.deepEqual([(await scripts('two')).scripts[0].text, (await scripts('two')).off], ['', []], 'its off goes with the copy');
});

test('two boards saving one script at once each save it whole', async () => {
  const folder = folderRepo();
  folderBoard('one', folder);
  folderBoard('two', folder);
  const texts = ['one', 'two'].map((route) => sh(`${route} `.repeat(5000)));
  const [file] = await Promise.all(['one', 'two'].map((route, i) => writeScript(dirOf(route), 'build-web', texts[i])));
  assert.ok(texts.includes(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['build-web', 'saved.json'], 'no lock or temp file is left');
});

test('a release script saved or deleted from one board keeps Run release script on for each board that had it on', async () => {
  const folder = folderRepo(['.kickflip/release']);
  for (const route of ['one', 'two', 'three']) {
    folderBoard(route, folder, { owner: { repo: path.join(home, `${route}-tree`) } });
    git(folder, 'worktree', 'add', '--quiet', '-B', route, path.join(home, `${route}-tree`), 'main');
  }
  const on = async (route) => (await readPermissions(siteOf(route).owner.repo, dirOf(route))).runRelease;
  const states = () => Promise.all(['one', 'two', 'three'].map(on));
  for (const route of ['one', 'two']) await setPermission(siteOf(route).owner.repo, dirOf(route), 'runRelease', true);
  await scripts('one', { name: 'release', text: sh('ship') });
  assert.deepEqual(read(settingsFile(siteOf('two').owner.repo)).permissions.allow, [`Bash(${path.join(scriptsDirOf(dirOf('one')), 'release')} *)`]);
  assert.deepEqual(await states(), [true, true, false]);
  await scripts('two', { name: 'release', delete: true });
  assert.deepEqual(read(settingsFile(siteOf('one').owner.repo)).permissions.allow, ['Bash(.kickflip/release *)']);
  assert.deepEqual(await states(), [true, true, false]);
});

const move = () => runMigrations('hub', { list: MIGRATIONS.filter((m) => m.id === 'scripts-to-repo'), log: (line) => logged.push(line), error: (...said) => assert.fail(said.join(' ')) });
let logged = [];
// The board at route's own copy of script name, as it was kept before, last changed minutes before noon on a past day.
function oldScript(route, name, text, minutes) {
  const file = path.join(dirOf(route), 'scripts', name);
  write(file, text);
  fs.chmodSync(file, 0o700);
  const at = new Date(Date.UTC(2026, 11, 1, 12) - minutes * 60_000);
  fs.utimesSync(file, at, at);
  return fs.statSync(file).mtimeMs;
}

test('the move with no script on any board changes nothing', async () => {
  logged = [];
  folderBoard('one', folderRepo());
  assert.deepEqual(await move(), ['scripts-to-repo']);
  assert.deepEqual([logged, fs.existsSync(scriptsDirOf(dirOf('one')))], [[], false]);
});

test('the move gives a repo the one version a board held, as it was, for each board on it, with Run release script still on', async () => {
  logged = [];
  const folder = folderRepo();
  const one = folderBoard('one', folder);
  folderBoard('two', folder);
  const at = oldScript('one', 'release', sh('ship'), 5);
  write(settingsFile(folder), { permissions: { allow: [`Bash(${path.join(one.dir, 'scripts', 'release')} *)`] } });
  write(path.join(one.dir, 'scripts', 'notes.txt'), 'mine');
  await move();
  const file = path.join(scriptsDirOf(dirOf('two')), 'release');
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.statSync(file).mtimeMs, buildScriptError(file)], [sh('ship'), at, null]);
  assert.deepEqual(fs.readdirSync(path.join(one.dir, 'scripts')), ['notes.txt'], 'what is no script stays');
  assert.deepEqual(read(settingsFile(folder)).permissions.allow, [`Bash(${file} *)`]);
  assert.deepEqual(logged, [`/one: its release script is its repo's now, ${file}`]);
  assert.deepEqual(await move(), [], 'once');
});

test('of two versions the move keeps the one changed last as the repo’s and the other beside it under its board’s name, a closed board’s too', async () => {
  logged = [];
  const folder = folderRepo();
  for (const route of ['one', 'two', 'same', 'shut']) folderBoard(route, folder);
  oldScript('one', 'build', sh('older'), 60);
  oldScript('two', 'build', sh('newest'), 1);
  oldScript('same', 'build', sh('newest'), 30);
  oldScript('shut', 'build', sh('oldest'), 90);
  const dir = scriptsDirOf(dirOf('one'));
  const manifest = readManifest();
  const olds = Object.values(manifest.sites).map((site) => path.join(site.dir, 'scripts'));
  manifest.closed = { shut: { site: manifest.sites.shut } };
  delete manifest.sites.shut;
  saveJSON(manifestFile, manifest);
  await move();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['build', 'kept-build-from-one', 'kept-build-from-shut']);
  assert.deepEqual(['build', 'kept-build-from-one', 'kept-build-from-shut'].map((name) => fs.readFileSync(path.join(dir, name), 'utf8')), [sh('newest'), sh('older'), sh('oldest')]);
  assert.deepEqual(kickflipScripts(dirOf('one')).map((s) => [s.name, s.text]), [['build', sh('newest')], ['test', '']], 'a kept copy is no script');
  assert.deepEqual(olds.filter((old) => fs.existsSync(old)), [], 'each emptied folder goes');
});

test('deleting a board keeps its repo’s scripts while another board is on the repo, and takes them with the last', async () => {
  const folder = folderRepo();
  folderBoard('one', folder);
  folderBoard('two', folder);
  const file = await writeScript(dirOf('one'), 'build', sh('shared'));
  const gone = async (route) => { await closeBoard(route, route, { live: () => new Map() }); await deleteClosedBoard(route); };
  await gone('one');
  assert.equal(scriptFileOf(dirOf('two'), 'build', '/w'), file);
  await gone('two');
  assert.deepEqual([fs.existsSync(path.dirname(file)), fs.existsSync(folder), fs.existsSync(web('sites', 'two'))], [false, true, false]);
});
