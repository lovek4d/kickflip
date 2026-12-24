// docs/adr/2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { buildBoard, threadOf } from './domain.mjs';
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

test('a rebuild with nothing changed computes no thread, and a change to one card computes that card alone', () => {
  const build = counted();
  assert.deepEqual(build(base()).computed, ['w/A1', 'w/B1'], 'the first build computes every card');
  assert.deepEqual(build(base()).computed, [], 'nothing changed');
  const changes = {
    'a new thread line': (s) => { s.threads['w/A1'] = [...A_LINES, { ts: at(3), who: 'claude', text: 'Done.' }]; },
    "a question's resolution": (s) => { s.owner.items = [question({ resolved: 'Going with A', resolved_at: at(4) })]; },
    "an option's label": (s) => { s.owner.items = [question({ options: [{ id: 'A', label: 'That', description: 'The long one', preview: 'box' }] })]; },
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

test("the orchestrator's topic recomputes only the threads of the cards it leaves and takes, and a card's new ref every thread", () => {
  const build = counted();
  const marked = () => ({ ...base(), delivered: { since: at(0), events: { e1: at(3) } } });
  build({ ...marked(), watcher: { since: at(1) } });
  const taken = build({ ...marked(), watcher: { since: at(1) }, topic: { key: 'w/A1', since: at(4) } });
  assert.deepEqual(taken.computed, ['w/A1'], 'the card taken');
  assert.equal(taken.built.threadViews['w/A1'].find((m) => m.eventId === 'e1').state, 'working');
  assert.deepEqual(build({ ...marked(), watcher: { since: at(2) }, topic: { key: 'w/A1', since: at(4) } }).computed, [], 'a new turn that still holds it');
  assert.deepEqual(build({ ...marked(), watcher: { since: at(5) }, topic: { key: 'w/A1', since: at(4) } }).computed, [], 'the turn that took it ended');
  const moved = build({ ...marked(), watcher: { since: at(5) }, topic: { key: 'w/B1', since: at(6) } });
  assert.deepEqual(moved.computed, ['w/A1', 'w/B1'], 'another card taken');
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
  const s = (item) => ({ ...base(), threads: { 'w/A1': [staged] }, files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ ...card('A1'), ...item }] } }] });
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
  const index = Object.fromEntries(['byKey', 'answers', 'asks', 'edits', 'editFiles', 'questions', 'order', 'scripts'].map((n) => [n, new Map()]));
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

test("a question's fields threadOf does not read leave its thread cached", () => {
  const build = counted();
  build(base());
  const s = base();
  s.owner.items = [question({ options: [{ id: 'A', label: 'This', description: 'Rewritten', preview: 'another box' }], context: 'More' })];
  assert.deepEqual(build(s).computed, []);
});
