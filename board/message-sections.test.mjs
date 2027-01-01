// [A message folds its detail in sections, and the rest has a cap](../docs/adr/2027-01-01-0812-a-message-folds-its-detail-in-sections-and-the-rest-has-a-cap.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { slackMarkdown } from '../hub/slack.mjs';
import { board, lines, site } from './board-fixture.mjs';
import { agentMessage, openWords, plainSections } from './message-words.mjs';
import { miniDom } from './mini-dom.mjs';

const section = (title, body) => `+++ ${title}\n${body}\n+++`;
const TWO = `It reads twice.\n\n${section('Evidence', '- one\n- two')}\n\nSo drop one.\n${section('Steps', '```\n+++ not a title\n+++\n```')}`;

test('the cap counts what is outside the sections, a link as its words and a ref as it is drawn', () => {
  const open = 'x'.repeat(600);
  assert.equal(agentMessage(`${open}\n${section('Title', 'y'.repeat(900))}`).length, 1514 + 1);
  assert.throws(() => agentMessage(`${open}y`), /the message has 601 characters outside its sections, past the 600 it may have: fold the detail in a section \("\+\+\+ <title>".*or draw a page/);
  agentMessage(`${'x'.repeat(596)}[page](https://example.com/${'p'.repeat(200)})`);
  const refs = [{ type: 'pr', project: 'owner/repo', id: 12 }];
  agentMessage(`${'x'.repeat(587)}{ref1}`, refs);
  assert.throws(() => agentMessage(`${'x'.repeat(588)}{ref1}`, refs), /has 601 characters/);
  assert.throws(() => agentMessage(section('Title', 'y'.repeat(2000))), /past a message's 2000/);
});

test('a section left open or untitled is refused, and +++ in a code block is code', () => {
  assert.throws(() => agentMessage('Yes.\n+++ Why\nBecause.'), /never closed/);
  assert.throws(() => agentMessage('Yes.\n+++ Why\nBecause.\n+++ How\nSo.\n+++'), /never closed/);
  assert.throws(() => agentMessage('Yes.\n+++\nBecause.\n+++'), /opens no section/);
  assert.equal(agentMessage('Yes.\n```\n+++ Why\n```'), 'Yes.\n```\n+++ Why\n```');
});

test('where nothing folds, a section is its title in bold over its body, and a push takes only the open words', () => {
  const plain = 'It reads twice.\n\n**Evidence**\n\n- one\n- two\n\nSo drop one.\n\n**Steps**\n\n```\n+++ not a title\n+++\n```';
  assert.equal(plainSections(TWO), plain);
  assert.equal(slackMarkdown(TWO), plain);
  assert.equal(openWords(TWO), 'It reads twice.\n\nSo drop one.');
  assert.equal(plainSections('No sections.\n\n\nAs written. '), 'No sections.\n\n\nAs written. ');
});

test('thread and reply refuse a message over the cap, writing nothing, and keep one that folds its detail', async () => {
  const file = site('orch', 'data', 'threads', 'w__A1.jsonl');
  const long = await board('thread', 'w/A1', '--site', 'orch', '--text', 'x'.repeat(601));
  assert.equal(long.code, 1);
  assert.match(long.err, /601 characters outside its sections/);
  assert.equal(fs.existsSync(file), false);
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', TWO)).code, 0);
  assert.equal(lines(file).at(-1).text, TWO);
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'm1', ts: '2026-10-23T11:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Why?' } })}\n`);
  assert.match((await board('reply', 'm1', '--site', 'orch', '--text', 'x'.repeat(601))).err, /601 characters outside its sections/);
  assert.equal((await board('reply', 'm1', '--site', 'orch', '--text', TWO)).code, 0);
});

class Target { addEventListener() {} }
const document = /** @type {any} */ (new Target());
const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' } });
for (const name of ['ui-icon-text', 'ui', 'ui-links', 'ui-enums', 'ui-progress-bar', 'ui-try', 'ui-card-actions', 'ui-cards', 'ui-threads', 'ui-markdown']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${name}.js`, import.meta.url), 'utf8'), context);
}
miniDom(Target, document);
const ui = context.BoardUI;
const drawn = (html) => Object.assign(document.createElement('div'), { innerHTML: html });
const folds = (root) => [...root.querySelectorAll('details.msg-fold')];

test("the thread folds an agent's sections, each known by its message and place, and draws the owner's words as typed", () => {
  const root = drawn(ui.threadMessages([{ ts: '2027-01-01T08:00:00.000Z', who: 'claude', text: `${section('Same', 'One.')}\n${section('Same', '**Two.**')}` }]));
  assert.deepEqual(folds(root).map((d) => [d.querySelector('summary').textContent.trim(), d.querySelector('.msg-fold-body').textContent, d.open]), [['Same', 'One.', false], ['Same', 'Two.', false]]);
  assert.deepEqual(folds(root).map((d) => d.dataset.key), ['section 2027-01-01T08:00:00.000Z 0', 'section 2027-01-01T08:00:00.000Z 1']);
  assert.equal(folds(drawn(ui.threadMessages([{ ts: '2027-01-01T08:00:00.000Z', who: 'love', text: section('Mine', 'As typed.') }]))).length, 0);
  assert.equal(folds(drawn(ui.replyBody({ md: TWO, at: '2027-01-01T08:01:00.000Z' }, null))).length, 2);
});
