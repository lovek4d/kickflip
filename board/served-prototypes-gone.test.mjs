// [A prototype is a static page that acts out its logic](../docs/adr/2026-12-22-1133-a-prototype-is-a-static-page-that-acts-out-its-logic.md)
// What served rounds left behind goes by migration: their records, and the worktree each board served them from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, at, site, write, read, board, git, commit, onHome } from './board-fixture.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const only = (id) => MIGRATIONS.filter((m) => m.id === id);
const file = () => site('orch', 'data', 'prototypes.json');

test('the drop-served-prototypes migration drops the served records and keeps the take-file ones', async (t) => {
  onHome(t);
  const files = { id: 'moon', topic: 'moon', title: 'Moon', takes: [{ key: 'A', label: 'Light' }] };
  write(file(), { prototypes: [{ id: 'look', topic: 'look', title: 'Look', served: '/proto/look', takes: [{ key: 'A', label: 'Chips' }], states: [{ key: 'empty', label: 'None' }] }, files] });
  const lines = [];
  const run = () => runMigrations('board', { site: site('orch'), list: only('drop-served-prototypes'), log: (l) => lines.push(l) });
  assert.deepEqual(await run(), ['drop-served-prototypes']);
  assert.deepEqual(read(file()).prototypes, [files]);
  assert.deepEqual(lines, ['prototypes.json: dropped 1 served prototype']);
  assert.deepEqual(await only('drop-served-prototypes')[0].run({ site: site('orch') }), [], 'nothing left to drop');
});

test('a board with no recorded prototypes gets no prototypes.json from the migration', async (t) => {
  onHome(t);
  assert.deepEqual(await only('drop-served-prototypes')[0].run({ site: site('orch') }), []);
  assert.equal(fs.existsSync(file()), false);
});

test('a prototypes.json that does not parse stops the migration, which runs again at the next start', async (t) => {
  onHome(t);
  write(file(), '{ broken');
  const errors = [];
  assert.deepEqual(await runMigrations('board', { site: site('orch'), list: only('drop-served-prototypes'), error: (...e) => errors.push(e.join(' ')) }), []);
  assert.match(errors[0], /prototypes\.json doesn't parse/);
  assert.equal(fs.readFileSync(file(), 'utf8'), '{ broken');
});

test('the drop-prototype-worktrees migration removes each clean one, a closed board’s too, and keeps one holding pages or commits', async (t) => {
  onHome(t);
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  write(path.join(repo, '.gitignore'), 'node_modules\n');
  commit(repo, 'work.txt', 'one\n');
  const tree = (route) => at('kickflip', 'worktrees', `${route}-prototypes`);
  for (const route of ['clean', 'closed', 'pages', 'commits']) git(repo, 'worktree', 'add', '--quiet', '--detach', tree(route), 'main');
  write(path.join(tree('clean'), 'node_modules', 'dep.js'), 'x');
  write(path.join(tree('pages'), 'proto-look.html'), 'a round');
  commit(tree('commits'), 'work.txt', 'two\n');
  // A board of its own route named like one holds its tasks' worktrees, and is no worktree itself.
  write(path.join(tree('plain'), 'T-1', 'wip.txt'), 'x');

  const [m] = only('drop-prototype-worktrees');
  assert.equal(m.scope, 'hub');
  const manifest = { sites: { clean: {}, pages: {}, commits: {}, plain: {}, none: {} }, closed: { closed: {} } };
  const lines = await m.run({ manifest });
  assert.deepEqual(['clean', 'closed', 'pages', 'commits', 'plain'].filter((route) => fs.existsSync(tree(route))), ['pages', 'commits', 'plain']);
  assert.equal(fs.readFileSync(path.join(tree('pages'), 'proto-look.html'), 'utf8'), 'a round');
  const real = (route) => fs.realpathSync(tree(route));
  assert.equal(lines.length, 4);
  assert.ok(lines.some((l) => l.startsWith(`kept ${real('pages')}: `)), lines.join('\n'));
  assert.ok(lines.includes(`kept ${real('commits')}: it holds commits on no branch`), lines.join('\n'));
  assert.doesNotMatch(git(repo, 'worktree', 'list'), /clean-prototypes|closed-prototypes/);
});

test('prototype add takes no served page or states, and there is no prototype base command', async () => {
  for (const args of [['add', 'look', '--title', 'Look', '--take', 'A:Chips', '--served', '/proto/look'], ['add', 'look', '--title', 'Look', '--take', 'A:Chips', '--state', 'empty:None'], ['base']]) {
    assert.notEqual((await board('prototype', ...args, '--site', 'orch')).code, 0, args.join(' '));
  }
  assert.equal(fs.existsSync(file()), false);
});
