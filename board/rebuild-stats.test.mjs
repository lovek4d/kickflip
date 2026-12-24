import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRebuildStats, causesOf, askedBy, WINDOW_MS } from './rebuild-stats.mjs';

test('causesOf names the key parts that moved, and the first build', () => {
  assert.deepEqual(causesOf(null, [1, 2, 3, 4, 5, 6, 7, 8, 9]), ['first']);
  assert.deepEqual(causesOf([1, 2, 3, 4, 5, 6, 7, 8, 9], [2, 2, 3, 4, 5, 6, 8, 9, 10]), ['version', 'messages', 'topic', 'watcher']);
});

test('summary counts rebuilds, their causes, requests and p50/p95 ms', () => {
  let t = 0;
  const s = createRebuildStats({ now: () => t });
  for (let i = 1; i <= 20; i++) {
    t = i * 3000;
    askedBy(i % 2 ? 'GET /api/board' : 'POST /api/x', () => s.record(i % 4 ? ['version'] : ['watcher'], i * 100));
  }
  t = 63000;
  const sum = s.summary();
  assert.equal(sum.count, 20);
  assert.equal(sum.perMinute, 20);
  assert.equal(sum.p50Ms, 1000);
  assert.equal(sum.p95Ms, 1900);
  assert.equal(sum.totalMs, 21000);
  assert.deepEqual(sum.causes, [{ name: 'version', count: 15 }, { name: 'watcher', count: 5 }]);
  assert.deepEqual(sum.requests, [{ name: 'GET /api/board', count: 10 }, { name: 'POST /api/x', count: 10 }]);
});

test('recording past the window does not grow the list', () => {
  let t = 0;
  const s = createRebuildStats({ now: () => t });
  for (let i = 0; i < 1000; i++) { t = i * 60000; s.record(['version'], 1); }
  // summary() with the clock back at the start prunes nothing, so it counts what record kept: the last window's.
  t = 0;
  assert.equal(s.summary().count, 11);
});

test('a rebuild outside any request is the board\'s, and old ones drop out of the window', () => {
  let t = 0;
  const s = createRebuildStats({ now: () => t });
  s.record(['first'], 5);
  assert.deepEqual(s.summary().requests, [{ name: 'board', count: 1 }]);
  t = WINDOW_MS + 1;
  assert.equal(s.summary().count, 0);
  assert.equal(s.summary().p95Ms, 0);
});
