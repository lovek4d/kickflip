// docs/adr/2026-12-24-1140-what-a-task-needs-from-the-owner-reads-in-a-few-words.md
// The words for what a task needs from the owner, through the board's build: its action's label, Next, the Needs you
// line and the push title all read the same ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, ownerActions } from './domain.mjs';

const at = (m) => `2026-11-17T10:${String(m).padStart(2, '0')}:00.000Z`;
const PR = { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', checks: { state: 'pass' }, reviews: {} };
const APPROVED = { ...PR, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' };
const SCRIPT = { ts: at(5), who: 'claude', text: 'Stops it.', script: { id: 's1', body: 'echo hi', sha: 'x', host: 'h', user: 'u' } };
const ask = (id, more = {}) => ({ id, topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }], ...more });
const round = (id, n, existing = false) => ask(id, {
  url: `prototype-x.html?q=${id}`,
  options: [...Array.from({ length: n }, (_, i) => ({ id: 'ABCD'[i], label: `Option ${i}` })), ...(existing ? [{ id: 'E', label: 'Today', existing: true }] : [])],
});

const build = ({ item = {}, pr = null, questions = [], thread = [], autoMerge = false, reviewers = [{ name: 'Ann', github: 'ann' }] } = {}) => buildBoard({
  now: Date.parse(at(59)), fromWaves: false, autoMerge, events: [], working: {}, owner: { items: questions }, threads: { 'w/A1': thread },
  prs: pr ? { 'o/r#7': pr } : {}, prSlack: {}, reviewers,
  files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', created: at(0), ...(pr ? { prs: [{ number: 7 }] } : {}), ...item }] } }],
});
const built = (opts) => build(opts).items.find((i) => i.key === 'w/A1');
const same = (opts, words) => { const it = built(opts); assert.deepEqual([it.action?.label ?? null, it.ownerNext ?? it.next], [words, words]); };

test('open questions read Review question, or Review 2 questions', () => {
  same({ questions: [ask('q1')] }, 'Review question');
  same({ questions: [ask('q1'), ask('q2')] }, 'Review 2 questions');
});

test("a prototype reads Review prototype or Review 3 prototypes, today's design not counted", () => {
  same({ questions: [round('p1', 1)] }, 'Review prototype');
  same({ questions: [round('p1', 1, true)] }, 'Review prototype');
  same({ questions: [round('p1', 3)] }, 'Review 3 prototypes');
  same({ questions: [round('p1', 3, true)] }, 'Review 3 prototypes');
});

test('a prototype and other questions open together are both named, whichever was asked first', () => {
  same({ questions: [round('p1', 3), ask('q1')] }, 'Review 3 prototypes, 1 question');
  same({ questions: [ask('q1'), round('p1', 3, true), ask('q2')] }, 'Review 3 prototypes, 2 questions');
});

test('a resolved question is not counted', () => {
  same({ questions: [round('p1', 3), ask('q1', { resolved: 'ANSWERED' })] }, 'Review 3 prototypes');
});

test('a script reads Review script', () => {
  same({ thread: [SCRIPT] }, 'Review script');
});

test('manual steps read Run steps, then merge', () => {
  same({ pr: APPROVED, item: { manual_steps: ['Run the backfill'] } }, 'Run steps, then merge');
});

test('a Merge the owner owes reads Merge: approved, unreviewed and held', () => {
  same({ pr: APPROVED }, 'Merge');
  same({ pr: { ...APPROVED, reviewDecision: '' }, reviewers: [] }, 'Merge');
  same({ item: { lane: 'review', merge_ready: { branch: 'me/t/a1', at: at(1) } } }, 'Merge');
});

test('Start and Done read alone', () => {
  same({ item: { phase: 'discussing', waits_on_owner: { on: 'implement', at: at(1), phase: 'discussing', lane: 'todo' } } }, 'Start');
  same({ item: { lane: 'review', waits_on_owner: { on: 'close', at: at(1), phase: 'new', lane: 'review' } } }, 'Done');
});

test('a PR that waits on CI reads so, approved or not', () => {
  const blocked = { ...APPROVED, mergeStateStatus: 'BLOCKED' };
  assert.equal(built({ pr: blocked }).next, 'Approved, waiting for CI');
  assert.equal(built({ pr: blocked, autoMerge: true }).next, 'Approved, waiting for CI');
  const unreviewed = { ...blocked, reviewDecision: '' };
  assert.equal(built({ pr: unreviewed, reviewers: [] }).next, 'Waiting for CI');
  assert.equal(built({ pr: unreviewed, reviewers: [], autoMerge: true }).next, 'Waiting for CI');
});

test('several things join in Next, each in its few words', () => {
  assert.equal(built({ pr: APPROVED, questions: [round('p1', 3)], thread: [SCRIPT] }).ownerNext, 'Review script, Merge, Review 3 prototypes');
});

test("the Needs you line and the push title read the action's words", () => {
  const board = build({ questions: [round('p1', 3), ask('q1')] });
  assert.deepEqual(board.needs.map((n) => n.text), ['A1: One · Review 3 prototypes, 1 question']);
  assert.deepEqual(ownerActions(board).map((a) => a.title), ['A1: Review 3 prototypes, 1 question']);
  assert.deepEqual(build({ questions: [ask('q1'), ask('q2')], thread: [SCRIPT] }).needs.map((n) => n.text), ['A1: One · Review 2 questions · Review script']);
});

test('questions off the cards read the same words on their Needs you line', () => {
  const board = buildBoard({
    now: Date.parse(at(59)), fromWaves: false, events: [], working: {}, threads: {}, prs: {}, prSlack: {}, reviewers: [], files: [],
    owner: { topics: [{ id: 't', title: 'Loose' }], items: [ask('q1', { topic: 't' })] },
  });
  assert.deepEqual(board.needs.map((n) => n.text), ['Loose · Review question']);
});
