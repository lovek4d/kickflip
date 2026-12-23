// A test file that runs a board server in its own process never runs node in a child it waits for synchronously: a
// spawnSync, execFileSync or execSync stops this process's event loop until the child exits, so a server pass holding
// items.json's lock then outlasts a CLI child's lock timeout (ELOCKED). It runs node with execFile or spawn instead, as
// board/headless.test.mjs does for its CLI child. A sync git or ps stays: neither waits on the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

test('no test file with an in-process board server runs node with a sync spawn', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', '*.test.mjs'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((f) => f && fs.existsSync(path.join(ROOT, f)));
  const offenders = files.flatMap((f) => {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (!/\b(startBoard|startServer)\(/.test(text)) return [];
    return text.split('\n').flatMap((line, i) => (/\b(spawnSync|execFileSync|execSync)\(\s*process\.execPath\b/.test(line) ? [`${f}:${i + 1}`] : []));
  });
  assert.deepEqual(offenders, []);
});
