import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { readEvents, readWaitsRecords } from './files.mjs';
import { logParts, unseen } from '../shared/retention.mjs';

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
const site = path.join(home, '.claude', 'kickflip', 'sites', 'orch');
const data = (...p) => path.join(site, 'data', ...p);
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const line = (e) => JSON.stringify(e) + '\n';
// Local times, so each line's day is the same whatever the host's zone.
const ts = (d, h) => new Date(2026, 11, d, h).toISOString();
const split = async () => { const lines = []; await runMigrations('board', { site, list: MIGRATIONS.filter((m) => m.id === 'event-days'), log: (l) => lines.push(l) }); return lines; };

test("a board's start splits its event log of one file by day, the waits records into theirs, and moves each watcher's cursor onto them", async () => {
  const log = [
    { id: 'a', ts: ts(5, 10), kind: 'ask', data: {} },
    { id: 'w1', ts: ts(5, 11), kind: 'orchestrator-waits', data: { opened: [] } },
    { id: 'b', ts: ts(6, 9), kind: 'item-message', data: { key: 't/A1' } },
    { id: 'w2', ts: ts(6, 10), kind: 'waits-history', data: { cleared: [] } },
    { id: 'c', ts: ts(6, 12), kind: 'ask', data: {} },
    { id: 'w3', ts: ts(7, 8), kind: 'orchestrator-waits', data: { opened: [] } },
  ];
  write(data('events.jsonl'), log.map(line).join(''));
  // A write since the upgrade, already in its day's file, stays after the split lines.
  write(data('events-2026-12-06.jsonl'), line({ id: 'new', ts: ts(6, 13), kind: 'ask', data: {} }));
  // This watcher had read the first four lines: a, w1, b and w2.
  write(data('.watch-cursor-s1.json'), JSON.stringify({ 'data/events.jsonl': 4 }));
  write(data('.watch-cursor-s2.json'), JSON.stringify({ 'data/events.jsonl': { day: '2026-12-06', line: 1 } }));

  assert.deepEqual(await split(), ['data/events.jsonl: 6 lines split into 5 day files']);
  assert.equal(fs.existsSync(data('events.jsonl')), false);
  assert.deepEqual(fs.readdirSync(data()).filter((n) => n.endsWith('.jsonl')).sort(),
    ['events-2026-12-05.jsonl', 'events-2026-12-06.jsonl', 'waits-history-2026-12-05.jsonl', 'waits-history-2026-12-06.jsonl', 'waits-history-2026-12-07.jsonl']);
  assert.deepEqual((await readEvents(site)).map((e) => e.id), ['a', 'b', 'c', 'new']);
  assert.deepEqual((await readWaitsRecords(site)).map((e) => e.id), ['w1', 'w2', 'w3']);

  const cursor = JSON.parse(fs.readFileSync(data('.watch-cursor-s1.json'), 'utf8'));
  assert.deepEqual(cursor, { 'data/events.jsonl': { day: '2026-12-06', line: 1 }, 'data/waits-history.jsonl': { day: '2026-12-06', line: 1 } });
  const ids = (f) => unseen(logParts(path.join(site, f)), cursor[f]).map((l) => JSON.parse(l).id);
  assert.deepEqual(ids('data/events.jsonl'), ['c', 'new'], 'the watcher reads on from where it was');
  assert.deepEqual(ids('data/waits-history.jsonl'), ['w3']);
  assert.deepEqual(JSON.parse(fs.readFileSync(data('.watch-cursor-s2.json'), 'utf8')), { 'data/events.jsonl': { day: '2026-12-06', line: 1 } }, 'a cursor already on the day files stays');

  assert.deepEqual(await split(), [], 'it runs once');
});
