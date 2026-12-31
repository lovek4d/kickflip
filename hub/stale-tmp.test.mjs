import '../shared/scratch-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { saveJSON } from './boards.mjs';
import { sweepStaleTempsUnder } from './stale-tmp.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

test('the sweep removes temp files of dead writers in the home and each site data folder, and keeps the rest', () => {
  const home = tempDir('stale-tmp-');
  const data = path.join(home, 'sites', 'a', 'data');
  fs.mkdirSync(data, { recursive: true });
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const touch = (dir, name) => { fs.writeFileSync(path.join(dir, name), ''); return path.join(dir, name); };
  const dead = [touch(home, `usage.json.${gone}.tmp`), touch(data, `x.json.${gone}.1700000000.tmp`)];
  const kept = [touch(home, `usage.json.${process.pid}.tmp`), touch(home, 'usage.json'), touch(data, `y.json.${gone}.bak`), touch(home, 'notes.tmp')];
  const removed = sweepStaleTempsUnder(home);
  assert.deepEqual(removed.sort(), dead.sort());
  for (const f of dead) assert.equal(fs.existsSync(f), false);
  for (const f of kept) assert.equal(fs.existsSync(f), true);
});

// [A failed save leaves no temp file](../docs/adr/2026-12-31-1556-a-failed-save-leaves-no-temp-file.md)
test('the sweep removes a temp file with a random name once it has lain a minute, as a dead writer’s, and keeps a newer one', () => {
  const home = tempDir('stale-tmp-');
  const data = path.join(home, 'sites', 'a', 'data');
  fs.mkdirSync(data, { recursive: true });
  const now = Date.now();
  const touch = (dir, name, seconds) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '');
    const at = new Date(now - seconds * 1000);
    fs.utimesSync(file, at, at);
    return file;
  };
  // As hub/boards.mjs saveJSON names one, and as board/files.mjs replace does.
  const dead = [touch(home, `manifest.json.${randomUUID()}.tmp`, 90), touch(data, `try.json.${randomUUID()}.tmp`, 90), touch(data, `.items.json.${randomUUID()}.tmp`, 90)];
  const kept = [touch(data, `try.json.${randomUUID()}.tmp`, 5), touch(data, `.items.json.${randomUUID()}.tmp`, 5), touch(data, `${randomUUID()}.json`, 90)];
  assert.deepEqual(sweepStaleTempsUnder(home).sort(), dead.sort());
  for (const f of kept) assert.equal(fs.existsSync(f), true);
});

test('a save that fails part way leaves the file as it was and no temp file', (t) => {
  const dir = tempDir('stale-tmp-');
  const file = path.join(dir, 'try.json');
  saveJSON(file, { n: 1 });
  const write = fs.writeFileSync;
  // A disk that fills part way through a write.
  t.mock.method(fs, 'writeFileSync', (to, data) => {
    write(to, String(data).slice(0, 1));
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  });
  assert.throws(() => saveJSON(file, { n: 2 }), { code: 'ENOSPC' });
  assert.deepEqual(fs.readdirSync(dir), ['try.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { n: 1 });
});

test('a missing home sweeps nothing', () => {
  assert.deepEqual(sweepStaleTempsUnder(path.join(tempDir('stale-tmp-'), 'none')), []);
});
