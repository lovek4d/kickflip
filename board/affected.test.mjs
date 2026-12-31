import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { affectedTests, browserTests, checkTests, literalPaths, ownTests, testDependencies } from './affected.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const put = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };

// A scratch repo on main: lib/a.mjs imports lib/b.mjs; a.test.mjs imports lib/a.mjs; spawn.test.mjs names hub/hub.mjs by
// path, which imports lib/c.mjs; page.test.mjs reads public/page.html, which loads public/ui.js; fixture.test.mjs uses
// a helper whose spawned scripts the map names; core.test.mjs is the always-run core; lone.test.mjs needs nothing.
// It is made once and copied into each test; map's keys go into the copy's test map, uncommitted.
const MAP = { core: ['core.test.mjs'], full: ['shared-fixture.mjs'], paths: { 'helper.mjs': ['tools/'] } };
let baseRepo;
function repo(t, map = null) {
  const dir = tempDir('affected-');
  fs.cpSync(baseRepo ??= makeBaseRepo(), dir, { recursive: true });
  if (map) put(dir, 'board/test-map.json', JSON.stringify({ ...MAP, ...map }));
  return dir;
}
function makeBaseRepo() {
  const dir = tempDir('affected-base-');
  git(dir, 'init', '--quiet', '-b', 'main');
  // docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md
  git(dir, 'config', 'maintenance.auto', 'false');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  put(dir, 'package.json', '{}\n');
  put(dir, 'lib/a.mjs', "import { b } from './b.mjs';\nexport const a = b;\n");
  put(dir, 'lib/b.mjs', 'export const b = 1;\n');
  put(dir, 'lib/c.mjs', 'export const c = 1;\n');
  put(dir, 'lib/unused.mjs', 'export const u = 1;\n');
  put(dir, 'hub/hub.mjs', "import '../lib/c.mjs';\n");
  put(dir, 'public/page.html', '<script src="ui.js"></script>\n');
  put(dir, 'public/ui.js', 'window.ui = 1;\n');
  put(dir, 'tools/run.mjs', 'process.exit(0);\n');
  put(dir, 'helper.mjs', "export const run = (name) => path.join(here, 'tools', name);\n");
  put(dir, 'a.test.mjs', "import { a } from './lib/a.mjs';\n");
  put(dir, 'spawn.test.mjs', "const hub = path.join(root, 'hub', 'hub.mjs');\n");
  put(dir, 'page.test.mjs', "const page = new URL('./public/page.html', import.meta.url);\n");
  put(dir, 'fixture.test.mjs', "import { run } from './helper.mjs';\nrun('run.mjs');\n");
  put(dir, 'core.test.mjs', '');
  put(dir, 'lone.test.mjs', '');
  put(dir, 'notes.md', '# notes\n');
  put(dir, 'board/test-map.json', JSON.stringify(MAP));
  put(dir, 'shared-fixture.mjs', '');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'base');
  git(dir, 'switch', '--quiet', '-c', 'work');
  return dir;
}
const commit = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', 'change'); };

test('a change runs the tests that reach the changed file through imports, with the core, and no others', (t) => {
  const dir = repo(t);
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['a.test.mjs', 'core.test.mjs'], full: null, touched: ['a.test.mjs'], skipped: [] });
});

test('the full suite names as touched only the tests the change reaches, so an untouched failure can be told from one the change made', (t) => {
  const dir = repo(t);
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  put(dir, 'package.json', '{"x":1}\n');
  commit(dir);
  const { files, full, touched } = affectedTests(dir, 'main');
  assert.equal(files.length, 6);
  assert.match(full, /changed$/);
  assert.deepEqual(touched, ['a.test.mjs']);
});

test('a test reaches the files it names by path, joined from its literal segments, and what those import in turn', (t) => {
  const dir = repo(t);
  put(dir, 'lib/c.mjs', 'export const c = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main').files, ['core.test.mjs', 'spawn.test.mjs']);
});

test('a file list over 1 MiB is read whole', (t) => {
  const dir = repo(t);
  // Index entries alone, with no files written: git lists them all the same.
  const blob = git(dir, 'hash-object', '-w', '--stdin');
  const long = 'x'.repeat(200);
  const index = Array.from({ length: 6000 }, (_, i) => `100644 ${blob}\t${long}/${i}\n`).join('');
  execFileSync('git', ['-C', dir, 'update-index', '--index-info'], { input: index });
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  assert.deepEqual(affectedTests(dir, 'main').files, ['a.test.mjs', 'core.test.mjs']);
});

test('a page a test opens reaches the scripts the page loads', (t) => {
  const dir = repo(t);
  put(dir, 'public/ui.js', 'window.ui = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main').files, ['core.test.mjs', 'page.test.mjs']);
});

test('the test map adds the paths a module builds at runtime, a folder meaning every file in it', (t) => {
  const dir = repo(t);
  put(dir, 'tools/run.mjs', 'process.exit(1);\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main').files, ['core.test.mjs', 'fixture.test.mjs']);
});

test('a changed test runs itself, and uncommitted and untracked changes count', (t) => {
  const dir = repo(t);
  put(dir, 'lone.test.mjs', '// changed\n');
  put(dir, 'lib/new.mjs', 'export const n = 1;\n');
  put(dir, 'a.test.mjs', "import { a } from './lib/a.mjs';\nimport { n } from './lib/new.mjs';\n");
  assert.deepEqual(affectedTests(dir, 'main').files, ['a.test.mjs', 'core.test.mjs', 'lone.test.mjs']);
});

test('a markdown file no test names runs only the core', (t) => {
  const dir = repo(t);
  put(dir, 'notes.md', '# notes, edited\n');
  put(dir, 'docs/adr/2026-11-13-0500-x.md', '# x\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['core.test.mjs'], full: null, touched: [], skipped: [] });
});

test('a renamed or deleted markdown file no test names runs only the core, and one a test names runs that test', (t) => {
  const dir = repo(t);
  put(dir, 'docs.test.mjs', "const doc = new URL('./docs/guide.md', import.meta.url);\n");
  put(dir, 'docs/guide.md', '# guide\n');
  commit(dir);
  git(dir, 'branch', '--quiet', '-f', 'main');
  git(dir, 'mv', 'notes.md', 'docs/notes.md');
  git(dir, 'rm', '--quiet', 'docs/guide.md');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['core.test.mjs', 'docs.test.mjs'], full: null, touched: ['docs.test.mjs'], skipped: [] });
});

test('the full suite runs for package files, CI, the selector, the shared fixture, a deleted or renamed file, or a file no test reaches', async (t) => {
  const all = ['a.test.mjs', 'core.test.mjs', 'fixture.test.mjs', 'lone.test.mjs', 'page.test.mjs', 'spawn.test.mjs'];
  const cases = [
    ['package.json', (dir) => put(dir, 'package.json', '{"x":1}\n')],
    ['package-lock.json', (dir) => put(dir, 'package-lock.json', '{}\n')],
    ['.github/workflows/test.yml', (dir) => put(dir, '.github/workflows/test.yml', 'on: push\n')],
    ['board/affected.mjs', (dir) => put(dir, 'board/affected.mjs', '')],
    ['board/test-map.json', (dir) => put(dir, 'board/test-map.json', '{}')],
    ['shared-fixture.mjs', (dir) => put(dir, 'shared-fixture.mjs', '// edited\n')],
    ['lib/c.mjs', (dir) => git(dir, 'rm', '--quiet', 'lib/c.mjs'), 'was deleted'],
    ['lib/b.mjs', (dir) => git(dir, 'mv', 'lib/b.mjs', 'lib/bee.mjs'), 'was renamed'],
    ['lib/unused.mjs', (dir) => put(dir, 'lib/unused.mjs', 'export const u = 2;\n'), 'reaches no test'],
  ];
  for (const [file, change, why = 'changed'] of cases) {
    await t.test(file, (t) => {
      const dir = repo(t);
      change(dir);
      commit(dir);
      const { files, full } = affectedTests(dir, 'main');
      assert.deepEqual({ files, full }, { files: all, full: `${file} ${why}` });
    });
  }
});

test('a repo with no test map runs the tests the change reaches, with no core', (t) => {
  const dir = repo(t);
  git(dir, 'rm', '--quiet', 'board/test-map.json');
  git(dir, 'commit', '--quiet', '-m', 'no map');
  git(dir, 'branch', '--quiet', '-f', 'main');
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['a.test.mjs'], full: null, touched: ['a.test.mjs'], skipped: [] });
});

// [A land skips a nested package's tests when its dependencies aren't installed](../docs/adr/2026-12-10-0915-a-land-skips-a-nested-packages-tests-when-its-dependencies-arent-installed.md)
// A nested package, a folder below the root with its own package.json: its src/x.test.mjs imports its src/x.mjs, and
// installed puts a node_modules beside its package.json.
/** @type {(dir: string, pkg: string, opts?: { installed?: boolean, deps?: Record<string, string> }) => void} */
const nested = (dir, pkg, { installed = false, deps = { vitest: '1' } } = {}) => {
  put(dir, `${pkg}/package.json`, JSON.stringify({ devDependencies: deps }));
  put(dir, `${pkg}/src/x.mjs`, 'export const x = 1;\n');
  put(dir, `${pkg}/src/x.test.mjs`, "import { x } from './x.mjs';\n");
  if (installed) put(dir, `${pkg}/node_modules/vitest/index.js`, '');
};

test("every test file leaves out a nested package's tests when its dependencies aren't installed, and names the package", (t) => {
  const dir = repo(t);
  nested(dir, 'app');
  nested(dir, 'tool', { installed: true });
  commit(dir);
  git(dir, 'branch', '--quiet', '-f', 'main');
  put(dir, 'lib/unused.mjs', 'export const u = 2;\n');
  commit(dir);
  const { files, full, skipped } = affectedTests(dir, 'main');
  assert.equal(full, 'lib/unused.mjs reaches no test');
  assert.ok(files.includes('tool/src/x.test.mjs'));
  assert.ok(!files.includes('app/src/x.test.mjs'));
  assert.deepEqual(skipped, ['app']);
});

test('a change inside a nested package with no installed dependencies runs none of its tests and names the package', (t) => {
  const dir = repo(t);
  nested(dir, 'app');
  commit(dir);
  git(dir, 'branch', '--quiet', '-f', 'main');
  put(dir, 'app/src/x.mjs', 'export const x = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['core.test.mjs'], full: null, touched: [], skipped: ['app'] });
});

test("a nested package runs its tests when its dependencies are installed in the root's node_modules, where Node finds them", (t) => {
  const dir = repo(t);
  nested(dir, 'packages/app');
  put(dir, 'node_modules/vitest/index.js', '');
  commit(dir);
  git(dir, 'branch', '--quiet', '-f', 'main');
  put(dir, 'packages/app/src/x.mjs', 'export const x = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['core.test.mjs', 'packages/app/src/x.test.mjs'], full: null, touched: ['packages/app/src/x.test.mjs'], skipped: [] });
});

test('a nested package that declares no dependencies runs its tests with nothing installed', (t) => {
  const dir = repo(t);
  nested(dir, 'plain', { deps: {} });
  commit(dir);
  git(dir, 'branch', '--quiet', '-f', 'main');
  put(dir, 'plain/src/x.mjs', 'export const x = 2;\n');
  commit(dir);
  assert.deepEqual(affectedTests(dir, 'main'), { files: ['core.test.mjs', 'plain/src/x.test.mjs'], full: null, touched: ['plain/src/x.test.mjs'], skipped: [] });
});

// [A land leaves the browser tests it didn't edit to the nightly](../docs/adr/2026-12-25-2330-a-land-leaves-the-browser-tests-it-didnt-edit-to-the-nightly.md)
test("a repo's browser tests are the test files that import the name its map gives, and none where the map gives none", (t) => {
  const dir = repo(t, { browser: 'chromeInstalled' });
  put(dir, 'drawn.test.mjs', "import { other, chromeInstalled } from './helper.mjs';\n");
  put(dir, 'long.test.mjs', "import {\n  chromeInstalled as chrome,\n  other,\n} from './helper.mjs';\n");
  put(dir, 'words.test.mjs', "import { other } from './helper.mjs';\nconst words = 'chromeInstalled';\n");
  const all = ['a.test.mjs', 'drawn.test.mjs', 'long.test.mjs', 'words.test.mjs'];
  assert.deepEqual(browserTests(dir, all), ['drawn.test.mjs', 'long.test.mjs']);
  put(dir, 'board/test-map.json', '{}');
  assert.deepEqual(browserTests(dir, all), []);
});

const BOARD = fileURLToPath(new URL('./bin/board.mjs', import.meta.url));
// HOME is a scratch one, so the run reads no busy state the hub's tick kept (shared/machine-gate.mjs) and never prints
// "waiting: the host is busy": its output doesn't depend on the host's load.
const testCommand = (dir, ...flags) => execFileSync(process.execPath, [BOARD, 'test', '--dir', dir, '--base', 'main', ...flags], { encoding: 'utf8', env: { ...process.env, HOME: tempDir('affected-home-') } });

// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md
test('a builder\'s own tests are the test files its change adds or edits, committed or not, and none it deleted', (t) => {
  const dir = repo(t);
  put(dir, 'a.test.mjs', "import { a } from './lib/a.mjs';\n// edited\n");
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  git(dir, 'rm', '--quiet', 'spawn.test.mjs');
  commit(dir);
  put(dir, 'lone.test.mjs', '// edited, uncommitted\n');
  put(dir, 'new.test.mjs', '');
  assert.deepEqual(ownTests(dir, 'main'), ['a.test.mjs', 'lone.test.mjs', 'new.test.mjs']);
});

test('board.mjs test runs only the test files the worktree\'s change adds or edits and says so', (t) => {
  const dir = repo(t);
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  put(dir, 'lone.test.mjs', "import test from 'node:test';\ntest('lone holds', () => {});\n");
  assert.equal(testCommand(dir), 'testing the 1 test file the change adds or edits; the land runs the tests it affects\ntests passed: 1\n');
});

// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
test("board.mjs test --file runs the test files named, from the worktree or absolute, in place of the change's own", (t) => {
  const dir = repo(t);
  put(dir, 'new.test.mjs', "import test from 'node:test';\ntest('breaks', () => { throw new Error('no'); });\n");
  put(dir, 'x.test.mjs', "import test from 'node:test';\ntest('x', () => {});\n");
  put(dir, 'y.test.mjs', "import test from 'node:test';\ntest('y', () => {});\n");
  assert.equal(testCommand(dir, '--file', 'x.test.mjs', '--file', path.join(dir, 'y.test.mjs')), 'testing the 2 test files named; the land runs the tests it affects\ntests passed: 2\n');
});

test('board.mjs test with no test file changed runs nothing and passes', (t) => {
  const dir = repo(t);
  put(dir, 'lib/b.mjs', 'export const b = 2;\n');
  assert.equal(testCommand(dir), 'the change adds or edits no test file; the land runs the tests it affects\n');
});

// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
test('board.mjs test in a repo with a test script runs nothing, saying when the script runs', (t) => {
  const dir = repo(t);
  put(dir, 'lone.test.mjs', "import test from 'node:test';\ntest('lone breaks', () => { throw new Error('no'); });\n");
  put(dir, '.kickflip/test', '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(dir, '.kickflip', 'test'), 0o755);
  assert.match(testCommand(dir), /^nothing ran: this repo's own test script runs as the task lands and in the nightly suite, not before\. Test what you changed with the repo's own tools.*\n$/);
});

test('board.mjs test fails naming each failing test', (t) => {
  const dir = repo(t);
  put(dir, 'a.test.mjs', "import test from 'node:test';\nimport { a } from './lib/a.mjs';\ntest('a holds', () => { throw new Error('no'); });\n");
  assert.throws(() => testCommand(dir), (e) => {
    assert.equal(e.status, 1);
    assert.equal(e.stdout, 'testing the 1 test file the change adds or edits; the land runs the tests it affects\n');
    assert.match(e.stderr, /^tests failed in .* \(1 failing\); fix them and run test again\na holds\n/);
    return true;
  });
});

test('the literal paths of a module are its quoted strings, single or joined in a run, that name a repo file', () => {
  const files = new Set(['board/domain.mjs', 'board/public/ui.js', 'hub/hub.mjs', 'SKILL.md']);
  const source = "import { x } from './domain.mjs';\npath.join(root, 'hub', 'hub.mjs');\nnew URL('./public/ui.js', import.meta.url);\nread('SKILL.md'); read('nope.mjs');";
  assert.deepEqual([...literalPaths('board/x.test.mjs', source, files)].sort(), ['SKILL.md', 'board/domain.mjs', 'board/public/ui.js', 'hub/hub.mjs']);
});

// The guard: a test that names a repo file in a quote, by any path, has that file in its computed set, so a file reached
// only through a path built at runtime needs a line in board/test-map.json. A bare name counts when only one repo file
// has it. OTHER lists the names a test quotes that aren't that repo file: a scratch file of the same name, a URL a
// server is checked to refuse, a path outside the repo, or words in a title or a fixture.
const OTHER = new Set([
  'board/headless.test.mjs SKILL.md', 'board/phases.test.mjs colors.css', 'board/suite-run.test.mjs package.json',
  'board/ui.test.mjs sw.js', 'board/ui.test.mjs boards.mjs',
  'shared/service.test.mjs hub.mjs', 'hub/files.test.mjs index.html', 'hooks-plugin/hooks/waits-filter-gate.test.mjs wait-events.mjs',
]);
// The two whole-repo tests below read the same checkout, so the graph is built once for the file.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let repoGraph;
const repoDependencies = () => (repoGraph ??= testDependencies(repoRoot));

test("the shared test helpers reach no board server or page, so a page change reruns only the tests that start a server", () => {
  const reached = [...repoDependencies().get('shared/test-helpers.test.mjs')];
  assert.deepEqual(reached.filter((f) => f === 'board/server.mjs' || f.startsWith('board/public/')), []);
});

// A test that starts a Chrome skips by chromeInstalled, so a land can leave it to the nightly, and is known by that import.
test('every test file that starts a Chrome is one of the browser tests', () => {
  const tests = [...repoDependencies().keys()];
  const starts = tests.filter((f) => /^import .*\b(?:startChrome|sharedChrome|phoneChrome|openTab)\b.* from /m.test(fs.readFileSync(path.join(repoRoot, f), 'utf8')));
  assert.ok(starts.length);
  const known = browserTests(repoRoot, tests);
  assert.deepEqual(starts.filter((f) => !known.includes(f)), []);
});

// [A test that lists the repo's files is one of the checks](../docs/adr/2026-12-31-1124-a-test-that-lists-the-repos-files-is-one-of-the-checks.md)
// Such a test reads files no import or quoted path leads the selector to. These patterns tell git ls-files on the repo,
// and a readdirSync of its root or of a folder joined from it.
const LISTS_REPO = [
  /(?:'-C', |\bgit\()(?:ROOT|root|repoRoot), 'ls-files'/,
  /'ls-files'.*\bcwd: (?:ROOT|root|repoRoot)\b/,
  /\breaddirSync\((?:path\.join\()?(?:ROOT|root|repoRoot)\b/,
];
// Tests that only write such a line into a scratch repo.
const WRITES_A_SCAN = new Set(['board/hand-back-tests.test.mjs']);
const unlisted = (sources, checks) => Object.entries(sources)
  .filter(([file, source]) => !checks.includes(file) && !WRITES_A_SCAN.has(file) && LISTS_REPO.some((lists) => lists.test(source)))
  .map(([file]) => file);

test('every test that lists the repo\'s files is one of the checks', () => {
  const sources = Object.fromEntries([...repoDependencies().keys()].map((f) => [f, fs.readFileSync(path.join(repoRoot, f), 'utf8')]));
  assert.deepEqual(unlisted(sources, checkTests(repoRoot)), []);
});

test("a scan of the repo that the checks don't list is refused, and a listing of a scratch folder isn't", () => {
  const scans = {
    'a.test.mjs': "execFileSync('git', ['ls-files', '-z'], { cwd: ROOT });",
    'b.test.mjs': "execFileSync('git', ['-C', root, 'ls-files']);",
    'c.test.mjs': "git(repoRoot, 'ls-files', '--others');",
    'd.test.mjs': 'fs.readdirSync(root, { recursive: true });',
    'e.test.mjs': 'fs.readdirSync(path.join(ROOT, folder));',
  };
  assert.deepEqual(unlisted(scans, []), Object.keys(scans));
  assert.deepEqual(unlisted(scans, Object.keys(scans)), []);
  assert.deepEqual(unlisted({ 'f.test.mjs': "git(dir, 'ls-files'); fs.readdirSync(path.join(dir, 'data'));" }, []), []);
});

test('every repo file a test names in a quote is in its computed set', () => {
  const root = repoRoot;
  const deps = repoDependencies();
  // Tracked files alone: a file a person keeps here for themselves, as .claude/settings.local.json, is none of the repo's.
  const tracked = git(root, 'ls-files', '--cached').split('\n').filter(Boolean);
  const byName = new Map();
  for (const file of tracked) byName.set(path.basename(file), [...(byName.get(path.basename(file)) ?? []), file]);
  const missing = [];
  for (const [testFile, set] of deps) {
    const source = fs.readFileSync(path.join(root, testFile), 'utf8');
    for (const [, name] of source.matchAll(/['"`/]([\w.-]+\.(?:mjs|js|css|html|md|json|png))['"`]/g)) {
      const owners = byName.get(name);
      if (!owners || owners.length > 1 || OTHER.has(`${testFile} ${name}`) || owners[0].endsWith('.test.mjs')) continue;
      if (!set.has(owners[0])) missing.push(`${testFile} names ${name} (${owners[0]})`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});
