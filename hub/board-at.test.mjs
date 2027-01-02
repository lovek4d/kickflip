// [A board's own entry is read without its tasks](../docs/adr/2026-12-26-1020-a-boards-own-entry-is-read-without-its-tasks.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('board-at-'));
process.env.HOME = home;
const { boardAt, listBoards, withTasks } = await import('./boards.mjs');

const claude = (...p) => path.join(home, '.claude', ...p);
const site = (route, ...p) => claude('kickflip', 'sites', route, ...p);
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v)); };
const taskFiles = { shop: site('shop', 'data', 'items.json'), orch: claude('waves', 'w1', 'wave.json') };
const entry = (route, more) => ({ dir: site(route), port: 1, cmd: ['node', '/skill/board/server.mjs', site(route)], ...more });
const writeManifestFile = (shop) => write(claude('kickflip', 'manifest.json'), { sites: { shop: entry('shop', shop), orch: entry('orch') } });

write(site('shop', 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
write(site('orch', 'board.json'), { title: 'Orch', items: 'waves' });
write(taskFiles.shop, { repo: 'o/r', items: [{ id: 'S1', prs: [{ number: 7 }], extra_reviewers: [] }] });
write(taskFiles.orch, { repo: 'o/r', items: [{ id: 'A1', prs: [{ number: 11 }] }] });
writeManifestFile({ github: 'o/r', branch: 'main', owner: { session: 's-1', repo: '/one' } });

// Every file fn reads, and every folder it lists.
function opened(t, fn) {
  const read = t.mock.method(fs, 'readFileSync');
  const listed = t.mock.method(fs, 'readdirSync');
  const result = fn();
  const files = [...read.mock.calls, ...listed.mock.calls].map((c) => String(c.arguments[0]));
  read.mock.restore();
  listed.mock.restore();
  return { result, files };
}

test("a board's own entry is read without opening its task files", (t) => {
  for (const route of ['shop', 'orch']) {
    const { result, files } = opened(t, () => boardAt(site(route)));
    assert.equal(result.route, route);
    assert.ok(files.includes(site(route, 'board.json')), 'the mock sees what the lookup reads');
    assert.deepEqual(files.filter((f) => f.startsWith(claude('waves')) || f === taskFiles.shop), []);
    assert.deepEqual(['files', 'prs', 'depPRs', 'reviewerLogins'].filter((k) => k in result), []);
  }
});

test('a changed repo, branch or session shows on the next read', () => {
  const read = () => {
    const { github, branch, owner } = boardAt(site('shop'));
    return [github, branch, owner.session, owner.repo];
  };
  assert.deepEqual(read(), ['o/r', 'main', 's-1', '/one']);
  writeManifestFile({ github: 'o/other', branch: 'trunk', owner: { session: 's-2', repo: '/two' } });
  assert.deepEqual(read(), ['o/other', 'trunk', 's-2', '/two']);
});

test('with its tasks added, the entry is the board the list gives', () => {
  for (const board of listBoards()) assert.deepEqual(withTasks(boardAt(board.dir)), board);
  assert.deepEqual(withTasks(boardAt(site('shop'))).prs.map((p) => p.pr), [7]);
  write(taskFiles.shop, { repo: 'o/r', items: [{ id: 'S2', prs: [{ number: 8 }] }] });
  assert.deepEqual(withTasks(boardAt(site('shop'))).prs.map((p) => p.pr), [8]);
  // A PR that blocks a landed task is read while that task waits on the owner.
  write(taskFiles.shop, { repo: 'o/r', items: [{ id: 'S3', lane: 'done', owner_step: 'Try it', deps: ['o/r#9'] }, { id: 'S4', lane: 'done', deps: ['o/r#10'] }] });
  assert.deepEqual(withTasks(boardAt(site('shop'))).depPRs.map((p) => p.pr), [9]);
});
