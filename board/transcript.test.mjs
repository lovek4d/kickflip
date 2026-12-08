import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcriptMovedAt } from './transcript.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

test("a worktree's transcript movement is the newest .jsonl in its Claude projects folder, and null when there is none", () => {
  const home = tempDir('transcript-');
  const worktree = '/Users/x/.claude/kickflip/worktrees/GH-1';
  const folder = path.join(home, '.claude', 'projects', '-Users-x--claude-kickflip-worktrees-GH-1');
  assert.equal(transcriptMovedAt(worktree, home), null);
  fs.mkdirSync(folder, { recursive: true });
  assert.equal(transcriptMovedAt(worktree, home), null);
  for (const [name, time] of [['a.jsonl', 1000], ['b.jsonl', 3000], ['c.txt', 5000]]) {
    fs.writeFileSync(path.join(folder, name), '');
    fs.utimesSync(path.join(folder, name), time, time);
  }
  assert.equal(transcriptMovedAt(worktree, home), 3000000);
});

test("a worktree recorded through a link, as ~/.claude/skills/kickflip stores the clone, is found under its real path's projects folder, where Claude Code writes its transcript", () => {
  const home = fs.realpathSync(tempDir('transcript-'));
  const real = path.join(home, 'dev', 'kickflip');
  fs.mkdirSync(path.join(real, '.claude', 'worktrees', 'GH-3'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  fs.symlinkSync(real, path.join(home, '.claude', 'skills', 'kickflip'));
  const folder = path.join(home, '.claude', 'projects', path.join(real, '.claude', 'worktrees', 'GH-3').replace(/[/.]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jsonl'), '');
  fs.utimesSync(path.join(folder, 'a.jsonl'), 2000, 2000);
  assert.equal(transcriptMovedAt(path.join(home, '.claude', 'skills', 'kickflip', '.claude', 'worktrees', 'GH-3'), home), 2000000);
});
