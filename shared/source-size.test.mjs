// A source file stays under 48 KB so an agent's read tool takes it whole; the files already past it may only shrink.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const LIMIT = 48 * 1024;

// Each oversized file's size in bytes, a ceiling. Lower it when the file shrinks; delete the line once the file is under LIMIT.
const CEILINGS = {
  'board/domain.mjs': 283852,
  'board/cards.mjs': 202133,
  'board/runs.mjs': 173330,
  'board/server.mjs': 169073,
  'hub/hub.mjs': 151688,
  'board/public/style.css': 127225,
  'board/questions.mjs': 82371,
  'board/public/ui-cards.js': 81862,
  'board/worktree.mjs': 76646,
  'board/bin/board.mjs': 76354,
  'hub/try.mjs': 72750,
  'board/asks.mjs': 69229,
  'board/public/view-settings.js': 68350,
  'board/headless.mjs': 68128,
  'board/commands.mjs': 60890,
  'board/public/ui.js': 63863,
  'bin/kickflip-commands.mjs': 59438,
  'board/public/dialogs.js': 54794,
  'hub/sessions.mjs': 54260,
  'board/mcp-tools.mjs': 49797,
};

const sources = execFileSync('git', ['ls-files', '-z', '--', '*.mjs', '*.js', '*.cjs', '*.css'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !/\.test\.[cm]?js$/.test(f))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

const size = (f) => fs.statSync(path.join(ROOT, f)).size;

test('a source file past 48 KB stays under its ceiling', () => {
  for (const f of sources) {
    const ceiling = CEILINGS[f] ?? LIMIT;
    assert.ok(size(f) <= ceiling, `${f} is ${size(f)} bytes, past its ${ceiling}-byte ceiling: split it along a seam, and keep a split's pieces under ${LIMIT}`);
  }
});

test('a ceiling names a file still past 48 KB', () => {
  for (const f of Object.keys(CEILINGS)) {
    assert.ok(sources.includes(f), `${f} is no longer a source file: delete its ceiling`);
    assert.ok(size(f) > LIMIT, `${f} is under ${LIMIT} bytes now: delete its ceiling so it cannot grow back`);
  }
});
