import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, read, write, commit, finishWith, passing, scratchRepo, boardWorktree as worktree, onOrch, launched, record, itemOf, newsOf } from './board-fixture.mjs';

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
test("builder resume on a card while its land's tests run is refused, so its words are never lost, and the land goes on", async () => {
  const repo = scratchRepo();
  launched('orch', 'w/A1');
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', phase: 'ready' }] });
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  // While the land's tests run, the orchestrator resumes the finished builder.
  let refused;
  const landed = await finishWith(passing(async () => { refused = await onOrch('builder', 'resume', 'w/A1', '--text', 'Make it a button'); }));
  assert.equal(landed.code, 0, landed.err);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^A1 is landing: stop it with land stop first, or wait for it/);
  assert.deepEqual([itemOf().lane, record().rerun, newsOf(record())], ['done', undefined, []]);
});
