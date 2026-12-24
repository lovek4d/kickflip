// [Each change to a saved copy's shape adds an entry of its own](../docs/adr/2026-12-24-1146-each-change-to-a-saved-copys-shape-adds-an-entry-of-its-own.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { shapeOf, shellHtml } from './shell.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const add = (repo, name) => { fs.writeFileSync(path.join(repo, name), `${name}\n`); git(repo, 'add', '-A'); git(repo, 'commit', '--quiet', '-m', name); };

test('two branches that each add an entry merge with no conflict, into a key neither had; a branch that adds none leaves it', () => {
  const repo = tempDir('shapes-');
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  add(repo, '2026-01-01-0000-base.md');
  const base = shapeOf(repo);
  const keys = ['one', 'two'].map((name) => {
    git(repo, 'switch', '--quiet', '-c', name, 'main');
    add(repo, `2026-01-02-0000-${name}.md`);
    return shapeOf(repo);
  });
  git(repo, 'switch', '--quiet', '-c', 'none', 'main');
  add(repo, 'unrelated.txt');
  assert.equal(shapeOf(repo), base, 'a file that is no entry changes nothing');
  git(repo, 'switch', '--quiet', 'main');
  for (const branch of ['one', 'two', 'none']) git(repo, 'merge', '--quiet', '--no-edit', branch);
  assert.equal(new Set([base, ...keys, shapeOf(repo)]).size, 4);
});

test("the key follows the entries' names, not their words", () => {
  const dir = tempDir('shapes-');
  const entry = path.join(dir, '2026-01-01-0000-base.md');
  fs.writeFileSync(entry, 'a field moved\n');
  const before = shapeOf(dir);
  fs.writeFileSync(entry, 'a field moved: its name\n');
  assert.equal(shapeOf(dir), before);
});

test("the served page carries the list's key, which drops the copies saved under the hand-raised numbers", () => {
  const shape = /<html [^>]*data-shape="([^"]*)"/.exec(shellHtml())?.[1];
  assert.equal(shape, shapeOf());
  assert.match(shape, /^[\w-]{16}$/);
});
