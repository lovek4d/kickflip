import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POLLS, CLOCKS, dueOn } from './polls.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const isCode = (f) => /\.(mjs|js|html)$/.test(f) && !/\.test\.mjs$/.test(f) && !f.includes('node_modules');
// hub/, board/ and tickets/ with every folder under them, board/public/ and board/bin/ among them.
const files = () => ['hub', 'board', 'tickets'].flatMap((dir) => /** @type {string[]} */ (fs.readdirSync(path.join(ROOT, dir), { recursive: true })).filter(isCode).map((f) => path.join(dir, f)));
const TAG = /poll: ([\w-]+)/;
// A repeating timer: setInterval, or B.every, a board page's own (board/public/app.js).
const TIMER = /\bsetInterval\(|\bB\.every\(/;

test('every setInterval and B.every in hub/, board/ and tickets/ names its registry entry', () => {
  const ids = new Set(POLLS.map((p) => p.id));
  const untagged = [];
  for (const file of files()) {
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!TIMER.test(line)) return;
      const tag = TAG.exec(line)?.[1] ?? TAG.exec(lines[i - 1] || '')?.[1];
      if (!tag || (!ids.has(tag) && tag !== 'none')) untagged.push(`${file}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(untagged, [], 'each repeating timer carries a `poll: <id>` comment naming a shared/polls.mjs entry');
});

test("every registry entry's file names it, once", () => {
  const missing = POLLS.filter((p) => {
    const text = fs.readFileSync(path.join(ROOT, p.where), 'utf8');
    return text.split('\n').filter((line) => TAG.exec(line)?.[1] === p.id).length !== 1;
  }).map((p) => `${p.id} in ${p.where}`);
  assert.deepEqual(missing, []);
});

test('entries are unique, and hold only their id and file, with a clock job’s clock and ticks', () => {
  assert.equal(new Set(POLLS.map((p) => p.id)).size, POLLS.length);
  for (const p of POLLS) {
    assert.deepEqual(Object.keys(p).sort(), p.clock ? ['clock', 'id', 'times', 'where'] : ['id', 'where'], p.id);
    if (p.clock) assert.ok(p.clock in CLOCKS && Number.isInteger(p.times) && p.times > 0, p.id);
  }
});

test('the hub runs on one 15 s clock, each job every so many of its ticks', () => {
  assert.deepEqual(CLOCKS, { quarter: 15_000 });
  const jobs = (clock, n) => dueOn(clock, n).map((p) => p.id).sort();
  assert.deepEqual(jobs('quarter', 1), ['hung-check', 'linear-comments', 'reconcile', 'reminders', 'self-restart', 'sidebar-refresh', 'slack-poll', 'tick', 'usage-reading']);
  assert.deepEqual(jobs('quarter', 2), ['hung-check', 'linear-comments', 'reconcile', 'reminders', 'self-restart', 'sidebar-refresh', 'slack-poll', 'tick', 'usage-reading']);
  assert.deepEqual(jobs('quarter', 4), ['hung-check', 'linear-comments', 'move-boards', 'reconcile', 'reminders', 'self-restart', 'sidebar-refresh', 'slack-poll', 'tick', 'usage-reading']);
  assert.deepEqual(jobs('quarter', 60), ['hung-check', 'linear-comments', 'move-boards', 'nightly-suite', 'reconcile', 'reminders', 'self-restart', 'sidebar-refresh', 'slack-poll', 'tick', 'usage-reading']);
  // [What kickflip leaves is checked as the hub starts, with no daily run](../docs/adr/2026-12-31-0250-what-kickflip-leaves-is-checked-as-the-hub-starts-with-no-daily-run.md)
  assert.deepEqual(jobs('quarter', 5760), jobs('quarter', 60), "no job runs once a day, so no timer starts the hub's check again");
  assert.equal(POLLS.some((p) => p.id === 'stream-reconnect'), false, 'the stream reconnects on the reconcile job');
});

// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
test('the usage reading is the first job of every tick, so the rest of the tick reads its figure', () => {
  for (const n of [1, 4, 60, 5760]) assert.equal(dueOn('quarter', n)[0].id, 'usage-reading');
});
