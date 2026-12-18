import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { board, commit, git, scratchRepo, worktree, land, write } from './board-fixture.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const CEILINGS = 'shared/source-ceilings.json';
const line = (n) => `${String(n).padStart(3, '0')}${'x'.repeat(96)}\n`;
const lines = (from, to) => Array.from({ length: to - from }, (_, i) => line(from + i)).join('');
const ceilingsIn = (dir) => JSON.parse(fs.readFileSync(path.join(dir, CEILINGS), 'utf8'));
const ceilingsText = (ceilings) => JSON.stringify(ceilings, null, 2) + '\n';

// A repo whose held file big.mjs is 70000 bytes under a 71000 ceiling, with the merge driver and its attribute.
function heldRepo() {
  const repo = scratchRepo();
  write(path.join(repo, 'scripts', 'merge-ceilings.mjs'), fs.readFileSync(path.join(ROOT, 'scripts', 'merge-ceilings.mjs'), 'utf8'));
  write(path.join(repo, '.gitattributes'), fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8'));
  write(path.join(repo, 'big.mjs'), lines(0, 700));
  commit(repo, CEILINGS, ceilingsText({ 'big.mjs': 71000 }), 'base');
  return repo;
}

// docs/adr/2026-12-10-1100-size-ceilings-merge-by-their-minimum.md
test("a land sets a held file's ceiling to its rebased size, so a trim that another land grew past still lands", async () => {
  const repo = heldRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  // The branch trims 1000 bytes off the top and lowers the ceiling to the 69000 it measured.
  commit(worktree(), 'big.mjs', lines(10, 700));
  commit(worktree(), CEILINGS, ceilingsText({ 'big.mjs': 69000 }));
  // Meanwhile main appends 500 bytes.
  commit(repo, 'big.mjs', lines(0, 705));
  const landed = await land();
  assert.equal(landed.code, 0, landed.err);
  assert.equal(fs.statSync(path.join(repo, 'big.mjs')).size, 69500);
  assert.deepEqual(ceilingsIn(repo), { 'big.mjs': 69500 });
  assert.equal(git(repo, 'status', '--porcelain'), '');
});

test("a land leaves a held file that grew past main's ceiling at main's ceiling, for the size check to refuse", async () => {
  const repo = heldRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'big.mjs', lines(0, 720));
  commit(repo, 'other.txt', 'main moved\n');
  const landed = await land();
  assert.equal(landed.code, 0, landed.err);
  assert.equal(fs.statSync(path.join(repo, 'big.mjs')).size, 72000);
  assert.deepEqual(ceilingsIn(repo), { 'big.mjs': 71000 });
});
