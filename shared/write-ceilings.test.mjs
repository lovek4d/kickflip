// The old way to save a shared file, writeJSON (board/files.mjs), is only for callers not yet moved to an edit
// ([Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)):
// each file's count of calls may only drop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

// Each file's most calls of writeJSON, a ceiling, in write-ceilings.json. Lower it as calls move to an edit; delete the
// line at none. It merges as source-ceilings.json does (scripts/merge-ceilings.mjs).
const CEILINGS = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'write-ceilings.json'), 'utf8'));

// A module's own writeJSON, such as build-turns.mjs's, is another function: only one imported from files.mjs counts.
const IMPORTS = /import\s*\{[^}]*\bwriteJSON\b[^}]*\}\s*from\s*'[./\w-]*\/files\.mjs'/;
const calls = (f) => {
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
  return IMPORTS.test(text) ? text.match(/\bwriteJSON\(/g)?.length ?? 0 : 0;
};
const counts = new Map(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.mjs', '*.js'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !/\.test\.m?js$/.test(f) && fs.existsSync(path.join(ROOT, f)))
  .map((f) => [f, calls(f)]));

test('no file saves the old way more than it did', () => {
  for (const [f, n] of counts) {
    assert.ok(n <= (CEILINGS[f] ?? 0), `${f} calls writeJSON ${n} times, past its ceiling of ${CEILINGS[f] ?? 0}: change a shared file with editJSON, editItem, editRecord or editOwner, or replace it whole with replaceJSON`);
  }
});

test('a ceiling names a file that still saves the old way', () => {
  for (const f of Object.keys(CEILINGS)) assert.ok(counts.get(f), `${f} no longer calls writeJSON: delete its ceiling so it cannot come back`);
});
