// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
// Whose each kind of a card's wait is while a block, a hold or an agent may have it, and when it is owed after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits, REMIND_AFTER, REQUEST_REMIND_AFTER, waitsStep } from './domain.mjs';
import { WAIT_KINDS } from './wait-kinds.mjs';
import { blockKeeps, cardWait } from './wait-owed.mjs';

const base = Date.parse('2026-12-24T10:00:00.000Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();

// Kinds no card's own facts open: intake, a due step's, a look's and the host line's, whose makers say whose they are, and
// events'.
const OFF_CARD = ['intake', 'launch', 'look','passed-over', 'summary', 'tests', 'turn', 'triage', 'pr-review', 'review-failed', 'slack-question'];
const CARD = Object.keys(WAIT_KINDS).filter((kind) => !OFF_CARD.includes(kind));
// Someone waits on the orchestrator's answer to these, so nothing on the card takes them off it.
const ANSWERS = ['reply', 'slack', 'answer', 'staging', 'brief', 'grill', 'prototype', 'pr-comment'];
const WORK = CARD.filter((kind) => !ANSWERS.includes(kind));
const BLOCKED = ['unplanned', 'refused', 'resuming', 'unblocked', 'unowned', 'calls', 'checking', 'land-fix'];
const RESTARTED = ['resuming', 'unblocked', 'unowned', 'stale', 'calls', 'checking'];

const facts = (more = {}) => ({ writes: [], unblockedAt: null, resumedAt: null, blockEndedAt: null, unblockCheck: null, ...more });
const card = (more = {}) => ({ key: 'w/A1', agents: [], builder: null, blocked: false, blockedUntil: null, ...more });
const wait = (kind) => ({ kind, since: iso(0), next: 'Do it' });
const owedOn = (it, more, hands) => Object.fromEntries(CARD.map((kind) => [kind, cardWait(card(it), facts(more), wait(kind), hands).owed]));
const kept = (owed) => Object.keys(owed).filter((kind) => owed[kind] === null).sort();

test('a wait nothing else has is owed from its since', () => {
  assert.deepEqual(owedOn(), Object.fromEntries(CARD.map((kind) => [kind, iso(0)])));
});

test("a pause of the task's build keeps each wait its work opens, owed from when the build resumed", () => {
  for (const builder of [{ held: true }, { pause: { paused: true } }]) assert.deepEqual(kept(owedOn({ builder })), [...WORK].sort());
  const after = owedOn({ builder: { held: false } }, { resumedAt: iso(20) });
  for (const kind of WORK) assert.equal(after[kind], iso(20), kind);
  for (const kind of ANSWERS) assert.equal(after[kind], iso(0), `${kind} was owed all along`);
});

test("a hold on the build's restart keeps the waits the restart ends, marked held", () => {
  assert.deepEqual(kept(owedOn({}, {}, { restartHeld: true })), [...RESTARTED].sort());
  assert.equal(cardWait(card(), facts(), wait('stale'), { restartHeld: true }).held, true);
  assert.equal(cardWait(card(), facts({ unblockCheck: '#9' }), wait('unblocked'), { restartHeld: true }).owed, iso(0), 'a blocker closed without landing asks whatever the board starts');
});

test('a build sent back leaves its other waits the board\'s, and resuming speaks for it', () => {
  const agents = [{ name: 'main', kind: 'claude', started: iso(-60), done: iso(-30), rerun: { at: iso(0) } }];
  assert.deepEqual(kept(owedOn({ agents })), RESTARTED.filter((kind) => kind !== 'resuming').sort());
});

test('a planner running keeps the investigate, owed from its end', () => {
  const grill = { name: 'grill', kind: 'grill', started: iso(1) };
  assert.deepEqual(kept(owedOn({ agents: [grill] })), ['investigate']);
  assert.equal(owedOn({ agents: [{ ...grill, done: iso(12) }] }).investigate, iso(12));
});

test('a task with nothing building it is the board\'s while the board starts its builder again', () => {
  assert.deepEqual(kept(owedOn({ stuckSince: iso(0) })), ['unowned']);
});

test('a block takes a wait it holds off the list, and the wait is owed from its end', () => {
  const blocked = CARD.filter((kind) => blockKeeps(card({ blocked: true }), wait(kind)));
  assert.deepEqual(blocked.sort(), [...BLOCKED].sort());
  assert.deepEqual(CARD.filter((kind) => blockKeeps(card(), wait(kind))), []);
  const after = owedOn({}, { unblockedAt: iso(30), blockEndedAt: iso(30) });
  for (const kind of BLOCKED) assert.equal(after[kind], iso(30), kind);
});

test('a wait left on purpose is off the list while a condition set after it opened holds the task', () => {
  const left = card({ blocked: true, blockedUntil: 'the release ships', blockedUntilSetAt: iso(5) });
  assert.deepEqual(CARD.filter((kind) => blockKeeps(left, wait(kind))).sort(), [...WORK].sort());
  // One that opened under the condition already set is news.
  const news = card({ ...left, blockedUntilSetAt: iso(-5) });
  assert.deepEqual(CARD.filter((kind) => blockKeeps(news, wait(kind))).sort(), [...BLOCKED].sort());
  assert.equal(owedOn({}, { blockEndedAt: iso(40) }).run, iso(40));
});

test("another's wait wakes and reminds nobody whatever its kind, and the moment it is owed it wakes, then reminds", () => {
  for (const [kind, row] of Object.entries(WAIT_KINDS)) {
    const request = row.request ? { request: true } : {};
    const w = (owed) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind, since: iso(0), owed, picked: null, next: 'Do it', ...request });
    const kinds = (list) => list.map((x) => x.kind);
    let step = waitsStep([], [w(null)], at(0));
    for (const min of [1, 10, 60, 600]) {
      assert.deepEqual([step.waking, step.again], [[], []], `${kind} before ${min}m`);
      step = waitsStep(step.waits, [w(null)], at(min));
    }
    step = waitsStep(step.waits, [w(iso(700))], at(700));
    assert.deepEqual(kinds([...step.waking, ...step.quiet]), [kind], `${kind} opens as it is owed`);
    const due = 700 + (row.request ? REQUEST_REMIND_AFTER : REMIND_AFTER) / 60000;
    assert.deepEqual(waitsStep(step.waits, [w(iso(700))], new Date(at(due).getTime() - 1000)).again, [], kind);
    assert.deepEqual(kinds(waitsStep(step.waits, [w(iso(700))], at(due)).again), row.once ? [] : [kind], kind);
  }
});

test("the owner's act is a request until the orchestrator writes, and words until they are answered", () => {
  const requested = (more, kinds = CARD) => kinds.filter((kind) => cardWait(card(), facts(more), wait(kind)).request);
  assert.deepEqual(requested({}).sort(), ANSWERS.filter((kind) => kind !== 'pr-comment').sort());
  assert.deepEqual(requested({ writes: [iso(2)] }, ['staging', 'brief', 'grill', 'prototype', 'reply', 'slack']), ['reply', 'slack']);
  const brief = cardWait(card(), facts(), { ...wait('brief'), tap: false });
  assert.deepEqual([brief.request, 'tap' in brief], [undefined, false], 'a brief no tap asked for is work');
});

// The waits of built task w/A1 at minute min.
/** @param {any} item @param {any} [snapshot] */
const waitsOf = (item, { min = 0, ...more } = {}) => orchestratorWaits(buildBoard({ now: base + min * 60000, owner: {}, events: [], threads: {}, working: {}, delivered: {}, ...more,
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', created: iso(-60), ...item }] } }] }));
// The minutes after 0 a list of one task's waits reminds at, checked each half minute.
const remindedAt = (waits, until) => {
  let step = waitsStep([], waits, at(0));
  const out = [];
  for (let min = 0.5; min <= until; min += 0.5) {
    step = waitsStep(step.waits, waits, at(min));
    if (step.again.length) out.push(min);
  }
  return out;
};

test('a Start and an answer are reminded of a minute on, and a task an agent filed ten', () => {
  const started = waitsOf({ lane: 'todo', phase: 'staging', staged_at: iso(0) });
  assert.deepEqual(started.map((w) => [w.kind, w.request]), [['staging', true]]);
  assert.deepEqual(remindedAt(started, 2), [1, 2]);

  const question = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }], asked_at: iso(-5) };
  const answered = waitsOf({ phase: 'grilling' }, { owner: { items: [question] }, events: [{ id: 'a1', ts: iso(0), kind: 'owner-answer', data: { id: 'q1', choice: 'a' }, reply: null }] })
    .filter((w) => w.kind === 'answer');
  assert.deepEqual(answered.map((w) => w.request), [true]);
  assert.deepEqual(remindedAt(answered, 2), [1, 2]);

  const intake = (data) => waitsOf({ phase: undefined, from_ask: 'e1', created: iso(0) }, { events: [{ id: 'e1', ts: iso(0), kind: 'ask', data: { text: 'Do it', items: ['w/A1'], ...data }, reply: null }] })
    .filter((w) => w.kind === 'intake');
  assert.deepEqual(remindedAt(intake({}), 2), [1, 2], "the owner's new task");
});
