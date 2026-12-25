// docs/adr/2026-12-25-1108-no-test-starts-the-real-claude-or-reaches-the-clone.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { git, onHome, scratchRepo, site } from './board-fixture.mjs';
import { skillRepo, boardWorktree, builderRepo } from './worktree.mjs';

test('a build on a site the manifest does not list refuses, and makes no branch in the clone the tests run from', async (t) => {
  onHome(t);
  await assert.rejects(() => boardWorktree(site('orch'), 'UNLISTED-1'), /is no board the manifest lists/);
  assert.equal(git(skillRepo(), 'for-each-ref', 'refs/heads').includes('UNLISTED-1'), false);
});

test('a test with no board and no repo of its own refuses, and one that names its repo works there', (t) => {
  onHome(t);
  assert.throws(() => builderRepo(null), /a test names its repo/);
  const repo = scratchRepo();
  assert.equal(builderRepo(null, { repo }).repo, repo);
});
