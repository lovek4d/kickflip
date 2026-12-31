// [A paused task's footer says it, and it draws no live status](../docs/adr/2026-12-31-1547-a-paused-tasks-footer-says-it-and-it-draws-no-live-status.md)
// A build stopped mid-way and one not yet resumed after a failed land read the same, under each cause of a pause.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-31T02:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const open = { kind: 'claude', model: 'opus', started: at(4), eta: '2026-12-31T04:00:00.000Z' };
const closed = { ...open, done: at(9), handed_back: at(9), verified: { at: at(10) }, rerun: { at: at(19), from: 'land' } };
const midway = (words, cause = 'usage', more = {}) => ({ main: { ...open, pause: { cause, words, at: at(18), paused: at(19), ...more } } });
const worked = [{ ts: at(5), who: 'claude', kind: 'status', phase: 'building', text: 'Working: writing the test', run: at(4) }];
const fixing = { land: { state: 'fixing', from: 'land', reason: 'tests failed', since: at(19) } };
const busy = { hostHold: { cause: 'memory', since: at(1), kinds: ['claude'] }, launch: {} };

const text = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
// Task A1 as its row draws it: its status lines, the footer's words after the time, whether its bars are grey and
// still, and what its run's row in the thread says.
function drawn(item, agents, snapshot = {}, second = {}) {
  const items = [{ id: 'A1', title: 'One', created: at(0), phase: 'ready', lane: 'progress', ...item }, { id: 'A2', title: 'Two', created: at(1), lane: 'todo', phase: 'ready', ...second }];
  const built = buildBoard({ now: NOW, owner: {}, events: [], threads: { 'w/A1': worked }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items } }], ...snapshot });
  const it = built.items.find((i) => i.key === 'w/A1');
  const html = ui.workLines(it);
  const footer = /<div class="line6 sub card-time">([\s\S]*?)<\/div>/.exec(html)[1];
  const row = /<span class="run-state">([\s\S]*?)<\/span>(?: ·|<)/.exec(ui.threadMessages(built.threadViews['w/A1']));
  return {
    status: [...html.matchAll(/<div class="line3[^"]*">[\s\S]*?<\/div>/g)].map((m) => text(m[0])),
    footer: text(footer.replace(/<time[\s\S]*?<\/time>|<span class="phase-bars[\s\S]*$/g, '')).replace(/^· ?| ?·$/g, ''),
    grey: /<span class="phase-bars dim"/.test(html) && !/<i class="now"/.test(html),
    row: row && text(row[1]),
    alert: text(/<div class="line6 sub card-alert">[\s\S]*?<\/div>/.exec(html)?.[0] ?? ''),
  };
}

// Each cause, as a build stopped mid-way and as one waiting to be resumed after a failed land meets it.
const CAUSES = [
  ['the usage limit', 'paused · usage limit', { agents: midway('usage limit') }, { snapshot: { landHeld: { claude: 'usage limit' } } }],
  ['Pause hub', 'hub paused', { agents: midway('hub paused') }, { snapshot: { landHeld: { claude: 'hub paused' } } }],
  ['a busy host', 'paused · host busy', { agents: midway('usage limit'), snapshot: busy }, { snapshot: { ...busy, landHeld: { claude: 'host busy' } } }],
  ['a task block', 'paused · blocked by A2', { agents: midway('blocked by A2', 'blocked'), item: { deps: ['A2'] } }, { item: { deps: ['A2'] } }],
  ["the owner's block", 'paused · blocked', { agents: midway('blocked', 'held'), item: { held: true } }, { item: { held: true } }],
];

for (const [name, says, mid, after] of /** @type {any[]} */ (CAUSES)) {
  test(`${name}: a build stopped mid-way and one not yet resumed read the same, with no status line`, () => {
    const one = drawn(mid.item ?? {}, mid.agents, mid.snapshot);
    const two = drawn({ ...fixing, ...after.item }, { main: closed }, after.snapshot);
    const expected = { status: [], footer: `${says} (11m)`, grey: true, row: `${says} (11m)`, alert: one.alert };
    assert.deepEqual(one, expected, 'stopped mid-way');
    assert.deepEqual(two, expected, 'waiting to be resumed');
  });
}

test('a build still running to its stopping point keeps its line, bars and ETA, and its footer says pausing', () => {
  const it = drawn({}, { main: { ...open, pause: { cause: 'usage', words: 'usage limit', at: at(18) } } });
  assert.equal(it.footer, 'pausing · usage limit');
  assert.equal(it.grey, false);
  assert.match(it.status[0], /^Working · writing the test/);
  assert.match(it.status.at(-1), /^ETA/);
});

test('a paused task with an open question keeps it, and the pause stays in the footer', () => {
  const owner = { topics: [{ id: 'item:w/A1', title: 'One' }], items: [{ id: 'q1', topic: 'item:w/A1', state: 'open', question: 'Which name?', asked_at: at(12) }] };
  const it = drawn({}, midway('usage limit'), { owner });
  assert.deepEqual([it.status, it.footer], [[], 'paused · usage limit (11m)']);
  assert.match(it.alert, /open question/);
});

test('a paused task with a red fault keeps its red line, and the pause stays in the footer', () => {
  const out = drawn({}, midway('usage limit'), { loggedOut: { 'w/A1': true } });
  assert.equal(out.footer, 'paused · usage limit (11m)');
  assert.deepEqual(out.status.map((s) => s.replace(/ \(\w+\)$/, '')), ['Claude is logged out: tap Reauth on the hub page']);
  const failed = drawn({ land: { state: 'failed', since: at(19), reason: 'tests failed' } }, midway('usage limit'));
  assert.deepEqual(failed.status.map((s) => s.replace(/ \(\w+\)$/, '')), ['Not merged: tests failed']);
});

test("a busy host is why a paused build's footer gives while it holds its resume, a red fault or not", () => {
  const out = drawn({}, midway('usage limit'), { ...busy, loggedOut: { 'w/A1': true } });
  assert.equal(out.footer, 'paused · host busy (11m)');
});

test('once its block has ended, a build stopped mid-way that the full task limit keeps paused waits for a slot', () => {
  const stopped = midway('blocked by A2', 'blocked');
  // A2 In Progress holds the board's one slot.
  const full = (cap, snapshot = {}) => drawn({}, stopped, { launch: { cap }, ...snapshot }, { lane: 'progress' });
  const it = full(1);
  assert.deepEqual([it.status, it.footer, it.grey, it.row], [[], 'paused · waiting for a slot (11m)', true, 'paused · waiting for a slot (11m)']);
  // A usage pause or a busy host holding it as well is why, a slot free or not.
  for (const cap of [1, 2]) {
    assert.equal(full(cap, { landHeld: { claude: 'usage limit' }, launch: { cap, pausing: { claude: true } } }).footer, 'paused · usage limit (11m)');
    assert.equal(full(cap, { ...busy, landHeld: { claude: 'host busy' }, launch: { cap } }).footer, 'paused · host busy (11m)');
  }
  assert.doesNotMatch(full(2).footer, /waiting/, 'a slot is free');
});

test('a build sent back that a hold keeps from resuming is paused though no land failed', () => {
  const it = drawn({}, { main: { ...closed, rerun: { at: at(19), from: 'orchestrator' } } }, { landHeld: { claude: 'usage limit' } });
  assert.deepEqual([it.status, it.footer, it.row], [[], 'paused · usage limit (11m)', 'paused · usage limit (11m)']);
});

test('with nothing holding it, a failed land keeps its live line', () => {
  const it = drawn(fixing, { main: closed });
  assert.equal(it.footer, '');
  assert.match(it.status[0], /^Builder fixing what stopped its merge/);
});
