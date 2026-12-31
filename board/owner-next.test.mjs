// docs/adr/2026-12-05-0249-the-footer-reads-action-needed-and-next-names-whats-yours.md,
// docs/adr/2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md
// A card's face through the board's build and the page's card markup: the footer's second row reads Action needed for a
// tap that blocks the workflow, which only the Next line under the title names, and N open questions for questions or a pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, slimDone } from './domain.mjs';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-snapshot.js', 'app-sends.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;

const at = (m) => `2026-11-17T10:${String(m).padStart(2, '0')}:00.000Z`;
const PR = { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', checks: { state: 'pass' }, reviews: {} };
const APPROVED = { ...PR, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' };
const QUESTIONS = [1, 2].map((n) => ({ id: `q${n}`, topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }] }));
const SCRIPT = { ts: at(5), who: 'claude', text: 'Stops it.', script: { id: 's1', body: 'echo hi', sha: 'x', host: 'h', user: 'u' } };

const build = ({ item = {}, pr = PR, questions = [], thread = [], autoMerge = false, now = Date.parse(at(59)) } = {}) => buildBoard({
  now, fromWaves: false, autoMerge, events: [], working: {}, owner: { items: questions }, threads: { 'w/A1': thread },
  prs: pr ? { 'o/r#7': pr } : {}, prSlack: { 'o/r#7': { links: { Ann: { ts: `${Date.parse(at(0)) / 1000}.000100` } } } },
  reviewers: [{ name: 'Ann', github: 'ann' }],
  files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r',
    items: [{ id: 'A1', title: 'One', created: at(0), ...(pr ? { prs: [{ number: 7 }] } : {}), ...item }] } }],
});
const built = (opts) => build(opts).items.find((i) => i.key === 'w/A1');

const plain = (html) => html.replace(/<[^>]+>/g, '');
const row = (html, cls) => { const m = html.match(new RegExp(`<div class="${cls}[^"]*">(.*?)</div>`)); return m ? plain(m[1]) : null; };
const alertRows = (html) => [...html.matchAll(/<div class="line6 sub card-alert">(.*?)<\/div>/g)].map((m) => plain(m[1]));
const face = (it) => {
  const html = ui.workLines(it);
  const time = html.match(/<div class="line6 sub card-time">(.*?)<\/div>/)?.[1] ?? '';
  return { words: plain(time.replace(/<time[^>]*>.*?<\/time>/, '')).replace(/^ · /, ''), alert: row(html, 'line6 sub card-alert'), next: row(html, 'line3 sub next'), html };
};
const look = (opts) => { const { words, alert, next } = face(built(opts)); return [words, alert, next]; };

test('a card waiting only on reviewers keeps its time alone, with no row under it', () => {
  assert.equal(built().phase, 'reviewers');
  assert.deepEqual(look(), ['', null, 'Next: Waiting for PR reviewers']);
});

// [Open questions on a task being built or reviewed are Action needed](../docs/adr/2026-12-30-2130-open-questions-on-a-task-being-built-or-reviewed-are-action-needed.md)
const PICK = [{ ...QUESTIONS[0], url: 'prototype-x.html?q=q1' }];
const LANES = {
  todo: { pr: null },
  progress: { pr: null, item: { lane: 'progress' } },
  // With its PR open and waiting on reviewers.
  review: {},
  done: { pr: null, item: { lane: 'done' } },
};
const inLane = (lane, questions = QUESTIONS) => {
  const opts = { ...LANES[lane], questions };
  const board = build(opts);
  const it = board.items.find((i) => i.key === 'w/A1');
  assert.equal(it.lane, lane);
  return { board, it };
};

test('a question alone, and a pick alone, read Action needed under their open questions In Progress and In Review, and not in Todo or Done', () => {
  for (const { questions, open } of [{ questions: QUESTIONS, open: '2 open questions' }, { questions: PICK, open: '1 open question' }]) {
    for (const lane of Object.keys(LANES)) {
      const { it, board } = inLane(lane, questions);
      const needed = ['progress', 'review'].includes(lane);
      const rows = alertRows(ui.workLines(it));
      const where = `${open} in ${lane}`;
      // A Done task has no action of its own.
      assert.deepEqual(rows, needed ? [open, 'Action needed'] : lane === 'done' ? [] : [open], where);
      assert.equal(ui.FILTER_BOXES.find((b) => b.id === 'action').matches(it), needed, where);
      assert.equal(ui.FILTER_BOXES.find((b) => b.id === 'questions').matches(it), true, where);
      assert.equal(board.actionNeeded, needed ? 1 : 0, where);
    }
  }
});

test('Action needed from a question is orange and opens the questions, as the blue count does', () => {
  const html = ui.workLines(inLane('progress').it);
  assert.match(html, /<a class="card-action card-open-items" href="questions\.html#q1" title="Review 2 questions" aria-label="2 open questions: Review 2 questions">2 open questions<\/a>/);
  assert.match(html, /<a class="card-action" href="questions\.html#q1" title="Review 2 questions" aria-label="Action needed: Review 2 questions">Action needed<\/a>/);
});

test("a builder's deferred asks alone read Action needed once they wait in In Progress or In Review", () => {
  const deferred = QUESTIONS.map((q) => ({ ...q, ask: 'ask1' }));
  const { it, board } = inLane('progress', deferred);
  assert.equal(it.action, null);
  assert.deepEqual(alertRows(ui.workLines(it)), ['2 open questions', 'Action needed']);
  assert.equal(board.actionNeeded, 1);
  assert.deepEqual(board.needs.map((n) => n.kind), ['Action needed']);
});

test('the needs line says Action needed for a question where the task does, and Question where it does not', () => {
  assert.deepEqual(inLane('progress').board.needs.map((n) => n.kind), ['Action needed']);
  assert.deepEqual(inLane('todo').board.needs.map((n) => n.kind), ['Question']);
});

test('open questions and a pick read their open questions in the footer and what to review in Next, with no Action needed in Todo', () => {
  assert.deepEqual(look({ pr: null, questions: QUESTIONS }), ['new', '2 open questions', 'Next: Review 2 questions']);
  assert.deepEqual(look({ pr: null, questions: QUESTIONS.slice(1) }), ['new', '1 open question', 'Next: Review question']);
  assert.deepEqual(look({ pr: null, questions: PICK }), ['new', '1 open question', 'Next: Review prototype']);
  assert.match(face(built({ pr: null, questions: QUESTIONS })).html, /<a class="card-action card-open-items" href="questions\.html#q1" title="Review 2 questions" aria-label="2 open questions: Review 2 questions">/);
});

test('a waiting script reads Review script in Next, a Done card’s too, which keeps it when slimmed', () => {
  assert.deepEqual(look({ thread: [SCRIPT] }), ['', 'Action needed', 'Next: Review script']);
  const done = built({ pr: null, item: { lane: 'done' }, thread: [SCRIPT] });
  assert.equal(face(done).next, 'Next: Review script');
  assert.equal(face(slimDone(done)).next, 'Next: Review script');
});

test("the owner's Merge reads Merge in Next, and manual steps Run steps, then merge", () => {
  const merge = built({ pr: APPROVED });
  assert.equal(merge.phase, 'merge');
  assert.deepEqual(look({ pr: APPROVED }), ['', 'Action needed', 'Next: Merge']);
  assert.deepEqual(look({ pr: APPROVED, item: { manual_steps: ['Run the backfill'] } }), ['', 'Action needed', 'Next: Run steps, then merge']);
});

test("the owner's Done reads Done in Next, and an owner step its own words", () => {
  const mark = { waits_on_owner: { on: 'close', at: at(1), phase: 'new', lane: 'review' } };
  assert.deepEqual(look({ pr: null, item: { lane: 'review', ...mark } }), ['', 'Action needed', 'Next: Done']);
  assert.deepEqual(look({ pr: null, item: { lane: 'done', owner_step: 'Publish the package' } }), ['', 'Action needed', 'Next: Publish the package']);
});

test('several things of the owner’s are each named, in order', () => {
  // Next reads the order the card's action does: an owed script or Merge goes ahead of the open questions.
  assert.deepEqual(look({ pr: APPROVED, questions: QUESTIONS }), ['', '2 open questions', 'Next: Merge, Review 2 questions']);
  assert.deepEqual(look({ pr: APPROVED, questions: QUESTIONS, thread: [SCRIPT] }), ['', '2 open questions', 'Next: Review script, Merge, Review 2 questions']);
  assert.deepEqual(look({ pr: APPROVED, thread: [SCRIPT] }), ['', 'Action needed', 'Next: Review script, Merge']);
});

test("Next's first thing is the card's action: an owed Done leads open questions, and a Done they hold back drops out of both", () => {
  const mark = { waits_on_owner: { on: 'close', at: at(1), phase: 'new', lane: 'review' } };
  const asking = built({ pr: null, item: { lane: 'review', ...mark }, questions: QUESTIONS });
  assert.deepEqual([asking.action.kind, asking.ownerNext], ['questions', 'Review 2 questions']);
  const owed = built({ pr: null, item: { lane: 'review', ...mark } });
  assert.deepEqual([owed.action.kind, owed.ownerNext], ['close', 'Done']);
  const both = built({ pr: null, item: { lane: 'review', ...mark }, questions: QUESTIONS.map((q) => ({ ...q, resolved: 'ANSWERED' })) });
  assert.deepEqual([both.action.kind, both.ownerNext], ['close', 'Done']);
  const script = built({ pr: null, item: { lane: 'review', ...mark }, thread: [SCRIPT] });
  // docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md: a script offered after the Done replaces it.
  assert.deepEqual([script.action.kind, script.ownerNext], ['script', 'Review script']);
});

test('Action needed drops to its own line under open questions and new messages, and leads the single row without them', () => {
  const rows = (opts, unread = 0) => alertRows(ui.workLines(built(opts), { unread }));
  assert.deepEqual(rows({ pr: APPROVED }), ['Action needed']);
  assert.deepEqual(rows({ pr: null, questions: QUESTIONS }), ['2 open questions']);
  assert.deepEqual(rows({ pr: APPROVED, questions: QUESTIONS }), ['2 open questions', 'Action needed']);
  assert.deepEqual(rows({ pr: APPROVED }, 2), ['2 new messages', 'Action needed']);
  assert.deepEqual(rows({ pr: APPROVED, questions: QUESTIONS }, 1), ['2 open questions · 1 new message', 'Action needed']);
  assert.match(ui.workLines(built({ pr: APPROVED, questions: QUESTIONS })), /<a class="card-action card-open-items" href="questions\.html#q1" title="Review 2 questions"[^>]*>2 open questions<\/a><\/div><div class="line6 sub card-alert"><a class="card-action" /);
});

test('a draft card keeps its word on the first line, and a review ten days old has none', () => {
  assert.equal(face(built({ pr: { ...PR, isDraft: true, checks: { state: 'pending' } } })).words, 'draft');
  assert.equal(face(built({ now: Date.parse('2026-12-17T10:00:00.000Z') })).words, '');
});

test('a card owing the owner nothing named keeps its own Next: a blocked Merge, a draft’s review', () => {
  assert.deepEqual(look({ pr: APPROVED, item: { blocked_until: 'main is green' } }).slice(1), [null, 'Next: Merges once unblocked']);
  assert.deepEqual(look({ pr: { ...PR, isDraft: true } }).slice(1), ['Action needed', 'Next: Review draft PR #7']);
});

const ANSWERS = [{ answers: [{ id: 'q1' }, { id: 'q2' }] }];
const owed = QUESTIONS.map((q) => ({ ...q, state: 'open' }));
const counted = (items) => ui.filterCounts({ actionNeeded: 1 }, items).action;

test('answers sent from the page clear the footer row and the count at once', () => {
  const deferred = QUESTIONS.map((q) => ({ ...q, ask: 'ask1' }));
  for (const { lane, questions } of [{ lane: 'todo', questions: QUESTIONS }, { lane: 'progress', questions: QUESTIONS }, { lane: 'review', questions: QUESTIONS }, { lane: 'progress', questions: deferred }]) {
    const it = inLane(lane, questions).it;
    const [drawn] = ui.answered([it], ANSWERS, owed);
    assert.equal(face(drawn).alert, null, lane);
    // Todo's board count never held it.
    assert.equal(counted([drawn]), lane === 'todo' ? 1 : 0, lane);
  }
});

test('a task still owing an act after its answers keeps its place in the count, and counts out once that act is sent too', () => {
  const merge = built({ pr: APPROVED, questions: QUESTIONS });
  assert.equal(merge.action.kind, 'merge');
  const [drawn] = ui.answered([merge], ANSWERS, owed);
  assert.deepEqual([alertRows(ui.workLines(drawn)), counted([drawn])], [['Action needed'], 1]);
});

test("a tap that resolves a task's action leaves it counted while its open questions still need the owner", () => {
  const tap = { kind: 'card-merge', key: 'w/A1', sendId: 's1', fields: {}, ts: at(30) };
  const [asking] = ui.tapped([built({ pr: APPROVED, questions: QUESTIONS })], [tap]);
  assert.deepEqual([asking.action, alertRows(ui.workLines(asking)), counted([asking])], [null, ['2 open questions', 'Action needed'], 1]);
  const [merging] = ui.tapped([built({ pr: APPROVED })], [tap]);
  assert.deepEqual([merging.action, counted([merging])], [null, 0]);
});

// The Show row's boxes and the hub's needs kind read the same action the footer does.
test('the filter and the needs agree with the footer: a Question for questions alone, Action needed once a script waits too', () => {
  const read = (opts) => {
    const board = build(opts);
    const it = board.items.find((i) => i.key === 'w/A1');
    return [[...ui.FILTER_BOXES.filter((b) => b.matches(it)).map((b) => b.id)], board.needs.map((n) => [n.kind, n.text])];
  };
  assert.deepEqual(read({ pr: null, questions: QUESTIONS }), [['questions'], [['Question', 'A1: One · Review 2 questions']]]);
  assert.deepEqual(read({ pr: null, questions: QUESTIONS, thread: [SCRIPT] }), [['action', 'questions'], [['Action needed', 'A1: One · Review 2 questions · Review script']]]);
  assert.deepEqual(read({ questions: QUESTIONS }), [['action', 'questions'], [['Action needed', 'A1: One · Review 2 questions']]]);
});

test('a change in what the Next line names counts as the card’s update', () => {
  const one = built({ questions: QUESTIONS });
  assert.notEqual(ui.updateSign(one), ui.updateSign({ ...one, ownerNext: '1 open question' }));
});
