import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncResource } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { appendEvent as hubAppendEvent } from '../hub/boards.mjs';
import { lockWaits } from '../hub/locks.mjs';
import { appendEvent, appendEvents, editJSON, eventsLog, readEvents, readJSON, readWaitsRecords, remove, replaceJSON, tellOnWrite, writeJSON } from './files.mjs';
import { dayFile } from '../shared/retention.mjs';
import { atOnce, lockWaited } from '../shared/test-helpers.mjs';
import { restartLander } from './runs.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

// Runs a function as another process's work would run: inside none of the edits its caller is in.
const outside = { run: AsyncResource.bind((fn) => fn()) };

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
  await Promise.all(Array.from({ length: 20 }, (_, i) => replaceJSON(file, { n: i })));
  assert.equal(typeof JSON.parse(fs.readFileSync(file, 'utf8')).n, 'number');
  assert.deepEqual(tmpLeft(path.dirname(file)), []);
});

// [Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)
const stateFile = (route) => path.join(siteOf(route), 'data', 'state.json');
const held = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('a throw in an edit saves nothing and lets the next edit in', async () => {
  const file = stateFile('throw');
  await replaceJSON(file, { n: 1 });
  await assert.rejects(editJSON(file, (value) => { value.n = 2; throw new Error('the facts changed'); }), /the facts changed/);
  assert.deepEqual(held(file), { n: 1 });
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith('state') || n.startsWith('.state')), ['state.json']);
  await editJSON(file, (value) => { value.n += 2; });
  assert.deepEqual(held(file), { n: 3 });
});

test('an edit that changes nothing leaves the file as it was, or absent, and tells no board', async () => {
  const site = siteOf('unchanged');
  const file = path.join(site, 'data', 'state.json');
  const told = [];
  const stop = tellOnWrite(site, (changed) => told.push(changed));
  try {
    assert.equal(await editJSON(file, () => 'none'), 'none');
    assert.equal(fs.existsSync(file), false);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"n":1}');
    await editJSON(file, (value) => { value.n = 1; });
    assert.equal(fs.readFileSync(file, 'utf8'), '{"n":1}');
    assert.deepEqual(told, []);
    await editJSON(file, (value) => { value.n = 2; });
    assert.deepEqual(told, [file]);
  } finally { stop(); }
});

test('a file saved inside its own edit fails at once, whichever way it is saved', async () => {
  const file = stateFile('nested');
  const other = path.join(path.dirname(file), 'other.json');
  await replaceJSON(file, { n: 1 });
  const read = await readJSON(file, {});
  const waits = [];
  const waited = (at) => waits.push(at);
  lockWaits.on('wait', waited);
  try {
    for (const save of [() => editJSON(file, () => {}), () => replaceJSON(file, {}), () => writeJSON(file, read), () => editJSON(other, () => editJSON(file, () => {}))]) {
      await assert.rejects(editJSON(file, save), /state\.json is saved inside its own edit/);
    }
    assert.deepEqual(held(file), { n: 1 });
    await editJSON(file, () => editJSON(other, (value) => { value.n = 1; }));
    assert.deepEqual(held(other), { n: 1 }, 'another file may be edited inside an edit');
  } finally { lockWaits.off('wait', waited); }
  assert.deepEqual(waits, [], 'none waited on itself');
});

test("what a board starts on hearing of a save is not inside the edit that saved", async () => {
  const site = siteOf('heard');
  const file = path.join(site, 'data', 'state.json');
  const other = path.join(site, 'data', 'other.json');
  let pass;
  const untell = tellOnWrite(site, (saved) => { if (saved === other) pass = editJSON(file, (value) => { value.pass = true; }); });
  try {
    await editJSON(file, async (value) => { value.edit = true; await replaceJSON(other, {}); });
    await pass;
  } finally { untell(); }
  assert.deepEqual(held(file), { edit: true, pass: true });
});

test('writeJSON refuses a value that was not read from a file, which replaceJSON saves whole', async () => {
  const file = stateFile('unmarked');
  await replaceJSON(file, { links: { a: 1 } });
  const { links } = await readJSON(file, {});
  await assert.rejects(writeJSON(file, { links }), /state\.json.*editJSON.*replaceJSON/);
  await assert.rejects(writeJSON(file, null), /editJSON/);
  assert.deepEqual(held(file), { links: { a: 1 } });
  await replaceJSON(file, { links: { b: 1 } });
  assert.deepEqual(held(file), { links: { b: 1 } });
});

test('a replacement waits for the edit in progress, so the edit never writes over it', async () => {
  const file = stateFile('replace-waits');
  await replaceJSON(file, { n: 1 });
  let replaced;
  await editJSON(file, async (value) => {
    const waits = lockWaited(file);
    replaced = outside.run(() => replaceJSON(file, { n: 5 }));
    await waits;
    value.n = 2;
  });
  await replaced;
  assert.deepEqual(held(file), { n: 5 });
});

test('a delete waits for the edit in progress, so the edit never puts the file back', async () => {
  const file = stateFile('remove-waits');
  await replaceJSON(file, { n: 1 });
  let removed;
  await editJSON(file, async (value) => {
    const waits = lockWaited(file);
    removed = outside.run(() => remove(file));
    await waits;
    value.n = 2;
  });
  await removed;
  assert.equal(fs.existsSync(file), false);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test('a file that is there but cannot be read is left as it was by every save', async () => {
  const file = stateFile('unreadable');
  await replaceJSON(file, { a: 1, b: 2 });
  const before = fs.readFileSync(file, 'utf8');
  const saves = {
    edit: () => editJSON(file, (value) => { value.c = 3; }),
    replace: async () => replaceJSON(file, { ...await readJSON(file, {}), c: 3 }),
    write: async () => writeJSON(file, { ...await readJSON(file, {}), c: 3 }),
  };
  for (const [how, save] of Object.entries(saves)) {
    fs.chmodSync(file, 0o000);
    try { await assert.rejects(save(), { code: 'EACCES' }, how); } finally { fs.chmodSync(file, 0o644); }
    assert.equal(fs.readFileSync(file, 'utf8'), before, how);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.includes('state.json')), ['state.json'], 'no copy, tmp file or lock is left');
});

// [A lock names its holder, so only a dead holder's lock is taken over](../docs/adr/2026-12-22-1405-a-lock-names-its-holder-so-only-a-dead-holders-is-taken-over.md)
const holderIn = (file) => path.join(`${file}.lock`, fs.readdirSync(`${file}.lock`)[0]);

test("two edits that both find a dead holder's lock both stay", async () => {
  const file = stateFile('dead-holder');
  await replaceJSON(file, { n: 1 });
  fs.mkdirSync(`${file}.lock`);
  fs.writeFileSync(path.join(`${file}.lock`, `${spawnSync(process.execPath, ['-e', '']).pid}-test`), '');
  // The second edit takes the lock over between the first's look at the dead holder and its own takeover.
  let second;
  lockWaits.once('takeover', () => { second = editJSON(file, (value) => { value.second = true; }); });
  await editJSON(file, (value) => { value.first = true; });
  await second;
  assert.deepEqual(held(file), { n: 1, first: true, second: true });
});

test('an edit whose lock was taken from it saves nothing and leaves the new holder its lock', async () => {
  const file = stateFile('taken');
  await replaceJSON(file, { n: 1 });
  const other = path.join(`${file}.lock`, `${process.pid}-other`);
  await assert.rejects(editJSON(file, (value) => {
    value.n = 2;
    fs.renameSync(holderIn(file), other);
  }), { code: 'ELOCKLOST' });
  assert.deepEqual(held(file), { n: 1 });
  assert.deepEqual(tmpLeft(path.dirname(file)), []);
  assert.equal(holderIn(file), other);
});

test('an edit keeps its lock fresh while it runs', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const file = stateFile('fresh');
  const old = new Date('2026-12-01T00:00:00Z');
  await editJSON(file, () => {
    fs.utimesSync(holderIn(file), old, old);
    t.mock.timers.tick(5000);
    assert.ok(fs.statSync(holderIn(file)).mtime > old);
  });
});

test("a save keeps the file's permissions, and a linked file stays a link", async () => {
  const file = stateFile('linked');
  const target = path.join(path.dirname(file), 'elsewhere', 'real.json');
  await replaceJSON(target, { n: 1 });
  fs.chmodSync(target, 0o600);
  fs.symlinkSync(target, file);
  await editJSON(file, (value) => { value.n = 2; });
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.deepEqual(held(target), { n: 2 });
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
});

test('two first writes of a file at once both stay', async () => {
  const file = stateFile('first');
  await atOnce(file, ['a', 'b'].map((key) => async () => {
    const value = await readJSON(file, {});
    value[key] = 1;
    await writeJSON(file, value);
  }));
  assert.deepEqual(held(file), { a: 1, b: 1 });
});

test('a second write of a value saves only what changed since the first', async () => {
  const file = stateFile('second');
  await replaceJSON(file, { phase: 'staging', next: 'Old', by: 'a' });
  const value = await readJSON(file, {});
  value.phase = 'grilling';
  await writeJSON(file, value);
  await editJSON(file, (now) => { now.phase = 'ready'; now.added = true; });
  value.next = 'New';
  await writeJSON(file, value);
  assert.deepEqual(held(file), { phase: 'ready', next: 'New', by: 'a', added: true });
});

test('a file that does not parse is kept aside, and the next change starts from an empty one', async () => {
  const file = stateFile('broken');
  for (const save of [() => editJSON(file, (value) => { value.n = 1; }), async () => writeJSON(file, { ...await readJSON(file, {}), n: 1 })]) {
    fs.writeFileSync(file, '{ broken');
    await save();
    assert.deepEqual(held(file), { n: 1 });
  }
  const aside = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith('state.json.bad-'));
  assert.deepEqual(aside.map((n) => fs.readFileSync(path.join(path.dirname(file), n), 'utf8')), ['{ broken']);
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
