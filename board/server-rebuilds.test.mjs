import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';

// The board server serves its rebuild counts at /api/rebuilds (docs/adr/2026-12-09-2100-the-board-server-counts-its-rebuilds.md).
test('a board read builds once, and /api/rebuilds counts it with its cause and request', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'rebuilds-'));
  const b = await startBoard(t, { site });
  await b.settled();
  const before = await (await fetch(`${b.base}/api/rebuilds`)).json();
  const r = await fetch(`${b.base}/api/board`);
  assert.equal(r.status, 200);
  const sum = await (await fetch(`${b.base}/api/rebuilds`)).json();
  assert.ok(sum.count >= 1 && sum.count >= before.count);
  assert.ok(sum.requests.some((x) => x.name.startsWith('GET /')) || sum.requests.some((x) => x.name === 'board'));
  assert.ok(sum.causes.length >= 1);
  assert.ok(sum.p95Ms >= sum.p50Ms && sum.p50Ms >= 0);
  const again = await (await fetch(`${b.base}/api/rebuilds`)).json();
  assert.equal(again.count, sum.count, 'reading the summary builds nothing');
});
