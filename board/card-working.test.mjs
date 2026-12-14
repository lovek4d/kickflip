// docs/adr/2026-12-10-1100-a-card-marked-working-reads-working-until-the-next-write-or-an-hour.md
// item set --working "<what>" marks a card as being worked on past the orchestrator's acknowledging line: the card reads
// working… with that text where thinking shows, until the session's next thread line or notes on it, --working "", or an
// hour with no write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { board, home, site, write, read } from './board-fixture.mjs';
import { buildBoard, footerOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const marks = () => (fs.existsSync(site('orch', 'data', 'card-working.json')) ? read(site('orch', 'data', 'card-working.json')).cards : {});
const mark = (what) => board('item', 'set', 'w/A1', '--site', 'orch', '--working', what);

test('item set --working marks the card with its text and time, and --working "" clears it', async () => {
  const before = new Date().toISOString();
  const set = await mark('Drafting the report');
  assert.equal(set.code, 0, set.err);
  assert.equal(set.out, 'A1: working: Drafting the report\n');
  assert.equal(marks()['w/A1'].text, 'Drafting the report');
  assert.ok(marks()['w/A1'].at >= before);
  const cleared = await mark('');
  assert.equal(cleared.code, 0, cleared.err);
  assert.equal(cleared.out, 'A1: working cleared\n');
  assert.equal(marks()['w/A1'], undefined);
});

test("the session's next thread line or notes on the card clears its mark; its other commands and someone else's line don't", async () => {
  await mark('Drafting the report');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--tag', 'ui')).code, 0);
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--who', 'pete', '--via', 'slack', '--text', 'Any news?')).code, 0);
  assert.equal(marks()['w/A1'].text, 'Drafting the report');
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', 'The report is up.')).code, 0);
  assert.equal(marks()['w/A1'], undefined, 'a thread line clears it');

  await mark('Drafting the report');
  write(path.join(home, 'notes.md'), 'What I found.');
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Findings', '--file', path.join(home, 'notes.md'))).code, 0);
  assert.equal(marks()['w/A1'], undefined, 'notes clear it');
});

const at = (minute) => new Date(Date.parse('2026-12-10T10:00:00.000Z') + minute * 60000).toISOString();
/** @type {(minute: number, o?: {cardWorking?: object, actedOn?: object}) => any} */
const cardAt = (minute,{ cardWorking = { 'w/A1': { text: 'Drafting the report', at: at(0) } }, actedOn = { 'w/A1': at(0) } } = {}) => buildBoard({
  now: Date.parse(at(minute)), owner: {}, events: [], threads: {}, working: {}, delivered: {}, actedOn, cardWorking, watcher: null,
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), lane: 'progress', phase: 'ready' }] } }],
}).items.find((i) => i.key === 'w/A1');

test('a marked card reads working with its text, over thinking, until an hour passes with no write on the card', () => {
  assert.deepEqual(cardAt(59).workingMark, { text: 'Drafting the report', since: at(0), until: at(60) });
  const { working, workingSince, workingWord } = cardAt(59);
  assert.deepEqual({ working, workingSince, workingWord }, { working: true, workingSince: at(0), workingWord: 'working… Drafting the report' });
  assert.equal(cardAt(60).workingMark, undefined, 'an hour with no write ends it');
  assert.equal(cardAt(60).working, false);
  assert.equal(cardAt(0, { cardWorking: {} }).workingMark, undefined);
  // A later command on the card is a write: the hour runs from it.
  assert.deepEqual(cardAt(80, { actedOn: { 'w/A1': at(30) } }).workingMark, { text: 'Drafting the report', since: at(0), until: at(90) });
  assert.equal(cardAt(90, { actedOn: { 'w/A1': at(30) } }).workingMark, undefined);
});

const NOW = Date.parse(at(12));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const workLines = (it) => ui.workLines({ footer: footerOf({ blockedBy: [], ...it }), ...it });

test('a marked card reads working… with its text where thinking shows, in the same class', () => {
  const it = { kind: 'work', key: 'w/A1', id: 'A1', ref: 'A1', title: 'One', lane: 'progress', pr: null, prs: [], deps: [], blockedBy: [], working: true, workingSince: at(0), workingWord: 'working… Drafting <the> report' };
  const line = /<div class="line3 sub agent"><span class="thinking" data-since="[^"]+" data-word="working… Drafting &lt;the&gt; report">.*working… Drafting &lt;the&gt; report \(12m\)<\/span><\/div>/s;
  assert.match(workLines(it), line);
  assert.match(workLines({ ...it, waits: [{ kind: 'reply', since: at(1) }] }), line, 'on a card waiting on the orchestrator too');
  assert.match(workLines({ ...it, workingWord: undefined }), /thinking… \(12m\)/, 'an unmarked card reads thinking');
});
