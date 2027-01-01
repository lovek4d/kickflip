// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// What counts toward Split PRs over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { baseRepo } from './made-once.mjs';
import { countedLines, countsByName } from './change-size.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const many = (word, n) => Array.from({ length: n }, (_, i) => `const ${word}${i} = '${word} number ${i}';\n`).join('');

test('tests, lock files and generated files are left out by their names', () => {
  const out = ['a.test.mjs', 'src/__tests__/a.js', 'pkg/thing_test.go', 'tests/helper.py', 'package-lock.json', 'web/yarn.lock', 'dist/bundle.js', 'app.min.js', 'api.pb.go'];
  const counted = ['a.mjs', 'src/latest.js', 'contest/rules.js', 'docs/adr/one.md', 'package.json', 'distance.js'];
  assert.deepEqual([...out, ...counted].filter(countsByName), counted);
});

test("a change counts the lines it adds and removes, without moved code, tests or what the repo marks generated", async () => {
  const dir = path.join(tempDir('change-size-'), 'repo');
  const moved = many('moved', 30);
  const git = baseRepo(dir, { 'one.js': `${many('kept', 5)}${moved}`, 'two.js': many('other', 3), '.gitattributes': 'schema.js linguist-generated\n' });
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const base = git('rev-parse', 'HEAD').trim();
  write('one.js', many('kept', 5));
  write('two.js', `${many('other', 3)}${moved}`);
  write('schema.js', many('made', 40));
  write('one.test.js', many('case', 40));
  write('three.js', many('added', 7));
  git('add', '-A');
  git('commit', '--quiet', '-m', 'change');
  assert.equal(await countedLines(dir, base, git('rev-parse', 'HEAD').trim()), 7);
  write('three.js', many('added', 5));
  git('commit', '--quiet', '-am', 'fewer');
  assert.equal(await countedLines(dir, git('rev-parse', 'HEAD~1').trim(), git('rev-parse', 'HEAD').trim()), 2);
});
