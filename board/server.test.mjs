import { home } from '../shared/scratch-home.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { eventLog, eventLogText, freePorts, until, boardListening, untilTestEnds, putWave as sharedPutWave } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fakeGh } from '../shared/fake-gh.mjs';
import { addPrototype, addQuestions, writeBrief, hiddenFile, setHidden } from './store.mjs';
import { appendEvents, editJSON } from './files.mjs';
import { editMessages } from './messages.mjs';
import { pullBuild } from './pull-build.mjs';
import { buildLogFile } from './build-script.mjs';
import { addOutput, startOutput, timesFileOf } from './build-output.mjs';

import { watch as watchEvents } from '../bin/wait-events.mjs';
import { readInbox } from '../bin/event-lines.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-11-14-0013-server-test-runs-its-board-and-watchers-in-process.md
// One board server for the file, in this process: a test that writes a file the server would hear
// of has it hear the write (heard), and awaits settled() for the passes it started.
let site, board, base;
// How far from the real clock the server's clock reads; a test sets it back so what the server records is already old.
let clockSkewMs = 0;
const uploads = () => path.join(site, 'data', 'uploads');
// Node run with args in a child this process waits for without blocking, so the file's board server keeps running its
// passes meanwhile; a spawnSync would stop it until the child exits. Rejects on a nonzero exit, with the child's stderr.
// → its stdout
const nodeOut = async (args, env) => (await promisify(execFile)(process.execPath, args, { env })).stdout;

before(async () => {
  site = path.join(home, 'site');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(path.join(home, 'push-stub.mjs'), "import fs from 'node:fs'; fs.appendFileSync(process.env.STUB_CALLS, JSON.stringify(process.argv.slice(3)) + '\\n'); console.log('sent');");
  const pushEnv = { KICKFLIP_PUSH_CMD: JSON.stringify([process.execPath, path.join(home, 'push-stub.mjs'), 'push']), STUB_CALLS: path.join(home, 'push-calls.jsonl') };
  // A held card's Merge runs this instead of board.mjs merge, recording its arguments.
  fs.writeFileSync(path.join(home, 'merge-stub.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(path.join(home, 'merges.jsonl'))}, JSON.stringify(process.argv.slice(2)) + '\\n');`);
  const mergeEnv = { KICKFLIP_MERGE_CMD: JSON.stringify([process.execPath, path.join(home, 'merge-stub.mjs')]) };
  // gh is a fixture one, so nothing the server runs reaches GitHub.
  const ghBin = fakeGh(path.join(home, 'gh-fixtures'));
  const ghEnv = { PATH: `${ghBin}:${process.env.PATH}` };
  // Builders and planners the server launches run `true`, which exits at once.
  Object.assign(process.env, { KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', ...pushEnv, ...mergeEnv, ...ghEnv });
  const { startServer } = await import('./server.mjs');
  board = await startServer({ site, now: () => new Date(Date.now() + clockSkewMs), signedIn: () => true, changeQuiet: 0 });
  base = `http://127.0.0.1:${board.server.address().port}`;
  await board.settled();
});

// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
test("a held card's Merge records the tap on the card and runs board.mjs merge detached, with no event to wake the session, and reads merging", async () => {
  const waveFile = path.join(site, 'data', 'items.json');
  const before = fs.existsSync(waveFile) ? fs.readFileSync(waveFile, 'utf8') : null;
  const wave = before ? JSON.parse(before) : { items: [] };
  wave.items.push({ id: 'M1', title: 'Held', branch: 'M1', merge_ready: { branch: 'M1', at: '2026-11-04T10:00:00Z' } });
  try {
    await putWave(JSON.stringify(wave));
    const card = async () => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/M1');
    assert.deepEqual(await card().then((c) => [c.lane, c.waitsOn, c.action?.label]), ['review', 'merge', 'Merge']);
    const events = () => eventLogText(site);
    const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-merge', key: 't/M1' }) });
    const answer = await r.json();
    assert.equal(r.status, 200, JSON.stringify(answer));
    assert.equal(answer.id, null);
    assert.equal(answer.board.items.find((i) => i.key === 't/M1').merging, true);
    assert.equal(typeof JSON.parse(fs.readFileSync(waveFile, 'utf8')).items.find((i) => i.id === 'M1').merge_ready.tapped, 'string');
    assert.equal(events().includes('"card-merge"'), false);
    // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: the tap's line.
    const thread = await (await fetch(`${base}/api/thread?key=t/M1`)).json();
    assert.deepEqual(thread.filter((m) => m.command).map((m) => [m.text, m.who]), [['Merge requested', 'love']]);
    // The stand-in merge creates the file before it writes its line.
    await until(() => fs.existsSync(path.join(home, 'merges.jsonl')) && fs.readFileSync(path.join(home, 'merges.jsonl'), 'utf8').endsWith('\n'), 'the merge runs');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'merges.jsonl'), 'utf8').trim()), ['--site', 'site', 'merge', 't/M1']);
  } finally { if (before) await putWave(before); else fs.rmSync(waveFile); }
});
// Each test's asks are withdrawn when it ends: an open ask becomes a T-<n> card on every board change (store.mjs
// fileAsks), so one left open races a later test's board reads.
afterEach(async () => {
  if (!board) return;
  const events = eventLog(site);
  const withdrawn = new Set(events.filter((e) => e.kind === 'ask-withdrawn').map((e) => e.data?.id));
  // An ask a test sorted into a card of its own (from_ask on a non-T-<n> id) stays: later tests use that card.
  const itemsFile = path.join(site, 'data', 'items.json');
  const items = fs.existsSync(itemsFile) ? JSON.parse(fs.readFileSync(itemsFile, 'utf8')).items || [] : [];
  const sorted = new Set(items.filter((i) => i.from_ask && !/^T-\d+$/.test(i.id)).map((i) => i.from_ask));
  for (const { id } of events.filter((e) => e.kind === 'ask' && !withdrawn.has(e.id) && !sorted.has(e.id))) {
    const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ask-withdrawn', id }) });
    // The board refuses deleting an ask whose card a test moved past Todo; its ask is withdrawn in the log all the same,
    // so a later test that rewrites the item file never files it again.
    if (r.status === 400) fs.appendFileSync(path.join(site, 'data', 'events.jsonl'),JSON.stringify({ id: `ecleanup${id}`, ts: new Date().toISOString(), kind: 'ask-withdrawn', data: { id } }) + '\n');
  }
});
after(async () => { await board?.close(); });

// Has the server hear writes to files, as a store write tells it of them, then waits for every pass they started.
const heard = async (...files) => {
  for (const file of files) board.changed(file);
  await board.settled();
};

// Hides events, or shows them again, as a withdrawn ask hides its event (cards.mjs setHidden), all at once.
const hide = async (ids, hidden = true) => {
  await Promise.all(ids.map((id) => setHidden(site, id, hidden)));
  await heard(hiddenFile(site));
};

// Replaces the item file once every pass so far has finished, the launches of builders and planners (KICKFLIP_CLAUDE=true,
// so each exits at once) and their exit paths' writes of the item file included, in one rename, which no reader sees
// half-written, and has the server hear it. The rename is made under the item file's lock, which the server's writes of
// it (files.mjs editJSON) hold from their read of the file to their own rename, so none writes back a file it
// read before this one.
// docs/adr/2026-11-09-2100-a-settle-move-never-undoes-a-tap-made-after-its-snapshot.md,
// docs/adr/2026-11-09-2230-a-settle-move-checks-its-snapshot-under-the-item-files-lock.md
const putWave = async (text) => {
  const file = path.join(site, 'data', 'items.json');
  await board.settled();
  await sharedPutWave(file, text);
  await heard(file);
};

// Asserts a request answered 200, and otherwise fails with what the server answered; on 200 the body is left unread.
const ok200 = async (pending) => {
  const r = await pending;
  if (r.status !== 200) assert.fail(`${r.url} answered ${r.status}: ${await r.text() || '(empty)'}`);
  return r;
};

const upload = (body, name, type) => fetch(`${base}/api/upload`, { method: 'POST', headers: { 'x-filename': encodeURIComponent(name), 'content-type': type }, body });

// The push stub creates its file before it writes its line, so only lines ending in a newline are read.
const pushes = () => (fs.existsSync(path.join(home, 'push-calls.jsonl')) ? fs.readFileSync(path.join(home, 'push-calls.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);
const flag = (call, name) => (call.includes(`--${name}`) ? call[call.indexOf(`--${name}`) + 1] : undefined);

// docs/adr/2026-11-07-0700-staging-then-ready.md
test("the owner's last answer on a grilling card leaves it discussing, held or blocked too, and wakes no session to start it", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const ask = (id, key) => ({ id, topic: `item:${key}`, question: 'Which?', options: [{ id: 'A', label: 'This' }] });
  const answer = (id) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'owner-answer', id, choice: 'A' }) });
  const unblocked = () => eventLogText(site).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'card-unblocked').map((e) => e.data.key);
  // The board's settle pass writes a card's phase new once it has seen the item file, so a card with none reads new.
  const states = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.map((i) => i.phase ?? 'new');
  await putWave(JSON.stringify({ items: [{ id: 'S1', title: 'Two questions', phase: 'grilling' }, { id: 'S2', title: 'Blocked', deps: ['S3'], phase: 'grilling' }, { id: 'S3', title: 'Dep' }, { id: 'S4', title: 'Held', held: true, phase: 'grilling' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [ask('s1a', 't/S1'), ask('s1b', 't/S1'), ask('s2', 't/S2'), ask('s4', 't/S4')] }));
  const before = unblocked().length;
  try {
    for (const id of ['s1a', 's2', 's4']) await ok200(answer(id));
    await board.settled();
    assert.deepEqual(states(), ['grilling', 'discussing', 'new', 'discussing']);
    await ok200(answer('s1b'));
    await board.settled();
    assert.deepEqual(states(), ['discussing', 'discussing', 'new', 'discussing']);
    assert.deepEqual(unblocked().slice(before), []);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

test("an owner answer opens no confirm: a pick settles its round, with a note or none, and a note with no pick resolves its question", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const pick = { id: 'pick', topic: 'item:t/A1', question: 'Which?', url: 'prototype-rounds.html?q=pick', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }], round: 2 };
  const plain = { id: 'plain', topic: 'item:t/A1', question: 'Keep?', options: [{ id: 'A', label: 'Keep' }] };
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [pick, plain] }));
  const answer = (id, choice, note = '') => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'owner-answer', id, choice, note }) });
  const items = () => JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items;
  const board = async () => (await fetch(`${base}/api/board`)).json();
  const round = async () => (await board()).ownerTopics.find((t) => t.questions.includes('pick')).round;
  try {
    await ok200(answer('pick', 'B'));
    const untouched = fs.readFileSync(ownerFile, 'utf8');
    assert.deepEqual(await round(), { n: 2, state: 'closed', option: 'B' });
    await ok200(answer('pick', 'B', 'Bigger'));
    assert.equal(fs.readFileSync(ownerFile, 'utf8'), untouched);
    assert.deepEqual(await round(), { n: 2, state: 'closed', option: 'B' });
    const b = await board();
    assert.equal(b.owner.find((q) => q.id === 'pick'), undefined, 'Send folds the answered pick');
    assert.equal(items().find((q) => q.id === 'pick').resolved, 'Answered');
    await ok200(answer('plain', null, 'Keep it, but rename it'));
    assert.equal(items().find((q) => q.id === 'plain').resolved, 'Answered with a note');
    const after = await board();
    assert.equal(after.owner.find((q) => q.id === 'plain'), undefined);
    const topic = after.ownerTopics.find((t) => t.questions.includes('plain')).id;
    const resolved = (await (await fetch(`${base}/api/questions?topic=${encodeURIComponent(topic)}`)).json()).questions;
    assert.deepEqual(resolved.map((q) => [q.id, q.state]), [['pick', 'resolved'], ['plain', 'resolved']]);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md
test("an answer to a card's prototype with only a note leaves the card discussing, owing the orchestrator's reply and no brief, and a Prototype tap is what asks for another round", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'P1', title: 'Moon', phase: 'prototyping' }] }));
  const drawn = { id: 'moon', topic: 'item:t/P1', question: 'Which?', url: 'prototype-moon.html?q=moon', options: [{ id: 'A', label: 'Light' }, { id: 'B', label: 'Dark' }] };
  const plain = { id: 'keep', topic: 'item:t/P1', question: 'Keep?', options: [{ id: 'A', label: 'Keep' }] };
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [drawn, plain] }));
  const answer = (id, choice, note) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'owner-answer', id, choice, note }) });
  const last = () => eventLog(site).at(-1);
  try {
    await ok200(answer('moon', null, 'Neither: try a darker moon'));
    assert.deepEqual([last().kind, last().data], ['owner-answer', { id: 'moon', choice: null, note: 'Neither: try a darker moon' }]);
    await ok200(answer('keep', 'A', ''));
    await board.settled();
    const p1 = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'P1');
    assert.deepEqual([p1().phase, p1().briefs], ['discussing', undefined]);
    const card = (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/P1');
    assert.deepEqual([card.phase, card.undrawn, card.waits.filter((w) => w.kind === 'answer').length > 0], ['discussing', false, true]);
    // Every request is its own round: a second one before the brief is written joins the first rather than replacing it
    // (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md).
    fs.writeFileSync(ownerFile, JSON.stringify({ items: [drawn, plain].map((q) => ({ ...q, id: `${q.id}-2` })) }));
    const again = (question, note) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'prototype-request', key: 't/P1', question, note }) });
    await ok200(again('moon-2', 'Darker'));
    await ok200(again('keep-2', 'Show both'));
    const asks = [{ question: 'moon-2', note: 'Darker' }, { question: 'keep-2', note: 'Show both' }];
    assert.deepEqual(p1().briefs.map((b) => [b.kind, b.asks]), [['prototype', asks]]);
    const draft = path.join(home, 'brief-P1.md');
    fs.writeFileSync(draft, 'Neither option landed; try a darker moon.');
    await writeBrief(site, 't/P1', { kind: 'prototype', file: draft });
    await heard(path.join(site, 'data', 'items.json'));
    const record = path.join(site, 'data', 'agents', 'P1.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')).brief.asks, asks);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
test("a prototype request on a question keeps its note and pick on the event and leaves owner.json alone: the question reads requested, the topic's round reads making and the card prototypes", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'R1', title: 'Search' }] }));
  const plain = { id: 'where', topic: 'item:t/R1', question: 'Where does search sit?', options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Icon' }] };
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [plain] }));
  const send = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const last = () => eventLog(site).at(-1);
  try {
    const untouched = fs.readFileSync(ownerFile, 'utf8');
    await ok200(send({ kind: 'prototype-request', key: 't/R1' }));
    assert.equal(fs.readFileSync(ownerFile, 'utf8'), untouched);

    const r = await send({ kind: 'prototype-request', key: 't/R1', question: 'where', note: 'Show it on a phone', choice: 'B' });
    await ok200(r);
    assert.deepEqual([last().kind, last().data], ['prototype-request', { key: 't/R1', question: 'where', note: 'Show it on a phone', choice: 'B' }]);
    assert.equal(fs.readFileSync(ownerFile, 'utf8'), untouched);
    const b = (await r.json()).board;
    assert.deepEqual([b.owner.map((q) => [q.id, q.state]), b.ownerTopics.find((t) => t.id === 'item:t/R1').open], [[['where', 'requested']], 0]);
    assert.deepEqual(b.ownerTopics.find((t) => t.id === 'item:t/R1').round, { n: 1, state: 'making' });
    const card = b.items.find((i) => i.key === 't/R1');
    assert.deepEqual([card.phase, card.next], ['prototyping', 'Prototype']);

    // The round drawn for it still links back to the question it was asked on.
    const { lines } = await addPrototype(site, { topic: 'where', title: 'Search', options: ['A:Above'] });
    const drawn = lines.find((l) => l.startsWith('option A ')).slice('option A '.length);
    fs.mkdirSync(path.dirname(drawn), { recursive: true });
    fs.writeFileSync(drawn,'<p>Above</p>');
    await addQuestions(site, { id: 'where-2', topic: 'item:t/R1', question: 'Is this it?', url: 'prototype-where.html?q=where-2', round_of: 'where', options: [{ id: 'A', label: 'Above' }] });
    assert.deepEqual(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items.map((q) => [q.id, q.resolved, q.round_of]), [['where', undefined, undefined], ['where-2', undefined, 'where']]);
    // The request is stored for the agent that answers it, whose hand-back ends it (hand-back.test.mjs).
    const { briefs } = JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'R1');
    const asked = eventLog(site).filter((e) => e.kind === 'prototype-request' && e.data.key === 't/R1').map((e) => ({ event: e.id, ...(e.data.question ? { question: e.data.question } : {}) }));
    assert.deepEqual([briefs.map((b) => b.requests), asked.map((r) => r.question)], [[asked], [undefined, 'where']]);
  } finally {
    fs.writeFileSync(ownerFile, '{"items":[]}');
    fs.rmSync(path.join(site, 'data', 'prototypes.json'), { force: true });
    // A later test files a task under the same key.
    fs.rmSync(path.join(site, 'data', 'threads', 't__R1.jsonl'), { force: true });
  }
});

// docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md
test("a visual request from a question settles it at once, noted with the request, pick and note, and a grilling card it leaves with nothing open goes back to discussing, still waiting to be shown", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'RV1', title: 'Search', phase: 'grilling' }, { id: 'RV2', title: 'Filter' }] }));
  const ask = (id, key) => ({ id, topic: `item:t/${key}`, question: `${id}?`, options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Icon' }] });
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [ask('audit', 'RV1'), ask('look', 'RV2')] }));
  const send = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stored = () => JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items;
  try {
    const visual = await send({ kind: 'visual-request', key: 't/RV1', question: 'audit', note: "Don't recall, just draw it", choice: null });
    await ok200(visual);
    const b = (await visual.json()).board;
    assert.equal(stored()[0].resolved, "Visual requested · Don't recall, just draw it");
    assert.ok(stored()[0].resolved_at);
    assert.deepEqual([b.owner.map((q) => q.id), b.ownerTopics.find((t) => t.id === 'item:t/RV1').open], [['look'], 0]);
    const card = b.items.find((i) => i.key === 't/RV1');
    assert.deepEqual([card.phase, card.briefs, card.visualRequests.map((r) => [r.question, r.note])], ['discussing', [], [['audit', "Don't recall, just draw it"]]]);
    await ok200(send({ kind: 'visual-request', key: 't/RV2', question: 'look', note: '', choice: 'B' }));
    assert.equal(stored()[1].resolved, 'Visual requested · B. Icon');
    // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md: a request naming no task is refused, not dropped.
    fs.writeFileSync(ownerFile, JSON.stringify({ topics: [{ id: 'old', title: 'Old' }], items: [{ ...ask('stray', 'RV2'), topic: 'old' }] }));
    for (const kind of ['visual-request', 'grill-more']) {
      const refused = await send({ kind, question: 'stray', note: 'Draw it', choice: null });
      assert.equal(refused.status, 400, kind);
      assert.equal(stored()[0].resolved, undefined, kind);
    }
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md
test("the owner's Review or Research, from a task, a question or a New task, is refused and records nothing", async () => {
  const events = () => { try { return fs.readFileSync(path.join(site, 'data', 'events.jsonl'), 'utf8'); } catch { return ''; } };
  const before = events();
  const bodies = [
    { kind: 'review-request', key: 't/RV1' }, { kind: 'research-request', key: 't/RV1', text: 'How slow is it?' },
    { kind: 'review-request', key: 't/RV1', question: 'audit', note: '', choice: null },
    ...['reader', 'reviewer', 'research'].map((request) => ({ kind: 'ask', text: 'How slow is it?', request })),
  ];
  for (const body of bodies) {
    const refused = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.deepEqual([refused.status, (await refused.json()).error], [400, 'Review and Research aren’t buttons any more, so nothing ran. Ask for one in a message.'], `${body.kind} ${body.request ?? ''}`);
  }
  assert.equal(events(), before);
});

// docs/adr/2026-12-06-1130-a-grill-more-request-is-not-an-unpicked-prototype.md
test("a task that has only had a Grill more request from a question waits on no prototype",async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'GU1', title: 'Search', phase: 'grilling' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'deeper', topic: 'item:t/GU1', question: 'deeper?', options: [{ id: 'A', label: 'This' }] }] }));
  try {
    const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'grill-more', key: 't/GU1', question: 'deeper', note: 'More', choice: 'A' }) });
    await ok200(r);
    const card = (await r.json()).board.items.find((i) => i.id === 'GU1');
    assert.notEqual(card.next, 'Prototype');
    assert.equal(card.undrawn, false);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-11-15-1100-grill-more-hands-its-question-to-the-grill.md
test("a Grill more or prototype request hands its question over:a Send on it is refused, in one answer or a batch, and a grilling card stays grilling", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'GM1', title: 'Search', phase: 'grilling' }] }));
  const ask = (id) => ({ id, topic: 'item:t/GM1', question: `${id}?`, options: [{ id: 'A', label: 'This' }] });
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [ask('deeper'), ask('proto')] }));
  const send = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const log = () => eventLog(site);
  try {
    const grill = await send({ kind: 'grill-more', key: 't/GM1', question: 'deeper', note: 'More', choice: 'A' });
    await ok200(grill);
    await ok200(send({ kind: 'prototype-request', key: 't/GM1', question: 'proto', note: 'Show it', choice: 'A' }));
    const before = log().filter((e) => e.kind === 'owner-answer').length;
    const one = await send({ kind: 'owner-answer', id: 'deeper', choice: 'A', note: '' });
    assert.equal(one.status, 400);
    assert.match((await one.json()).error, /deeper waits on the grill/);
    const batch = await send({ kind: 'owner-answers', answers: [{ id: 'proto', choice: 'A', note: '' }] });
    assert.equal(batch.status, 400);
    assert.match((await batch.json()).error, /proto waits on the prototype/);
    assert.equal(log().filter((e) => e.kind === 'owner-answer').length, before);
    const items = JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items;
    assert.equal(items.find((i) => i.id === 'GM1').phase, 'grilling');
    const b = (await (await send({ kind: 'item-message', key: 't/GM1', text: 'hi' })).json()).board;
    assert.deepEqual(b.owner.map((q) => [q.id, q.state, q.request.kind]), [['deeper', 'requested', 'grill-more'], ['proto', 'requested', 'prototype-request']]);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

test("a re-ask request on a resolved question is recorded, marks it pending in the topic's resolved questions and reads 're-ask requested' in the card's thread; one on a question that isn't resolved records nothing", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'K1', title: 'Again' }] }));
  const ask = (id, extra = {}) => ({ id, topic: 'item:t/K1', question: `${id}?`, options: [{ id: 'A', label: 'This' }], ...extra });
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [ask('done', { resolved: 'Picked A', resolved_at: '2026-10-23T10:00:00Z' }), ask('live')] }));
  const send = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const lines = () => eventLog(site);
  try {
    const before = lines().length;
    for (const question of ['live', 'gone']) {
      const r = await send({ kind: 'reask-request', key: 't/K1', question });
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, /isn’t resolved|no longer asked here/);
    }
    assert.equal(lines().length, before);
    const r = await send({ kind: 'reask-request', key: 't/K1', question: 'done' });
    await ok200(r);
    assert.deepEqual([lines().at(-1).kind, lines().at(-1).data], ['reask-request', { key: 't/K1', question: 'done' }]);
    const resolved = (await (await fetch(`${base}/api/questions?topic=${encodeURIComponent('item:t/K1')}`)).json()).questions;
    assert.deepEqual(resolved.map((q) => [q.id, q.reask?.ts === lines().at(-1).ts]), [['done', true]]);
    const thread = (await (await fetch(`${base}/api/thread?key=t%2FK1`)).json()).map((m) => [m.text, Boolean(m.request)]);
    assert.deepEqual(thread, [['Re-ask requested', true]]);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});


test("one owner-answers request records every answer as one-by-one answers would, in one write, returning the board once, or on any it can't record records none and says why", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const ask = (id, key) => ({ id, topic: `item:${key}`, question: `${id}?`, options: [{ id: 'A', label: 'This' }] });
  const batch = (answers) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'owner-answers', answers }) });
  const lines = () => eventLog(site);
  await putWave(JSON.stringify({ items: [{ id: 'B1', title: 'Two questions', phase: 'grilling' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [ask('b1a', 't/B1'), ask('b1b', 't/B1')] }));
  try {
    const untouched = [fs.readFileSync(ownerFile, 'utf8'), lines().length];
    const refused = await batch([{ id: 'b1a', choice: 'A', note: '' }, { id: 'gone', choice: 'A', note: '' }]);
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /gone/);
    assert.deepEqual([fs.readFileSync(ownerFile, 'utf8'), lines().length], untouched);
    assert.equal((await batch([])).status, 400);
    assert.deepEqual([fs.readFileSync(ownerFile, 'utf8'), lines().length], untouched);

    const before = lines().length;
    const r = await batch([{ id: 'b1a', question: 'b1a?', choice: 'A', label: 'A. This', note: 'Bigger' }, { id: 'b1b', question: 'b1b?', choice: null, label: '', note: 'Rename it' }]);
    await ok200(r);
    const out = await r.json();
    const added = lines().slice(before);
    assert.deepEqual(added.map((e) => [e.kind, e.data]), [
      ['owner-answer', { id: 'b1a', question: 'b1a?', choice: 'A', label: 'A. This', note: 'Bigger' }],
      ['owner-answer', { id: 'b1b', question: 'b1b?', choice: null, label: '', note: 'Rename it' }]]);
    assert.deepEqual(out.ids, added.map((e) => e.id));
    await board.settled();
    const after = await (await fetch(`${base}/api/board`)).json();
    assert.equal(after.items.find((i) => i.id === 'B1').phase, 'discussing', 'a note-only answer leaves the task discussing too');
    assert.deepEqual(after.owner.filter((q) => q.topic === 'item:t/B1').map((q) => [q.id, q.state]), [], 'Send folds both answers');
    assert.equal(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items.find((q) => q.id === 'b1a').resolved, 'Answered');
    assert.deepEqual(after.ownerTopics.find((t) => t.id === 'item:t/B1').questions, ['b1a', 'b1b']);
    assert.equal(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items.find((q) => q.id === 'b1b').resolved, 'Answered with a note');
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-11-16-0300-send-answers-once-the-answers-are-written.md
test("Send answers once the answers are written and their questions resolved: the move to discussing follows, and the notes stay untouched", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const itemsFile = path.join(site, 'data', 'items.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await putWave(JSON.stringify({ items: [{ id: 'FAST1', title: 'Fast', phase: 'grilling' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'fast', topic: 'item:t/FAST1', question: 'fast?', options: [{ id: 'A', label: 'This' }] }] }));
  const card = () => JSON.parse(fs.readFileSync(itemsFile, 'utf8')).items.find((i) => i.id === 'FAST1');
  try {
    const r = await post({ kind: 'owner-answers', answers: [{ id: 'fast', question: 'fast?', choice: 'A', label: 'A. This', note: '' }] });
    await ok200(r);
    assert.equal((await r.json()).ids.length, 1);
    assert.equal(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items[0].resolved, 'Answered');
    await board.settled();
    assert.equal(card().plan, undefined, 'no notes are written');
    assert.equal(card().phase, 'discussing');
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

test('a Send of answers already recorded adds nothing and answers as sent', async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const lines = () => eventLog(site).filter((e) => e.kind === 'owner-answer' && e.data.id === 'once');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await putWave(JSON.stringify({ items: [{ id: 'ONCE1', title: 'Once' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'once', topic: 'item:t/ONCE1', question: 'once?', options: [{ id: 'A', label: 'This' }] }] }));
  try {
    const send = () => post({ kind: 'owner-answers', answers: [{ id: 'once', question: 'once?', choice: 'A', label: 'A. This', note: '' }] });
    await ok200(send());
    const again = await send();
    assert.equal(again.status, 200);
    assert.deepEqual((await again.json()).ids, []);
    await ok200(post({ kind: 'owner-answer', id: 'once', choice: 'A' }));
    assert.equal(lines().length, 1);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

test('board writes refuse cross-site requests and non-JSON bodies before their handlers run', async () => {
  const writes = () => eventLogText(site);
  const before = writes();
  // Each guard once here; hub/cross-site.test.mjs checks every header case.
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://other.example' }]) {
    const r = await fetch(`${base}/_claude/events`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ kind: 'ask', text: 'Refused' }),
    });
    assert.equal(r.status, 403, JSON.stringify(headers));
    assert.match(r.headers.get('content-type'), /^text\/plain/);
  }
  for (const p of ['/_claude/events', '/api/settings', '/api/try', '/api/rules', '/api/read', '/api/drafts']) {
    assert.equal((await fetch(base + p, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{' })).status, 403, p);
  }
  assert.equal((await fetch(`${base}/_claude/health`, { method: 'DELETE', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal(writes(), before);
  for (const headers of [{ 'sec-fetch-site': 'same-origin', origin: base }, {}]) {
    const r = await fetch(`${base}/_claude/events`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify({ kind: 'guard-check' }),
    });
    assert.equal(r.status, 200, JSON.stringify(headers));
  }
  await ok200(fetch(`${base}/_claude/events`, { headers: { origin: 'https://other.example' } }));
  await ok200(fetch(`${base}/_claude/health`, { method: 'HEAD', headers: { 'sec-fetch-site': 'cross-site' } }));
});

test('cross-site raw uploads are refused before a file is stored', async () => {
  const before = fs.existsSync(uploads()) ? fs.readdirSync(uploads()) : [];
  const r = await fetch(`${base}/api/upload`, {
    method: 'POST', headers: { 'content-type': 'text/plain', 'x-filename': 'refused.txt', origin: 'https://other.example' }, body: 'refused',
  });
  assert.equal(r.status, 403);
  assert.deepEqual(fs.existsSync(uploads()) ? fs.readdirSync(uploads()) : [], before);
});

test('a copied starter refuses cross-site writes and accepts same-origin JSON and Node callers', async () => {
  const root = path.join(home, 'starter');
  fs.cpSync(fileURLToPath(new URL('../starter', import.meta.url)), root, { recursive: true });
  const [port] = await freePorts();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(root, 'server.mjs')], { env: { ...process.env, KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', HOME: home, PORT: String(port), PREFIX: '/plain' } });
  try {
    await boardListening(server);
    const post = (headers, body = '{"kind":"message","text":"Hello"}') => fetch(`${url}/plain/_claude/events`, { method: 'POST', headers, body });
    for (const headers of [
      { 'content-type': 'application/json', origin: 'https://other.example' },
      { 'content-type': 'text/plain', origin: url },
    ]) assert.equal((await post(headers)).status, 403, JSON.stringify(headers));
    assert.equal(fs.existsSync(path.join(root, 'data')), false);
    for (const headers of [
      { 'content-type': 'application/json', origin: url },
      { 'content-type': 'application/json' },
    ]) assert.equal((await post(headers)).status, 200, JSON.stringify(headers));
    await ok200(fetch(`${url}/_claude/events`));
    assert.equal((await fetch(`${url}/_claude/health`, { method: 'DELETE', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await exited;
    }
  }
});

test('an upload is stored under data/uploads and served back with its type', async () => {
  const r = await upload('hello', '../../ my log.txt', 'text/plain');
  await ok200(r);
  const u = await r.json();
  assert.equal(u.name, '../../ my log.txt');
  assert.match(u.url, /^uploads\/\d+-my-log\.txt$/);
  assert.equal(path.dirname(u.path), uploads());
  assert.deepEqual([u.type, u.size], ['text/plain', 5]);
  const back = await fetch(`${base}/${u.url}`);
  assert.equal(back.status, 200);
  assert.match(back.headers.get('content-type'), /^text\/plain/);
  assert.equal(await back.text(), 'hello');
});

test('an upload over 20 MB is refused and leaves no file', async () => {
  const before = fs.readdirSync(uploads()).length;
  const r = await upload(new Uint8Array(20 * 1024 * 1024 + 1), 'big.bin', 'application/octet-stream');
  assert.equal(r.status, 413);
  assert.equal(fs.readdirSync(uploads()).length, before);
});

test('an upload over 20 MB that gives no length is refused too, and leaves no file', async () => {
  const before = fs.readdirSync(uploads()).length;
  // A stream is sent in chunks, with no content-length, and runs on well past the limit.
  const body = new Blob([new Uint8Array(20 * 1024 * 1024 + 1), new Uint8Array(4 * 1024 * 1024)]).stream();
  // duplex, which fetch needs for a stream, is not in RequestInit's type.
  const init = /** @type {any} */ ({ method: 'POST', headers: { 'x-filename': 'big.bin', 'content-type': 'application/octet-stream' }, body, duplex: 'half' });
  const r = await fetch(`${base}/api/upload`, init);
  assert.equal(r.status, 413);
  assert.match((await r.json()).error, /at most 20 MB/);
  assert.equal(fs.readdirSync(uploads()).length, before);
});

test('only stored uploads are served, never other files under data', async () => {
  for (const p of ['/uploads/..%2fowner.json', '/uploads/%2e%2e/owner.json', '/data/owner.json', '/uploads/.meta']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
});

test('a card with a message read or a prototype recorded for it stays in Todo with its Build', async () => {
  await putWave(JSON.stringify({ items: [{ id: 'W1', title: 'Messaged' }, { id: 'W2', title: 'Prototyped' }] }));
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await post('/_claude/events', { kind: 'item-message', key: 't/W1', text: 'Fix it' });
  const lanes = async () => (await (await fetch(`${base}/api/board`)).json()).items.filter((i) => i.id === 'W1' || i.id === 'W2').map((i) => [i.id, i.lane, i.buildable]).sort();
  assert.deepEqual(await lanes(), [['W1', 'todo', true], ['W2', 'todo', true]]);
  await editMessages(site, (messages) => { messages[id] = { read: new Date().toISOString(), taken: null, answered: null }; });
  fs.writeFileSync(path.join(site, 'data', 'prototypes.json'), JSON.stringify({ prototypes: [{ id: 'w2', topic: 'w2', title: 'W2', card: 't/W2', options: [{ key: 'A', label: 'One' }] }] }));
  try {
    assert.deepEqual(await lanes(), [['W1', 'todo', true], ['W2', 'todo', true]]);
  } finally {
    fs.rmSync(path.join(site, 'data', 'prototypes.json'));
  }
});

test("the pull starts a ready task's build in the board server, moving the task to In Progress reading starting and launching its builder with no event, and a refusal leaves it in Todo with the reason; a blocked one stays ready", async () => {
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const origin = path.join(home, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet', '-b', 'main');
  git(origin, 'config', 'user.name', 'Test');
  git(origin, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'base');
  const clone = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, clone);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { site: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't', github_login: 'Me' }));
  const hubSettings = path.join(home, '.claude', 'kickflip', 'settings.json');
  fs.writeFileSync(hubSettings, JSON.stringify({ tasksInProgress: 10 }));
  await putWave(JSON.stringify({ items: [
    { id: 'B1', title: 'feat: pulled', lane: 'todo', next: 'Start' }, { id: 'B2', title: 'feat: held', lane: 'todo', held: true, pick_up_at: '2099-01-01T00:00:00.000Z' }, { id: 'B3', title: 'feat: blocked', lane: 'todo', deps: ['B4'] }, { id: 'B4', title: 'feat: dep', lane: 'todo' },
    { id: 'B6', title: 'feat: leftover worktree', lane: 'todo' }, { id: 'B7', title: 'feat: leftover work', lane: 'todo' }, { id: 'B10', title: 'Held and grilled', lane: 'todo', held: true },
    { id: 'B11', title: 'Ready', lane: 'todo', phase: 'ready' }, { id: 'B12', title: 'Grilling', lane: 'todo', phase: 'grilling', unfiled: true }, { id: 'B13', title: 'Leftover work, prototyping', lane: 'todo', phase: 'prototyping' },
    { id: 'B14', title: 'feat: waits for a slot', lane: 'todo' },
  ] }));
  const wave = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8'));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const log = () => eventLog(site);
  const card = async (id) => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.id === id);
  const thread = (id) => fs.readFileSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse).filter((m) => m.kind !== 'audit');
  const worktree = path.join(home, '.claude', 'kickflip', 'worktrees', 'site', 'B1');
  const before = log().length;
  try {
    await pullBuild(board, site, 'B1');
    const record = JSON.parse(fs.readFileSync(path.join(site, 'data', 'agents', 'B1.json'), 'utf8'));
    assert.deepEqual([record.kind, record.label, record.dispatched, record.worktree], ['claude', 'Builder', 'hub', { path: worktree, branch: 'me/t/b1', repo: clone }]);
    assert.equal(git(worktree, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', 'HEAD'));
    assert.equal(wave().items.find((i) => i.id === 'B1').next, undefined);
    assert.deepEqual(log().slice(before).map((e) => e.kind), []);
    const started = await card('B1');
    assert.deepEqual([started.lane, started.storedLane, started.buildable, started.builder.progress, started.refusal], ['progress', 'progress', false, null, null]);

    // Grill leaves the owner's block alone.
    await ok200(post({ kind: 'grill-more', key: 't/B10' }));
    assert.deepEqual((await card('B10')).ownerBlock, { until: null });

    // docs/adr/2026-11-05-0802-todo-has-no-queue.md: a blocked task, by the owner or by another task, waits as it is.
    await pullBuild(board, site, 'B2', 'B3');
    const [held, blocked] = [await card('B2'), await card('B3')];
    assert.deepEqual([Boolean(held.ownerBlock), blocked.blockedBy.map((d) => d.ref)], [true, ['B4']]);
    for (const it of [held, blocked]) {
      assert.deepEqual([it.lane, it.storedLane, it.phase, it.builder, it.bumpedAt, it.refusal], ['todo', 'todo', 'ready', null, null, null], it.id);
      assert.equal(fs.existsSync(path.join(site, 'data', 'agents', `${it.id}.json`)), false, it.id);
      assert.equal(fs.existsSync(path.join(home, '.claude', 'kickflip', 'worktrees', 'site', it.id)), false, it.id);
    }
    assert.deepEqual(log().slice(before).map((e) => e.kind), ['grill-more']);

    const taken = path.join(home, '.claude', 'kickflip', 'worktrees', 'site', 'B4');
    fs.mkdirSync(taken, { recursive: true });
    await pullBuild(board, site, 'B4');
    const leftover = await card('B4');
    assert.deepEqual([leftover.lane, leftover.storedLane, leftover.refusal], ['todo', 'todo', `Couldn't start: --worktree: ${taken.replace(home, '~')} already exists; land or remove it first`]);
    assert.deepEqual(log().slice(before).map((e) => e.kind), ['grill-more']);

    // A leftover worktree holding no work is remade from the board's fetched main; one holding work still refuses.
    git(clone, 'fetch', '--quiet', 'origin');
    const leftover6 = path.join(home, '.claude', 'kickflip', 'worktrees', 'site', 'B6');
    const leftover7 = path.join(home, '.claude', 'kickflip', 'worktrees', 'site', 'B7');
    git(clone, 'worktree', 'add', '--quiet', '-b', 'B6', leftover6, 'origin/main');
    git(clone, 'worktree', 'add', '--quiet', '-b', 'B7', leftover7, 'origin/main');
    fs.writeFileSync(path.join(leftover7, 'a.txt'), 'changed\n');
    fs.writeFileSync(path.join(origin, 'b.txt'), 'b\n');
    git(origin, 'add', '-A');
    git(origin, 'commit', '--quiet', '-m', 'main moved');
    await pullBuild(board, site, 'B6');
    const remade = await card('B6');
    assert.deepEqual([remade.lane, remade.storedLane, remade.refusal], ['progress', 'progress', null]);
    assert.equal(git(leftover6, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', 'HEAD'));
    assert.deepEqual(thread('B6').map((m) => [m.who, m.text]), [['claude', 'Moved to In Progress: slot available'], ['claude', 'Remade its leftover worktree: it held no commits or changes']]);
    await pullBuild(board, site, 'B7');
    const kept = await card('B7');
    assert.deepEqual([kept.lane, kept.storedLane, kept.refusal], ['todo', 'todo', `Couldn't start: --worktree: ${leftover7.replace(home, '~')} holds 1 changed file; land or remove it first`]);

    // docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md: with every slot taken by a card In
    // Progress, the pull starts nothing: the card stays ready in Todo.
    const inProgress = (await (await fetch(`${base}/api/board`)).json()).items.filter((i) => i.lane === 'progress').length;
    fs.writeFileSync(hubSettings, JSON.stringify({ tasksInProgress: inProgress }));
    try {
      await pullBuild(board, site, 'B14');
      const waits = await card('B14');
      assert.deepEqual([waits.lane, waits.storedLane, waits.phase, waits.bumpedAt, waits.refusal], ['todo', 'todo', 'ready', null, null]);
      assert.equal(fs.existsSync(path.join(site, 'data', 'agents', 'B14.json')), false);

      // An older page's Build tap is refused with what to do, and recorded nowhere.
      const old = await post({ kind: 'card-build', key: 't/B14' });
      assert.deepEqual([old.status, await old.json()], [400, { error: 'This page is out of date, so nothing started. Reload it, then tap Start.' }]);
      assert.deepEqual([(await card('B14')).version, log().slice(before).map((e) => e.kind)], [waits.version, ['grill-more']]);
    } finally {
      fs.writeFileSync(hubSettings, JSON.stringify({ tasksInProgress: 10 }));
    }

    // docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md: an empty Start on a card
    // still grilling writes its keyed status line and stages the card, with no event and no build.
    const events = log().length;
    // docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: on a ready card,
    // which has had its Start, it answers 409 and the card stays ready.
    const ready = await post({ kind: 'item-message', key: 't/B11', text: '', intent: 'build' });
    assert.equal(ready.status, 409);
    assert.equal(wave().items.find((i) => i.id === 'B11').phase, 'ready');
    // docs/adr/2026-11-08-0900-ready-and-staging-moves-are-bare-status-lines.md: it stages the card, with "Marked as
    // staging" after the request line, and starts no build.
    for (const id of ['B12']) {
      await ok200(post({ kind: 'item-message', key: `t/${id}`, text: '', intent: 'build' }));
      const tapped = await card(id);
      assert.deepEqual([tapped.lane, tapped.storedLane, tapped.staging], ['todo', 'todo', true], id);
      assert.deepEqual([wave().items.find((i) => i.id === id).phase, 'unfiled' in wave().items.find((i) => i.id === id)], ['staging', false], id);
      assert.equal(fs.existsSync(path.join(site, 'data', 'agents', `${id}.json`)), false, id);
      // A pull refused on it posts its refusal once; the tap's own line is what this reads.
      assert.deepEqual(thread(id).filter((m) => m.line !== 'build-refused').map((m) => [m.who, m.command, m.text]), [['claude', 'staged', 'Marked as staged']], id);
    }
    assert.deepEqual(log().slice(events).map((e) => e.kind), []);
  } finally {
    fs.rmSync(manifest);
    fs.rmSync(hubSettings);
    fs.rmSync(path.join(site, 'data', 'agents'), { recursive: true, force: true });
    fs.rmSync(path.join(home, '.claude', 'kickflip', 'worktrees'), { recursive: true, force: true });
  }
});

// docs/adr/2026-11-07-0700-staging-then-ready.md
test("a Start message stages a Todo card where it is, its words left out of the notes and its open questions skipped; a message moves no card, and a request takes a staged or ready one to its own phase", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'IMP1', title: 'Start', held: true }, { id: 'IMPR1', title: 'Reply', phase: 'grilling' }, { id: 'IMPR2', title: 'Ready reply', phase: 'ready', held: true }, { id: 'IMPR3', title: 'Staged reply', phase: 'staging' },
    ...['staging', 'ready'].flatMap((phase) => ['grill-more', 'prototype-request', 'visual-request'].map((kind) => ({ id: `${phase}-${kind}`, title: 'Asked', phase, held: true }))) ] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'impq1', topic: 'item:t/IMP1', question: 'Which?', options: [{ id: 'A', label: 'This' }] }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const item = (id) => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === id);
  const log = () => eventLog(site);
  const footer = async (key) => (await (await fetch(`${base}/api/thread?key=${encodeURIComponent(key)}`)).json()).filter((m) => m.eventId).map((m) => [m.text, m.status]);
  try {
    const sent = await post({ kind: 'item-message', key: 't/IMP1', text: 'Use the blue', intent: 'build' });
    const card = sent.board.items.find((i) => i.id === 'IMP1');
    const staged = item('IMP1').staged_at;
    assert.ok(staged);
    assert.deepEqual([card.lane, card.ownerBlock !== null, card.staging, item('IMP1').held, item('IMP1').phase, item('IMP1').plan], ['todo', true, true, true, 'staging', undefined]);
    assert.equal(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).items[0].resolved, 'Skipped: you tapped Start');
    assert.deepEqual(log().filter((e) => e.kind === 'item-message').at(-1).data, { key: 't/IMP1', text: 'Use the blue', intent: 'build' });
    assert.deepEqual(await footer('t/IMP1'), [['Use the blue', 'Start']]);
    // The message comes first in the thread; the lines its tap caused follow it.
    const order = (await (await fetch(`${base}/api/thread?key=t%2FIMP1`)).json()).map((m) => m.text);
    assert.equal(order[0], 'Use the blue');
    assert.ok(order.length > 1);
    // A second Start while it is staging keeps the first time, and adds its words.
    await post({ kind: 'item-message', key: 't/IMP1', text: 'And the red', intent: 'build' });
    assert.equal(item('IMP1').staged_at, staged);
    assert.equal(item('IMP1').plan, undefined, 'the owner\'s words are in the thread, never copied into notes');

    const replied = await post({ kind: 'item-message', key: 't/IMPR1', text: 'Why blue?', intent: 'reply' });
    assert.deepEqual([replied.board.items.find((i) => i.id === 'IMPR1').lane, item('IMPR1').phase], ['todo', 'grilling']);
    assert.deepEqual(await footer('t/IMPR1'), [['Why blue?', undefined]]);
    // docs/adr/2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md: the message waits on the orchestrator.
    for (const [id, phase] of [['IMPR2', 'ready'], ['IMPR3', 'staging']]) {
      const { board } = await post({ kind: 'item-message', key: `t/${id}`, text: `Also the weekend, ${id}`, intent: 'reply' });
      assert.equal(item(id).phase, phase);
      assert.ok(board.items.find((i) => i.id === id).waits.some((w) => w?.kind === 'reply'), id);
    }
    // A request drops the staged or ready mark and owes its brief. A visual owes none and has no phase of its own: the
    // card is back in its conversation, which reads backlog while the owner wrote nothing on it.
    for (const from of ['staging', 'ready']) for (const [kind, phase, brief] of [['grill-more', 'grilling', 'grill'], ['prototype-request', 'prototyping', 'prototype'], ['visual-request', 'backlog', null]]) {
      const id = `${from}-${kind}`;
      const { id: event } = await post({ kind, key: `t/${id}` });
      assert.deepEqual([item(id).phase, item(id).staged_at, item(id).ready_at, item(id).briefs?.map((b) => [b.kind, b.tap]), item(id).visual_requests?.map((r) => r.id)],
        [phase, undefined, undefined, ...(brief ? [[[brief, true]], undefined] : [undefined, [event]])], id);
    }
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// docs/adr/2026-11-15-0110-an-implement-tap-stops-the-card-s-planners-and-stages-it.md
test("a Start tap on a card with a running grill, prototype or visual stops it and stages the card, its questions skipped and its chain ended", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const kinds = { IWG: 'grill', IWP: 'prototype', IWV: 'visual' };
  await putWave(JSON.stringify({ items: Object.keys(kinds).map((id) => ({ id, title: id, phase: { grill: 'grilling', prototype: 'prototyping', visual: 'discussing' }[kinds[id]] })) }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const item = (id) => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === id);
  const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  const children = {};
  for (const id of Object.keys(kinds)) {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
    children[id] = child;
    await new Promise((resolve) => child.once('spawn', resolve));
    fs.writeFileSync(path.join(site, 'data', 'agents', `${id}.json`), JSON.stringify({ kind: kinds[id], started: new Date().toISOString(), session: { pid: child.pid, at: new Date().toISOString() } }));
  }
  try {
    fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'iwq', topic: 'item:t/IWP', question: 'Which?', url: 'prototype-iw.html?q=iwq', options: [{ id: 'A', label: 'One' }] }] }));
    for (const id of Object.keys(kinds)) {
      const sent = await post({ kind: 'item-message', key: `t/${id}`, text: '', intent: 'build' });
      assert.deepEqual([sent.board.items.find((i) => i.id === id).staging, item(id).phase], [true, 'staging'], id);
      const record = JSON.parse(fs.readFileSync(path.join(site, 'data', 'agents', `${id}.json`), 'utf8'));
      assert.deepEqual([Boolean(record.done), record.note], [true, 'Stopped by your Start tap'], id);
      if (children[id].exitCode === null && children[id].signalCode === null) await new Promise((resolve) => children[id].once('exit', resolve));
      assert.equal(gone(children[id].pid), true, `${id}'s planner process stopped`);
    }
    const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    assert.equal(owner.items[0].resolved, 'Skipped: you tapped Start');
  } finally {
    for (const child of Object.values(children)) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    fs.writeFileSync(ownerFile, '{"items":[]}');
    fs.rmSync(path.join(site, 'data', 'agents'), { recursive: true, force: true });
  }
});

// docs/adr/2026-11-12-0700-reply-implement-marks-a-card-ready-to-implement.md
test("a Prototype, Grill or Visual tap ends the orchestrator's Start or Close mark on a card", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'OW1', title: 'One' }, { id: 'OW2', title: 'Two' }, { id: 'OW3', title: 'Three' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const itemsFile = path.join(site, 'data', 'items.json');
  const marked = (id) => JSON.parse(fs.readFileSync(itemsFile, 'utf8')).items.find((i) => i.id === id).waits_on_owner;
  const mark = (id, on) => {
    const f = JSON.parse(fs.readFileSync(itemsFile, 'utf8'));
    f.items.find((i) => i.id === id).waits_on_owner = { on, at: '2026-11-12T20:00:00Z' };
    fs.writeFileSync(itemsFile, JSON.stringify(f));
  };
  for (const [id, kind, on] of [['OW1', 'prototype-request', 'implement'], ['OW2', 'grill-more', 'close'], ['OW3', 'visual-request', 'implement']]) {
    mark(id, on);
    assert.equal(marked(id).on, on);
    const r = await post({ kind, key: `t/${id}` });
    assert.equal(marked(id), undefined, kind);
    assert.equal(r.board.items.find((i) => i.id === id).action, null, kind);
  }
});

// docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md
test("a thread message sent again with the same send id records once: the resend answers with the first event's id, and a Start resent stages once", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'SID1', title: 'Resent' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const log = () => eventLog(site).filter((e) => e.kind === 'item-message' && e.data.key === 't/SID1');
  const item = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'SID1');
  const first = await post({ kind: 'item-message', key: 't/SID1', text: 'Use the blue', intent: 'build', sendId: 's-1' });
  const again = await post({ kind: 'item-message', key: 't/SID1', text: 'Use the blue', intent: 'build', sendId: 's-1' });
  assert.ok(first.id);
  assert.equal(again.id, first.id);
  assert.ok(again.board);
  assert.deepEqual(log().map((e) => e.data), [{ key: 't/SID1', text: 'Use the blue', intent: 'build', sendId: 's-1' }]);
  assert.equal(item().plan, undefined);
  const other = await post({ kind: 'item-message', key: 't/SID1', text: 'Use the blue', sendId: 's-2' });
  assert.notEqual(other.id, first.id);
  assert.equal(log().length, 2);
});

// docs/adr/2026-12-02-0700-one-send-applies-once-even-when-two-copies-arrive-together.md
test("two copies of one send arriving together record once, whatever the kind: a message, a New task and a set of answers", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'SID3', title: 'Doubled' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const events = () => eventLog(site);
  const ownerFile = path.join(site, 'data', 'owner.json');
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'dblq', topic: 'item:t/SID3', question: 'which?', options: [{ id: 'A', label: 'This' }] }] }));
  const bodies = [
    { kind: 'item-message', key: 't/SID3', text: 'Twice at once', sendId: 'dbl-msg' },
    { kind: 'ask', text: 'A doubled new task', sendId: 'dbl-ask' },
    { kind: 'owner-answers', answers: [{ id: 'dblq', question: 'which?', choice: 'A', label: 'A. This', note: '', sendId: 'dbl-answers' }] },
  ];
  try {
    for (const body of bodies) {
      const sid = body.sendId ?? body.answers[0].sendId;
      const [a, b] = await Promise.all([post(body), post(body)]);
      assert.equal(a.error, undefined, body.kind);
      assert.equal(b.error, undefined, body.kind);
      assert.equal(events().filter((e) => e.data.sendId === sid).length, 1, body.kind);
    }
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); await heard(ownerFile); }
});

// docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
test("a reply-box tap sent again with the same send id records once, whatever its kind: a request and a Hold answer with the first event's id", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'SID2', title: 'Tapped' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const log = (kind) => eventLog(site).filter((e) => e.kind === kind && e.data.key === 't/SID2');
  for (const body of [{ kind: 'prototype-request', key: 't/SID2', sendId: 'p-1' }, { kind: 'card-hold', key: 't/SID2', hold: true, for: '1h', sendId: 'h-1' }]) {
    const first = await post(body);
    const again = await post(body);
    assert.ok(first.id, body.kind);
    assert.equal(again.id, first.id, body.kind);
    assert.equal(log(body.kind).length, 1, body.kind);
  }
});

// docs/adr/2026-11-13-2045-an-exact-repeat-within-30-seconds-is-skipped.md
test("an exact repeat of a message within 30 seconds is skipped, and one later or on another card is kept", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'RP1', title: 'One' }, { id: 'RP2', title: 'Two' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const log = () => eventLog(site).filter((e) => e.kind === 'item-message' && /^t\/RP/.test(e.data.key));
  clockSkewMs = -31_000;
  const first = await post({ kind: 'item-message', key: 't/RP1', text: 'Bump' });
  const again = await post({ kind: 'item-message', key: 't/RP1', text: 'Bump' });
  assert.equal(again.id, first.id);
  assert.ok(again.board);
  assert.equal(log().length, 1);
  await post({ kind: 'item-message', key: 't/RP2', text: 'Bump' });
  assert.equal(log().length, 2);
  clockSkewMs = 0;
  const later = await post({ kind: 'item-message', key: 't/RP1', text: 'Bump' });
  assert.notEqual(later.id, first.id);
  const ask = await post({ kind: 'ask', text: 'Release it' });
  assert.equal((await post({ kind: 'ask', text: 'Release it' })).id, ask.id);
});

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
test("an owner tap carries the card version it was drawn from: one whose card has moved since answers 409 with where the card is, and changes nothing", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'VT1', title: 'Readied', phase: 'ready', held: true }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const item = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'VT1');
  const tapEvents = () => eventLog(site).filter((e) => e.data?.key === 't/VT1');
  const card = async () => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/VT1');
  assert.equal((await card()).version, 'todo/ready');
  for (const body of [{ kind: 'item-message', key: 't/VT1', text: '', intent: 'build', version: 'todo/discussing', sendId: 'v-1' }, { kind: 'card-done', key: 't/VT1', version: 'todo/discussing' }]) {
    const r = await post(body);
    assert.equal(r.status, 409, body.kind);
    assert.match((await r.json()).error, /already ready.*nothing changed/, body.kind);
  }
  assert.deepEqual([item().phase, item().lane ?? 'todo', item().done, tapEvents().length], ['ready', 'todo', undefined, 0]);
  // A tap drawn from where the card is goes through.
  await ok200(post({ kind: 'card-hold', key: 't/VT1', hold: false, version: 'todo/ready' }));
  assert.equal(item().held, undefined);
  await putWave(JSON.stringify({ items: [{ id: 'VT1', title: 'Readied', phase: 'ready', held: true }] }));
});

// The original fault (#735): a ready card's bare Start staged it again. Start on a ready card changes nothing.
test("a bare Start on a ready card answers 409, already ready, and leaves it ready with no staged line", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'VT2', title: 'Ready', phase: 'ready', held: true }] }));
  const item = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'VT2');
  const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/VT2', text: '', intent: 'build', version: 'todo/ready', sendId: 'v-2' }) });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /already ready/);
  assert.deepEqual([item().phase, item().held], ['ready', true]);
  const thread = path.join(site, 'data', 'threads', 't__VT2.jsonl');
  assert.ok(!fs.existsSync(thread) || !/staged/.test(fs.readFileSync(thread, 'utf8')));
});

test("a bare Start on a staged card answers 409, already staged, and writes no second staged line", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'VT3', title: 'Staged', phase: 'staging', staged_at: '2026-11-01T00:00:00.000Z' }] }));
  const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/VT3', text: '', intent: 'build', sendId: 'v-3' }) });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /already staged/);
  const thread = path.join(site, 'data', 'threads', 't__VT3.jsonl');
  assert.ok(!fs.existsSync(thread) || !/staged/.test(fs.readFileSync(thread, 'utf8')));
});

// docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md
test("a resend of anything the board recorded under its sendId answers 200 and writes nothing, and /api/sent says whether it holds a sendId", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const threadFile = path.join(site, 'data', 'threads', 't__VT4.jsonl');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const sent = async (id, key) => (await (await fetch(`${base}/api/sent?id=${id}${key ? `&key=${encodeURIComponent(key)}` : ''}`)).json()).recorded;
  const events = () => eventLog(site);
  const staged = () => fs.readFileSync(threadFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.command === 'staged');
  await putWave(JSON.stringify({ items: [{ id: 'VT4', title: 'Talked', phase: 'discussing' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'vt4q', topic: 'item:t/VT4', question: 'which?', options: [{ id: 'A', label: 'This' }] }] }));
  try {
    assert.deepEqual([await sent('vt4-implement', 't/VT4'), await sent('vt4-reply'), await sent('vt4-answers')], [false, false, false]);

    const before = events().length;
    const reply = { kind: 'item-message', key: 't/VT4', text: 'Use the blue', sendId: 'vt4-reply' };
    await ok200(post(reply));
    await ok200(post(reply));
    const answers = { kind: 'owner-answers', answers: [{ id: 'vt4q', question: 'which?', choice: 'A', label: 'A. This', note: '', sendId: 'vt4-answers' }] };
    await ok200(post(answers));
    await ok200(post(answers));
    assert.deepEqual(events().slice(before).map((e) => [e.kind, e.data.sendId]), [['item-message', 'vt4-reply'], ['owner-answer', 'vt4-answers']]);
    assert.deepEqual([await sent('vt4-reply'), await sent('vt4-answers'), await sent('vt4-other', 't/VT4')], [true, true, false]);
    // A bare Start writes no event, only its staged line, which carries the sendId.
    const implement = { kind: 'item-message', key: 't/VT4', text: '', intent: 'build', sendId: 'vt4-implement' };
    await ok200(post(implement));
    await ok200(post(implement));
    assert.deepEqual(staged().map((m) => m.sendId), ['vt4-implement']);
    assert.deepEqual([await sent('vt4-implement', 't/VT4'), await sent('vt4-implement')], [true, false], "a thread line is looked up in the card's thread");
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); await heard(ownerFile); }
});

// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
test('what waits on the owner pushes nothing', async () => {
  const before = pushes().length;
  const mark = { on: 'implement', at: '2026-11-15T00:25:16Z', phase: 'discussing', lane: 'todo' };
  await putWave(JSON.stringify({ items: [{ id: 'CL1', title: 'Closed', phase: 'discussing', waits_on_owner: mark }] }));
  assert.deepEqual(pushes().slice(before).filter((c) => flag(c, 'kind') === 'action'), [], 'Tap Start pushes nothing');
  await putWave(JSON.stringify({ items: [] }));
});

test("a hidden thread message leaves the item's thread", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'A1', title: 'One' }] }));
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await post('/_claude/events', { kind: 'item-message', key: 't/A1', text: 'Fix it' });
  const thread = async () => (await (await fetch(`${base}/api/thread?key=t%2FA1`)).json()).map((m) => [m.eventId, m.state]);
  assert.deepEqual(await thread(), [[id, 'waiting']]);
  await hide([id]);
  assert.deepEqual(await thread(), []);
});

test("a new task is a New T-<n> card from the moment it arrives, whose thread holds the ask, its thread and the owner's replies to it", async () => {
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await post('/_claude/events', { kind: 'ask', text: 'Fix the header' });
  const thread = async (key) => (await (await fetch(`${base}/api/thread?key=${encodeURIComponent(key)}`)).json()).map((m) => [m.eventId ?? m.link, m.text, m.state]);
  const board = async () => (await fetch(`${base}/api/board`)).json();
  const card = async () => (await board()).items.find((i) => i.kind === 'ask' && i.id === id);
  // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md
  const filed = (await board()).moved[`ask:${id}`];
  const arrived = (await board()).items.find((i) => i.key === filed);
  assert.deepEqual([await card(), arrived.kind, arrived.title, arrived.lane, arrived.isNew, arrived.ask.state], [undefined, 'work', 'Fix the header', 'todo', true, 'waiting']);
  assert.deepEqual(await thread(filed), [[id, 'Fix the header', 'waiting']]);
  await putWave(JSON.stringify({ items: [{ id: 'AK2', title: 'Header', from_ask: id }] }));
  const reply = await post('/_claude/events', { kind: 'item-message', key: `ask:${id}`, text: 'Also the footer' });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'threads', `ask__${id}.jsonl`), JSON.stringify({ ts: new Date(Date.now() + 60000).toISOString(), who: 'claude', text: 'Footer too.' }) + '\n');
  // A card's thread comes from the board build, which reads a write once the server is told of it
  // (docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md).
  const now = new Date().toISOString();
  await editMessages(site, (messages) => { for (const said of [id, reply.id]) messages[said] = { read: now, taken: now, answered: { at: now, by: 'thread' } }; });
  await heard(path.join(site, 'data', 'threads', `ask__${id}.jsonl`), path.join(site, 'data', 'messages.json'));
  assert.deepEqual(await thread(`ask:${id}`), [[id, 'Fix the header', 'answered'], ['#selectedCard=t%2FAK2', 'Became AK2', undefined], [reply.id, 'Also the footer', 'answered'], [null, 'Footer too.', undefined]]);
  assert.deepEqual([await card(), (await board()).moved], [undefined, { [`ask:${id}`]: 't/AK2' }]);
  assert.deepEqual(await thread('t/AK2'), [[id, 'Fix the header', 'answered'], [reply.id, 'Also the footer', 'answered'], [null, 'Footer too.', undefined]]);
});

test("a Quick build ask carries quick: true to the session, and its thread holds only the ask; a card's Grill and Prototype taps read as request entries", async () => {
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await post('/_claude/events', { kind: 'ask', text: 'Add a badge', quick: true });
  const logged = eventLog(site).find((e) => e.id === id);
  assert.deepEqual(logged.data, { text: 'Add a badge', quick: true });
  const thread = async (key) => (await (await fetch(`${base}/api/thread?key=${encodeURIComponent(key)}`)).json()).map((m) => [m.text, Boolean(m.request)]);
  const arrived = (await (await fetch(`${base}/api/board`)).json()).moved[`ask:${id}`];
  assert.deepEqual(await thread(arrived), [['Add a badge', false]]);
  // The ask arrived as a New card; Q1 stands in for the card it is sorted into.
  const filed = JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8'));
  assert.deepEqual(filed.items.filter((i) => i.from_ask === id).map((i) => i.title), ['Add a badge']);
  const wave = { ...filed, items: filed.items.filter((i) => i.from_ask !== id) };
  await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'Q1', title: 'Badge', from_ask: id }] }));
  const taps = [await post('/_claude/events', { kind: 'grill-more', key: 't/Q1' }), await post('/_claude/events', { kind: 'prototype-request', key: 't/Q1' })];
  assert.deepEqual((await thread('t/Q1')).filter(([, request]) => request), [['Grill requested', true], ['Prototype requested', true]]);
  const card = (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/Q1');
  assert.deepEqual([card.grilling, card.prototyping], [true, true]);
  await hide([id, ...taps.map((e) => e.id)]);
  await putWave(JSON.stringify(wave));
  fs.rmSync(path.join(site, 'data', 'agents'), { recursive: true, force: true });
});

// docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
test("a new task sent from its Prototype, Grill or Visual carries its request: its card owes that kind's brief, or the picture, with the task's text, and the ask reads the request in its footer", async () => {
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const before = fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8');
  const sent = [];
  for (const request of ['prototype', 'grill', 'visual']) {
    const { id } = await post('/_claude/events', { kind: 'ask', text: `Draw the ${request}`, request });
    sent.push(id);
    const card = JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.from_ask === id);
    if (request === 'visual') assert.deepEqual([card.briefs, card.visual_requests.map((r) => [r.id, r.text])], [undefined, [[id, 'Draw the visual']]]);
    else {
      const owed = card.briefs.find((b) => b.kind === request);
      assert.deepEqual([owed.tap, owed.asks ?? [owed.ask]], [true, [{ text: `Draw the ${request}` }]], request);
    }
    const key = (await (await fetch(`${base}/api/board`)).json()).moved[`ask:${id}`];
    const shown = (await (await fetch(`${base}/api/thread?key=${encodeURIComponent(key)}`)).json()).find((m) => m.eventId === id);
    assert.deepEqual([shown.text, shown.status], [`Draw the ${request}`, { prototype: 'Prototype requested', grill: 'Grill requested', visual: 'Visual requested' }[request]]);
  }
  await hide(sent);
  await putWave(before);
});

test("a work card's Hold, Resume and Done apply at once from their events, a Hold's chosen time with them", async () => {
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const work = async () => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/AK2');
  assert.deepEqual(await work().then((c) => [c.lane, c.ownerBlock, c.finishable]), ['todo', null, true]);
  const filed = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'AK2');
  const said = () => fs.readFileSync(path.join(site, 'data', 'threads', 't__AK2.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((m) => m.who === 'love').map((m) => m.text);
  const keys = () => fs.readFileSync(path.join(site, 'data', 'threads', 't__AK2.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((m) => m.who === 'love').map((m) => m.command);
  await post('/_claude/events', { kind: 'card-hold', key: 't/AK2', hold: true, for: '1h' });
  assert.ok((await work()).ownerBlock.until);
  assert.equal(filed().held, true);
  await post('/_claude/events', { kind: 'card-hold', key: 't/AK2', hold: false });
  assert.equal((await work()).ownerBlock, null);
  const before = Date.now();
  await post('/_claude/events', { kind: 'card-hold', key: 't/AK2', hold: true, for: '3h' });
  const timed = await work();
  assert.equal(timed.blocked, true);
  assert.ok(Math.abs(Date.parse(timed.ownerBlock.until) - before - 3 * 3_600_000) < 60_000);
  const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
  await post('/_claude/events', { kind: 'card-hold', key: 't/AK2', hold: true, for: at });
  assert.equal((await work()).ownerBlock.until, at);
  assert.deepEqual([filed().held, filed().pick_up_at], [true, at]);
  // [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md): Forever and no choice at all are refused.
  const refuse = (choice) => fetch(base + '/_claude/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-hold', key: 't/AK2', hold: true, for: choice }) });
  for (const choice of [new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 31 * 86_400_000).toISOString(), 'soon', 'forever', undefined]) {
    const refused = await refuse(choice);
    assert.deepEqual([refused.status, (await refused.json()).error], [400, 'A block needs an end: a time in the next 30 days, or what it waits on.'], choice);
  }
  assert.equal((await work()).ownerBlock.until, at);
  const sent = eventLog(site).filter((e) => e.kind === 'card-hold').slice(-2).map((e) => e.data);
  assert.deepEqual(sent, [{ key: 't/AK2', hold: true, until: timed.ownerBlock.until }, { key: 't/AK2', hold: true, until: at }]);
  await post('/_claude/events', { kind: 'card-hold', key: 't/AK2', hold: false });
  await post('/_claude/events', { kind: 'card-done', key: 't/AK2' });
  assert.deepEqual(await work().then((c) => [c.lane, c.finishable]), ['done', false]);
  assert.deepEqual([filed().lane, typeof filed().closed_at, filed().held], ['done', 'string', undefined]);
  const lines = said();
  // docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md: each tap's line is keyed.
  assert.deepEqual([lines[1], lines.slice(4)], ['Unblocked', ['Unblocked', 'Marked done']]);
  for (const at of [0, 2, 3]) assert.match(lines[at], /^Blocked until [^.]+$/);
  assert.deepEqual(keys(), ['hold', 'resume', 'hold', 'hold', 'resume', 'done']);
});

// docs/adr/2026-11-03-0500-every-owner-tap-the-server-can-apply-draws-at-once.md
test("the events POST answers with the board as the tap left it, so a bump, unbump, Hold and Done each draw from the one round trip", async () => {
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const todo = (board) => board.items.filter((i) => i.lane === 'todo').map((i) => [i.id, Boolean(i.bumpedAt)]);
  await putWave(JSON.stringify({ items: [{ id: 'C1', title: 'One' }, { id: 'C2', title: 'Two' }] }));
  const first = await (await fetch(`${base}/api/board`)).json();
  const bottom = todo(first).at(-1)[0];
  const bumped = await post({ kind: 'card-bump', key: `t/${bottom}` });
  assert.match(bumped.id, /\S/);
  assert.deepEqual(todo(bumped.board)[0], [bottom, true]);
  assert.ok(bumped.board.generatedAt >= first.generatedAt);
  const unbumped = await post({ kind: 'card-unbump', key: `t/${bottom}`, sendId: 'unbump-1' });
  assert.deepEqual(todo(unbumped.board), todo(first));
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: each leaves the owner's line
  // on the card, the unbump's carrying its sendId, so the page's sending line gives way to it.
  const thread = await (await fetch(`${base}/api/thread?key=t/${bottom}`)).json();
  assert.deepEqual(thread.filter((m) => m.command).slice(-2).map((m) => [m.text, m.who, m.command, m.sendId ?? null]),
    [['Bumped to top of lane', 'love', 'bumped', null], ['Unbumped', 'love', 'unbumped', 'unbump-1']]);
  const held = await post({ kind: 'card-hold', key: 't/C1', hold: true, for: '1h' });
  assert.ok(held.board.items.find((i) => i.id === 'C1').ownerBlock.until);
  const done = await post({ kind: 'card-done', key: 't/C2' });
  assert.equal(done.board.items.find((i) => i.id === 'C2').lane, 'done');
  const said = await post({ kind: 'message', text: 'Hello' });
  assert.deepEqual(Object.keys(said).sort(), ['board', 'id']);
});

// docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md
test("a Hold or Done whose item file couldn't be written is refused with why and records no event, as is one on a card already in Done", async () => {
  const wave = path.join(site, 'data', 'items.json');
  await putWave(JSON.stringify({ items: [{ id: 'HD1', title: 'One' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const logged = () => eventLog(site).length;
  const before = logged();
  // The item file as the server's own passes on the new card left it.
  const written = fs.readFileSync(wave, 'utf8');
  // The item file's write makes a temp file named for that write alone in its folder; a folder that takes no new file fails it.
  const folder = path.join(site, 'data');
  fs.chmodSync(folder, 0o555);
  try {
    for (const tap of [{ kind: 'card-hold', key: 't/HD1', hold: true, for: '1h' }, { kind: 'card-done', key: 't/HD1' }]) {
      const [status, out] = await post(tap);
      assert.equal(status, 500, tap.kind);
      assert.match(out.error, /^Couldn’t write HD1 to its item file: EACCES/, tap.kind);
    }
  } finally { fs.chmodSync(folder, 0o755); }
  assert.equal(logged(), before);
  assert.equal(fs.readFileSync(wave, 'utf8'), written);
  const landed = { id: 'HD1', title: 'One', lane: 'done', closed_at: '2026-11-01T00:00:00.000Z', prs: [{ number: 7, merged_at: '2026-11-01T00:00:00.000Z' }] };
  // A merged card waiting on its owner step closes on the owner's Done, its PR staying merged.
  await putWave(JSON.stringify({ items: [{ ...landed, owner_step: 'Tag the first release' }] }));
  const [status, out] = await post({ kind: 'card-done', key: 't/HD1' });
  assert.equal(status, 200, out.error);
  assert.equal(out.board.items.find((i) => i.id === 'HD1').lane, 'done');
  assert.deepEqual((({ lane, owner_step, prs }) => [lane, owner_step, prs[0].merged_at])(JSON.parse(fs.readFileSync(wave, 'utf8')).items[0]), ['done', undefined, landed.prs[0].merged_at]);
  await putWave(JSON.stringify({ items: [landed] }));
  const stepped = logged();
  assert.deepEqual(await post({ kind: 'card-done', key: 't/HD1' }), [400, { error: 'HD1 is already in Done, so its item file stays as it is.' }]);
  assert.equal(logged(), stepped);
  assert.deepEqual(await post({ kind: 'card-hold', key: 't/HD1', hold: true, for: '1h' }), [400, { error: 'HD1 is already in Done, so its item file stays as it is.' }]);
});

// docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
test("a Reopen moves a Done card back to In Review with its line, records card-reopen and wakes nobody; one on a card not in Done is refused and records nothing", async () => {
  const wave = path.join(site, 'data', 'items.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const logged = () => eventLogText(site).split('\n').filter(Boolean);
  await putWave(JSON.stringify({ items: [
    { id: 'RO1', title: 'One', lane: 'done', phase: 'merged', lane_at: '2026-11-01T00:00:00.000Z', closed_at: '2026-11-01T00:00:00.000Z' },
    { id: 'RO2', title: 'Two', lane: 'progress', lane_at: '2026-11-01T00:00:00.000Z' },
  ] }));
  const [status, out] = await post({ kind: 'card-reopen', key: 't/RO1' });
  assert.equal(status, 200, out.error);
  const card = out.board.items.find((i) => i.id === 'RO1');
  assert.deepEqual([card.lane, card.reopened], ['review', true]);
  const stored = JSON.parse(fs.readFileSync(wave, 'utf8')).items[0];
  assert.deepEqual([stored.lane, Boolean(stored.reopened_at)], ['review', true]);
  assert.equal(JSON.parse(logged().at(-1)).kind, 'card-reopen');
  const thread = fs.readFileSync(path.join(site, 'data', 'threads', 't__RO1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(thread.map((m) => m.text), ['Reopened', 'Moved to In Review: you reopened it']);
  await board.settled();
  const before = logged().length;
  for (const key of ['t/RO1', 't/RO2']) assert.deepEqual(await post({ kind: 'card-reopen', key }), [400, { error: `${key.slice(2)} isn’t in Done, so there is nothing to reopen.` }]);
  assert.equal(logged().length, before);
});

test("a Cancel on a staged or ready Todo card moves it back to backlog, or to discussing once the owner wrote on it, with its line, records card-cancel; one on any other card is refused and records nothing", async () => {
  const wave = path.join(site, 'data', 'items.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const logged = () => eventLogText(site).split('\n').filter(Boolean);
  const cancelled = () => logged().map((l) => JSON.parse(l)).filter((e) => e.kind === 'card-cancel');
  await putWave(JSON.stringify({ items: [
    { id: 'CA1', title: 'One', lane: 'todo', phase: 'staging', staged_at: '2026-11-01T00:00:00.000Z', lane_at: '2026-11-01T00:00:00.000Z' },
    { id: 'CA2', title: 'Two', lane: 'todo', phase: 'ready', talked_at: '2026-11-01T00:00:00.000Z', ready_at: '2026-11-01T00:00:00.000Z', lane_at: '2026-11-01T00:00:00.000Z' },
    { id: 'CA3', title: 'Three', lane: 'todo', phase: 'discussing', lane_at: '2026-11-01T00:00:00.000Z' },
  ] }));
  for (const [id, phase] of [['CA1', 'backlog'], ['CA2', 'discussing']]) {
    const [status, out] = await post({ kind: 'card-cancel', key: `t/${id}` });
    assert.equal(status, 200, out.error);
    const card = out.board.items.find((i) => i.id === id);
    assert.deepEqual([card.lane, card.phase], ['todo', phase]);
    const stored = JSON.parse(fs.readFileSync(wave, 'utf8')).items.find((i) => i.id === id);
    assert.deepEqual([stored.phase, stored.staged_at, stored.ready_at], [phase, undefined, undefined]);
    const thread = fs.readFileSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(thread.some((m) => m.text === 'Cancelled Start'));
    assert.ok(cancelled().some((e) => e.data.key === `t/${id}`));
    assert.equal(stored.waits_on_owner.on, 'implement');
  }
  await board.settled();
  const before = cancelled().length;
  assert.deepEqual(await post({ kind: 'card-cancel', key: 't/CA3' }), [400, { error: 'CA3 isn’t staged or ready, so there is no Start to cancel.' }]);
  assert.equal(cancelled().length, before);
});

// docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
test("a Done, Block, Unblock, Reopen or Cancel with the thread box's text posts it as the owner's message before the tap's line; an empty box posts the line alone", async () => {
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const threadOf = async (id) => (await fetch(`${base}/api/thread?key=t/${id}`)).json();
  const messages = () => eventLogText(site).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'item-message' && /^t\/BX/.test(e.data.key));
  const stamp = '2026-11-01T00:00:00.000Z';
  await putWave(JSON.stringify({ items: [
    { id: 'BX1', title: 'One', lane: 'progress', lane_at: stamp },
    { id: 'BX2', title: 'Two', lane: 'progress', lane_at: stamp },
    { id: 'BX3', title: 'Three', lane: 'done', phase: 'merged', lane_at: stamp, closed_at: stamp },
    { id: 'BX4', title: 'Four', lane: 'todo', phase: 'staging', staged_at: stamp, lane_at: stamp },
    { id: 'BX5', title: 'Five', lane: 'progress', lane_at: stamp },
  ] }));
  const taps = /** @type {[string, any, string][]} */ ([['BX1', { kind: 'card-done' }, 'Marked done'], ['BX2', { kind: 'card-hold', hold: true, for: '1h' }, 'Blocked until'], ['BX3', { kind: 'card-reopen' }, 'Reopened'], ['BX4', { kind: 'card-cancel' }, 'Cancelled Start']]);
  for (const [id, tap, line] of taps) {
    const [status, out] = await post({ ...tap, key: `t/${id}`, text: `note for ${id}`, files: ['u/a.png'] });
    assert.equal(status, 200, out.error);
    const thread = await threadOf(id);
    const at = (text) => thread.findIndex((m) => m.text.startsWith(text));
    assert.ok(at(`note for ${id}`) >= 0 && at(`note for ${id}`) < at(line), `${id}: the message comes before "${line}"`);
    assert.deepEqual(thread[at(`note for ${id}`)].files, ['u/a.png'], id);
  }
  // Unblock follows the Block of BX2.
  const [unblocked] = await post({ kind: 'card-hold', key: 't/BX2', hold: false, text: 'back on' });
  assert.equal(unblocked, 200);
  assert.deepEqual(messages().map((e) => e.data.text), ['note for BX1', 'note for BX2', 'note for BX3', 'note for BX4', 'back on']);
  assert.ok((await threadOf('BX2')).some((m) => m.text === 'back on'));
  const before = messages().length;
  const [status] = await post({ kind: 'card-hold', key: 't/BX5', hold: true, for: '1h', text: '' });
  assert.equal(status, 200);
  assert.equal(messages().length, before, 'an empty box says nothing');
  assert.match((await threadOf('BX5'))[0].text, /^Blocked until /);
});

// [A tap's message names the tap it came with](../docs/adr/2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)
test("a tap's message names the tap it came with, and a tap that fails after its message is stored, sent again, stores no second one", async () => {
  const wave = path.join(site, 'data', 'items.json');
  const stamp = '2026-11-01T00:00:00.000Z';
  const open = { talked_at: stamp, lane_at: stamp };
  await putWave(JSON.stringify({ items: [
    { id: 'SW1', title: 'One', lane: 'progress', ...open },
    { id: 'SW2', title: 'Two', lane: 'progress', ...open },
    { id: 'SW3', title: 'Three', lane: 'progress', held: { at: stamp }, ...open },
    { id: 'SW4', title: 'Four', lane: 'done', phase: 'merged', closed_at: stamp, ...open },
    { id: 'SW5', title: 'Five', lane: 'todo', phase: 'staging', staged_at: stamp, ...open },
    { id: 'SW6', title: 'Six', lane: 'progress', ...open },
  ] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const said = async (id) => (await (await fetch(`${base}/api/thread?key=t/${id}`)).json()).filter((m) => m.kind === 'item-message').map((m) => [m.text, m.saidWith, m.sendId]);
  const recorded = async (id, sendId) => (await (await fetch(`${base}/api/sent?id=${sendId}&key=t/${id}`)).json()).recorded;
  // The day's event log and the replies folder are there before the folder takes no new file.
  await post({ kind: 'item-message', key: 't/SW6', text: 'first' });
  const taps = /** @type {[string, any][]} */ ([['SW1', { kind: 'card-done' }], ['SW2', { kind: 'card-hold', hold: true, for: '1h' }], ['SW3', { kind: 'card-hold', hold: false }], ['SW4', { kind: 'card-reopen' }], ['SW5', { kind: 'card-cancel' }]]);
  for (const [id, tap] of taps) {
    const sendId = `with-${id}`;
    const body = { ...tap, key: `t/${id}`, text: `note for ${id}`, sendId };
    const folder = path.dirname(wave);
    // A Reopen writes its line, which records the tap, ahead of the item file, so it is never half-sent here.
    if (id !== 'SW4') {
      fs.chmodSync(folder, 0o555);
      try { assert.equal((await post(body))[0], 500, id); } finally { fs.chmodSync(folder, 0o755); }
      assert.deepEqual(await said(id), [[`note for ${id}`, sendId, undefined]], `${id}: its words are stored`);
      assert.equal(await recorded(id, sendId), false, `${id}: the tap itself is not recorded`);
    }
    const [status, out] = await post(body);
    assert.equal(status, 200, out.error);
    assert.deepEqual(await said(id), [[`note for ${id}`, sendId, undefined]], `${id}: said once`);
    assert.equal(await recorded(id, sendId), true, id);
  }
});

// [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
test("a Block with words blocks the card until them, said once in its line; its Unblock with the box's text says that, then clears them", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'BU1', title: 'One', phase: 'discussing' }] }));
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 't/BU1', ...body }) }).then(async (r) => [r.status, await r.json()]);
  const said = async () => (await (await fetch(`${base}/api/thread?key=t/BU1`)).json()).filter((m) => m.who === 'love').map((m) => m.text);
  const [, blocked] = await post({ kind: 'card-block', until: 'the API ships', on: true });
  const card = (out) => out.board.items.find((i) => i.id === 'BU1');
  assert.deepEqual([card(blocked).condition, card(blocked).blocked, card(blocked).ownerBlock, card(blocked).footer.map((e) => e.tail)], ['the API ships', true, null, ['blocked until the API ships']]);
  assert.deepEqual(await said(), ['Blocked until the API ships']);
  const [, freed] = await post({ kind: 'card-block', until: '', on: false, text: 'It shipped' });
  assert.deepEqual([card(freed).condition, card(freed).blocked], [null, false]);
  assert.deepEqual(await said(), ['Blocked until the API ships', 'It shipped', 'Cleared blocked until the API ships']);
});

// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md
test("a tag pick is one events POST that writes the tag to the card's item file, a Done card's included, with its line and no event; a pick that changes nothing is refused", async () => {
  const wave = path.join(site, 'data', 'items.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const logged = () => eventLogText(site).split('\n').filter(Boolean);
  await putWave(JSON.stringify({ items: [
    { id: 'TG1', title: 'One', lane: 'done', closed_at: '2026-11-01T00:00:00.000Z', lane_at: '2026-11-01T00:00:00.000Z' },
  ] }));
  await board.settled();
  const before = logged().length;
  const [status, out] = await post({ kind: 'card-tag', key: 't/TG1', tag: ' dark  mode ', on: true, sendId: 'tag-1' });
  assert.equal(status, 200, out.error);
  assert.deepEqual(out.board.items.find((i) => i.id === 'TG1').tags, ['dark mode']);
  assert.deepEqual(JSON.parse(fs.readFileSync(wave, 'utf8')).items.find((i) => i.id === 'TG1').tags, ['dark mode']);
  const thread = fs.readFileSync(path.join(site, 'data', 'threads', 't__TG1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(thread.some((m) => m.command === 'tagged' && m.text === 'Tagged dark mode' && m.who === 'love' && m.sendId === 'tag-1'));
  assert.equal(logged().length, before, 'a tag wakes no session');
  assert.deepEqual(await post({ kind: 'card-tag', key: 't/TG1', tag: 'Dark Mode', on: true }), [400, { error: 'TG1 already carries the tag Dark Mode, so nothing changed.' }]);
  const [off] = await post({ kind: 'card-tag', key: 't/TG1', tag: 'dark mode', on: false });
  assert.equal(off, 200);
  assert.equal('tags' in JSON.parse(fs.readFileSync(wave, 'utf8')).items.find((i) => i.id === 'TG1'), false);
});

// docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
test("a link's pick or × is one events POST that links or unlinks both cards, with the owner's line in each thread and no event; one that changes nothing, links a card to itself or names no card is refused", async () => {
  const wave = path.join(site, 'data', 'items.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  // Only the kind a link could write: the board's own waits lines, written on its own clock, don't count.
  const logged = () => eventLog(site).filter((e) => e.kind === 'card-relate');
  const thread = (id) => fs.readFileSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const stored = (id) => JSON.parse(fs.readFileSync(wave, 'utf8')).items.find((i) => i.id === id);
  await putWave(JSON.stringify({ items: [
    { id: 'RL1', title: 'One' },
    { id: 'RL2', title: 'Two', lane: 'done', closed_at: '2026-11-01T00:00:00.000Z', lane_at: '2026-11-01T00:00:00.000Z' },
    { id: 'RL3', title: 'Three', related: ['t/RL1'] },
  ] }));
  await board.settled();
  const before = logged().length;
  const [status, out] = await post({ kind: 'card-relate', key: 't/RL1', other: 't/RL2', on: true, sendId: 'rel-1' });
  assert.equal(status, 200, out.error);
  assert.deepEqual(out.board.items.find((i) => i.id === 'RL1').related.map((l) => l.key).sort(), ['t/RL2', 't/RL3']);
  assert.deepEqual(out.board.items.find((i) => i.id === 'RL2').related.map((l) => l.key), ['t/RL1']);
  assert.deepEqual(stored('RL1').related, ['t/RL2']);
  assert.ok(thread('RL1').some((m) => m.command === 'related' && m.card === 't/RL2' && m.who === 'love' && m.sendId === 'rel-1'));
  assert.ok(thread('RL2').some((m) => m.command === 'related' && m.card === 't/RL1' && m.who === 'love'));
  assert.equal(logged().length, before, 'a link wakes no session');
  assert.deepEqual(await post({ kind: 'card-relate', key: 't/RL2', other: 't/RL1', on: true }), [400, { error: 'RL2 is already related to RL1, so nothing changed.' }]);
  // The × takes off a link the other card stores, as the link shows on both.
  const [off, unlinked] = await post({ kind: 'card-relate', key: 't/RL1', other: 't/RL3', on: false, sendId: 'rel-2' });
  assert.equal(off, 200, unlinked.error);
  assert.equal('related' in stored('RL3'), false);
  assert.ok(thread('RL1').some((m) => m.command === 'unrelated' && m.card === 't/RL3' && m.who === 'love' && m.sendId === 'rel-2'));
  assert.ok(thread('RL3').some((m) => m.command === 'unrelated' && m.card === 't/RL1' && m.who === 'love'));
  assert.deepEqual(await post({ kind: 'card-relate', key: 't/RL1', other: 't/RL3', on: false }), [400, { error: 'RL1 isn’t related to RL3, so nothing changed.' }]);
  const [self, selfOut] = await post({ kind: 'card-relate', key: 't/RL1', other: 't/RL1', on: true });
  assert.equal(self, 400);
  assert.match(selfOut.error, /a card can't be related to itself/);
  const [none, noneOut] = await post({ kind: 'card-relate', key: 't/RL1', other: 't/RL9', on: true });
  assert.equal(none, 400);
  assert.match(noneOut.error, /RL9/);
  assert.equal(logged().length, before);
});

// docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md
test("an Archive tap is one events POST that writes the tag to data/tags.json with no event, the board answers it, and a repeat is refused", async () => {
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  await putWave(JSON.stringify({ items: [{ id: 'TA1', title: 'One', tags: ['phone'] }] }));
  await board.settled();
  const [status, out] = await post({ kind: 'tag-archive', key: 't/TA1', tag: 'Phone', on: true });
  assert.equal(status, 200, out.error);
  assert.deepEqual(out.board.archivedTags, ['Phone']);
  assert.deepEqual(out.board.items.find((i) => i.id === 'TA1').archivedTags, ['phone']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(site, 'data', 'tags.json'), 'utf8')), { archived: ['Phone'] });
  assert.equal((await post({ kind: 'tag-archive', key: 't/TA1', tag: 'phone', on: true }))[0], 400);
  const [back, restored] = await post({ kind: 'tag-archive', key: 't/TA1', tag: 'phone', on: false });
  assert.equal(back, 200);
  assert.deepEqual(restored.board.archivedTags, []);
});

test("deleting a New card is one events POST that records ask-withdrawn and hides the ask, and its board has the card gone", async () => {
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await post({ kind: 'ask', text: 'Never mind' });
  const out = await post({ kind: 'ask-withdrawn', id });
  assert.equal(out.board.items.some((i) => i.key === `ask:${id}`), false);
  const log = eventLog(site);
  assert.deepEqual(log.find((e) => e.id === out.id).data, { id });
  assert.ok(JSON.parse(fs.readFileSync(path.join(site, 'data', 'hidden.json'), 'utf8')).events.includes(id));
});

// docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
test("an ask from the page is stored under its send id, which its card's from_ask names, so a withdrawal naming the send id drops the card; one whose build has started is refused and records nothing", async () => {
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const items = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items;
  const sendId = 'mwmk3677-cju750';
  const [, sent] = await post({ kind: 'ask', text: 'Never mind', sendId });
  assert.equal(sent.id, sendId);
  assert.equal(items().filter((i) => i.from_ask === sendId).length, 1);
  const [status, out] = await post({ kind: 'ask-withdrawn', id: sendId, sendId: 'mwmk3699-aaaaaa' });
  assert.equal(status, 200);
  assert.equal(items().some((i) => i.from_ask === sendId), false);
  assert.equal(out.board.items.some((i) => i.ask?.eventId === sendId), false);

  const [, built] = await post({ kind: 'ask', text: 'Build me', sendId: 'mwmk3700-bbbbbb' });
  const card = items().find((i) => i.from_ask === built.id);
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'agents', `${card.id}.json`), JSON.stringify({ kind: 'claude', started: new Date().toISOString() }));
  // Only the kind a withdrawal writes: the board's own waits lines, written on its own clock, don't count.
  const withdrawn = () => eventLogText(site).split('\n').filter(Boolean).filter((l) => JSON.parse(l).kind === 'ask-withdrawn');
  const before = withdrawn();
  assert.deepEqual(await post({ kind: 'ask-withdrawn', id: built.id }), [400, { error: `A build has already started on ${card.id}. Block it to stop the build.` }]);
  assert.deepEqual(withdrawn(), before);
  assert.ok(items().some((i) => i.id === card.id));
  fs.rmSync(path.join(site, 'data', 'agents', `${card.id}.json`));
  assert.equal((await post({ kind: 'ask-withdrawn', id: built.id }))[0], 200);
  assert.equal(items().some((i) => i.id === card.id), false);
});

// bin/wait-events.mjs's watcher for session on this file's board, in this process, once it has written its cursor. Its
// 2 s sleeps end only as the test takes passes: pass() ends the sleep it waits in and resolves once it waits in the
// next or has returned, and run() takes passes until it returns, → its exit code. Its session never dies, and it
// prints no link lines. → {lines: what it printed, pass(), run()}
async function watching(session) {
  const lines = [];
  let wake = null;
  let reached = null;
  let code;
  const arrive = () => { const r = reached; reached = null; r?.(); };
  const sleep = () => new Promise((resolve) => { wake = resolve; arrive(); });
  watchEvents({ route: 't', session, sleep, sessionGone: () => false, log: (line) => lines.push(line), links: () => [] })
    .then((c) => { code = c; arrive(); });
  const arrival = () => new Promise((resolve) => { reached = resolve; });
  if (!wake) await arrival();
  const pass = () => {
    const arrived = arrival();
    const w = wake;
    wake = null;
    w();
    return arrived;
  };
  return { lines, pass, run: async () => { while (code === undefined) await pass(); return code; } };
}

test('a watcher that just exited on an event still counts as listening, until its session stops', async (t) => {
  const session = spawn(process.execPath, ['-e', untilTestEnds()], { stdio: 'ignore' });
  t.after(() => session.kill());
  const procStart = execFileSync('ps', ['-o', 'lstart=', '-p', String(session.pid)], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } }).trim();
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'sessions', `${session.pid}.json`), JSON.stringify({ pid: session.pid, sessionId: 's1', cwd: home, procStart, kind: 'bg' }));
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  const cmd = [process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs'), site];
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites: { t: { dir: site, port: 1, cmd, owner: { session: 's1' } } } }));
  fs.writeFileSync(path.join(site, 'data', 'checked.json'), JSON.stringify({ at: new Date().toISOString(), every: 30 }));
  const watcher = await watching('s1');
  await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/A1', text: 'Wake' }) });
  assert.equal(await watcher.run(), 0);
  assert.equal(watcher.lines.filter((line) => /^new reply on \S+: inbox read t\/A1$/.test(line)).length, 1);
  await heard(path.join(site, 'data', 'watcher.json'), path.join(site, 'data', 'delivered.json'));
  const w = JSON.parse(fs.readFileSync(path.join(site, 'data', 'watcher.json'), 'utf8'));
  assert.ok(Date.parse(w.exited_at) >= Date.parse(w.since));
  const heardNow = async () => { const { orchestrator, join } = await (await fetch(`${base}/api/board`)).json(); return [orchestrator, join.running]; };
  assert.deepEqual(await heardNow(), ['awake', true]);
  const stopped = new Promise((resolve) => session.once('exit', resolve));
  session.kill();
  await stopped;
  assert.deepEqual(await heardNow(), ['deaf', false]);
});

// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
test("the board carries the command that joins its orchestrator in a terminal: claude attach with the session's short id, none without a session", async () => {
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  const before = fs.existsSync(manifest) ? fs.readFileSync(manifest, 'utf8') : null;
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  const cmd = [process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs'), site];
  const join = async (s) => {
    fs.writeFileSync(manifest, JSON.stringify({ sites: { t: { dir: site, port: 1, cmd, ...s } } }));
    return (await (await fetch(`${base}/api/board`)).json()).join;
  };
  try {
    assert.deepEqual(await join({ owner: { session: '3f9a1c7e-0b1d-4c55-9e2a-7d1f00aa1234' } }), { command: 'claude attach 3f9a1c7e', running: false });
    assert.equal(await join({}), null);
  } finally {
    if (before === null) fs.rmSync(manifest, { force: true }); else fs.writeFileSync(manifest, before);
  }
});

test("the board reads an item's progress and ETA from its agents' records, and the item's thread shows when each started and finished among its lines", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'A3', title: 'Three', lane: 'progress' }] }));
  const records = [path.join(site, 'data', 'agents', 'A3.json'), path.join(site, 'data', 'agents', 'A3@bench.json'), path.join(site, 'data', 'threads', 't__A3.jsonl')];
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(records[0], JSON.stringify({ label: 'Opus builder', kind: 'opus', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z' }));
  fs.writeFileSync(records[1], JSON.stringify({ kind: 'codex', started: '2026-10-23T10:05:00Z', eta: '2026-10-23T16:30:00Z' }));
  fs.writeFileSync(records[2], [
    { ts: '2026-10-23T10:00:00Z', who: 'claude', kind: 'status', text: 'Planning' },
    { ts: '2026-10-23T10:06:00Z', who: 'claude', kind: 'status', text: 'Codex: Running benchmarks' },
    { ts: '2026-10-23T10:10:00Z', who: 'claude', text: 'Halfway.' },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  await heard(...records);
  const item = (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/A3');
  assert.deepEqual([item.waitsOn, item.builder.progress, item.eta], ['builder', 'Codex: Running benchmarks', '2026-10-23T16:30:00Z']);
  const thread = (await (await fetch(`${base}/api/thread?key=t%2FA3`)).json()).map((m) => [m.kind || m.who, m.text, m.finished ?? null, m.eta ?? null]);
  assert.deepEqual(thread, [
    ['agent', 'Claude Opus agent started', false, null],
    ['status', 'Planning', null, null],
    ['agent', 'Codex agent started', false, '2026-10-23T16:30:00Z'],
    ['status', 'Codex: Running benchmarks', null, null],
    ['claude', 'Halfway.', null, null],
    ['agent', 'Claude Opus agent finished', true, null],
  ]);
});

test('hiding and unhiding many events at once keeps every change', async () => {
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const ids = (await Promise.all(Array.from({ length: 8 }, (_, i) => post('/_claude/events', { kind: 'ask', text: `Ask ${i}` })))).map((e) => e.id);
  const shown = async () => new Set((await (await fetch(`${base}/_claude/events?kind=ask&limit=500`)).json()).map((e) => e.id));
  await hide(ids);
  const afterHide = await shown();
  assert.deepEqual(ids.filter((id) => afterHide.has(id)), []);
  await hide(ids, false);
  const afterUndo = await shown();
  assert.deepEqual(ids.filter((id) => !afterUndo.has(id)), []);
  // Hidden again so later tests that replace the item file don't see these asks come back as New cards.
  await hide(ids);
});

test("the board lists its own title from board.json, and the hub's reviewers with its picks ticked", async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  const listFile = path.join(home, '.claude', 'kickflip', 'reviewers.json');
  const board = async () => (await (await fetch(`${base}/api/board`)).json());
  assert.deepEqual((await board()).reviewers, []);
  assert.equal((await board()).title, 'T');
  fs.writeFileSync(listFile, JSON.stringify({ reviewers: [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann', dm: 'D1' }, { id: 'rbob', name: 'Bob', slack_user: 'U2', github: '' }] }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, title: 'Renamed', reviewer_picks: ['rann'] }));
  try {
    assert.deepEqual((await board()).reviewers, [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann', picked: true }, { id: 'rbob', name: 'Bob', slack_user: 'U2', github: '', picked: false }]);
    assert.equal((await board()).title, 'Renamed');
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(listFile, { force: true });
  }
});

test("an item's notes are served only from a markdown file inside its wave's folder, else from its short notes text, and the board carries no summary", async () => {
  const outside = path.join(home, 'secret.md');
  fs.writeFileSync(outside, '# Secret');
  fs.writeFileSync(path.join(site, 'data', 'P1-plan.md'), '# The plan\n\nBody.');
  fs.symlinkSync(outside, path.join(site, 'data', 'link.md'));
  await putWave(JSON.stringify({ items: [
    { id: 'P1', title: 'Planned', plan: 'P1-plan.md', summary: 'Plan so far: X is settled.' }, { id: 'P2', title: 'Up', plan: '../secret.md' }, { id: 'P3', title: 'Abs', plan: outside },
    { id: 'P4', title: 'Link', plan: 'link.md' }, { id: 'P5', title: 'Json', plan: 'owner.json' }, { id: 'P6', title: 'None', notes: '  ' },
    { id: 'P7', title: 'Short', notes: 'Asked for X; Y is settled.' }, { id: 'P8', title: 'Both', plan: 'P1-plan.md', notes: 'Old line' },
    { id: 'P10', title: 'Bad file', plan: '../secret.md', notes: 'Old line' },
  ] }));
  const notes = (id) => fetch(`${base}/api/notes?item=t%2F${id}`);
  const ok = await notes('P1');
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { key: 't/P1', ref: 'P1', title: 'Planned', markdown: '# The plan\n\nBody.' });
  assert.equal((await (await notes('P7')).json()).markdown, 'Asked for X; Y is settled.');
  assert.equal((await (await notes('P8')).json()).markdown, '# The plan\n\nBody.');
  for (const id of ['P2', 'P3', 'P4', 'P5', 'P6', 'P9', 'P10']) assert.equal((await notes(id)).status, 404, id);
  const board = await (await fetch(`${base}/api/board`)).json();
  const cards = Object.fromEntries(board.items.map((i) => [i.id, i.hasNotes]));
  assert.deepEqual([cards.P1, cards.P6, cards.P7], [true, false, true]);
  assert.equal(board.items.some((i) => 'summary' in i), false);
  assert.equal(board.items.some((i) => typeof i.notes === 'string'), false);
  const moved = await fetch(`${base}/plan.html?item=t%2FP1`, { redirect: 'manual' });
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, 'notes.html?item=t%2FP1']);
});

test("the board, its Settings, its old questions.html and Notes serve the app shell, with no sidebar for shell.js to fetch, and a site's own page still renders the shared header", async () => {
  for (const p of ['/', '/settings.html', '/questions.html', '/notes.html?item=t%2FP1']) {
    const r = await fetch(base + p);
    const html = await r.text();
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), /^text\/html/, p);
    assert.match(html, /<script src="\/_hub\/app\/bundle\.js\?v=[^"]+"><\/script>\s*<script>AppShell\.start\(\);<\/script>/, p);
    assert.match(html, /<aside id="sidebar" class="sidebar" aria-label="Boards"><\/aside>/, p);
    assert.match(html, /<script id="sidebarData" type="application\/json">null<\/script>/, p);
    assert.doesNotMatch(html, /\{\{/, p);
  }
  const moved = await fetch(`${base}/index.html?x=1`, { redirect: 'manual' });
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, './?x=1']);

  const pub = path.join(site, 'public');
  fs.mkdirSync(pub, { recursive: true });
  fs.writeFileSync(path.join(pub, 'prototype-hdr.html'), '<title>{{title}}</title><!--header {"lead":"back","title":"Option","backHref":"./#selectedCard=t%2FP1"}-->');
  try {
    const page = await (await fetch(`${base}/prototype-hdr.html`)).text();
    assert.match(page, /^<title>T<\/title><header class="top"><div class="brand"><a class="hub" href="[^"]*" aria-label="Boards"><svg class="logo" [^>]*>.*?<\/svg><\/a><a class="back" href="\.\/#selectedCard=t%2FP1" aria-label="Back to the board">/);
    assert.doesNotMatch(page, /<!--header/);
  } finally { fs.rmSync(path.join(pub, 'prototype-hdr.html')); }
});

test('a recorded prototype is the one template with its record filled in, and nothing else is served from it', async () => {
  const pub = path.join(site, 'public');
  const files = path.join(pub, 'prototypes', 'moon');
  fs.mkdirSync(files, { recursive: true });
  fs.writeFileSync(path.join(files, 'A.js'), 'export function render(stage) {}');
  fs.writeFileSync(path.join(pub, 'prototype-written.html'), '<p>Hand-written</p>');
  fs.writeFileSync(path.join(site, 'data', 'prototypes.json'), JSON.stringify({ prototypes: [
    { topic: 'moon', title: 'Moon </script><b>', card: 't/P1', options: [{ key: 'A', label: 'Tap <it>' }, { key: 'B', label: 'Hover' }] },
    { topic: 'plain', title: 'Plain', options: [{ key: 'A', label: 'Only' }] },
  ] }));
  try {
    const page = await (await fetch(`${base}/prototype-moon.html?variant=A&q=q1`)).text();
    assert.match(page, /<title>Moon &lt;\/script&gt;&lt;b&gt; · prototype<\/title>/);
    assert.match(page, /<header class="top"><div class="brand"><a class="hub" href="[^"]*" aria-label="Boards"><svg class="logo" [^>]*>.*?<\/svg><\/a><a class="back" href="\.\/#selectedCard=t%2FP1" aria-label="Back to the board">[\s\S]*<h1>Moon &lt;\/script&gt;&lt;b&gt; · prototype<\/h1>/);
    const json = /<script id="prototypeData" type="application\/json">(.*?)<\/script>/.exec(page)[1];
    assert.doesNotMatch(json, /</);
    const data = JSON.parse(json);
    assert.equal(data.title, 'Moon </script><b>');
    assert.deepEqual(data.options.map((t) => [t.key, t.label, /^prototypes\/moon\/A\.js\?v=[\w-]+$/.test(t.src ?? ''), t.file]), [['A', 'Tap <it>', true, 'prototypes/moon/A.js'], ['B', 'Hover', false, 'prototypes/moon/B.js']]);
    assert.match(page, /<main class="proto-main"><div id="stage"><\/div><\/main>/);
    assert.match(await (await fetch(`${base}/prototype-moon.stage.html`)).text(), /#stage \{[^}]*contain: layout paint; transform: translateZ\(0\); isolation: isolate; overflow-x: clip;/);
    for (const script of ['claude.js', 'ui-page-header.js', 'ui-icon-text.js', 'ui-sidebar.js', 'ui-hub.js', 'ui-cards.js', 'prototype-switcher.js', 'prototype-kit.js']) assert.match(page, new RegExp(`<script src="${script.replace('.', '\\.')}\\?v=`), script);
    const plain = await (await fetch(`${base}/prototype-plain.html`)).text();
    assert.match(plain, /<a class="back" href="\.\/" aria-label="Back to the board">/);
    assert.match(await (await fetch(`${base}/prototype-written.html`)).text(), /^<p>Hand-written<\/p><script>/);
    // An old link to a round whose record is gone says so.
    for (const p of ['/prototype-missing.html', '/prototype.html']) {
      const gone = await fetch(base + p);
      assert.deepEqual([gone.status, await gone.text()], [404, 'This page isn’t on the board.'], p);
    }
  } finally {
    fs.rmSync(path.join(site, 'data', 'prototypes.json'));
    fs.rmSync(path.join(pub, 'prototypes'), { recursive: true });
    fs.rmSync(path.join(pub, 'prototype-written.html'));
  }
});

const raw = (p, headers = {}) => new Promise((resolve, reject) => {
  http.get(base + p, { headers }, (r) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
  }).on('error', reject);
});

// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md
test("a prototype's stage and every file of the site's own public/ come sandboxed; the viewer and the board's own files don't", async () => {
  const pub = path.join(site, 'public');
  fs.mkdirSync(path.join(pub, 'prototypes', 'moon'), { recursive: true });
  fs.writeFileSync(path.join(pub, 'prototypes', 'moon', 'A.js'), 'export function render(stage) {}');
  fs.mkdirSync(path.join(pub, 'visuals', 'P1'), { recursive: true });
  fs.writeFileSync(path.join(pub, 'visuals', 'P1', 'look.html'), '<title>Look</title><body><a href="#x">x</a></body>');
  fs.writeFileSync(path.join(pub, 'shape.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  fs.writeFileSync(path.join(site, 'data', 'prototypes.json'), JSON.stringify({ prototypes: [
    { topic: 'moon', title: 'Moon', options: [{ key: 'A', label: 'Light' }] },
  ] }));
  const csp = (r) => r.headers['content-security-policy'];
  try {
    const stage = await raw('/prototype-moon.stage.html');
    assert.equal(stage.status, 200);
    assert.equal(csp(stage), 'sandbox allow-scripts');
    const json = /<script id="prototypeData" type="application\/json">(.*?)<\/script>/.exec(stage.body.toString())[1];
    assert.deepEqual(JSON.parse(json).options.map((t) => [t.key, /^prototypes\/moon\/A\.js\?v=/.test(t.src)]), [['A', true]]);
    assert.match(stage.body.toString(), /PrototypeKit\.stage\(/);
    // docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md
    assert.match(stage.body.toString(), /<body class="framed">/);
    const demo = await raw('/prototype-moon.demo?variant=A');
    assert.deepEqual([demo.status, csp(demo), demo.headers['content-type']], [200, 'sandbox allow-scripts', stage.headers['content-type']]);
    assert.match(demo.body.toString(), /<title>Moon<\/title>[\s\S]*<body class="demo">[\s\S]*PrototypeKit\.stage\(/);
    const viewer = await raw('/prototype-moon.html');
    assert.equal(csp(viewer), undefined);
    assert.match(viewer.body.toString(), /PrototypeKit\.start\(/);
    const option = await raw('/prototypes/moon/A.js');
    assert.equal(csp(option), 'sandbox allow-scripts');
    assert.equal(option.headers['access-control-allow-origin'], 'null');
    const visual = await raw('/visuals/P1/look.html');
    assert.equal(csp(visual), 'sandbox allow-scripts');
    assert.match(visual.body.toString(), /<a href="#x">x<\/a><script>[\s\S]*kickflip: 'page-link'[\s\S]*<\/script><\/body>/);
    assert.equal(csp(await raw('/shape.svg')), 'sandbox allow-scripts');
    for (const p of ['/app.js', '/style.css', '/prototype-switcher.js']) {
      const own = await raw(p);
      assert.deepEqual([own.status, csp(own), own.headers['access-control-allow-origin']], [200, undefined, undefined], p);
    }
    for (const p of ['/prototype-stage.html', '/prototype-gone.stage.html', '/prototype-gone.demo']) assert.equal((await raw(p)).status, 404, p);
  } finally {
    fs.rmSync(path.join(site, 'data', 'prototypes.json'));
    for (const p of ['prototypes', 'visuals', 'shape.svg']) fs.rmSync(path.join(pub, p), { recursive: true });
  }
});

// docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md
test("a visual made from the shell links each of the board's stylesheets by its version, and each is served to it", async () => {
  const dir = path.join(site, 'public', 'visuals', 'P2');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(new URL('./visual-shell.html', import.meta.url), path.join(dir, 'shell.html'));
  try {
    const html = (await raw('/visuals/P2/shell.html')).body.toString();
    const hrefs = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(hrefs.some((href) => href.startsWith('../../cards.css?v=')), hrefs.join(' '));
    for (const href of hrefs) {
      const css = await raw(new URL(href, `${base}/visuals/P2/shell.html`).href.slice(base.length));
      assert.deepEqual([css.status, /immutable/.test(css.headers['cache-control'])], [200, true], href);
    }
  } finally { fs.rmSync(path.join(site, 'public', 'visuals'), { recursive: true }); }
});

// A board started on a symlink to its site folder, as one whose site lives under another folder is.
test("a board started through a symlink to its site folder still sends its option modules and pages sandboxed", async () => {
  const dir = tempDir('board-symlink-');
  const real = path.join(dir, 'real');
  fs.mkdirSync(path.join(real, 'data'), { recursive: true });
  fs.writeFileSync(path.join(real, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 'l' }));
  fs.writeFileSync(path.join(real, 'data', 'owner.json'), '{"items":[]}');
  fs.mkdirSync(path.join(real, 'public', 'prototypes', 'moon'), { recursive: true });
  fs.writeFileSync(path.join(real, 'public', 'prototypes', 'moon', 'A.js'), 'export function render(stage) {}');
  fs.writeFileSync(path.join(real, 'public', 'look.html'), '<title>Look</title><body>x</body>');
  const link = path.join(dir, 'link');
  fs.symlinkSync(real, link);
  const { startServer } = await import('./server.mjs');
  const options = { site: link, signedIn: () => true };
  const linked = await startServer(options);
  try {
    await linked.settled();
    const { port } = /** @type {import('node:net').AddressInfo} */ (linked.server.address());
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`);
    const option = await get('/prototypes/moon/A.js');
    assert.deepEqual([option.status, option.headers.get('content-security-policy'), option.headers.get('access-control-allow-origin')], [200, 'sandbox allow-scripts', 'null']);
    const page = await get('/look.html');
    assert.deepEqual([page.status, page.headers.get('content-security-policy')], [200, 'sandbox allow-scripts']);
    assert.match(await page.text(), /kickflip: 'page-link'/);
  } finally {
    await linked.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a site's public/ file named like a board script never replaces it, and a site-only file is still served", async () => {
  const pub = path.join(site, 'public');
  fs.mkdirSync(pub, { recursive: true });
  fs.writeFileSync(path.join(pub, 'app.js'), 'SHADOW-MARKER');
  fs.writeFileSync(path.join(pub, 'claude.js'), 'SHADOW-MARKER');
  fs.writeFileSync(path.join(pub, 'only-here.html'), '<title>Only</title>');
  try {
    for (const p of ['/app.js', '/claude.js']) assert.ok(!(await raw(p)).body.toString().includes('SHADOW-MARKER'), p);
    assert.match((await raw('/only-here.html')).body.toString(), /Only/);
  } finally {
    for (const f of ['app.js', 'claude.js', 'only-here.html']) fs.rmSync(path.join(pub, f));
  }
});

test('the board, a thread and the static files come gzipped when the browser accepts it, and the API stays uncached', async () => {
  await putWave(JSON.stringify({ items: Array.from({ length: 30 }, (_, n) => ({ id: `G${n}`, title: `Gzip task `, lane: 'todo' })) }));
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'threads', 't__G1.jsonl'), Array.from({ length: 20 }, (_, n) => JSON.stringify({ ts: '2026-10-23T10:00:00Z', who: 'claude', text: `Line ${n} of a long thread` })).join('\n') + '\n');
  await heard(path.join(site, 'data', 'threads', 't__G1.jsonl'));
  assert.ok((await (await fetch(`${base}/api/board`)).json()).items.some((i) => i.key === 't/G29'), 'the board serves the new wave');
  for (const p of ['/api/board', '/api/thread?key=t%2FG1', '/app.js', '/cards.css', '/']) {
    const plainRes = await raw(p, { 'accept-encoding': 'identity' });
    const zipped = await raw(p, { 'accept-encoding': 'gzip, deflate, br' });
    assert.equal(plainRes.headers['content-encoding'], undefined, p);
    assert.equal(zipped.headers['content-encoding'], 'gzip', p);
    assert.match(zipped.headers.vary || '', /accept-encoding/i, p);
    assert.ok(zipped.body.length < plainRes.body.length, p);
    if (!p.startsWith('/api/')) continue;
    const { generatedAt: _a, ...unzipped } = JSON.parse(zlib.gunzipSync(zipped.body));
    const { generatedAt: _b, ...unpacked } = JSON.parse(plainRes.body);
    assert.deepEqual(unzipped, unpacked, p);
    assert.equal(zipped.headers['cache-control'], 'no-store', p);
  }
});

test('the stream sends a change, uncompressed, for each write to a thread or a wave file the server hears', async () => {
  const req = http.get(`${base}/api/stream`, { headers: { 'accept-encoding': 'gzip' } });
  const res = await new Promise((resolve, reject) => req.once('response', resolve).once('error', reject));
  try {
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /^text\/event-stream/);
    assert.equal(res.headers['content-encoding'], undefined);
    res.setEncoding('utf8');
    let text = '';
    res.on('data', (c) => { text += c; });
    const changes = () => text.split('\n\n').filter((block) => /^event: change$/m.test(block)).length;
    // Resolves once the stream has sent more than seen changes, reading each chunk as it arrives.
    const sent = async (seen) => { while (changes() <= seen) await once(res, 'data'); };
    while (!text.includes('retry: 3000\n\n')) await once(res, 'data');
    fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
    const thread = path.join(site, 'data', 'threads', 't__S1.jsonl');
    for (const write of [
      () => { fs.appendFileSync(thread, JSON.stringify({ ts: new Date().toISOString(), who: 'claude', text: 'Live' }) + '\n'); return heard(thread); },
      () => putWave(JSON.stringify({ items: [{ id: 'S1', title: 'Streamed' }] })),
    ]) {
      const signal = sent(changes());
      await write();
      await signal;
    }
  } finally { req.destroy(); }
});

test("the shell links one stylesheet, and the board serves the shared colors.css its prototypes link, versioned", async () => {
  const html = (await raw('/')).body.toString();
  assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"?]+)\?v=/g)].map((m) => m[1]), ['/_hub/app/bundle.css']);
  const v = /href="colors\.css\?v=([^"]+)"/.exec((await raw('/log.html')).body.toString())[1];
  const css = await raw(`/colors.css?v=${v}`, { 'accept-encoding': 'identity' });
  assert.equal(css.status, 200);
  assert.match(css.headers['content-type'], /^text\/css/);
  assert.match(css.headers['cache-control'], /immutable/);
  assert.equal(css.body.toString(), fs.readFileSync(new URL('../shared/colors.css', import.meta.url), 'utf8'));
});

test('a page asks for each script and stylesheet by a version that changes with the file, which caches for good, and an unversioned file revalidates', async () => {
  const pub = path.join(site, 'public');
  fs.mkdirSync(pub, { recursive: true });
  fs.writeFileSync(path.join(pub, 'zz.js'), 'one();');
  fs.writeFileSync(path.join(pub, 'zz.html'), '<link rel="stylesheet" href="style.css"><script src="zz.js"></script><script src="/root.js"></script><a href="questions.html">q</a>');
  const versions = async () => Object.fromEntries([...(await raw('/zz.html')).body.toString().matchAll(/(?:src|href)="([^"?]+)\?v=([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const first = await versions();
  assert.deepEqual(Object.keys(first).sort(), ['style.css', 'zz.js']);
  const pinned = await raw(`/zz.js?v=${first['zz.js']}`);
  assert.match(pinned.headers['cache-control'], /max-age=31536000/);
  assert.match(pinned.headers['cache-control'], /immutable/);
  const bare = await raw('/zz.js');
  assert.equal(bare.headers['cache-control'], 'no-cache');
  assert.equal((await raw('/zz.js', { 'if-none-match': bare.headers.etag })).status, 304);
  const page = await raw('/zz.html');
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal((await raw('/zz.html', { 'if-none-match': page.headers.etag })).status, 304);
  fs.writeFileSync(path.join(pub, 'zz.js'), 'two(); two();');
  const second = await versions();
  assert.notEqual(second['zz.js'], first['zz.js']);
  assert.equal(second['style.css'], first['style.css']);
  assert.equal((await raw('/zz.js', { 'if-none-match': bare.headers.etag })).status, 200);
  assert.equal((await raw('/zz.html', { 'if-none-match': page.headers.etag })).status, 200);
  assert.notEqual((await raw(`/zz.js?v=${first['zz.js']}`)).headers['cache-control'], pinned.headers['cache-control']);
});

test("the settings page's rules save writes board.json, keeps its other keys and rules added since the page loaded, and wakes Claude with what changed", async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  const web = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, 'settings.json'), JSON.stringify({ rules: [{ id: 'h1', text: 'Hub rule', by: 'owner', at: '2026-10-24T00:00:00Z' }] }));
  const kept = { id: 'r1', text: 'Ask first', by: 'claude', at: '2026-10-24T00:00:00Z' };
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, reviewer_picks: ['rann'], rules: [kept] }));
  const save = (body) => fetch(`${base}/api/rules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const rulesEvents = async () => (await (await fetch(`${base}/_claude/events?kind=rules`)).json()).map((e) => e.data);
  try {
    const loaded = await (await fetch(`${base}/api/rules`)).json();
    assert.deepEqual([loaded.board, loaded.hub.map((r) => r.text)], [[kept], ['Hub rule']]);

    const r = await save({ rules: [{ id: 'r1', text: 'Ask first' }, { text: 'Screenshots  in every PR' }], base: ['r1'] });
    await ok200(r);
    const out = await r.json();
    assert.match(out.id, /^e/);
    assert.deepEqual(out.rules.map((x) => [x.text, x.by]), [['Ask first', 'claude'], ['Screenshots in every PR', 'owner']]);
    const written = JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'));
    assert.deepEqual([written.title, written.reviewer_picks, written.rules], ['T', ['rann'], out.rules]);
    assert.deepEqual((await rulesEvents())[0], { scope: 'board', added: ['Screenshots in every PR'], edited: [], removed: [] });

    const later = { id: 'r9', text: 'Added by the CLI meanwhile', by: 'claude', at: '2026-10-24T01:00:00Z' };
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...written, rules: [...written.rules, later] }));
    const second = await (await save({ rules: [{ id: out.rules[1].id, text: 'Screenshots in each PR' }], base: out.rules.map((x) => x.id) })).json();
    assert.deepEqual(second.rules.map((x) => x.text), ['Screenshots in each PR', 'Added by the CLI meanwhile']);
    assert.deepEqual((await rulesEvents())[0], { scope: 'board', added: [], edited: [{ from: 'Screenshots in every PR', to: 'Screenshots in each PR' }], removed: ['Ask first'] });

    const before = (await rulesEvents()).length;
    const same = await (await save({ rules: second.rules.map(({ id, text }) => ({ id, text })), base: second.rules.map((x) => x.id) })).json();
    assert.equal(same.id, null);
    for (const bad of [{ rules: 'x' }, { rules: [{ text: '' }] }, { rules: [{ id: 'r1', text: 'x', by: 'claude' }] }]) assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await rulesEvents()).length, before);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(path.join(web, 'settings.json'), { force: true });
  }
});

test("the settings page's auto-merge toggle writes board.json, keeping its other keys, wakes Claude only when the value moves, and asks for one GitHub check when it turns on", async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, rules: [{ id: 'r1', text: 'Ask first', by: 'owner', at: 'x' }] }));
  const save = (body) => fetch(`${base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const settingsEvents = async () => (await (await fetch(`${base}/_claude/events?kind=settings`)).json()).map((e) => e.data);
  const checks = async () => (await (await fetch(`${base}/_claude/events?kind=check-github`)).json()).map((e) => e.data);
  const before = (await checks()).length;
  try {
    const builtIns = { auto_merge: false, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false };
    assert.deepEqual(await (await fetch(`${base}/api/settings`)).json(), { settings: { auto_merge: false, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false, skip_draft: false, prs: false },
      overrides: {}, defaults: builtIns });
    assert.deepEqual((await (await fetch(`${base}/api/board`)).json()).holdChoices, [['1h', '1h', 3600_000], ['3h', '3h', 3 * 3600_000], ['6h', '6h', 6 * 3600_000], ['1d', '1d', 86400_000], ['forever', 'Forever', null]].map(([value, label, ms]) => ({ value, label, ms })), "the Block sheet's chips");
    const on = await save({ auto_merge: true });
    assert.equal(on.status, 200);
    const out = await on.json();
    assert.deepEqual(out.settings, { auto_merge: true, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false, skip_draft: false, prs: false });
    assert.deepEqual([out.overrides, out.defaults], [{ auto_merge: true }, builtIns]);
    assert.match(out.id, /^e/);
    const written = JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'));
    assert.deepEqual([written.title, written.rules.length, written.auto_merge], ['T', 1, true]);
    assert.deepEqual(await settingsEvents(), [{ auto_merge: true }]);
    assert.deepEqual((await checks()).slice(before), [{ reason: 'auto-merge' }]);
    await ok200(save({ auto_close: true }));
    assert.equal((await (await fetch(`${base}/api/settings`)).json()).settings.auto_close, true);
    assert.deepEqual((await settingsEvents())[0], { auto_close: true });
    assert.equal((await (await save({ auto_merge: true })).json()).id, null);
    for (const bad of [{ auto_merge: 'yes' }, { auto_close: 'yes' }, { auto_build: true }, { auto_review: true }, {}, ['x']]) assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await settingsEvents()).length, 2);
    await ok200(save({ auto_merge: false }));
    assert.equal((await checks()).length, before + 1);
    await ok200(save({ auto_merge: true }));
    assert.equal(JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8')).auto_merge, true);
    // docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md: null drops the override, so
    // the board takes the hub's Board default, off here.
    const cleared = await (await save({ auto_merge: null })).json();
    assert.deepEqual([cleared.settings.auto_merge, cleared.overrides, 'auto_merge' in JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'))], [false, { auto_close: true }, false]);
    assert.equal((await save({ skip_draft: null })).status, 400, 'only a Board default clears');
    // docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md
    assert.deepEqual(await (await save({ skip_draft: true })).json().then((b) => [b.settings.skip_draft, Boolean(b.id)]), [true, true]);
    assert.deepEqual((await settingsEvents())[0], { skip_draft: true });
    assert.equal((await save({ skip_draft: 'yes' })).status, 400);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
  }
});

test('try forwards only the board route and key over loopback, returning hub starts and refusals', async (t) => {
  const seen = [];
  let refuse = false;
  const hub = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push([req.url, JSON.parse(body), req.headers]);
    res.writeHead(refuse ? 409 : 202, { 'content-type': 'application/json' });
    res.end(JSON.stringify(refuse ? { error: 'Already running' } : { status: 'started' }));
  });
  await new Promise((resolve, reject) => hub.once('error', reject).listen(0, '127.0.0.1', resolve));
  // A second board server on the site, under its own route, that reaches the hub at KICKFLIP_HUB_PORT.
  const portOf = (server) => /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  process.env.KICKFLIP_HUB_PORT = String(portOf(hub));
  t.after(() => { delete process.env.KICKFLIP_HUB_PORT; });
  const boardPort = portOf((await startBoard(t, { site, prefix: '/own-route' })).server);
  try {
    const post = (body) => fetch(`http://127.0.0.1:${boardPort}/api/try`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-host': 'mac.example' }, body: JSON.stringify(body) });
    // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: a card's Build or Kill the
    // hub took leaves the owner's line on the card; a refusal and main's leave none.
    const threadFile = path.join(site, 'data', 'threads', 't__A1.jsonl');
    const tapLines = () => (fs.existsSync(threadFile) ? fs.readFileSync(threadFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
      .filter((m) => ['served', 'killed'].includes(m.command)).map((m) => [m.text, m.who]);
    const linesBefore = tapLines().length;
    assert.equal((await post({ key: 't/A1' })).status, 202);
    assert.deepEqual(tapLines().slice(linesBefore), [['Build started', 'love']]);
    assert.deepEqual(seen[0].slice(0, 2), ['/_hub/build', { route: 'own-route', key: 't/A1', tap: true }]);
    assert.equal(seen[0][2]['x-forwarded-host'], undefined);
    assert.equal((await post({ key: 'main' })).status, 202);
    assert.deepEqual(seen[1].slice(0, 2), ['/_hub/build', { route: 'own-route', key: 'main', tap: true }]);
    fs.mkdirSync(path.join(site, 'data/try'), { recursive: true });
    refuse = true;
    const refusal = await post({ key: 't/A1' });
    assert.equal(refusal.status, 409);
    assert.deepEqual(await refusal.json(), { error: 'Already running' });
    for (const body of [{ route: 'other', key: 't/A1' }, {}, []]) assert.equal((await post(body)).status, 400);
    const pull = (body) => fetch(`http://127.0.0.1:${boardPort}/api/try/main/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const pulled = await pull({});
    assert.equal(pulled.status, 409);
    assert.deepEqual(seen.at(-1).slice(0, 2), ['/_hub/pull', { route: 'own-route' }]);
    assert.equal((await pull({ route: 'other' })).status, 400);
    refuse = false;
    assert.equal((await post({ key: 't/A1', anyway: true })).status, 400);
    const kill = (body) => fetch(`http://127.0.0.1:${boardPort}/api/try/kill`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await kill({ key: 't/A1' })).status, 202);
    assert.deepEqual(seen.at(-1).slice(0, 2), ['/_hub/kill', { route: 'own-route', key: 't/A1' }]);
    for (const body of [{ key: 't/A1', anyway: true }, {}, { key: 'main' }]) assert.equal((await kill(body)).status, 400);
    assert.deepEqual(tapLines().slice(linesBefore), [['Build started', 'love'], ['Build killed', 'love']]);

    // [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
    const again = () => fetch(`http://127.0.0.1:${boardPort}/api/try`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kickflip-send': 'build-1' }, body: JSON.stringify({ key: 't/A1' }) });
    const before = seen.length;
    assert.deepEqual([(await again()).status, (await again()).status], [202, 200]);
    assert.equal(seen[before][2]['x-kickflip-send'], 'build-1', 'the hub has the send id too');
    assert.deepEqual([seen.length - before, tapLines().slice(linesBefore).length], [1, 3], 'a Build sent twice starts and says so once');
  } finally {
    await new Promise((resolve) => { hub.closeAllConnections(); hub.close(resolve); });
  }
});

// docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md
test("a task's build output is read by its key alone: another task's, main's and any path answer 404", async () => {
  const log = (key) => fetch(`${base}/api/try/log?key=${encodeURIComponent(key)}`);
  const files = [buildLogFile(site, 't/A1'), buildLogFile(site, 'u/A1'), buildLogFile(site, 'main')];
  assert.equal(new Set(files).size, 3, 'tasks of two item files with one id each have a file of their own');
  await putWave(JSON.stringify({ items: [{ id: 'A1', title: 'One' }, { id: 'A2', title: 'Two' }] }));
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  try {
    for (const [i, file] of files.entries()) fs.writeFileSync(file, `output ${i}\n`);
    const answer = await log('t/A1');
    assert.deepEqual([answer.status, await answer.json()], [200, { text: 'output 0\n', truncated: false, size: 9 }]);
    for (const key of ['t/A2', 'u/A1', 'main', '', 't/../main', '../board.json', files[0]]) assert.equal((await log(key)).status, 404, key);
    // docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md
    const started = Date.now() - 60_000;
    addOutput(startOutput(site, 't/A1', '', started), 'one\ntwo\n', { at: started + 5000 });
    const { now, last, ...timed } = await (await log('t/A1')).json();
    assert.deepEqual(timed, { text: 'one\ntwo\n', truncated: false, size: 8, times: [5000, 5000], started });
    assert.ok(last > started && now >= last);
  } finally { for (const file of files) for (const f of [file, timesFileOf(file)]) fs.rmSync(f, { force: true }); }
});

// The try and main mapping is domain.test.mjs's; this checks the server feeds it board.json, try.json and main.json.
test('the board snapshot reads try.json and main.json', async () => {
  const config = path.join(site, 'board.json');
  const previous = fs.readFileSync(config, 'utf8');
  try {
    fs.writeFileSync(config, JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
    await putWave(JSON.stringify({ items: [{ id: 'A1', title: 'One' }] }));
    fs.writeFileSync(path.join(site, 'data/try.json'), JSON.stringify({ kind: 'app', main: { sha: 'abcdef123', branch: 'main', slug: 'o/r', at: '2026-11-01', script: true, state: 'ready' }, cards: { 't/A1': { head: 'abc123456', sha: 'abc1234', state: 'running', since: '2026-11-01T00:00:00Z', ahead: 1, script: true } } }));
    fs.writeFileSync(path.join(site, 'data/main.json'), JSON.stringify({ install: { url: 'https://example.com/main.apk' } }));
    await heard(config, path.join(site, 'data/try.json'), path.join(site, 'data/main.json'));
    const served = await (await fetch(`${base}/api/board`)).json();
    assert.deepEqual([served.main.url, served.main.sha], ['https://example.com/main.apk', 'abcdef1']);
    assert.deepEqual(served.items.find((i) => i.key === 't/A1').try, { kind: 'app', state: 'running', since: '2026-11-01T00:00:00Z', failedAt: null, stale: false, url: null, port: null, sha: null, changes: true, script: true, untested: false });
  } finally {
    fs.writeFileSync(config, previous);
    fs.rmSync(path.join(site, 'data/try.json'), { force: true });
    fs.rmSync(path.join(site, 'data/main.json'), { force: true });
    await heard(config, path.join(site, 'data/try.json'), path.join(site, 'data/main.json'));
  }
});

test('the watcher prints the hub rules, then the board rules, the board settings and the quiet line, after each event line and its plain line or signal, and answers a hub ping', async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  const web = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, 'manifest.json'), JSON.stringify({ sites: { t: { dir: site } } }));
  fs.writeFileSync(path.join(web, 'settings.json'), JSON.stringify({ polling: {}, rules: [{ id: 'h1', text: 'Screenshots in every PR', by: 'owner', at: 'x' }] }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, rules: [{ id: 'b1', text: 'Ask before\ntouching main', by: 'claude', at: 'x' }, { text: 'no id' }] }));
  // Each wake says something new: an exact repeat inside 30 seconds is skipped and would wake nothing.
  let wakes = 0;
  const ask = () => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/A1', text: `Wake ${++wakes}` }) });
  const watch = async (session, wake = ask) => {
    const watcher = await watching(session);
    await wake(watcher);
    assert.equal(await watcher.run(), 0);
    return watcher.lines;
  };
  try {
    const lines = await watch('rules1');
    // docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md: the owner's message
    // is signalled, and inbox read hands it over.
    assert.equal(lines[0], 'new reply on A1: inbox read t/A1');
    const asked = eventLog(site).findLast((e) => e.kind === 'item-message').id;
    const read = await readInbox(site, 't/A1');
    assert.ok(read.lines.some((l) => l.startsWith(`event data/events.jsonl {"id":"${asked}"`)), read.lines.join('\n'));
    // The read is recorded from outside the server, which sees it once it hears the write.
    await heard(path.join(site, 'data', 'messages.json'), path.join(site, 'data', 'delivered.json'));
    const workingOn = async () => (await (await fetch(`${base}/api/working`)).json()).working.filter((w) => w.id === asked).map(({ since, ...w }) => w);
    assert.deepEqual(await workingOn(), [{ id: asked, kind: 'item-message', card: 'A1' }]);
    assert.match(lines.at(-1), /^quiet .*AskUserQuestion/);
    assert.deepEqual(lines.slice(-10, -1), ['rule hub Screenshots in every PR', 'rule board Ask before touching main', 'setting auto-merge off','setting auto-close off', 'setting auto-start off', 'setting pull-issues off', 'setting linear-mirror off', 'setting skip-draft off', 'setting prs on']);
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, auto_merge: true }));
    fs.rmSync(path.join(web, 'settings.json'));
    assert.deepEqual((await watch('rules2')).slice(-8, -1), ['setting auto-merge on','setting auto-close off', 'setting auto-start off', 'setting pull-issues off', 'setting linear-mirror off', 'setting skip-draft off', 'setting prs on']);
    const ping = () => appendEvents(site, [['ping', { title: 'T' }, 'ping1']]);
    // A ping is record-only: the watcher acks it on its next pass and keeps running, and its line prints ahead of the
    // next event's lines.
    const pingThenAsk = async (watcher) => {
      await ping();
      await watcher.pass();
      assert.equal(JSON.parse(fs.readFileSync(path.join(site, 'data', 'handshake.json'), 'utf8')).ack.id, 'ping1', 'the watcher acks the ping');
      await ask();
    };
    // A session's first watcher wakes at once on the open waits (bin/wait-events.mjs), so the quiet pass runs under a
    // session that has had them printed already.
    const pinged = await watch('rules2', pingThenAsk);
    assert.match(pinged[0], /^event data\/events\.jsonl .*"id":"ping1"/);
    assert.equal(pinged[1], 'ping ping1 from the hub answered');
    assert.equal(pinged[2], 'new reply on A1: inbox read t/A1');
    // docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md
    const triage = () => appendEvents(site, [['overnight-triage', { date: '2026-11-03', task: 'w/T-9', cards: ['w/A1', 'w/A2'] }, 'tt1']]);
    assert.equal((await watch('triage', triage))[1], 'Overnight triage 2026-11-03 asks Claude to reply: 2 tasks wait on open questions; run the triage on w/T-9, then board.mjs reply tt1');
    assert.ok(Date.parse(JSON.parse(fs.readFileSync(path.join(site, 'data', 'delivered.json'), 'utf8')).events.tt1));
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(path.join(web, 'settings.json'), { force: true });
  }
});

test('a reply written after an event\'s handover clears it for /api/working and the card, even when its change signal never arrived', async () => {
  // The handovers are backdated so the replies are newer than them at their own time.
  const at = new Date(Date.now() - 60000).toISOString();
  await putWave(JSON.stringify({ internal: true, items: [{ id: 'R1', title: 'Reply', lane: 'progress' }] }));
  const sent = await (await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/R1', text: 'Question' }) })).json();
  const triage = 'tt-reply';
  fs.appendFileSync(path.join(site, 'data', 'events.jsonl'), JSON.stringify({ id: triage, ts: at, kind: 'overnight-triage', data: { date: '2026-11-03', task: 't/T-1', cards: [] } }) + '\n');
  await editMessages(site, (messages) => { messages[sent.id] = { read: at, taken: null, answered: null }; });
  await editJSON(path.join(site, 'data', 'delivered.json'), (file) => { file.events = { [triage]: at }; });
  await heard(path.join(site, 'data', 'events.jsonl'), path.join(site, 'data', 'delivered.json'), path.join(site, 'data', 'messages.json'));
  const ids = async () => (await (await fetch(`${base}/api/working`)).json()).working.map((w) => w.id);
  assert.deepEqual((await ids()).sort(), [sent.id, triage].sort());
  for (const id of [sent.id, triage]) {
    const f = path.join(site, 'data', 'replies', `${id}.md`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'Answered');
  }
  // No change signal came with the writes (a lost POST from the writing process): the reply folder's own stamp moved.
  assert.deepEqual(await ids(), []);
  const card = (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.id === 'R1');
  assert.equal(card.working, false);
});

// docs/adr/2026-11-27-2345-the-working-build-reads-the-stamps-of-acted-on-working-and-delivered.md
test("a message's answer ends its working in /api/working, even when its change signal never arrived", async () => {
  const at = new Date(Date.now() - 60000).toISOString();
  await putWave(JSON.stringify({ internal: true, items: [{ id: 'W1', title: 'Work', lane: 'progress' }] }));
  const sent = await (await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/W1', text: 'Question' }) })).json();
  const f = path.join(site, 'data', 'messages.json');
  const record = (answered) => editMessages(site, (messages) => { messages[sent.id] = { read: at, taken: at, answered }; });
  await record(null);
  await heard(f);
  const state = async () => (await (await fetch(`${base}/api/working`)).json()).working.map((w) => w.id);
  assert.deepEqual(await state(), [sent.id]);
  // No change signal came with the write (a lost POST from the writing process): the file's own stamp moved.
  await record({ at: new Date().toISOString(), by: 'thread' });
  fs.utimesSync(f, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.deepEqual(await state(), []);
});

// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md
test('/api/working names the topic that still owes an answer, and none once its line held it with --keep', async () => {
  await putWave(JSON.stringify({ internal: true, items: [{ id: 'W2', title: 'Work', lane: 'progress' }] }));
  const file = path.join(site, 'data', 'topic.json');
  const topic = async () => (await (await fetch(`${base}/api/working`)).json()).topic;
  try {
    assert.equal(await topic(), null);
    fs.writeFileSync(file, JSON.stringify({ key: 't/W2', since: new Date().toISOString() }));
    assert.deepEqual(await topic(), { key: 't/W2', ref: 'W2' });
    fs.writeFileSync(file, JSON.stringify({ key: 't/W2', since: new Date().toISOString(), kept: true }));
    assert.equal(await topic(), null);
  } finally { fs.rmSync(file, { force: true }); }
});

// docs/adr/2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md
test('/api/working names a Todo task the orchestrator wrote on since its last wake and left owing nobody, and none once it asks for Start', async () => {
  const item = { id: 'L1', title: 'Left', lane: 'todo', phase: 'discussing' };
  await putWave(JSON.stringify({ internal: true, items: [item] }));
  const watcher = path.join(site, 'data', 'watcher.json');
  const was = fs.existsSync(watcher) ? fs.readFileSync(watcher, 'utf8') : null;
  const thread = path.join(site, 'data', 'threads', 't__L1.jsonl');
  const leftIdle = async () => (await (await fetch(`${base}/api/working`)).json()).leftIdle;
  const ts = new Date().toISOString();
  try {
    fs.mkdirSync(path.dirname(thread), { recursive: true });
    fs.writeFileSync(thread, JSON.stringify({ ts, who: 'claude', actor: { role: 'orchestrator' }, text: 'Here is what I think.' }) + '\n');
    fs.writeFileSync(watcher, JSON.stringify({ pid: 1, since: ts, last_wake: ts }));
    assert.deepEqual(await leftIdle(), [{ key: 't/L1', ref: 'L1' }]);
    await putWave(JSON.stringify({ internal: true, items: [{ ...item, waits_on_owner: { on: 'implement', at: ts, phase: 'discussing', lane: 'todo' } }] }));
    assert.deepEqual(await leftIdle(), []);
  } finally {
    fs.rmSync(thread, { force: true });
    if (was === null) fs.rmSync(watcher, { force: true }); else fs.writeFileSync(watcher, was);
  }
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test("a message in a stalled card's thread clears the orchestrator's stall, and reaches the orchestrator like any message", async () => {
  const at = new Date().toISOString();
  await putWave(JSON.stringify({ internal: true, items: [{ id: 'X1', title: 'Stuck', lane: 'progress', stalled: { reason: 'Crashed twice', at } }] }));
  const card = async () => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.id === 'X1');
  assert.deepEqual([(await card()).stalled, (await card()).action?.kind], ['Crashed twice', 'stalled']);
  const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 't/X1', text: 'Try the other test runner' }) });
  await ok200(r);
  const { id } = await r.json();
  assert.ok(id, 'the message is an event the orchestrator wakes on');
  assert.equal('stalled' in JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items[0], false);
  assert.deepEqual([(await card()).stalled, (await card()).action], [null, null]);
});

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
test('the board serves no wave bands or wave notes, even from an item file that still holds a waves record', async () => {
  await putWave(JSON.stringify({ internal: true, items: [{ id: 'S1', title: 'One' }, { id: 'S2', title: 'Two', deps: ['S1'] }],
    waves: [{ slug: 'mon', title: 'Monitor', goal: 'Runs in kickflip.', items: ['S1', 'S2'] }] }));
  const snap = await (await fetch(`${base}/api/board`)).json();
  assert.equal('waveBands' in snap, false);
  assert.deepEqual(snap.items.filter((i) => i.kind === 'work').map((i) => ['wave' in i, 'fileLabel' in i, 'fileTitle' in i]), [[false, false, false], [false, false, false]]);
  assert.equal((await fetch(`${base}/api/notes?wave=mon`)).status, 404);
});

test("a later reply to an event is its own entry: the event lists every reply oldest first, and reply is the newest", async () => {
  const { id } = await (await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'note', text: 'hi' }) })).json();
  const put = (name, text, ms) => { const f = path.join(site, 'data', 'replies', name); fs.writeFileSync(f, text); fs.utimesSync(f, new Date(ms), new Date(ms)); };
  put(`${id}.html`, '<p>one</p>', Date.now() - 3000);
  put(`${id}~2.md`, 'two', Date.now() - 2000);
  put(`${id}~10.md`, 'three', Date.now() - 1000);
  const event = (await (await fetch(`${base}/_claude/events?kind=note`)).json()).find((e) => e.id === id);
  assert.deepEqual(event.replies.map((r) => r.html || r.md), ['<p>one</p>', 'two', 'three']);
  assert.equal(event.reply.md, 'three');
});

test("/api/board names a card's worktree while its folder exists, and says whether the request's browser runs on the host", async () => {
  const waveFile = path.join(site, 'data', 'items.json');
  const agents = path.join(site, 'data', 'agents');
  const kept = path.join(home, 'worktrees', 'V1');
  const saved = fs.readFileSync(waveFile, 'utf8');
  fs.mkdirSync(kept, { recursive: true });
  fs.mkdirSync(agents, { recursive: true });
  const record = (dir) => JSON.stringify({ label: 'Opus builder', kind: 'claude', started: new Date().toISOString(), worktree: { path: dir, branch: 'x', repo: home } });
  await putWave(JSON.stringify({ items: [{ id: 'V1', title: 'Kept', lane: 'progress' }, { id: 'V2', title: 'Landed', lane: 'progress' }] }));
  fs.writeFileSync(path.join(agents, 'V1.json'), record(kept));
  fs.writeFileSync(path.join(agents, 'V2.json'), record(path.join(home, 'worktrees', 'V2')));
  await heard(path.join(agents, 'V1.json'), path.join(agents, 'V2.json'));
  const served = async (headers = {}) => (await fetch(`${base}/api/board`, { headers })).json();
  try {
    const b = await served();
    assert.deepEqual([b.onHost, b.items.find((i) => i.id === 'V1').worktree, b.items.find((i) => i.id === 'V2').worktree], [true, kept, null]);
    assert.equal((await served({ 'x-forwarded-for': '127.0.0.1' })).onHost, true);
    assert.equal((await served({ 'x-forwarded-for': '100.70.1.2' })).onHost, false);
  } finally {
    await putWave(saved);
    for (const id of ['V1', 'V2']) fs.rmSync(path.join(agents, `${id}.json`), { force: true });
  }
});

test("/api/permissions writes the board folder's settings.local.json and reads it back", async () => {
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  const folder = path.join(home, 'perm-repo');
  const local = path.join(folder, '.claude', 'settings.local.json');
  fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
  fs.writeFileSync(local, JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }));
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { site: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], local: true, owner: { repo: folder } } } }));
  const get = async () => (await fetch(`${base}/api/permissions`)).json();
  const set = (body) => fetch(`${base}/api/permissions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const first = await get();
    assert.deepEqual([first.file, first.permissions.map((p) => [p.id, p.on])], [local, [['draftPr', false], ['approvePr', false], ['updatePrBranch', false]]], 'no release script, so no Run release script switch');
    const on = await set({ id: 'draftPr', on: true });
    assert.equal(on.status, 200);
    assert.deepEqual((await on.json()).permissions.map((p) => [p.id, p.on]), [['draftPr', true], ['approvePr', false], ['updatePrBranch', false]]);
    assert.deepEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { permissions: { allow: ['Bash(npm test)', 'Bash(gh pr create --draft *)'] } });
    assert.equal((await set({ id: 'nope', on: true })).status, 400);
    const noScript = await set({ id: 'runRelease', on: true });
    assert.deepEqual([noScript.status, (await noScript.json()).error], [400, 'No .kickflip/release in this repo, and none in kickflip, so Run release script stays off.']);
    await ok200(set({ id: 'draftPr', on: false }));
    assert.deepEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { permissions: { allow: ['Bash(npm test)'] } });
    fs.rmSync(manifest);
    assert.equal((await fetch(`${base}/api/permissions`)).status, 404);
  } finally {
    fs.rmSync(manifest, { force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// docs/adr/2026-11-05-1823-board-settings-picks-which-build-script-a-board-runs.md
test('/api/build-targets lists the executable .kickflip/build-* scripts at the board’s main tip, and build_target saves a name or the default', async () => {
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  const folder = path.join(home, 'target-repo');
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } });
  fs.mkdirSync(path.join(folder, '.kickflip'), { recursive: true });
  git('init', '--quiet', '--initial-branch=main');
  for (const [name, mode] of [['build', 0o755], ['build-web', 0o755], ['build-ios', 0o755], ['build-notes', 0o644], ['README', 0o755]]) {
    fs.writeFileSync(path.join(folder, '.kickflip', name), '#!/bin/sh\n');
    fs.chmodSync(path.join(folder, '.kickflip', name), mode);
  }
  git('add', '.');
  git('commit', '--quiet', '-m', 'targets');
  fs.writeFileSync(path.join(folder, '.kickflip', 'build-uncommitted'), '#!/bin/sh\n', { mode: 0o755 });
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { site: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], local: true, owner: { repo: folder } } } }));
  const cfg = JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'));
  const save = (body) => fetch(`${base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const settingsEvents = async () => (await (await fetch(`${base}/_claude/events?kind=settings`)).json()).map((e) => e.data);
  try {
    assert.deepEqual(await (await fetch(`${base}/api/build-targets`)).json(), { targets: ['ios', 'web'] });
    const set = await (await save({ build_target: 'web' })).json();
    assert.equal(set.settings.build_target, 'web');
    assert.equal(JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8')).build_target, 'web');
    assert.deepEqual((await settingsEvents())[0], { build_target: 'web' });
    for (const bad of ['../build', '', 'a b', 7]) assert.equal((await save({ build_target: bad })).status, 400, JSON.stringify(bad));
    const cleared = await (await save({ build_target: null })).json();
    assert.equal('build_target' in cleared.settings, false);
    assert.equal('build_target' in JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8')), false);
    assert.deepEqual((await settingsEvents())[0], { build_target: null });
    fs.rmSync(manifest);
    assert.equal((await fetch(`${base}/api/build-targets`)).status, 404);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(manifest, { force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test('/api/scripts answers the repo’s scripts at main and kickflip’s, a save replaces a kickflip script, and Delete removes one only while the repo has its own', async () => {
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  const folder = path.join(home, 'scripts-repo');
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } });
  fs.mkdirSync(path.join(folder, '.kickflip'), { recursive: true });
  git('init', '--quiet', '--initial-branch=main');
  fs.writeFileSync(path.join(folder, 'README'), 'x');
  git('add', '.');
  git('commit', '--quiet', '-m', 'empty');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { site: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], local: true, owner: { repo: folder } } } }));
  const cfg = JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'));
  const { repoScriptsDir } = await import('../hub/repo-scripts.mjs');
  const scripts = repoScriptsDir({ owner: { repo: folder } });
  const save = (body) => fetch(`${base}/api/scripts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const read = async () => (await fetch(`${base}/api/scripts`)).json();
  try {
    assert.deepEqual(await read(), { repo: [], repo_text: {}, scripts: [{ name: 'build', text: '' }, { name: 'test', text: '' }], saved_at: {}, off: [], back_on: [], to_repo: {}, shared: [] });
    fs.writeFileSync(path.join(folder, '.kickflip', 'build'), '#!/bin/sh\n', { mode: 0o755 });
    git('add', '.');
    git('commit', '--quiet', '-m', 'build');
    assert.deepEqual((await read()).repo, ['build']);
    const saved = await (await save({ name: 'build-web', text: '#!/bin/sh\necho web\n' })).json();
    assert.deepEqual(saved, { repo: ['build'], repo_text: { build: '#!/bin/sh\n' }, scripts: [{ name: 'build', text: '' }, { name: 'build-web', text: '#!/bin/sh\necho web\n' }, { name: 'test', text: '' }], saved_at: { 'build-web': fs.statSync(path.join(scripts, 'build-web')).mtime.toISOString() }, off: [], back_on: [], to_repo: {}, shared: [] });
    assert.equal(fs.statSync(path.join(scripts, 'build-web')).mode & 0o777, 0o700);
    assert.deepEqual(await (await fetch(`${base}/api/build-targets`)).json(), { targets: ['web'] });
    await save({ name: 'build', text: '#!/bin/sh\necho local\n' });
    const kept = await save({ name: 'build-web', delete: true });
    assert.deepEqual([kept.status, (await kept.json()).error], [400, "the repo's main has no .kickflip/build-web, so kickflip's build-web stays: deleting it would leave the board without one"]);
    const deleted = await (await save({ name: 'build', delete: true })).json();
    assert.deepEqual(deleted.scripts.map((x) => [x.name, x.text]), [['build', ''], ['build-web', '#!/bin/sh\necho web\n'], ['test', '']], "the repo's build runs again");
    for (const bad of [{ name: '../x', text: '#!/bin/sh\n' }, { name: 'setup', text: '#!/bin/sh\n' }, { name: 'build', text: '  ' }, { name: 'build' }, { name: '../x', delete: true }, { name: '../x', use_kickflip: false }, { name: 'build-web', use_kickflip: false }, { name: 'build', to_repo: true }]) {
      const r = await save(bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.ok((await r.json()).error);
    }
    fs.rmSync(manifest);
    assert.equal((await fetch(`${base}/api/scripts`)).status, 404);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(scripts, { recursive: true, force: true });
    fs.rmSync(path.join(site, 'data', 'scripts-home.json'), { force: true });
    fs.rmSync(manifest, { force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
test("Save on the settings page's reviewers writes the board's picks from the hub's list, and records reviewers-added and reviewers-removed for the session", async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  const listFile = path.join(home, '.claude', 'kickflip', 'reviewers.json');
  fs.writeFileSync(listFile, JSON.stringify({ reviewers: [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann' },
    { id: 'rbob', name: 'Bob', slack_user: 'U2', github: '' }, { id: 'rcy', name: 'Cy', slack_user: '', github: 'cy' }] }));
  const read = (file) => JSON.parse(fs.readFileSync(path.join(site, file), 'utf8'));
  const send = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'reviewers', ...body }) });
  const events = async (kind) => (await (await fetch(`${base}/_claude/events?kind=${kind}`)).json()).map((e) => e.data);
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ ...cfg, reviewer_picks: ['rann'] }));
  try {
    assert.deepEqual((await (await fetch(`${base}/api/board`)).json()).reviewers.map((r) => [r.name, r.picked]), [['Ann', true], ['Bob', false], ['Cy', false]]);
    const before = [(await events('reviewers-added')).length, (await events('reviewers-removed')).length];
    const r = await send({ picks: ['rcy', 'rbob'] });
    await ok200(r);
    const out = await r.json();
    assert.deepEqual(out.board.reviewers.map((x) => [x.name, x.picked]), [['Ann', false], ['Bob', true], ['Cy', true]]);
    assert.deepEqual([read('board.json').reviewer_picks, read('board.json').title], [['rbob', 'rcy'], 'T']);
    const [added, gone] = [await events('reviewers-added'), await events('reviewers-removed')];
    assert.deepEqual([added.length, added[0], gone.length, gone[0]], [before[0] + 1, { add: ['Bob', 'Cy'] }, before[1] + 1, { remove: ['Ann'] }]);
    assert.equal(out.id, (await (await fetch(`${base}/_claude/events?kind=reviewers-added`)).json())[0].id);

    const refused = await send({ picks: ['rzed'] });
    assert.deepEqual([refused.status, (await refused.json()).error], [400, "the hub's reviewers have no rzed"]);
    assert.equal((await send({ picks: 'rann' })).status, 400, 'picks come as a list');
    assert.deepEqual([read('board.json').reviewer_picks, (await events('reviewers-added')).length], [['rbob', 'rcy'], before[0] + 1]);
    await ok200(await send({ picks: [] }));
    assert.deepEqual([read('board.json').reviewer_picks, (await events('reviewers-removed'))[0]], [[], { remove: ['Bob', 'Cy'] }]);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
    fs.rmSync(listFile, { force: true });
  }
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test("/api/board leaves resolved questions out while its topics still count and list them, and /api/questions answers a topic's resolved questions", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const ask = (id, topic, extra = {}) => ({ id, topic, question: `${id}?`, options: [{ id: 'A', label: 'This' }], ...extra });
  const done = { resolved: 'Acted on', resolved_at: '2026-10-30T10:00:00.000Z' };
  fs.writeFileSync(ownerFile, JSON.stringify({ topics: [{ id: 'plan', title: 'Plan' }, { id: 'old', title: 'Old' }],
    items: [ask('open1', 'plan'), ask('gone1', 'plan', done), ask('gone2', 'old', done), ask('gone3', 'old', done)] }));
  const get = async (p) => (await fetch(`${base}${p}`)).json();
  try {
    await heard(ownerFile);
    const b = await get('/api/board');
    assert.deepEqual(b.owner.map((q) => q.id), ['open1']);
    assert.deepEqual(b.ownerTopics.map((t) => [t.id, t.state, t.questions, t.open, t.resolved]),
      [['plan', 'open', ['open1', 'gone1'], 1, 1], ['old', 'resolved', ['gone2', 'gone3'], 0, 2]]);
    const old = await get('/api/questions?topic=old');
    assert.deepEqual(old.questions.map((q) => [q.id, q.state, q.resolved, q.options.length]), [['gone2', 'resolved', 'Acted on', 1], ['gone3', 'resolved', 'Acted on', 1]]);
    assert.deepEqual((await get('/api/questions?topic=plan')).questions.map((q) => q.id), ['gone1']);
    assert.deepEqual(await get('/api/questions?topic=nowhere'), { questions: [] });
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

// The server marks a card new to the board read right after the board change that brought it (markNewCards), which is
// another change to the board; putWave's settled() has waited for it, so two reads of the board after it compare alike.
test("/api/board carries its change number as its version and ETag: a reload naming it answers 304 with no body until the board changes, and an events POST's board carries the number the next reload has", async () => {
  await putWave(JSON.stringify({ items: [{ id: 'E1', title: 'Tagged', lane: 'todo' }, { id: 'E2', title: 'Other', lane: 'todo' }] }));
  const first = await raw('/api/board', { 'accept-encoding': 'gzip' });
  const tag = first.headers.etag;
  const body = JSON.parse(zlib.gunzipSync(first.body));
  assert.equal(tag, `W/"${body.version}"`);
  assert.ok(Number.isInteger(body.version));
  assert.ok(body.items.every((i) => Number.isInteger(i.changed) && i.changed <= body.version));
  const again = await raw('/api/board', { 'accept-encoding': 'gzip', 'if-none-match': `"${body.version}"` });
  assert.deepEqual([again.status, again.body.length, again.headers.etag, again.headers['cache-control']], [304, 0, tag, 'no-store']);
  const posted = await (await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-bump', key: 't/E2' }) })).json();
  assert.ok(posted.board.version > body.version);
  assert.equal(posted.board.onHost, true);
  const stale = await raw('/api/board', { 'if-none-match': tag });
  assert.equal(stale.status, 200);
  assert.equal(JSON.parse(stale.body).version, posted.board.version);
  assert.equal((await raw('/api/board', { 'if-none-match': `"${posted.board.version}"` })).status, 304);
});

test("onHost rides beside the board: a phone and the host's browser read the same change number, each with its own onHost", async () => {
  const host = await (await fetch(`${base}/api/board`)).json();
  const phone = await (await fetch(`${base}/api/board`, { headers: { 'x-forwarded-for': '100.64.0.9' } })).json();
  assert.deepEqual([host.onHost, phone.onHost], [true, false]);
  assert.equal(phone.version, host.version);
  const patch = await (await fetch(`${base}/api/board?since=${host.version}`, { headers: { 'x-forwarded-for': '100.64.0.9' } })).json();
  assert.deepEqual([patch.since, patch.onHost], [host.version, false]);
});

test("a reload naming the number it holds as since gets a patch of the cards changed after it, a tap naming it gets one too, and a since the board can't answer gets the whole board", async () => {
  const vmContext = (await import('node:vm')).createContext({});
  (await import('node:vm')).runInContext(fs.readFileSync(new URL('./public/ui-patch.js', import.meta.url), 'utf8'), vmContext);
  const { applyPatch } = vmContext.BoardUI;
  const content = (b) => { const { generatedAt: _, ...rest } = JSON.parse(JSON.stringify(b)); return rest; };
  const get = async (q = '') => (await fetch(`${base}/api/board${q}`)).json();
  // The cards earlier tests' asks became stay, so no ask is left without its card for the server to file again.
  const asked = JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.filter((i) => i.from_ask);
  await putWave(JSON.stringify({ items: [...asked, { id: 'F1', title: 'Patched', lane: 'todo', phase: 'discussing' }, { id: 'F2', title: 'Still', lane: 'todo', phase: 'discussing' }, { id: 'F3', title: 'Gone soon', lane: 'todo', phase: 'discussing' }] }));
  const first = await get();
  await putWave(JSON.stringify({ items: [...asked, { id: 'F1', title: 'Patched again', lane: 'todo', phase: 'discussing' }, { id: 'F2', title: 'Still', lane: 'todo', phase: 'discussing' }] }));
  const patch = await get(`?since=${first.version}`);
  assert.equal(patch.since, first.version);
  assert.deepEqual(patch.lists.items.set.map((c) => [c.key, c.title]), [['t/F1', 'Patched again']]);
  assert.deepEqual(patch.lists.items.drop, ['t/F3']);
  const whole = await get();
  assert.equal(patch.version, whole.version);
  assert.deepEqual(content(applyPatch(first, patch)), content(whole));

  const posted = await (await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-bump', key: 't/F2', since: whole.version }) })).json();
  assert.equal(posted.board.since, whole.version);
  assert.deepEqual(posted.board.lists.items.set.map((c) => c.key), ['t/F2']);
  const event = eventLog(site).findLast((e) => e.kind === 'card-bump');
  assert.equal('since' in event.data, false);
  assert.deepEqual(content(applyPatch(whole, posted.board)), content(await get()));

  for (const since of ['nothing', String(whole.version + 1000), '1']) {
    const unknown = await get(`?since=${since}`);
    assert.equal(unknown.since, undefined, since);
    assert.ok(Array.isArray(unknown.items));
  }
});

// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md
test("a whole board carries no threads; a patch carries the lines added to each card's thread since, and /api/thread answers the same thread the board's sync carries", async () => {
  const vmContext = (await import('node:vm')).createContext({});
  (await import('node:vm')).runInContext(fs.readFileSync(new URL('./public/ui-patch.js', import.meta.url), 'utf8'), vmContext);
  const { threadPatch } = vmContext.BoardUI;
  const get = async (q) => (await fetch(`${base}${q}`)).json();
  // The cards earlier tests' asks became stay, so no ask is left without its card for the server to file again.
  const items = path.join(site, 'data', 'items.json');
  const asked = fs.existsSync(items) ? JSON.parse(fs.readFileSync(items, 'utf8')).items.filter((i) => i.from_ask) : [];
  const file = path.join(site, 'data', 'threads', 't__H1.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ts: '2026-11-14T10:00:00.000Z', who: 'claude', text: 'First' }) + '\n');
  await putWave(JSON.stringify({ items: [...asked, { id: 'H1', title: 'Threaded', lane: 'todo', phase: 'discussing' }] }));
  const first = await get('/api/board');
  assert.equal(first.threads, undefined);
  const held = await get('/api/thread?key=t%2FH1');
  assert.deepEqual(held.map((m) => m.text), ['First']);
  fs.appendFileSync(file, JSON.stringify({ ts: '2026-11-14T10:01:00.000Z', who: 'claude', text: 'Second' }) + '\n');
  await heard(file);
  const patch = await get(`/api/board?since=${first.version}`);
  assert.deepEqual(JSON.parse(JSON.stringify(patch.threads['t/H1'])), { from: 1, lines: [{ ...held[0], ts: '2026-11-14T10:01:00.000Z', text: 'Second' }] });
  const { set } = threadPatch(new Map([['t/H1', held]]), patch.threads);
  assert.deepEqual(JSON.parse(JSON.stringify(new Map(set).get('t/H1'))), await get('/api/thread?key=t%2FH1'));
});

// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md
test("a whole board carries no notes, /api/sync answers those of its cards that have some, and a patch carries a card's notes whole once they change", async () => {
  const get = async (q) => (await fetch(`${base}${q}`)).json();
  const items = path.join(site, 'data', 'items.json');
  const asked = fs.existsSync(items) ? JSON.parse(fs.readFileSync(items, 'utf8')).items.filter((i) => i.from_ask) : [];
  const file = path.join(site, 'data', 'N1-notes.md');
  fs.writeFileSync(file, '# N1\n');
  await putWave(JSON.stringify({ items: [...asked, { id: 'N1', title: 'Noted', lane: 'todo', phase: 'discussing', plan: 'N1-notes.md' },
    { id: 'N2', title: 'Short', lane: 'todo', phase: 'discussing', notes: 'Short text' }, { id: 'N3', title: 'Bare', lane: 'todo', phase: 'discussing' },
    { id: 'N4', title: 'Missing file', lane: 'todo', phase: 'discussing', plan: 'N4-gone.md' }] }));
  const first = await get('/api/board');
  assert.equal(first.notes, undefined);
  assert.equal(first.cardNotes, undefined);
  assert.deepEqual((await get('/api/sync?cards=open')).notes, { 't/N1': '# N1\n', 't/N2': 'Short text' }, 'a card with no notes, or a notes file that is gone, has none');
  fs.writeFileSync(file, '# N1\n\n## Build notes\n');
  await heard(file);
  const patch = await get(`/api/board?since=${first.version}`);
  assert.deepEqual(patch.notes, { 't/N1': '# N1\n\n## Build notes\n' });
  assert.equal((await get(`/api/board?since=${patch.version}`)).notes, undefined, 'unchanged notes ride no patch');
});

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
test("a page's first board leaves out each question's context and options, and two answers bring the rest: the open cards' threads and notes with those, then the Done cards'", async () => {
  const get = async (q) => (await fetch(`${base}${q}`)).json();
  const items = path.join(site, 'data', 'items.json');
  const asked = fs.existsSync(items) ? JSON.parse(fs.readFileSync(items, 'utf8')).items.filter((i) => i.from_ask) : [];
  const owner = path.join(site, 'data', 'owner.json');
  const ownerBefore = fs.existsSync(owner) ? fs.readFileSync(owner, 'utf8') : null;
  const options = [{ id: 'A', label: 'Wide', detail: 'Fills the page' }, { id: 'B', label: 'Narrow' }];
  try {
    fs.writeFileSync(owner, JSON.stringify({ topics: [], items: [{ id: 'sy-q1', topic: 'item:t/Y1', question: 'How wide?', context: 'The page has room.', options }] }));
    await putWave(JSON.stringify({ items: [...asked, { id: 'Y1', title: 'Open', lane: 'todo', phase: 'discussing', notes: 'Open notes' },
      { id: 'Y2', title: 'Closed', lane: 'done', closed_at: '2026-11-14T10:00:00.000Z', notes: 'Done notes' }] }));
    await heard(owner);
    const whole = await get('/api/board');
    const first = await get('/api/board?first=1');
    const question = (b) => b.owner.find((q) => q.id === 'sy-q1');
    assert.deepEqual([question(whole).context, question(whole).options], ['The page has room.', options], 'any other reader gets the question whole');
    const { context: _, options: __, ...rest } = question(whole);
    assert.deepEqual(question(first), rest);
    assert.equal(first.version, whole.version, 'both are the same board');

    const [open, done] = [await get('/api/sync?cards=open'), await get('/api/sync?cards=done')];
    const lane = (key) => whole.items.find((i) => i.key === key).lane;
    assert.deepEqual([...Object.keys(open.threads), ...Object.keys(done.threads)].sort(), whole.items.map((i) => i.key).sort(), 'every card is in one of the two');
    assert.deepEqual(Object.keys(done.threads).filter((k) => lane(k) !== 'done'), []);
    assert.ok('t/Y2' in done.threads);
    assert.deepEqual(open.threads['t/Y1'], await get('/api/thread?key=t%2FY1'));
    assert.deepEqual([open.notes['t/Y1'], done.notes], ['Open notes', { 't/Y2': 'Done notes' }]);
    assert.deepEqual([open.questions, done.questions], [{ 'sy-q1': { context: 'The page has room.', options } }, {}]);
  } finally {
    if (ownerBefore === null) fs.rmSync(owner); else fs.writeFileSync(owner, ownerBefore);
    await heard(owner);
  }
});

test('the board a page reads carries no field the page never reads', async () => {
  const board = await (await fetch(`${base}/api/board`)).json();
  assert.ok(board.items.length);
  assert.deepEqual(board.items.filter((i) => 'agents' in i || 'storedLaneAt' in i), []);
  assert.equal('itemFiles' in board, false);
});

test("while main's build is failing, the last 40 lines of its log ride the board's main; once it isn't, main carries none", async () => {
  const tryFile = path.join(site, 'data', 'try.json');
  const tryBefore = fs.existsSync(tryFile) ? fs.readFileSync(tryFile, 'utf8') : null;
  const logFile = path.join(site, 'data', 'try', 'main.log');
  const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`);
  const T0 = Date.now() - 100_000;
  startOutput(site, 'main', 'x'.repeat(100_000) + '\n', T0);
  for (const [i, line] of lines.entries()) addOutput(logFile, `${line}\n`, { at: T0 + i * 1000 });
  const main = (state) => ({ kind: 'web', cards: {}, main: { script: true, sha: 'abcdef1234', slug: 'w', at: '2026-11-15T10:00:00.000Z', state, target: 'web' } });
  try {
    fs.writeFileSync(tryFile, JSON.stringify(main('failed')));
    await heard(tryFile);
    const failed = await (await fetch(`${base}/api/board`)).json();
    assert.deepEqual(failed.main.log, lines.slice(-40));
    assert.deepEqual(failed.main.logTimes, lines.map((_, i) => i * 1000).slice(-40), 'each with its time into the build');
    fs.writeFileSync(tryFile, JSON.stringify(main('running')));
    await heard(tryFile);
    const patch = await (await fetch(`${base}/api/board?since=${failed.version}`)).json();
    assert.deepEqual([patch.set.main.log, patch.set.main.logTimes], [null, null]);
  } finally {
    if (tryBefore === null) fs.rmSync(tryFile); else fs.writeFileSync(tryFile, tryBefore);
    for (const file of [logFile, timesFileOf(logFile)]) fs.rmSync(file);
    await heard(tryFile);
  }
});

test('an event posted with board=0, as the hub posts, is answered with its id alone, building no board', async () => {
  const r = await fetch(`${base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ping', title: 'Hub' }) });
  const answer = await r.json();
  assert.deepEqual(Object.keys(answer), ['id']);
  const event = eventLog(site).findLast((e) => e.kind === 'ping');
  assert.deepEqual([event.id, event.data], [answer.id, { title: 'Hub' }]);
});

test("a card's question topic in the page's board carries no title of its own: the page names it from its card", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  await putWave(JSON.stringify({ items: [{ id: 'G1', title: 'Asked' }] }));
  fs.writeFileSync(ownerFile, JSON.stringify({ topics: [{ id: 'plan', title: 'Plan', summary: 'Kept' }], items: [{ id: 'g1', topic: 'item:t/G1', question: 'Which?', options: [{ id: 'A', label: 'This' }] }, { id: 'g2', topic: 'plan', question: 'Ship?', options: [{ id: 'A', label: 'Yes' }] }] }));
  try {
    await heard(ownerFile);
    const b = await (await fetch(`${base}/api/board`)).json();
    assert.ok(b.items.some((i) => i.key === 't/G1'), 'the board serves the task');
    assert.deepEqual(b.ownerTopics.map((t) => [t.id, t.card, t.title, t.summary]), [['item:t/G1', 't/G1', undefined, undefined], ['plan', undefined, 'Plan', 'Kept']]);
  } finally { fs.writeFileSync(ownerFile, '{"items":[]}'); }
});

test("the board's version depends on its data alone: a minute later with nothing changed it is the same, and the Block choices carry their lengths, not clock words", async () => {
  const dir = fs.realpathSync(tempDir('board-version-'));
  const at = path.join(dir, 'site');
  fs.mkdirSync(path.join(at, 'data'), { recursive: true });
  fs.writeFileSync(path.join(at, 'board.json'), JSON.stringify({ title: 'V', items: 'data/items.json', slug: 'v' }));
  fs.writeFileSync(path.join(at, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'V1', title: 'Todo', phase: 'backlog' }, { id: 'V2', title: 'Held', held: true, phase: 'backlog' }] }));
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  try {
    const stdout = await nodeOut(['--input-type=module', '-e', `
      import { mock } from 'node:test';
      mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-04T10:00:20Z') });
      const { startServer } = await import(${JSON.stringify(server)});
      const { server } = await startServer({ site: ${JSON.stringify(at)}, signedIn: () => true });
      const get = () => new Promise((resolve) => {
        const req = { method: 'GET', url: '/api/board', headers: {}, socket: { remoteAddress: '127.0.0.1' } };
        const res = { req, writeHead() { return this; }, end(body) { resolve(JSON.parse(body)); } };
        server.emit('request', req, res);
      });
      const first = await get();
      mock.timers.tick(61000);
      const later = await get();
      console.log(JSON.stringify({ versions: [first.version, later.version], times: [first.generatedAt, later.generatedAt], holdChoices: later.holdChoices }));
      process.exit(0);
    `], { ...process.env, KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', HOME: dir });
    const out = JSON.parse(stdout);
    assert.notEqual(out.times[0], out.times[1]);
    assert.equal(out.versions[0], out.versions[1]);
    assert.deepEqual(out.holdChoices, [{ value: '1h', label: '1h', ms: 3_600_000 }, { value: '3h', label: '3h', ms: 10_800_000 }, { value: '6h', label: '6h', ms: 21_600_000 },
      { value: '1d', label: '1d', ms: 86_400_000 }, { value: 'forever', label: 'Forever', ms: null }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-17-0500-no-board-pushes-when-it-goes-idle.md
test('a board pushes nothing when it goes idle, however long it stays idle', async () => {
  const dir = fs.realpathSync(tempDir('board-idle-'));
  const at = path.join(dir, 'site');
  fs.mkdirSync(path.join(at, 'data'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(at, 'board.json'), JSON.stringify({ title: 'Idle board', items: 'data/items.json', slug: 'i' }));
  fs.writeFileSync(path.join(at, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'I1', title: 'Open' }] }));
  fs.writeFileSync(path.join(dir, 'push-stub.mjs'), "import fs from 'node:fs'; fs.appendFileSync(process.env.STUB_CALLS, JSON.stringify(process.argv.slice(3)) + '\\n'); console.log('sent');");
  const calls = path.join(dir, 'push-calls.jsonl');
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  try {
    const stdout = await nodeOut(['--input-type=module', '-e', `
      import fs from 'node:fs';
      import { mock } from 'node:test';
      mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-04T10:00:00Z') });
      const wave = ${JSON.stringify(path.join(at, 'data', 'items.json'))};
      const pushes = () => (fs.existsSync(${JSON.stringify(calls)}) ? fs.readFileSync(${JSON.stringify(calls)}, 'utf8').trim().split('\\n').map((l) => JSON.parse(l)) : []);
      const { startServer } = await import(${JSON.stringify(server)});
      const board = await startServer({ site: ${JSON.stringify(at)}, signedIn: () => true });
      // Writes a file and has the server hear it, then waits for every check that started.
      const heard = async (file, text) => { fs.writeFileSync(file, text); board.changed(file); await board.settled(); };
      const write = (items) => heard(wave, JSON.stringify({ items }));
      await board.settled();
      const done = (id, mins) => { const at = new Date(Date.parse('2026-11-04T10:00:00Z') + mins * 60000).toISOString(); return { id, title: id, lane: 'done', lane_at: at, closed_at: at }; };
      await write([{ id: 'I1', title: 'Open' }, done('I2', 5)]);
      mock.timers.tick(16 * 60000);
      await write([{ id: 'I1', title: 'Open.' }, done('I2', 5)]);
      mock.timers.tick(15 * 60000);
      await write([{ id: 'I1', title: 'Open!' }, done('I2', 5)]);
      console.log(JSON.stringify({ pushes: pushes(), idleFile: fs.existsSync(${JSON.stringify(path.join(at, 'data', 'idle.json'))}) }));
      process.exit(0);
    `], { ...process.env, KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', HOME: dir, PREFIX: '', KICKFLIP_PUSH_CMD: JSON.stringify([process.execPath, path.join(dir, 'push-stub.mjs'), 'push']), STUB_CALLS: calls });
    const out = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.deepEqual(out, { pushes: [], idleFile: false });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md
test("data/sync.json keeps the change numbers across a restart: the counter carries on, and a page holding a number from before catches up with a patch", async () => {
  const dir = tempDir('board-sync-');
  const at = path.join(dir, 'site');
  fs.mkdirSync(path.join(at, 'data'), { recursive: true });
  fs.writeFileSync(path.join(at, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 's' }));
  fs.writeFileSync(path.join(at, 'data', 'owner.json'), '{"items":[]}');
  const wave = (titles) => fs.writeFileSync(path.join(at, 'data', 'items.json'), JSON.stringify({ items: titles.map((title, i) => ({ id: `S${i + 1}`, title, phase: 'discussing' })) }));
  wave(['One', 'Two']);
  const file = path.join(at, 'data', 'sync.json');
  // A server on the site in this process, once its start's passes have finished.
  const start = async () => {
    const { startServer } = await import('./server.mjs');
    const server = await startServer({ site: at, signedIn: () => true });
    await server.settled();
    return { ...server, get: async (q = '') => (await fetch(`http://127.0.0.1:${server.server.address().port}/api/board${q}`)).json() };
  };
  const first = await start();
  let held;
  try {
    held = await first.get();
    assert.deepEqual(held.items.map((i) => [i.key, Boolean(i.readAt)]), [['s/S1', true], ['s/S2', true]], 'the board reads both tasks');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).n, held.version);
  } finally { await first.close(); }
  // Renamed in the file as the board left it, which keeps each task's lane time.
  const items = path.join(at, 'data', 'items.json');
  const stored = JSON.parse(fs.readFileSync(items, 'utf8'));
  stored.items[1].title = 'Two, renamed while the server was down';
  fs.writeFileSync(items, JSON.stringify(stored));
  const second = await start();
  try {
    const patch = await second.get(`?since=${held.version}`);
    assert.equal(patch.since, held.version);
    assert.ok(patch.version > held.version);
    assert.deepEqual(patch.lists.items.set.map((i) => [i.key, i.title, i.changed]), [['s/S2', 'Two, renamed while the server was down', patch.version]]);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).n, patch.version);
  } finally { await second.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-11-05-0910-read-marks-live-on-the-board.md
test("read marks live on the board: a card new to it is read up to then, POST /api/read moves a mark only forward, every page's board carries it as the card's readAt, and a card leaving the board drops its mark", async () => {
  const waveFile = path.join(site, 'data', 'items.json');
  const readFile = path.join(site, 'data', 'read.json');
  const before = fs.existsSync(waveFile) ? fs.readFileSync(waveFile, 'utf8') : null;
  const wave = before ? JSON.parse(before) : { items: [] };
  const post = (body) => fetch(`${base}/api/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const card = async (key) => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === key);
  const marks = () => JSON.parse(fs.readFileSync(readFile, 'utf8')).cards;
  try {
    const start = new Date().toISOString();
    await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'R1', title: 'Read' }, { id: 'R2', title: 'Dropped' }] }));
    assert.ok((await card('t/R2')).readAt, 'tasks new to the board get a mark');
    const first = (await card('t/R1')).readAt;
    assert.ok(first >= start, `${first} is when the server first saw the task`);

    await ok200(post({ marks: { 't/R1': '2099-01-01T00:00:00.000Z' } }));
    assert.equal((await card('t/R1')).readAt, '2099-01-01T00:00:00.000Z');
    await ok200(post({ marks: { 't/R1': '2098-01-01T00:00:00.000Z', 'gone/X': '2099-01-01T00:00:00.000Z' } }));
    assert.equal((await card('t/R1')).readAt, '2099-01-01T00:00:00.000Z', 'an older mark leaves the later one');
    assert.equal(marks()['gone/X'], undefined, 'a task not on the board keeps no mark');

    for (const bad of [{}, { marks: [] }, { marks: { 't/R1': 5 } }, { marks: { 't/R1': 'yesterday' } }]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));

    await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'R1', title: 'Read' }] }));
    assert.equal(marks()['t/R2'], undefined, 'the dropped task loses its mark');
    assert.equal(marks()['t/R1'], '2099-01-01T00:00:00.000Z');
  } finally { if (before) await putWave(before); else fs.rmSync(waveFile); }
});

// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
test("composer drafts live on the board: POST /api/drafts saves a box's text and files at the server's time, every page's board carries them as drafts, and a reply's draft goes when its card leaves the board", async () => {
  const waveFile = path.join(site, 'data', 'items.json');
  const before = fs.existsSync(waveFile) ? fs.readFileSync(waveFile, 'utf8') : null;
  const wave = before ? JSON.parse(before) : { items: [] };
  const post = (body) => fetch(`${base}/api/drafts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const drafts = async () => (await (await fetch(`${base}/api/board`)).json()).drafts;
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  try {
    await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'D1', title: 'Drafted' }] }));
    const reply = await (await ok200(post({ id: 'item:t/D1', text: 'Half a reply', files: [{ ...shot, path: '/etc/passwd' }] }))).json();
    const ask = await (await ok200(post({ id: 'ask', text: 'A new task' }))).json();
    assert.deepEqual([reply.text, reply.files, ask.text], ['Half a reply', [{ ...shot, path: path.join(site, 'data', shot.url) }], 'A new task']);
    assert.deepEqual(await drafts(), { 'item:t/D1': reply, ask }, 'a save answers with the draft every board answer carries');
    const late = await (await ok200(post({ id: 'ask', text: 'From before', times: { text: '2026-01-01T00:00:00.000Z' } }))).json();
    assert.deepEqual(late, ask, 'an older change arriving late loses');
    for (const bad of [{}, { id: 'edit:e1', text: '' }, { id: 'ask', text: 5 }, { id: 'ask', text: '', files: [{ url: '/etc/passwd' }] }]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));

    await putWave(JSON.stringify(wave));
    assert.deepEqual(Object.keys(await drafts()), ['ask'], 'the card left, and its reply draft with it');
  } finally { if (before) await putWave(before); else fs.rmSync(waveFile); }
});

// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
test("a form's draft lives on the board: GET /api/drafts answers it for a page no board answer reaches, and a task's goes once the task is done", async () => {
  const waveFile = path.join(site, 'data', 'items.json');
  const before = fs.existsSync(waveFile) ? fs.readFileSync(waveFile, 'utf8') : null;
  const wave = before ? JSON.parse(before) : { items: [] };
  const time = new Date(Date.now() - 1000).toISOString();
  const post = (id, fields) => ok200(fetch(`${base}/api/drafts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, fields, times: Object.fromEntries(Object.keys(fields).map((name) => [name, time])) }) }));
  const forms = async () => Object.fromEntries(Object.entries((await (await ok200(fetch(`${base}/api/drafts`))).json()).drafts).filter(([id]) => id.startsWith('form:')).map(([id, d]) => [id, d.fields]));
  const task = (lane) => putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'FD1', title: 'Formed', lane }] }));
  try {
    await task('progress');
    await post('form:rename', { name: 'Skate Park' });
    await post('form:blocked-until:item:t/FD1', { until: 'the API ships' });
    assert.deepEqual(await forms(), { 'form:rename': { name: 'Skate Park' }, 'form:blocked-until:item:t/FD1': { until: 'the API ships' } });
    await task('done');
    await fetch(`${base}/api/board`);
    assert.deepEqual(await forms(), { 'form:rename': { name: 'Skate Park' } });
  } finally { if (before) await putWave(before); else fs.rmSync(waveFile); }
});

// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
test("a question's unsent pick, note and files live on the board as q:<id>: they stay while the question is open and go with it once it is gone from the board", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const post = (body) => fetch(`${base}/api/drafts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const drafts = async () => (await (await fetch(`${base}/api/board`)).json()).drafts;
  const waveFile = path.join(site, 'data', 'items.json');
  const before = fs.existsSync(waveFile) ? fs.readFileSync(waveFile, 'utf8') : null;
  const wave = before ? JSON.parse(before) : { items: [] };
  fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'pq1', topic: 'item:t/PQ1', question: 'Keep?', options: [{ id: 'A', label: 'Keep' }] }] }));
  try {
    await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'PQ1', title: 'Asked', lane: 'progress' }] }));
    const kept = await (await ok200(post({ id: 'q:pq1', text: 'Because', choice: 'A', files: [{ url: 'uploads/1-a.png' }] }))).json();
    assert.deepEqual(kept.files.map((f) => f.url), ['uploads/1-a.png']);
    await ok200(post({ id: 'q:gone', text: 'Nothing asks this', choice: null }));
    await putWave(JSON.stringify({ ...wave, items: [...wave.items, { id: 'PQ1', title: 'Asked', lane: 'progress' }, { id: 'PQ2', title: 'Another' }] }));
    assert.deepEqual([(await drafts())['q:pq1'], kept.text, kept.choice], [kept, 'Because', 'A']);
    assert.equal((await drafts())['q:gone'], undefined, 'no open question has it');

    fs.writeFileSync(ownerFile, '{"items":[]}');
    await putWave(JSON.stringify(wave));
    assert.equal((await drafts())['q:pq1'], undefined, 'the question left the board');
  } finally {
    fs.writeFileSync(ownerFile, '{"items":[]}');
    if (before) await putWave(before); else fs.rmSync(waveFile);
  }
});

// docs/adr/2026-11-18-0700-the-hub-has-no-sharing-only-the-owners-tailnet-identity-gets-in.md
test('a board has no sharing: api/share is no route, and an old board.json share writes nothing', async () => {
  const cfg = { title: 'T', items: 'data/items.json', slug: 't' };
  const kept = JSON.stringify({ ...cfg, share: ['maya@github'] });
  fs.writeFileSync(path.join(site, 'board.json'), kept);
  try {
    const r = await fetch(`${base}/api/share`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ add: 'sam@github' }) });
    assert.equal(r.status, 405);
    assert.equal(fs.readFileSync(path.join(site, 'board.json'), 'utf8'), kept);
  } finally {
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify(cfg));
  }
});

// docs/adr/2026-11-16-2000-board-settings-edits-the-boards-description.md
test("Board Settings' description reads and saves the manifest's, with how it was set, refusing an empty or over-long one", async () => {
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { site: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], description: 'Old words', description_source: 'new-board', description_at: '2026-11-12T10:00:00.000Z' } } }));
  const post = (description) => fetch(`${base}/api/description`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description }) });
  try {
    assert.deepEqual(await (await fetch(`${base}/api/description`)).json(), { description: 'Old words', source: 'new-board', at: '2026-11-12T10:00:00.000Z' });
    const saved = await (await post('  The shop board  ')).json();
    assert.deepEqual([saved.description, saved.source, typeof saved.at], ['The shop board', 'settings', 'string']);
    assert.deepEqual(JSON.parse(fs.readFileSync(manifest, 'utf8')).sites.site, { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], description: 'The shop board', description_source: 'settings', description_at: saved.at });
    for (const bad of ['', '   ', 'x'.repeat(241)]) assert.equal((await post(bad)).status, 400, bad.length.toString());
    assert.equal((await (await post('')).json()).error, 'A board needs a description');
    assert.equal((await (await fetch(`${base}/api/description`)).json()).description, 'The shop board');
    assert.equal((await post('x'.repeat(240))).status, 200);
  } finally { fs.rmSync(manifest); }
});

test('a symlink in the board\'s public folder that leads outside its roots is not served', async () => {
  const pub = path.join(site, 'public');
  fs.mkdirSync(pub, { recursive: true });
  const secret = path.join(home, 'board-secret.js');
  fs.writeFileSync(secret, 'secret');
  fs.writeFileSync(path.join(pub, 'inside.js'), 'inside');
  fs.symlinkSync(secret, path.join(pub, 'leak.js'));
  assert.equal((await fetch(`${base}/inside.js`)).status, 200);
  assert.equal((await fetch(`${base}/leak.js`)).status, 404);
});

// docs/adr/2026-11-26-2200-a-let-me-know-when-reminder-pushes-once.md
test("a task's reminder pushes once when it needs the owner or is done, then clears", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const before = pushes().length;
  const since = () => pushes().slice(before);
  const reminders = () => since().filter((c) => flag(c, 'kind') === 'reminder').map((c) => [flag(c, 'tag'), flag(c, 'title'), flag(c, 'body')]);
  const stored = (id) => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === id);
  const sent = (id) => (fs.existsSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`)) ? fs.readFileSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`), 'utf8') : '')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => String(m.line || '').startsWith('reminder')).map((m) => [m.line, m.text]);
  const done = { lane: 'done', closed_at: '2026-11-26T10:00:00.000Z', landed_sha: 'abc1234' };
  const cards = { RD: { id: 'RD', title: 'Ship the bell', lane: 'progress', remind_when: 'done' }, RN: { id: 'RN', title: 'Pick a colour', lane: 'progress', remind_when: 'needs-you' }, RC: { id: 'RC', title: 'Closes quietly', lane: 'progress', remind_when: 'needs-you' } };
  const wave = (over = {}) => putWave(JSON.stringify({ items: Object.values({ ...cards, ...over }) }));
  try {
    await wave();
    assert.deepEqual(reminders(), [], 'nothing holds yet');
    assert.equal((await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/RD').remindWhen, 'done', 'the card carries its reminder');
    fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'rn1', topic: 'item:t/RN', question: 'Blue or green?', options: [{ id: 'A', label: 'Blue' }] }] }));
    await heard(ownerFile);
    assert.deepEqual(reminders(), [['item-t/RN', 'RN: Review question', 'Blue or green?']], 'needs you: one push, as its action reads');
    assert.equal('remind_when' in stored('RN'), false, 'a fired reminder is cleared');
    assert.deepEqual(sent('RN'), [['reminder-sent', 'Reminder sent: it needs you']]);
    await wave({ RN: { ...cards.RN, remind_when: undefined }, RD: { ...cards.RD, ...done }, RC: { ...cards.RC, ...done } });
    assert.deepEqual(reminders().slice(1), [['item-t/RD', 'RD is done', 'Ship the bell']], 'done: one push');
    assert.deepEqual(sent('RD'), [['reminder-sent', "Reminder sent: it's done"]]);
    assert.deepEqual(sent('RC'), [['reminder-dropped', 'Reminder dropped: it closed without needing you']], 'a needs-you reminder on a closed task ends with no push');
    assert.equal('remind_when' in stored('RD') || 'remind_when' in stored('RC'), false);
    await putWave(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8'));
    assert.equal(reminders().length, 2, 'each fires once');
  } finally {
    fs.writeFileSync(ownerFile, '{"items":[]}');
    await putWave(JSON.stringify({ items: [] }));
    await heard(ownerFile);
  }
});

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
// This file's board is on no manifest, so it has no orchestrator to write a summary and pushes its own plain words;
// bell-server.test.mjs has one.
test("the owner's bell on a task: one push under one tag once it waits on them, none at any other change, the last when it's done, and the lit bell's tap takes it off", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const stored = (id) => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === id);
  const before = pushes().length;
  const bells = () => pushes().slice(before).filter((c) => flag(c, 'kind') === 'bell').map((c) => [flag(c, 'tag'), flag(c, 'title'), flag(c, 'body')]);
  const card = (over = {}) => ({ id: 'WB', title: 'Ring the bell', lane: 'todo', ...stored('WB'), ...over });
  try {
    await putWave(JSON.stringify({ items: [{ id: 'WB', title: 'Ring the bell', lane: 'todo' }, { id: 'WX', title: 'No bell', lane: 'todo' }] }));
    const [status, out] = await post({ kind: 'card-bell', key: 't/WB', on: true, sendId: 'bell-1' });
    assert.equal(status, 200, out.error);
    assert.equal(out.board.items.find((i) => i.id === 'WB').bell, true);
    assert.deepEqual(await post({ kind: 'card-bell', key: 't/WB', on: true }), [400, { error: 'WB already has its bell or is done, so nothing changed.' }]);
    await heard(path.join(site, 'data', 'items.json'));
    assert.deepEqual(bells(), [], 'setting the bell pushes nothing');
    await putWave(JSON.stringify({ items: [card({ lane: 'progress' }), { id: 'WX', title: 'No bell', lane: 'progress' }] }));
    assert.deepEqual(bells(), [], 'a lane move');
    const thread = path.join(site, 'data', 'threads', 't__WB.jsonl');
    fs.appendFileSync(thread, JSON.stringify({ ts: new Date().toISOString(), who: 'claude', text: 'The chime is louder' }) + '\n');
    await heard(thread);
    assert.deepEqual(bells(), [], 'a message');
    fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'wb1', topic: 'item:t/WB', question: 'Bell or chime?', options: [{ id: 'A', label: 'Bell' }] },
      { id: 'wx1', topic: 'item:t/WX', question: 'And here?', options: [{ id: 'A', label: 'Yes' }] }] }));
    await heard(ownerFile);
    assert.deepEqual(bells(), [['item-t/WB', 'WB: Review question', 'Bell or chime?']], 'it waits on the owner; the card with no bell pushes nothing');
    await heard(ownerFile);
    assert.equal(bells().length, 1, 'no push while it stands');
    fs.writeFileSync(ownerFile, '{"items":[]}');
    await heard(ownerFile);
    await putWave(JSON.stringify({ items: [card({ lane: 'done', closed_at: '2026-11-26T10:00:00.000Z', landed_sha: 'abc1234' })] }));
    assert.deepEqual(bells().slice(1), [['item-t/WB', 'WB merged', 'Ring the bell']]);
    assert.equal('bell' in stored('WB'), false, "a done task's bell ends");
    await putWave(JSON.stringify({ items: [{ id: 'WC', title: 'Cancel it', lane: 'progress', bell: true }] }));
    const [off] = await post({ kind: 'card-bell', key: 't/WC', on: false, sendId: 'bell-2' });
    assert.equal(off, 200);
    assert.equal('bell' in stored('WC'), false);
    await putWave(JSON.stringify({ items: [{ ...stored('WC'), lane: 'done', closed_at: '2026-11-26T10:00:00.000Z' }] }));
    assert.equal(bells().length, 2, 'a bell taken off pushes no more');
  } finally {
    fs.writeFileSync(ownerFile, '{"items":[]}');
    await putWave(JSON.stringify({ items: [] }));
    await heard(ownerFile);
  }
});

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
test("a reminder on a belled task leaves the bell on, and the event it waits on pushes once", async () => {
  const ownerFile = path.join(site, 'data', 'owner.json');
  const stored = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.find((i) => i.id === 'WR');
  const before = pushes().length;
  const sent = () => pushes().slice(before).map((c) => [flag(c, 'kind'), flag(c, 'tag'), flag(c, 'title')]);
  try {
    await putWave(JSON.stringify({ items: [{ id: 'WR', title: 'Both on', lane: 'progress', bell: true, remind_when: 'needs-you' }] }));
    fs.writeFileSync(ownerFile, JSON.stringify({ items: [{ id: 'wr1', topic: 'item:t/WR', question: 'Which one?', options: [{ id: 'A', label: 'This' }] }] }));
    await heard(ownerFile);
    assert.deepEqual(sent(), [['bell', 'item-t/WR', 'WR: Review question']]);
    assert.deepEqual([stored().bell, stored().remind_when], [true, undefined], 'the reminder ends and the bell stays');
  } finally {
    fs.writeFileSync(ownerFile, '{"items":[]}');
    await putWave(JSON.stringify({ items: [] }));
    await heard(ownerFile);
  }
});

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
test("the owner's own Done on a belled task ends its bell with no push and closes the bell's earlier notification", async (t) => {
  const { startFakeDevice } = await import('../hub/fake-device.mjs');
  const device = await startFakeDevice();
  const subs = path.join(home, '.claude', 'kickflip', 'push', 'subs.json');
  fs.mkdirSync(path.dirname(subs), { recursive: true });
  fs.writeFileSync(subs, JSON.stringify([device.subscription]));
  process.env.KICKFLIP_HUB_PORT = String(device.port);
  t.after(async () => { fs.rmSync(subs, { force: true }); delete process.env.KICKFLIP_HUB_PORT; await device.close(); await putWave(JSON.stringify({ items: [] })); });
  const itemsFile = path.join(site, 'data', 'items.json');
  const stored = (id) => JSON.parse(fs.readFileSync(itemsFile, 'utf8')).items.find((i) => i.id === id);
  const lines = (id) => fs.readFileSync(path.join(site, 'data', 'threads', `t__${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((m) => String(m.line || '').startsWith('reminder')).map((m) => [m.line, m.text]);
  const before = pushes().length;
  const bells = () => pushes().slice(before).map((c) => [flag(c, 'tag'), flag(c, 'title')]);
  await putWave(JSON.stringify({ items: [{ id: 'WD', title: 'Done by hand', lane: 'review', bell: true }] }));
  const r = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-done', key: 't/WD', sendId: 'done-wd' }) });
  assert.equal(r.status, 200, await r.text());
  await heard(itemsFile);
  assert.equal(stored('WD').lane, 'done');
  assert.equal('bell' in stored('WD'), false, 'its bell ends');
  assert.deepEqual(bells(), [], 'no push: the owner knows it is done');
  assert.deepEqual(device.received.map((m) => m.close), ['item-t/WD'], "the bell's earlier notification closes");
  assert.deepEqual(lines('WD'), [['reminder-ended', 'Bell ended with your Done']]);
  await putWave(fs.readFileSync(itemsFile, 'utf8'));
  assert.deepEqual(device.received.map((m) => m.close), ['item-t/WD'], 'once');
});

// docs/adr/2026-12-18-1500-a-board-refuses-an-event-meant-for-another-board.md
test('a board refuses an event meant for another board, takes its own and one that names no board', async () => {
  const send = (headers, kind) => fetch(`${base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ kind, text: kind }) });
  const kinds = () => eventLog(site).map((e) => e.kind);
  const other = fs.mkdtempSync(path.join(home, 'other-'));
  const named = (dir) => ({ 'x-kickflip-board': encodeURIComponent(dir) });
  const refused = await send(named(other), 'foreign');
  assert.equal(refused.status, 421);
  assert.equal((await refused.json()).board, site, 'the refusal says which board it is');
  const linked = path.join(home, 'site-link');
  fs.symlinkSync(site, linked);
  // A folder named with characters past 255, which a header can only carry encoded.
  const unicode = path.join(home, '山田-link');
  fs.symlinkSync(site, unicode);
  assert.equal((await send(named(site), 'own')).status, 200);
  assert.equal((await send(named(linked), 'via-link')).status, 200);
  assert.equal((await send(named(unicode), 'unicode')).status, 200);
  assert.equal((await send({}, 'unnamed')).status, 200);
  assert.deepEqual(kinds().filter((k) => ['own', 'via-link', 'unicode', 'unnamed', 'foreign'].includes(k)), ['own', 'via-link', 'unicode', 'unnamed']);
});
