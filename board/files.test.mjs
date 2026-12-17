import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { appendEvent as hubAppendEvent } from '../hub/boards.mjs';
import { appendEvent, appendEvents, editJSON, eventsLog, readEvents, readJSON, readWaitsRecords, tellOnWrite, writeJSON } from './files.mjs';
import { dayFile } from '../shared/retention.mjs';
import { restartLander } from './runs.mjs';

// docs/adr/2026-11-17-0521-every-process-writes-site-data-through-one-files-module.md
const siteOf = (route) => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', route);
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: route, items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'a', title: 'feat(board): seed', lane: 'todo' }] }));
  return site;
};
const tmpLeft = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
// e, the time in base 36, then five random base-36 characters.
const EVENT_ID = /^e[0-9a-z]{13}$/;

test('editJSON holds the file lock from read to rename, so concurrent edits all survive', async () => {
  const file = path.join(siteOf('edit'), 'data', 'landers.json');
  await Promise.all(Array.from({ length: 10 }, (_, i) => editJSON(file, (current) => { current[`t/${i}`] = { pid: i }; })));
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).length, 10);
  assert.deepEqual(tmpLeft(path.dirname(file)), []);
});

test('each write renames a tmp file of its own, so concurrent writes of one file in one process never share one', async () => {
  const file = path.join(siteOf('tmp'), 'data', 'state.json');
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeJSON(file, { n: i })));
  assert.equal(typeof JSON.parse(fs.readFileSync(file, 'utf8')).n, 'number');
  assert.deepEqual(tmpLeft(path.dirname(file)), []);
});

test('a write from a value read earlier merges, under the lock, with what was written since', async () => {
  const file = path.join(siteOf('merge'), 'data', 'headless-builders.json');
  fs.writeFileSync(file, JSON.stringify({ 't/a': { pid: 1 } }));
  const tracked = await readJSON(file, {});
  await editJSON(file, (current) => { current['t/b'] = { pid: 2 }; });
  await writeJSON(file, { 't/a': { pid: 3 } }, { from: tracked });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 't/a': { pid: 3 }, 't/b': { pid: 2 } });
});

test("a write's check reads the file as it is under the lock, and its throw writes nothing", async () => {
  const file = path.join(siteOf('check'), 'data', 'items.json');
  const tracked = await readJSON(file, {});
  await editJSON(file, (current) => { current.items[0].phase = 'discussing'; });
  const seen = [];
  const check = (current) => { seen.push(current.items[0].phase); throw new Error('refused'); };
  await assert.rejects(writeJSON(file, { ...tracked, items: [{ ...tracked.items[0], phase: 'ready' }] }, { check }), /refused/);
  assert.deepEqual(seen, ['discussing']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).items[0].phase, 'discussing');
  assert.deepEqual(tmpLeft(path.dirname(file)), []);
});

test('every event append has one id scheme and tells the board it was written, before it returns', async () => {
  const site = siteOf('events');
  const told = [];
  const untell = tellOnWrite(site, (file) => told.push(file));
  const at = new Date(2026, 10, 17, 12);
  try {
    const id = await appendEvent(site, 'ping', { title: 'x' }, at);
    assert.match(id, EVENT_ID);
    assert.deepEqual(told, [dayFile(eventsLog(site), at)], 'told by the time the append returns');
    const ids = await appendEvents(site, [['a', {}], ['b', {}, 'e-preset']], at);
    assert.equal(ids[1], 'e-preset');
    assert.match(ids[0], EVENT_ID);
    // The hub's append to a board with no port is the same append.
    const hubId = await hubAppendEvent({ route: 'events', dir: site }, 'rules', { scope: 'hub' });
    assert.match(hubId, EVENT_ID);
    assert.equal(told.length, 3);
    const lines = (await readEvents(site)).filter((e) => e.ts.startsWith('2026-11-17'));
    assert.deepEqual(lines.map((e) => e.kind), ['ping', 'a', 'b']);
    assert.equal(lines[1].ts, at.toISOString());
  } finally { untell(); }
});

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
test("an event goes to its day's file, the waits records to their own", async () => {
  const site = siteOf('event-days');
  const day1 = new Date(2026, 11, 6, 23, 59);
  const day2 = new Date(2026, 11, 7, 0, 1);
  // The log of one file a board kept before is read first, until its server splits it.
  fs.writeFileSync(eventsLog(site), JSON.stringify({ id: 'old', ts: '2026-12-01T10:00:00Z', kind: 'ask', data: {} }) + '\n');
  await appendEvents(site, [['ask', { text: 'late' }], ['orchestrator-waits', { opened: [] }]], day1);
  await appendEvents(site, [['settings', { auto_merge: 'on' }], ['waits-history', { cleared: [] }], ['item-message', { key: 't/a' }]], day2);
  const names = fs.readdirSync(path.join(site, 'data')).filter((n) => n.endsWith('.jsonl') && !n.startsWith('audit')).sort();
  assert.deepEqual(names, ['events-2026-12-06.jsonl', 'events-2026-12-07.jsonl', 'events.jsonl', 'waits-history-2026-12-06.jsonl', 'waits-history-2026-12-07.jsonl']);
  assert.deepEqual((await readEvents(site)).map((e) => e.kind), ['ask', 'ask', 'settings', 'item-message']);
  assert.deepEqual((await readWaitsRecords(site)).map((e) => e.kind), ['orchestrator-waits', 'waits-history']);
  assert.equal(fs.readdirSync(path.join(site, 'data')).some((n) => n.startsWith('audit')), false, 'the audit gets no copy');
});

test('restartLander drops its card from landers.json under the lock, keeping an entry written meanwhile', async () => {
  const site = siteOf('landers');
  const file = path.join(site, 'data', 'landers.json');
  fs.writeFileSync(file, JSON.stringify({ 't/a': { verified: 'v1', pid: null } }));
  await Promise.all([
    restartLander(site, 't/a'),
    editJSON(file, (current) => { current['t/b'] = { verified: 'v2', pid: null }; }),
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 't/b': { verified: 'v2', pid: null } });
});
