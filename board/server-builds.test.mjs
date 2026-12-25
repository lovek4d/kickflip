import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { buildBoard } from './domain.mjs';
import { appendEvent } from './files.mjs';
import { cardNotesOf, outsideData, readSnapshot } from './snapshot.mjs';

// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md
// docs/adr/2026-11-13-2210-the-board-server-starts-in-process-and-tests-await-settled.md
// Each board build reads data/checked.json once, and nothing else in the server reads it, so reads of it count the
// builds (the passes read the wave file too, closeGonePlanners for the cards outside Done). run(ctx) gets the in-process server, its
// site, how many builds so far, and a page on its stream: each change signal pushes the page's reload of the board onto
// ctx.loads.
async function withBoard(t, run) {
  const site = fs.mkdtempSync(path.join(home, 'site-'));
  const wave = path.join(site, 'data', 'items.json');
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.mkdirSync(path.join(site, 'data', 'replies'));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(wave, JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'progress' }, { id: 'A2', title: 'Two' }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  const checked = path.join(site, 'data', 'checked.json');
  let reads = 0;
  const read = fsp.readFile;
  t.mock.method(fsp, 'readFile', function (file, ...rest) {
    if (String(file) === checked) reads++;
    return read.call(this, file, ...rest);
  });
  const b = await startBoard(t, { site });
  await b.settled();
  const ctx = { ...b, site, count: () => reads, loads: [] };
  const page = Object.assign(new EventEmitter(), { method: 'GET', url: '/api/stream', headers: {} });
  b.server.emit('request', page, {
    writeHead() { return this; },
    write(text) { if (text.includes('event: change')) ctx.loads.push(fetch(`${b.base}/api/board`).then((r) => r.json())); },
  });
  await run(ctx);
}

test('each change signal builds the board once for every check and the page that reloads on it', (t) => withBoard(t, async (ctx) => {
  const before = ctx.count();
  const thread = path.join(ctx.site, 'data', 'threads', 't__A1.jsonl');
  fs.appendFileSync(thread, JSON.stringify({ ts: new Date().toISOString(), who: 'claude', kind: 'status', text: 'building: a line' }) + '\n');
  ctx.changed(thread);
  await ctx.settled();
  await Promise.all(ctx.loads);
  await ctx.settled();
  assert.equal(ctx.loads.length, 1);
  assert.equal(ctx.count() - before, 1);
}));

// docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md
test("a tap builds the board once: its answer's build has read the tap's own line, so the change signal that follows reuses it, and writing data/sync.json sends no signal", (t) => withBoard(t, async (ctx) => {
  const before = ctx.count();
  // The server's own append to the events file signals the change itself.
  const { board } = await fetch(`${ctx.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ping', title: 'A tap' }) }).then((r) => r.json());
  await ctx.settled();
  await Promise.all(ctx.loads);
  await ctx.settled();
  assert.equal(ctx.loads.length, 1);
  assert.equal(ctx.count() - before, 1);
  ctx.changed(path.join(ctx.site, 'data', 'sync.json'));
  await ctx.settled();
  assert.equal(ctx.loads.length, 1, 'data/sync.json sends no signal');
  const again = await fetch(`${ctx.base}/api/board`, { headers: { 'if-none-match': `"${board.version}"` } });
  assert.equal(again.status, 304);
}));

// docs/adr/2026-11-16-0328-the-board-server-drops-its-file-watch.md,
// docs/adr/2026-12-24-2225-a-change-to-the-waits-tells-the-pages-and-builds-nothing.md
test('an orchestrator wait reaches the page and leaves it, each with the one build of the event that moved it', (t) => withBoard(t, async (ctx) => {
  const events = path.join(ctx.site, 'data', 'events.jsonl');
  const tell = async (event) => {
    const before = { builds: ctx.count(), loads: ctx.loads.length };
    fs.appendFileSync(events, JSON.stringify({ ts: new Date().toISOString(), ...event }) + '\n');
    ctx.changed(events);
    await ctx.settled();
    const loads = await Promise.all(ctx.loads);
    await ctx.settled();
    return { waits: loads.at(-1).orchestratorWaits.map((w) => w.key), signals: loads.length - before.loads, builds: ctx.count() - before.builds };
  };
  assert.deepEqual(await tell({ id: 's1', kind: 'slack-question', data: { reviewer: 'Ann', from: 'reviewer' } }), { waits: ['s1'], signals: 2, builds: 1 });
  assert.deepEqual(await tell({ id: 'h1', kind: 'slack-handled', data: { id: 's1', by: 'answer' } }), { waits: [], signals: 2, builds: 1 });
  assert.deepEqual(eventLog(ctx.site, 'waits-history.jsonl').map((e) => e.kind), ['orchestrator-waits', 'waits-history'], 'both are in the log');
}));

test('a build reads neither the waits file nor its log, so a change to them needs none', (t) => withBoard(t, async (ctx) => {
  await appendEvent(ctx.site, 'waits-history', { opened: [], cleared: [] });
  const isWaits = (file) => /^(orchestrator-waits|waits-history)/.test(path.basename(String(file)));
  assert.deepEqual(fs.readdirSync(path.join(ctx.site, 'data')).filter(isWaits).length, 2, 'both are there to be opened');
  // A file kept from a read before is only stated while it is unchanged (files.mjs keeper), so a stat counts as a read.
  const read = [];
  for (const [api, names] of /** @type {[any, string[]][]} */ ([[fsp, ['readFile', 'open', 'stat']], [fs, ['readFileSync', 'openSync', 'createReadStream', 'statSync']]])) {
    for (const name of names) {
      const real = api[name];
      t.mock.method(api, name, function (file, ...rest) { read.push(String(file)); return real.call(this, file, ...rest); });
    }
  }
  const snapshot = await readSnapshot(ctx.site, await outsideData(ctx.site), { subagents: true, home });
  buildBoard(snapshot);
  await cardNotesOf(snapshot.files);
  assert.ok(read.some((file) => path.basename(file) === 'items.json'), 'the build reads its files through what is counted');
  assert.deepEqual(read.filter(isWaits), []);
}));
