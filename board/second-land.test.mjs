import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { at, site, write, read, git, commit, scratchRepo, boardWorktree as worktree, onOrch, record, itemOf } from './board-fixture.mjs';
import { reviveBuilders } from './runs.mjs';

// [A second land of a task refuses while its first runs](../docs/adr/2026-12-10-1300-a-second-land-of-a-task-refuses-while-its-first-runs.md)

test("builder done refuses while another land of its task runs, naming it, and lands once that land's process is gone", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const { cardName } = await import('./cards.mjs');
  const ref = await cardName(site('orch'), 'w/A1');
  const marker = at('kickflip', 'landing', encodeURIComponent(ref));
  const since = new Date().toISOString();
  write(marker, { pid: process.pid, at: since });
  const done = () => onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  const refused = await done();
  assert.deepEqual([refused.code, refused.err], [1, `${ref} is already landing (pid ${process.pid}, since ${since}); its outcome comes as its thread line, so don't land it again\n`]);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), record().done, itemOf().lane], [main, undefined, undefined]);
  assert.deepEqual(read(marker), { pid: process.pid, at: since }, 'the running land keeps its marker');

  write(marker, { pid: spawnSync(process.execPath, ['-e', '']).pid, at: since });
  const landed = await done();
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('\nA1: landed and done\n'), landed.out);
  assert.equal(fs.existsSync(marker), false);
});

test("a tracked builder whose process is gone while its task's land runs is neither relaunched nor handed back", async () => {
  const launched = [];
  const handed = [];
  const tracked = { 'w/A': { pid: 2, relaunched: false }, 'w/B': { pid: 3, relaunched: true }, 'w/C': { pid: 4, relaunched: false } };
  const next = await reviveBuilders(tracked, new Set(Object.keys(tracked)), {
    launch: async ({ key }) => { launched.push(key); return { pid: 900 }; },
    handBack: async (card) => { handed.push(card.key); },
    alive: () => false,
    landing: /** @type {any} */ (async (key) => key !== 'w/C'),
  });
  assert.deepEqual([launched, handed], [['w/C'], []]);
  assert.deepEqual([next['w/A'], next['w/B']], [tracked['w/A'], tracked['w/B']]);
});
