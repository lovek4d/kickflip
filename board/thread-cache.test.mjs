// docs/adr/2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, threadOf } from './domain.mjs';
import { frozen } from './files.mjs';
import { freshSync, keptOf, patchSince, stamp } from './sync.mjs';
import { threadCache, THREAD_INPUTS } from './thread-cache.mjs';

const at = (minute) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = (id) => ({ id, title: id, created: at(0), phase: 'discussing', lane: 'todo' });
// The board's inputs as a read gives them: the same frozen line objects while a thread file is unchanged (files.mjs
// readLog), fresh event, question and record objects each read.
const A_LINES = [Object.freeze({ ts: at(1), who: 'claude', text: 'On it.' })];
const B_LINES = [Object.freeze({ ts: at(1), who: 'claude', text: 'Looking.' })];
const question = (more) => ({ id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'This', description: 'The long one', preview: 'box' }], ...more });
const base = () => ({
  now: Date.parse(at(59)), owner: { items: [question()] }, working: {}, delivered: { since: at(0), events: {} }, actedOn: {},
  events: [{ id: 'e1', ts: at(2), kind: 'item-message', data: { key: 'w/A1', text: 'Please' }, reply: null }],
  threads: { 'w/A1': A_LINES, 'w/B1': B_LINES },
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [card('A1'), card('B1')] } }],
});
// A cached build beside a fresh one, and which cards' threads the cache computed.
function counted() {
  const computed = [];
  const cached = threadCache((key, thread) => { computed.push(key); return threadOf(key, thread); });
  const build = (snapshot) => {
    computed.length = 0;
    const built = buildBoard({ ...snapshot, threadOf: cached });
    assert.deepEqual(built, buildBoard(snapshot), 'the cached build is the fresh build');
    return { built, computed: [...new Set(computed)].sort() };
  };
  return build;
}

test("the cache's input list is threadOf's parameters", () => {
  // Each name at the start of the destructured list or after a comma, before its default: a default's own call
  // arguments follow a parenthesis or end at one.
  const list = /^function threadOf\(key, \{(.*?)\}\) \{/s.exec(threadOf.toString())[1];
  const params = [...list.matchAll(/(?:^|,)\s*(\w+)\s*(?==|,|$)/g)].map((m) => m[1]);
  assert.deepEqual([...THREAD_INPUTS].sort(), params.sort(), 'a new threadOf input needs its part of the cache key');
});

test("an input added to the cache's list is in its key, so a change to it computes the thread again", (t) => {
  THREAD_INPUTS.push('added');
  t.after(() => THREAD_INPUTS.pop());
  const computed = [];
  const cached = /** @type {(key: string, thread: Record<string, any>) => any} */ (threadCache((_key, thread) => { computed.push(/** @type {any} */ (thread).added); return []; }));
  const index = Object.fromEntries(['byKey', 'answers', 'asks', 'questions', 'order', 'scripts'].map((n) => [n, new Map()]));
  const cards = new Map();
  for (const added of ['one', 'one', 'two']) cached('w/A1', { cards, index, added });
  assert.deepEqual(computed, ['one', 'two']);
});

test('a rebuild with nothing changed computes no thread, and a change to one card computes that card alone', () => {
  const build = counted();
  assert.deepEqual(build(base()).computed, ['w/A1', 'w/B1'], 'the first build computes every card');
  assert.deepEqual(build(base()).computed, [], 'nothing changed');
  const changes = {
    'a new thread line': (s) => { s.threads['w/A1'] = [...A_LINES, { ts: at(3), who: 'claude', text: 'Done.' }]; },
    "a question's resolution": (s) => { s.owner.items = [question({ resolved: 'Going with A', resolved_at: at(4) })]; },
    "an option's label": (s) => { s.owner.items = [question({ options: [{ id: 'A', label: 'That', description: 'The long one', preview: 'box' }] })]; },
    "a question's withdrawn request": (s) => { s.owner.items = [question({ withdrawn: ['r1'] })]; },
    "a reply to the card's event": (s) => { s.events[0].reply = { at: at(4), md: 'Yes.' }; },
    'a new event on the card': (s) => { s.events.push({ id: 'e2', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'And' }, reply: null }); },
    'a delivery stamp': (s) => { s.delivered = { since: at(0), events: { e1: at(3) } }; },
    "a message's stored state": (s) => { s.messages = { messages: { e1: { read: at(3), taken: at(4), answered: null } } }; },
    "the orchestrator's command on the card": (s) => { s.actedOn = { 'w/A1': at(6) }; },
    'a builder record': (s) => { s.files[0].agents = { A1: { main: { kind: 'claude', started: at(7) } } }; },
    "the card's close and reopening": (s) => {
      s.events.push({ id: 'd1', ts: at(8), kind: 'card-done', data: { key: 'w/A1' }, reply: null });
      s.files[0].itemFile.items[0] = { ...card('A1'), reopened_at: at(9) };
    },
  };
  for (const [what, change] of Object.entries(changes)) {
    const s = base();
    change(s);
    assert.deepEqual(build(s).computed, ['w/A1'], what);
    build(base());
  }
});

test("a Prototype or Grill tap on a question recomputes its card's thread, and its Questions added line is no longer open", () => {
  const added = Object.freeze({ ts: at(3), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added', link: 'questions.html#q1', questions: ['q1'] });
  for (const kind of ['prototype-request', 'grill-more']) {
    const build = counted();
    const snap = () => ({ ...base(), threads: { 'w/A1': [added], 'w/B1': B_LINES } });
    const line = (built) => built.threadViews['w/A1'].find((m) => m.line === 'questions-added');
    assert.equal(line(build(snap()).built).open, true, kind);
    const s = snap();
    s.events.push({ id: 'r1', ts: at(5), kind, data: { key: 'w/A1', question: 'q1', text: '' }, reply: null });
    const after = build(s);
    assert.deepEqual(after.computed, ['w/A1'], kind);
    assert.equal(line(after.built).open, false, kind);
  }
});

test("a run's subagent count recomputes its card's thread alone, and its started line carries the new count", () => {
  const build = counted();
  const s = (subagents) => {
    const snap = { ...base(), subagents };
    snap.files[0].agents = { A1: { main: { kind: 'claude', started: at(7) } } };
    return snap;
  };
  build(s({}));
  const counted1 = build(s({ 'w/A1': { [at(7)]: { count: 1, running: 1, failed: 0 } } }));
  assert.deepEqual(counted1.computed, ['w/A1']);
  assert.equal(counted1.built.threadViews['w/A1'].find((m) => m.kind === 'agent' && m.subagents)?.subagents.count, 1);
  assert.deepEqual(build(s({ 'w/A1': { [at(7)]: { count: 1, running: 1, failed: 0 } } })).computed, [], 'nothing changed');
});

test("the orchestrator's topic recomputes no thread, and a card's new ref every thread", () => {
  const build = counted();
  const marked = () => ({ ...base(), delivered: { since: at(0), events: { e1: at(3) } } });
  build({ ...marked(), watcher: { since: at(1) } });
  const taken = build({ ...marked(), watcher: { since: at(1) }, topic: { key: 'w/A1', since: at(4) } });
  assert.deepEqual(taken.computed, [], 'the card taken');
  assert.equal(taken.built.threadViews['w/A1'].find((m) => m.eventId === 'e1').state, 'working');
  const moved = build({ ...marked(), watcher: { since: at(5) }, topic: { key: 'w/B1', since: at(6) } });
  assert.deepEqual(moved.computed, [], 'another card taken');
  assert.equal(moved.built.threadViews['w/A1'].find((m) => m.eventId === 'e1').state, 'waiting');
  const renamed = base();
  renamed.offBoard = { 'w/Z9': 'Z9' };
  build(base());
  assert.deepEqual(build(renamed).computed, ['w/A1', 'w/B1'], 'any line may name an archived card');
});

test('a task given a ticket, or an archived one renumbered, redraws the thread that names it', () => {
  const build = counted();
  const naming = (card) => Object.freeze({ ts: at(3), who: 'claude', command: 'staged', card, text: 'Marked as staged' });
  const lines = [naming('w/B1'), naming('w/Z9')];
  const s = (/** @type {{ticket?: string, archived?: string}} */ { ticket, archived = 'Z9' } = {}) => {
    const snap = { ...base(), tickets: { source: 'github' }, offBoard: { 'w/Z9': archived }, threads: { 'w/A1': lines, 'w/B1': B_LINES } };
    if (ticket) snap.files[0].itemFile.items[1] = { ...card('B1'), ticket };
    return snap;
  };
  const refs = (built) => built.threadViews['w/A1'].filter((m) => m.command === 'staged').map((m) => m.ref);
  assert.deepEqual(refs(build(s()).built), ['B1', 'Z9']);
  const ticketed = build(s({ ticket: '#5' }));
  assert.ok(ticketed.computed.includes('w/A1'));
  assert.deepEqual(refs(ticketed.built), ['#5', 'Z9']);
  const renumbered = build(s({ ticket: '#5', archived: '#7' }));
  assert.ok(renumbered.computed.includes('w/A1'));
  assert.deepEqual(refs(renumbered.built), ['#5', '#7']);
});

test("a wait line's thread is computed again once its process ends", async () => {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const wait = Object.freeze({ ts: at(2), who: 'claude', kind: 'hub', line: 'land-waiting', card: 'w/B1', text: 'Waiting for B1 to land', pid: child.pid });
    const s = () => ({ ...base(), threads: { 'w/A1': [...A_LINES, wait], 'w/B1': B_LINES } });
    const tone = (built) => built.threadViews['w/A1'].find((m) => m.line === 'land-waiting').tone;
    const build = counted();
    assert.equal(tone(build(s()).built), 'orange');
    const ended = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await ended;
    const after = build(s());
    assert.deepEqual(after.computed, ['w/A1']);
    assert.equal(tone(after.built), 'grey', 'the wait is over');
  } finally { child.kill(); }
});

test('a cached thread is never written into: a wait that clears drops its mark from the next build', () => {
  const staged = { ts: at(3), who: 'claude', command: 'staged', text: 'Marked as staged' };
  const s = (item) => ({ ...base(), owner: { items: [] }, threads: { 'w/A1': [staged] }, files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ ...card('A1'), ...item }] } }] });
  const build = counted();
  const foot = (built) => built.threadViews['w/A1'].filter((m) => m.command).map((m) => m.state ?? null);
  assert.deepEqual(foot(build(s({ phase: 'staging', staged_at: staged.ts })).built), ['waiting']);
  const cleared = build(s({ phase: 'ready' }));
  assert.deepEqual(cleared.computed, [], 'the thread itself did not change');
  assert.deepEqual(foot(cleared.built), [null], 'the wait cleared');
});

test('a card a build no longer reads leaves the cache', () => {
  const computed = [];
  const cached = threadCache((key, thread) => { computed.push(key); return threadOf(key, thread); });
  const index = Object.fromEntries(['byKey', 'answers', 'asks', 'questions', 'order', 'scripts'].map((n) => [n, new Map()]));
  // One build: the same cards map for every thread it reads.
  const build = (keys) => {
    computed.length = 0;
    const cards = new Map();
    for (const key of keys) cached(key, { lines: key === 'w/A1' ? A_LINES : B_LINES, cards, index });
    return [...computed];
  };
  build(['w/A1', 'w/B1']);
  assert.deepEqual(build(['w/A1']), []);
  assert.deepEqual(build(['w/A1', 'w/B1']), ['w/B1'], 'B1 was dropped and computed again');
});

test('a line that is not frozen, as a wait line marked over is, keys by its content', () => {
  const build = counted();
  const over = (text) => ({ ...A_LINES[0], text, over: true });
  const s = (line) => ({ ...base(), threads: { 'w/A1': [line], 'w/B1': B_LINES } });
  build(s(over('On it.')));
  assert.deepEqual(build(s(over('On it.'))).computed, [], 'a new copy of the same line');
  const line = over('On it.');
  build(s(line));
  line.text = 'Changed.';
  assert.deepEqual(build(s(line)).computed, ['w/A1'], 'the same object, changed in place');
});

// The board's sync hashes a thread only when a line of it differs from the last one stamped
// ([A page's update hashes only the threads and notes that changed](../docs/adr/2026-12-26-1010-a-pages-update-hashes-only-what-changed.md)),
// which a kept line that stays the same object is taken to: so nothing in it may change in place.
test('a kept thread is frozen all the way down, so a line that is the same object has the same words', () => {
  const s = /** @type {any} */ (base());
  const stored = frozen({ ts: at(3), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added', questions: ['q1'], refs: [{ key: 'w/B1', at: 0 }], files: ['a.png'] });
  s.threads['w/A1'] = [...A_LINES, stored];
  s.events[0].replies = [{ at: at(4), md: 'Yes.', files: ['b.png'] }];
  s.events[0].reply = s.events[0].replies[0];
  s.events.push(...['q1', 'q2'].map((id, i) => ({ id: `n${i}`, ts: at(5), kind: 'owner-answer', data: { id, choice: 'A', note: 'Why', files: ['c.png'] }, reply: null, replies: [] })));
  s.owner.items = [question(), question({ id: 'q2' })];
  s.files[0].agents = { A1: { main: { kind: 'claude', started: at(7), done: at(8), calls: [{ at: at(8), text: 'Kept A' }] } } };
  // The cache's own threads: a line a build copies after it is a new object, which the sync compares by value.
  const cached = threadCache();
  const kept = new Map();
  buildBoard({ ...s, threadOf: (key, thread) => { const msgs = cached(key, thread); kept.set(key, msgs); return msgs; } });
  const msgs = kept.get('w/A1');
  assert.ok(msgs.some((m) => m.answers?.length === 2 && m.answers[0].replies), 'the answers folded into one');
  assert.ok(msgs.some((m) => m.kind === 'calls'));
  assert.ok(msgs.some((m) => m.refs && m.files));
  const loose = [];
  const walk = (value, path) => {
    if (!value || typeof value !== 'object') return;
    if (!Object.isFrozen(value)) loose.push(path);
    for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
  };
  for (const [key, thread] of kept) walk(thread, key);
  assert.deepEqual(loose, []);
});

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./public/ui-patch.js', import.meta.url), 'utf8'), context);
const { threadPatch } = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("over a run of edits the page receives the lines and notes that changed, as when every thread and note is hashed", () => {
  const cached = threadCache();
  // A frozen line, as a thread file's read gives it.
  const said = (minute, text, more) => frozen({ ts: at(minute), who: 'claude', text, ...more });
  const state = {
    lines: [said(1, 'One'), said(2, 'Marked as staged', { command: 'staged', card: 'w/B1' })],
    events: [{ id: 'n1', ts: at(3), kind: 'owner-answer', data: { id: 'q1', choice: 'A' }, reply: null, replies: [] }],
    ticket: undefined,
    notes: '# A',
  };
  const snapshot = () => ({
    ...base(), tickets: { source: 'github' }, events: plain(state.events), threads: { 'w/A1': state.lines, 'w/B1': B_LINES },
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [card('A1'), { ...card('B1'), phase: 'ready', ...(state.ticket && { ticket: state.ticket }) }] } }],
  });
  // live keeps the sync in memory, as a server does; cold reads it back before each stamp, so it hashes everything.
  let live = freshSync(1000), cold = freshSync(1000), page = { version: 1000, threads: new Map(), notes: {} };
  const step = (what) => {
    const built = buildBoard({ ...snapshot(), threadOf: cached });
    const { threadViews, ...b } = built;
    const board = { ...b, generatedAt: '2026-12-09T10:59:00.000Z' };
    const kept = keptOf({ threadViews, cardNotes: { 'w/A1': state.notes, 'w/B1': null }, cardPrototypes: {}, cardResolved: {}, cardRuns: {} }, b.items);
    const now = stamp(live, board, kept);
    const was = stamp(plain(cold), board, kept);
    assert.deepEqual(now.sync, was.sync, what);
    for (const since of [page.version, 1001]) assert.deepEqual(patchSince(now.sync, now.board, since, kept), patchSince(was.sync, was.board, since, kept), what);
    const patch = plain(patchSince(now.sync, now.board, page.version, kept) ?? {});
    const { set, stale } = threadPatch(page.threads, patch.threads || {});
    assert.deepEqual(plain(stale), [], what);
    page = { version: now.sync.n, threads: new Map([...page.threads, ...set]), notes: { ...page.notes, ...patch.notes } };
    assert.deepEqual(plain(Object.fromEntries(page.threads)), plain(Object.fromEntries(kept.threads)), what);
    assert.equal(page.notes['w/A1'], state.notes, what);
    live = now.sync;
    cold = was.sync;
    return patch;
  };
  step('the first board');
  assert.deepEqual(step('nothing changed').threads, undefined);
  state.lines = [...state.lines, said(10, 'Two')];
  assert.equal(step('a new line').threads['w/A1'].lines.length, 1);
  state.lines = state.lines.with(0, said(1, 'One, edited'));
  assert.equal(step('an edited line').threads['w/A1'].from, 0);
  state.lines = state.lines.slice(1);
  assert.equal(step('a removed line').threads['w/A1'].from, 0);
  state.events[0] = { ...state.events[0], reply: { at: at(11), md: 'Yes.' }, replies: [{ at: at(11), md: 'Yes.' }] };
  assert.ok(step('a reply added to an old answer').threads['w/A1']);
  state.events[0] = { ...state.events[0], reply: { at: at(11), md: 'No.' }, replies: [{ at: at(11), md: 'No.' }] };
  assert.ok(step('the reply edited').threads['w/A1']);
  state.ticket = '#5';
  const renamed = step('a reference in an old line').threads['w/A1'];
  assert.equal(renamed.lines.find((m) => m.command === 'staged').ref, '#5');
  state.notes = '# A, changed';
  assert.deepEqual(step('changed notes').notes, { 'w/A1': '# A, changed' });
  assert.equal(step('nothing changed again').notes, undefined);
});

test("a question's fields threadOf does not read leave its thread cached", () => {
  const build = counted();
  build(base());
  const s = base();
  s.owner.items = [question({ options: [{ id: 'A', label: 'This', description: 'Rewritten', preview: 'another box' }], context: 'More' })];
  assert.deepEqual(build(s).computed, []);
});
