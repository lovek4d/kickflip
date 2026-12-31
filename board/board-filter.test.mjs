// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md: the board filter's boxes, what each matches,
// and that an unchecked box hides every card it matches, boxes overlapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const { FILTER_BOXES, filterHides, filterOnly, filterCounts, filterWords, filterShowsOnly } = context.BoardUI;

const card = (key, it) => ({ key, lane: 'todo', phase: 'ready', blocked: false, action: null, questions: null, ...it });
const CARDS = [
  card('R', { phase: 'ready' }),
  card('S', { phase: 'staging' }),
  card('D', { phase: 'discussing' }),
  card('G', { phase: 'discussing', action: { kind: 'questions' }, questions: { state: 'open', open: 2 } }),
  card('P', { phase: 'discussing', action: { kind: 'pick' } }),
  card('B', { phase: 'ready', blocked: true }),
  card('A', { phase: 'discussing', questions: { state: 'open', open: 1 } }),
  card('M', { lane: 'review', phase: 'ready', action: { kind: 'merge' } }),
  card('W', { lane: 'progress', phase: 'ready' }),
  card('X', { lane: 'done', phase: 'discussing', questions: { state: 'resolved', open: 0 } }),
];
const shown = (off) => CARDS.filter((it) => !filterHides(it, off)).map((it) => it.key).join('');

test('the filter has four boxes in order: Action needed, Open questions, Ready, Blocked', () => {
  assert.deepEqual([...FILTER_BOXES.map((b) => b.name)], ['Action needed', 'Open questions', 'Ready', 'Blocked']);
});

// docs/adr/2026-12-09-2135-blocked-and-staged-read-blue.md
test('each box takes its colour: Action needed orange, Open questions and Blocked blue, Ready green', () => {
  assert.deepEqual(Object.fromEntries(FILTER_BOXES.map((b) => [b.id, b.tone])), { action: 'notice', questions: 'info', ready: 'success', blocked: 'info' });
});

test('each box matches its cards, a card matching several or none: Ready only in Todo', () => {
  const of = (id) => CARDS.filter(FILTER_BOXES.find((b) => b.id === id).matches).map((it) => it.key).join('');
  assert.equal(of('ready'), 'RB', 'a blocked ready card is ready too; a staged one is not');
  assert.equal(of('action'), 'M');
  assert.equal(of('questions'), 'GPA');
  assert.equal(of('blocked'), 'B');
});

// docs/adr/2026-12-30-2130-open-questions-on-a-task-being-built-or-reviewed-are-action-needed.md
test('an open question or a pick is under Action needed In Progress and In Review, and always under Open questions', () => {
  const matches = (id, it) => FILTER_BOXES.find((b) => b.id === id).matches(it);
  const asked = { questions: { state: 'open', open: 1 } };
  const cards = { 'a question': { ...asked, action: { kind: 'questions' } }, 'a pick': { action: { kind: 'pick' } }, 'open questions with no action': asked };
  for (const [what, extra] of Object.entries(cards)) {
    for (const lane of ['todo', 'progress', 'review', 'done']) {
      const it = card('Q', { lane, ...extra });
      assert.deepEqual([matches('action', it), matches('questions', it)], [['progress', 'review'].includes(lane), true], `${what} in ${lane}`);
    }
  }
});

// docs/adr/2026-12-25-1600-a-blocked-ready-task-is-in-both-ready-and-blocked.md
test('a ready and blocked task shows under either box alone; a staged one never under Ready', () => {
  const both = card('B', { phase: 'ready', blocked: true });
  const staged = card('S', { phase: 'staging' });
  const stagedBlocked = card('Y', { phase: 'staging', blocked: true });
  const under = (id) => [both, staged, stagedBlocked].filter((it) => !filterHides(it, filterOnly([id]))).map((it) => it.key).join('');
  assert.equal(under('ready'), 'B');
  assert.equal(under('blocked'), 'BY');
  assert.deepEqual({ ...filterCounts({ actionNeeded: 0 }, [both, staged, stagedBlocked]) }, { action: 0, questions: 0, ready: 1, blocked: 2 });
});

test('all boxes checked hides nothing; with any unchecked a card shows only if a checked box matches it, in every lane', () => {
  assert.equal(shown([]), 'RSDGPBAMWX');
  assert.equal(shown(['blocked']), 'RGPBAM','cards no checked box matches hide, in every lane');
  assert.equal(shown(['questions']), 'RBM');
  assert.equal(shown(['action', 'ready']), 'GPBA');
});

test('showing only some boxes unchecks every other; only cards matching a shown box stay', () => {
  assert.deepEqual([...filterOnly(['questions'])], ['action', 'ready', 'blocked']);
  assert.deepEqual([...filterOnly(['action', 'questions'])], ['ready', 'blocked']);
  assert.equal(shown(filterOnly(['ready'])), 'RB', 'In Progress, In Review and Done cards hide');
});

test("the counts are each box's matches across the cards, but Action needed is the board's own, which adds held reviews", () => {
  assert.deepEqual({ ...filterCounts({ actionNeeded: 5 }, CARDS) }, { ready: 2, action: 5, questions: 3, blocked: 1 });
  const tapped = card('T', { lane: 'review', action: null, resolved: { kind: 'merge' } });
  assert.equal(filterCounts({ actionNeeded: 5 }, [...CARDS, tapped]).action, 4, "a tap still sending counts out before the board's next count");
});

test('a Done task adds to no count, yet the filter still shows it', () => {
  const done = card('Z', { lane: 'done', phase: 'discussing', action: { kind: 'questions' }, questions: { state: 'open', open: 1 } });
  assert.deepEqual({ ...filterCounts({ actionNeeded: 2 }, [...CARDS, done]) }, { ready: 2, action: 2, questions: 3, blocked: 1 });
  assert.equal(filterHides(done, filterOnly(['questions'])), false);
});

// docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md: the Show row and the banner read the filter
// in the same words.
test('the filter reads All with no box unchecked, else the shown boxes by name in order, or nothing', () => {
  assert.equal(filterWords([]), 'All');
  assert.equal(filterWords(filterOnly(['ready'])), 'Ready');
  assert.equal(filterWords(filterOnly(['questions', 'action'])), 'Action needed, Open questions');
  assert.equal(filterWords(filterOnly([])), 'nothing');
});

test('the filter shows only a box while it unchecks exactly every other box', () => {
  assert.equal(filterShowsOnly(filterOnly(['ready']), 'ready'), true);
  assert.equal(filterShowsOnly(filterOnly(['ready', 'action']), 'ready'), false);
  assert.equal(filterShowsOnly([], 'ready'), false);
  assert.equal(filterShowsOnly(['action', 'questions', 'ready'], 'ready'), false);
});

// The pane's chips glow while the filter shows only their box (app-lanes.js showsOnly, app-pane.js).
test('a chip is on only while the filter unchecks exactly every other box', () => {
  const lanes = fs.readFileSync(new URL('./public/app-lanes.js', import.meta.url), 'utf8');
  const pane = fs.readFileSync(new URL('./public/app-pane.js', import.meta.url), 'utf8');
  assert.match(lanes, /const showsOnly = /);
  assert.match(pane, /B\.showsOnly\(id\) \? ' on'/);
  assert.match(pane, /if \(B\.showsOnly\(chip\.dataset\.paneShow\)\) B\.clearFilter\(\)/);
});
