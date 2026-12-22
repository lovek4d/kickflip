import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { at, bin, home, read, write, commit, scratchRepo, boardWorktree as worktree, onOrch, launched, record, itemOf } from './board-fixture.mjs';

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
  // A test of the build's own that, as the land runs it, has the orchestrator resume the finished builder.
  const said = path.join(home, 'resumed.json');
  const resume = `import test from 'node:test';\nimport fs from 'node:fs';\nimport { spawnSync } from 'node:child_process';\n`
    + `test('resumed', () => { const r = spawnSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(bin('board.mjs'))}, '--site', 'orch', 'builder', 'resume', 'w/A1', '--text', 'Make it a button'], { encoding: 'utf8', env: { ...process.env, HOME: ${JSON.stringify(home)}, KICKFLIP_HUB_PORT: '1' } }); fs.writeFileSync(${JSON.stringify(said)}, JSON.stringify({ code: r.status, err: r.stderr })); });\n`;
  commit(worktree(), 'resume.test.mjs', resume, 'feat: work\n\nRefs: A1');
  const landed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(landed.code, 0, landed.err);
  const refused = read(said);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^A1 is landing: stop it with land stop first, or wait for it/);
  assert.deepEqual([itemOf().lane, record().rerun, record().news], ['done', undefined, undefined]);
});
