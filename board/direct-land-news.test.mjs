import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { at, bin, home, read, write, git, commit, scratchRepo, boardWorktree as worktree, onOrch, launched, record, itemOf } from './board-fixture.mjs';

// [A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
test("words passed to a running builder while its direct land's tests run refuse the land before main moves, delivering them, and the next done lands", async () => {
  const repo = scratchRepo();
  launched('orch', 'w/A1');
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', phase: 'ready' }] });
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  // A test of the build's own that, as it runs, has the orchestrator's builder resume reach the running builder.
  const resume = `import test from 'node:test';\nimport { spawnSync } from 'node:child_process';\n`
    + `test('resumed', () => { spawnSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(bin('board.mjs'))}, '--site', 'orch', 'builder', 'resume', 'w/A1', '--text', 'Make it a button'], { env: { ...process.env, HOME: ${JSON.stringify(home)}, KICKFLIP_HUB_PORT: '1' } }); });\n`;
  commit(worktree(), 'resume.test.mjs', resume, 'feat: work\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const refused = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /^New on w\/A1 while you build: the orchestrator wrote: Make it a button\n/);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), record().done, record().news, itemOf().lane], [main, undefined, undefined, 'progress'], 'nothing landed, the record open, the news delivered');

  write(path.join(worktree(), 'resume.test.mjs'), "import test from 'node:test';\ntest('a button', () => {});\n");
  git(worktree(), 'commit', '--quiet', '-am', 'fix: a button\n\nRefs: A1');
  const landed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(landed.code, 0, landed.err);
  assert.equal(itemOf().lane, 'done');
});
