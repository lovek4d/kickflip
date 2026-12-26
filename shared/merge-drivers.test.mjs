import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CEILINGS_DRIVER, registerMergeDrivers } from './merge-drivers.mjs';
import { tempDir } from './temp-dir.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const FILE = path.join('shared', 'source-ceilings.json');

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (repo, ceilings) => fs.writeFileSync(path.join(repo, FILE), JSON.stringify(ceilings, null, 2) + '\n');
const read = (repo) => JSON.parse(fs.readFileSync(path.join(repo, FILE), 'utf8'));
const commit = (repo, message) => { git(repo, 'add', '-A'); git(repo, 'commit', '--quiet', '-m', message); };

// A repo on main holding base as its ceilings, with the driver's script and .gitattributes as kickflip has them.
function repoWith(base) {
  const repo = tempDir('ceilings-');
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.mkdirSync(path.join(repo, 'shared'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'merge-ceilings.mjs'), path.join(repo, 'scripts', 'merge-ceilings.mjs'));
  fs.copyFileSync(path.join(ROOT, '.gitattributes'), path.join(repo, '.gitattributes'));
  write(repo, base);
  commit(repo, 'base');
  return repo;
}

// main and a branch each change base's ceilings; the branch then rebases onto main. → the rebase's result
async function rebase({ base, main, branch }) {
  const repo = repoWith(base);
  await registerMergeDrivers(repo);
  git(repo, 'switch', '--quiet', '-c', 'branch');
  write(repo, branch);
  commit(repo, 'branch');
  git(repo, 'switch', '--quiet', 'main');
  write(repo, main);
  commit(repo, 'main');
  git(repo, 'switch', '--quiet', 'branch');
  const rebased = spawnSync('git', ['-C', repo, 'rebase', '--quiet', 'main'], { encoding: 'utf8' });
  return { repo, rebased };
}

const BASE = { 'a.mjs': 60000, 'b.mjs': 70000, 'c.mjs': 80000 };

test('two branches lowering different ceilings rebase with no conflict, each lowered', async () => {
  const { repo, rebased } = await rebase({ base: BASE, main: { ...BASE, 'a.mjs': 55000 }, branch: { ...BASE, 'b.mjs': 65000 } });
  assert.equal(rebased.status, 0, rebased.stderr);
  assert.deepEqual(read(repo), { 'a.mjs': 55000, 'b.mjs': 65000, 'c.mjs': 80000 });
  assert.equal(git(repo, 'status', '--porcelain'), '');
});

test('both sides lowering one ceiling keep the lower', async () => {
  const { repo, rebased } = await rebase({ base: BASE, main: { ...BASE, 'b.mjs': 65000 }, branch: { ...BASE, 'b.mjs': 68000, 'a.mjs': 59000 } });
  assert.equal(rebased.status, 0, rebased.stderr);
  assert.deepEqual(read(repo), { 'a.mjs': 59000, 'b.mjs': 65000, 'c.mjs': 80000 });
});

test('a ceiling one side deleted stays deleted though the other lowered it', async () => {
  const { 'b.mjs': _, ...dropped } = BASE;
  const { repo, rebased } = await rebase({ base: BASE, main: { ...dropped, 'c.mjs': 79000 }, branch: { ...BASE, 'b.mjs': 60000 } });
  assert.equal(rebased.status, 0, rebased.stderr);
  assert.deepEqual(read(repo), { 'a.mjs': 60000, 'c.mjs': 79000 });
  assert.deepEqual(Object.keys(read(repo)), ['a.mjs', 'c.mjs']);
});

test('a ceiling only one side added keeps its value, written sorted one per line', async () => {
  const { repo, rebased } = await rebase({ base: BASE, main: { 'z.mjs': 50000, ...BASE, 'a.mjs': 58000 }, branch: { ...BASE, 'c.mjs': 70000 } });
  assert.equal(rebased.status, 0, rebased.stderr);
  assert.equal(fs.readFileSync(path.join(repo, FILE), 'utf8'), '{\n  "a.mjs": 58000,\n  "b.mjs": 70000,\n  "c.mjs": 70000,\n  "z.mjs": 50000\n}\n');
});

test('registering writes the driver once into the repo config its worktrees share', async () => {
  const repo = repoWith(BASE);
  const tree = path.join(tempDir('ceilings-tree-'), 'tree');
  git(repo, 'worktree', 'add', '--quiet', '--detach', tree);
  assert.equal(await registerMergeDrivers(tree), true);
  assert.equal(await registerMergeDrivers(tree), false);
  assert.equal(git(repo, 'config', '--get', 'merge.ceilings.driver'), CEILINGS_DRIVER);
});

test('a checkout without the driver script registers nothing', async () => {
  const repo = tempDir('no-ceilings-');
  git(repo, 'init', '--quiet');
  assert.equal(await registerMergeDrivers(repo), false);
  assert.equal(spawnSync('git', ['-C', repo, 'config', '--get', 'merge.ceilings.driver']).status, 1);
});

test('kickflip routes its ceilings file through the driver', () => {
  assert.equal(git(ROOT, 'check-attr', 'merge', '--', FILE), `${FILE}: merge: ceilings`);
});
