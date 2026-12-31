import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import { boardWith, home, at, read, write, commit, git, launched, record, itemOf, onHome, remoteBoard, scratchRepo, boardWorktree as worktree } from './board-fixture.mjs';
import { typecheckedApps, typecheckedRun } from './typecheck-apps.mjs';

// docs/adr/2026-12-21-2240-a-rebase-run-typechecks-the-apps-it-touched.md

// The app's typecheck imports every module it has, so a module deleted on one side and imported on the other fails it.
const CHECK = "import fs from 'node:fs';\nfor (const f of fs.readdirSync('src')) await import(`./src/${f}`);\n";
const APP = { 'apps/web/package.json': JSON.stringify({ scripts: { typecheck: 'node check.mjs' } }), 'apps/web/check.mjs': CHECK, 'apps/web/src/app.mjs': '', 'apps/web/src/store.mjs': 'export const count = 1;\n' };
const addFiles = (dir, files, message) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', message);
};

const NEW_CALLER = { 'apps/web/src/caller.mjs': "export { count } from './store.mjs';\n" };
// An error of main's own, which fails the app's typecheck there whatever the PR does.
const MAINS_ERROR = { 'apps/web/src/broken.mjs': "import './nothing.mjs';\n" };

// A PR that deletes the app's store, main gaining gained while the PR is open, and the board's rebase run's clean rebase
// onto main.
/** @param {Record<string, string>} gained */
async function rebased(gained) {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }), { nodeTests: true });
  addFiles(origin, APP, 'the web app');
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  git(worktree(), 'rm', '--quiet', 'apps/web/src/store.mjs');
  git(worktree(), 'commit', '--quiet', '-m', 'refactor: drop the store\n\nRefs: A1');
  const first = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(first.code, 0, first.err);
  const before = git(origin, 'rev-parse', 'me/orch/a1');

  addFiles(origin, gained, 'main moves on');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items[0].rebase_run = { pr: 100, base: 'main', conflict: `${before.slice(0, 10)}@main`, at: new Date().toISOString() };
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase')).code, 0);
  git(worktree(), 'fetch', '--quiet', 'origin');
  git(worktree(), 'rebase', '--quiet', 'origin/main');
  return { b, origin, before, ghDir };
}

test("a rebase run whose clean merge leaves a type error isn't pushed until the app typechecks again", async () => {
  const { b, origin, before, ghDir } = await rebased(NEW_CALLER);
  const refused = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /nothing was pushed/);
  assert.match(refused.err, /typecheck in apps\/web exited 1/);
  assert.match(refused.err, /store\.mjs/);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), before);
  assert.equal(typeof itemOf().rebase_run, 'object');
  assert.equal(record().done, undefined);

  git(worktree(), 'rm', '--quiet', 'apps/web/src/caller.mjs');
  git(worktree(), 'commit', '--quiet', '-m', 'fix: drop the caller of the deleted store\n\nRefs: A1');
  const r = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /typecheck in apps\/web passed/);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), git(worktree(), 'rev-parse', 'HEAD'));
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 1);
});

// A test of the PR's own that imports the store the PR deletes.
const STORE_TEST = { 'uses-store.test.mjs': "import test from 'node:test';\nimport './apps/web/src/store.mjs';\ntest('uses the store', () => {});\n" };

// docs/adr/2026-12-21-2320-a-rebase-run-hands-back-with-its-tests-still-failing.md
test('a rebase run with a judgment call hands back while its own tests still fail, pushing nothing and telling the orchestrator why', async () => {
  const { b, origin, before } = await rebased({ 'other.txt': 'main moved\n' });
  for (const [file, text] of Object.entries(STORE_TEST)) commit(worktree(), file, text, 'test: the store\n\nRefs: A1');
  assert.equal((await b('builder', 'call', 'w/A1', 'Kept the deletion')).code, 0);
  const handed = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(handed.code, 0, handed.err);
  assert.match(handed.out, /^handed back: /m);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), before);
  assert.equal(typeof itemOf().rebase_run, 'object');
  assert.equal(typeof record().handed_back, 'string');
  const { out } = await b('builder', 'calls', 'w/A1');
  assert.match(out, /Kept the deletion/);
  assert.match(out, /nothing was pushed/);
  assert.match(out, /uses-store\.test\.mjs/);
});

// typecheckedRun on a branch that deletes the app's store, rebased onto a main that gained an error of its own, with a
// test run that passes. install readies the worktree once it is rebased. → the run's answer, what it said, and how often
// the tests ran
/** @param {any} t @param {{app?: Record<string, string>, install?: (dir: string) => void}} [of] */
async function typechecked(t, { app = APP, install = () => {} } = {}) {
  onHome(t);
  const dir = scratchRepo();
  addFiles(dir, app, 'the web app');
  const since = git(dir, 'rev-parse', 'HEAD');
  addFiles(dir, MAINS_ERROR, 'main moves on');
  git(dir, 'switch', '--quiet', '-c', 'pr', since);
  git(dir, 'rm', '--quiet', 'apps/web/src/store.mjs');
  git(dir, 'commit', '--quiet', '-m', 'refactor: drop the store');
  git(dir, 'rebase', '--quiet', 'main');
  install(dir);
  const said = [];
  let ran = 0;
  const run = typecheckedRun(async () => { ran++; return { ok: true, pass: 1 }; }, { since, on: 'main', say: (line) => said.push(line) });
  return { answer: await run(dir), said, ran };
}

test("a typecheck that fails on the base commit too doesn't stop the rebase run, which says so and runs its tests", async (t) => {
  const { answer, said, ran } = await typechecked(t);
  assert.deepEqual([answer.ok, ran], [true, 1]);
  assert.deepEqual(said, ["typecheck in apps/web fails on the base too, so it doesn't block the rebase; CI still shows it"]);
});

test("a typecheck the base commit can't run, for want of the app's dependencies, is the rebase's failure", async (t) => {
  const app = { ...APP, '.gitignore': 'node_modules/\n', 'apps/web/package.json': JSON.stringify({ scripts: { typecheck: 'node check.mjs' }, dependencies: { dep: '1' } }) };
  const { answer, ran } = await typechecked(t, { app, install: (dir) => fs.mkdirSync(path.join(dir, 'apps', 'web', 'node_modules', 'dep'), { recursive: true }) });
  assert.deepEqual([answer.ok, answer.error, ran], [false, 'typecheck in apps/web exited 1', 0]);
});

test("the apps a change touched are the nearest packages with a typecheck script above each file that differs, main's files among them", () => {
  const dir = path.join(home, 'apps');
  git(home, 'init', '--quiet', '-b', 'main', dir);
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  const pkg = (scripts) => JSON.stringify({ scripts });
  addFiles(dir, {
    'package.json': pkg({ test: 'true' }),
    'apps/web/package.json': pkg({ typecheck: 'tsc' }),
    'apps/web/ui/package.json': pkg({ build: 'true' }),
    'apps/api/package.json': pkg({ typecheck: 'tsc' }),
    'apps/idle/package.json': pkg({ typecheck: 'tsc' }),
    'apps/gone/package.json': pkg({ typecheck: 'tsc' }),
    'apps/gone/a.ts': '', 'docs/a.md': '',
  }, 'base');
  const since = git(dir, 'rev-parse', 'HEAD');
  addFiles(dir, { 'apps/api/a.ts': '' }, "main's change");
  fs.rmSync(path.join(dir, 'apps', 'gone'), { recursive: true });
  addFiles(dir, { 'apps/web/ui/deep/a.ts': '', 'docs/a.md': 'more' }, 'the change');
  assert.deepEqual(typecheckedApps(dir, since), ['apps/api', 'apps/web']);
  commit(dir, 'root.ts', '', 'at the root');
  assert.deepEqual(typecheckedApps(dir, since), ['apps/api', 'apps/web']);
  addFiles(dir, { 'package.json': pkg({ typecheck: 'tsc' }) }, 'a root typecheck');
  assert.deepEqual(typecheckedApps(dir, since), ['.', 'apps/api', 'apps/web']);
});
