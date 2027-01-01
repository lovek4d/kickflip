// [A Questions added line is stored and stays in the thread](../docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md)
// Questions added lines drawn one right after another read as one line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { threadOf } from './thread.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-16T02:${String(minute).padStart(2, '0')}:00.000Z`;
const context = vm.createContext({ Date: fixedDate(() => Date.parse(at(59))), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const added = (minute, questions, more = {}) => ({ ts: at(minute), who: 'claude', kind: 'hub', line: 'questions-added', mark: 'questions', tone: 'grey', open: false, text: `${questions.length} question${questions.length === 1 ? '' : 's'} added`, link: `questions.html#${questions[0]}`, questions, ...more });
const open = (firstOpen) => ({ open: true, tone: 'orange', firstOpen });
const words = (html) => [...html.matchAll(/data-questions="([^"]*)">([^<]*)</g)].map((m) => [m[2], m[1]]);

test("two or three Questions added lines together read as one, named for the first and at the newest's time", () => {
  assert.deepEqual(words(ui.threadMessages([added(1, ['q1', 'q2']), added(2, ['q3'])])), [['3 questions added', 'q1']]);
  const three = ui.threadMessages([added(1, ['q1', 'q2']), added(2, ['q3']), added(3, ['q4', 'q5'])], {}, { named: true });
  assert.deepEqual(words(three), [['5 questions added', 'q1']]);
  assert.equal(three.match(/status-line/g).length, 1);
  assert.deepEqual([...three.matchAll(/data-line="([^"]*)"/g)].map((m) => m[1]), [`hub ${at(1)}`], 'it keeps its name as another joins');
  assert.equal(three, ui.threadMessages([added(3, ['q1', 'q2', 'q3', 'q4', 'q5'])], {}, { named: true }).replace(`hub ${at(3)}`, `hub ${at(1)}`));
});

test('anything drawn between two keeps them apart, and so does another name on one', () => {
  const said = { ts: at(2), who: 'claude', text: 'One more.' };
  assert.deepEqual(words(ui.threadMessages([added(1, ['q1']), said, added(3, ['q2'])])), [['1 question added', 'q1'], ['1 question added', 'q2']]);
  const status = { ts: at(2), who: 'claude', kind: 'hub', line: 'held', mark: 'questions', tone: 'grey', text: 'Held' };
  assert.equal(words(ui.threadMessages([added(1, ['q1']), status, added(3, ['q2'])])).length, 2);
  assert.equal(words(ui.threadMessages([added(1, ['q1'], { actedBy: 'orchestrator' }), added(3, ['q2'], { actedBy: 'T-2 planner' })])).length, 2);
});

test('an older line that names no questions is never joined', () => {
  const old = { ...added(1, ['q0']), questions: undefined };
  assert.deepEqual(words(ui.threadMessages([old, added(2, ['q1'])])), [['1 question added', 'q1']]);
  assert.deepEqual(words(ui.threadMessages([added(1, ['q1']), { ...old, ts: at(2) }])), [['1 question added', 'q1']]);
});

test('the joined line is orange while any batch has an open question, and a tap opens the first open one', () => {
  const html = ui.threadMessages([added(1, ['q1']), added(2, ['q2', 'q3'], open('q3'))]);
  assert.deepEqual(words(html), [['3 questions added', 'q3']]);
  assert.match(html, /tone-orange/);
  assert.doesNotMatch(ui.threadMessages([added(1, ['q1']), added(2, ['q2'])]), /tone-orange/);
});

test('a batch added since the task was last seen makes the joined line unread, as its own line would', () => {
  const lines = [added(1, ['q1'], open('q1')), added(3, ['q2'], open('q2'))];
  assert.deepEqual(Array.from(ui.unreadStamps(lines, at(2))), [at(3)]);
  assert.match(ui.threadMessages(lines, {}, { seenAt: at(2), more: 0 }), new RegExp(`data-unread="${at(3)}"`));
  assert.deepEqual(Array.from(ui.unreadStamps(lines, at(4))), []);
  assert.deepEqual(Array.from(ui.unreadStamps([added(1, ['q1'], open('q1')), added(3, ['q2'])], at(2))), [], 'an older open batch, already seen, and a newer answered one');
});

test("the board names each Questions added line's first question still open", () => {
  const line = { ts: at(1), who: 'claude', kind: 'hub', line: 'questions-added', text: '2 questions added', link: 'questions.html#q1', questions: ['q1', 'q2'] };
  const q = (id, more) => ({ id, topic: 'item:w/A1', question: 'Which?', ...more });
  const resolved = { resolved: 'Yes', resolved_at: at(2) };
  const drawn = (items) => threadOf('w/A1', { lines: [line], owner: { items } }).find((m) => m.line === 'questions-added');
  assert.equal(drawn([q('q1', resolved), q('q2')]).firstOpen, 'q2');
  assert.equal(drawn([q('q1', resolved), q('q2', resolved)]).firstOpen, undefined);
});
