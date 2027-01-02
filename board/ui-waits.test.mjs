import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { WAIT_KINDS } from './wait-kinds.mjs';

// docs/adr/2026-11-15-0930-the-board-header-counts-what-waits-on-the-orchestrator.md
// docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md
const NOW = new Date(2026, 10, 15, 12).getTime();
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-enums.js', 'ui-links.js', 'ui-progress-bar.js', 'ui-waits.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const { waitsRows, waitsSplit, waitsList, waitsBody } = context.BoardUI;

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]).replace(/\s+/g, ' ').trim();
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString();
// The server sends each wait's tone (wait-step.mjs waitTone), step (wait-kinds.mjs) and when it was owed; the page draws
// them and computes none.
const toneAt = (minutes) => (minutes >= 30 ? 'red' : minutes >= 15 ? 'orange' : 'grey');
const sent = (kind, minutes) => ({ kind, since: ago(minutes), owed: ago(minutes), step: WAIT_KINDS[kind].step, tone: toneAt(minutes) });
const wait = (ref, kind, minutes, title = `Task ${ref}`) => ({ key: `b/${ref}`, ref, title, ...sent(kind, minutes) });
const triage = (id, minutes) => ({ key: id, ref: '2026-11-13', title: 'Overnight triage 2026-11-13', ...sent('triage', minutes) });
const landing = (ref, minutes) => ({ ...wait(ref, 'checking', minutes), owed: null });

test("one row per card, for its oldest wait the orchestrator owes now, naming the others too; a lander's checking is not listed, an investigate only alone, and each no-card wait is its own row", () => {
  const rows = waitsRows([
    wait('T-1', 'answer', 5), wait('T-2', 'calls', 20), wait('T-1', 'reply', 9), wait('T-1', 'ask', 2),
    landing('T-3', 40),
    wait('T-4', 'investigate', 50), wait('T-4', 'reply', 3),
    wait('T-5', 'investigate', 7),
    triage('ev-1', 1), triage('ev-2', 4),
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map((r) => [r.key, r.kind, r.others.map((w) => w.kind)]))), [
    ['b/T-1', 'reply', ['answer', 'ask']], ['b/T-2', 'calls', []], ['b/T-4', 'reply', []], ['b/T-5', 'investigate', []], ['ev-1', 'triage', []], ['ev-2', 'triage', []],
  ]);
  assert.equal(waitsRows([landing('T-3', 40)]).length, 0, 'a checked build alone waits on its lander');
  // A land being fixed is a row once its builder stopped with no resume marked, which the server owes the orchestrator.
  const fixing = wait('T-7', 'land-fix', 20);
  assert.equal(text(waitsList(waitsRows([fixing]), [{ key: 'b/T-7' }])), "T-7 Task T-7 restart its land's fix (20m)");
  assert.equal(waitsRows([{ ...fixing, owed: null }]).length, 0, 'the board is about to resume its builder');
});

test('a freshly triaged card reads one row, and a card with two waits reads one', () => {
  const triaged = waitsRows([wait('T-458', 'investigate', 0)]);
  assert.equal(text(waitsList(triaged, [{ key: 'b/T-458' }])), 'T-458 Task T-458 investigate the task');
  const two = waitsRows([wait('T-458', 'investigate', 1), wait('T-458', 'answer', 0)]);
  assert.equal(text(waitsList(two, [{ key: 'b/T-458' }])), "T-458 Task T-458 act on the owner's answer");
  assert.equal(text(waitsList(waitsRows([wait('T-1', 'answer', 9), wait('T-1', 'reply', 3)]), [{ key: 'b/T-1' }])), "T-1 Task T-1 act on the owner's answer (9m) act on the owner's reply (3m)");
});

// [The orchestrator's waits are in its one sheet](../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
// The sheet's list in state, and the number the menu counts.
function sheetOf(state, { items = [], orchestratorWaits = [] }) {
  const split = waitsSplit({ items, orchestratorWaits }, state);
  const html = waitsBody(split, items, { state });
  return { html, text: text(html), waiting: split.waiting.length };
}
const thinkingAbout = (ref) => ({ key: `b/${ref}`, ref, title: `Task ${ref}`, working: true, workingSince: ago(2) });

test('the task it is thinking about is under Now with the steps it is on, and the count is what still waits', () => {
  const board = { items: [thinkingAbout('T-1'), { key: 'b/T-2' }], orchestratorWaits: [wait('T-2', 'calls', 20), wait('T-1', 'answer', 9), wait('T-1', 'reply', 3)] };
  const on = sheetOf('working', board);
  assert.equal(on.text, "Now T-1 Task T-1 thinking (2m) act on the owner's answer act on the owner's reply Waiting · 1 in the order it takes them T-2 Task T-2 verify the builder's calls (20m)");
  assert.equal(on.waiting, 1);
  assert.equal(on.html.match(/data-wait-open=/g).length, 2, 'both open their task');
  const down = sheetOf('down', board);
  assert.match(down.text, /^Waiting · 2 T-2 .* T-1 /, 'in any other state it thinks about nothing, and no order is promised');
});

test('a PR comment on the task it is on stays under Waiting, its link still there', () => {
  const comment = { ...wait('T-1', 'pr-comment', 4), id: 1, who: 'quinn-r', words: 'This drops the actor', url: 'https://github.com/o/app/pull/3#issuecomment-1' };
  const on = sheetOf('working', { items: [thinkingAbout('T-1')], orchestratorWaits: [comment] });
  assert.match(on.text, /^Now T-1 Task T-1 thinking \(2m\) Waiting · 1 .*Open comment ↗/);
});

test('with nothing waiting the sheet says so, and when it starts while it is asleep', () => {
  assert.equal(sheetOf('awake', {}).text, 'Nothing is waiting. New messages, taps and finished builds show up here.');
  assert.equal(sheetOf('asleep', {}).text, 'Nothing is waiting. The hub starts it when something does.');
  assert.match(sheetOf('working', { items: [thinkingAbout('T-1')] }).text, /^Now .* Nothing else is waiting\.$/);
  assert.deepEqual(['asleep', 'deaf', 'loggedout'].map((s) => sheetOf(s, {}).html.includes('<svg')), [true, false, false], 'a fault has no tick');
});

test("the list keeps the rows' order, each its ref, title, and step in plain words with its live duration in the age colour, no dot, a card's row opening the card", () => {
  const rows = [
    wait('T-9', 'calls', 34, 'Sidebar <remembers> folds'),
    wait('T-2', 'intake', 4),
    triage('ev-1', 0),
  ];
  const html = waitsList(rows, [{ key: 'b/T-9' }, { key: 'b/T-2' }]);
  assert.equal(text(html), "T-9 Sidebar <remembers> folds verify the builder's calls (34m) T-2 Task T-2 sort the new task (4m) 2026-11-13 Overnight triage 2026-11-13 run the overnight triage");
  assert.deepEqual(html.match(/<li[^>]*>/g), ['<li class="waits-row">', '<li class="waits-row">', '<li class="waits-row">']);
  assert.match(html, /<button type="button" class="waits-open" data-wait-open="b\/T-9">/);
  assert.equal((html.match(/data-wait-open=/g) || []).length, 2, 'the triage has no card to open');
  assert.match(html, /<span class="waits-step it-red"[^>]*>verify the builder&#39;s calls \(34m\)<\/span>/);
  assert.match(html, /<span class="waits-step it-grey"[^>]*>sort the new task \(4m\)<\/span>/);
  assert.doesNotMatch(html, /it-dot/);
});

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
test("each PR comment waiting is its own row, with who wrote it, its first words and a link to it, beside the card's own row", () => {
  const comment = (id, minutes, who, words) => ({ ...wait('T-812', 'pr-comment', minutes), id, who, words, url: `https://github.com/o/app/pull/312#issuecomment-${id}` });
  const rows = waitsRows([wait('T-812', 'reply', 3), comment(1, 12, 'quinn-r', 'This still drops the actor'), comment(2, 20, 'chatgpt-codex-connector[bot]', 'P2: <not idempotent>')]);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map((r) => [r.kind, r.id ?? null, r.others.length]))), [['reply', null, 0], ['pr-comment', 1, 0], ['pr-comment', 2, 0]]);
  const html = waitsList(rows, [{ key: 'b/T-812' }]);
  assert.deepEqual(html.split('<li').slice(1).map((row) => text(`<li${row}`)), [
    "T-812 Task T-812 act on the owner's reply (3m)",
    'T-812 quinn-r : “This still drops the actor” Open comment ↗ answer the PR comment (12m)',
    'T-812 chatgpt-codex-connector[bot] : “P2: <not idempotent>” Open comment ↗ answer the PR comment (20m)',
  ]);
  assert.match(html, /<a href="https:\/\/github.com\/o\/app\/pull\/312#issuecomment-2" target="_blank" rel="noopener">Open comment ↗<\/a>/);
  assert.doesNotMatch(html, /<button[^>]*>(?:(?!<\/button>)[^])*Open comment/, 'a link is never inside the row button');
});
