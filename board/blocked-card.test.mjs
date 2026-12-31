// docs/adr/2026-11-16-1000-a-blocked-card-owes-the-owner-nothing.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { boardCss as css } from './board-css.mjs';

const at = (minute) => `2026-11-16T10:${String(minute).padStart(2, '0')}:00.000Z`;
const built = (items) => buildBoard({ now: Date.parse(at(59)), owner: {}, events: [], threads: {}, working: {}, prs: {},
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items } }] });
const card = (item = {}) => ({ id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo', ...item });
const find = (items) => built(items).items.find((i) => i.key === 'w/A1');
const mark = { on: 'implement', at: at(5), phase: 'discussing', lane: 'todo' };

test('a blocked Todo card owing Start or Done keeps its action', () => {
  const blocker = { id: 'B1', title: 'Blocker', created: at(0), lane: 'progress', phase: 'ready' };
  const closeMark = { on: 'close', at: at(5), phase: 'discussing', lane: 'todo' };
  const cases = [['blocked until', { blocked_until: '2026-12-01' }], ["the owner's block", { held: true }], ['unfinished dep', { deps: ['B1'] }]];
  for (const [name, block] of cases) {
    assert.equal(find([card({ waits_on_owner: mark, ...block }), blocker]).action?.label, 'Start', name);
    assert.equal(find([card({ waits_on_owner: closeMark, ...block }), blocker]).action?.label, 'Done', `${name}, a close mark`);
    assert.equal(find([card({ ...block }), blocker]).action, null, `${name}, no mark`);
  }
});

// docs/adr/2026-11-17-2028-a-wait-a-block-held-is-owed-from-the-blocks-end.md,
// docs/adr/2026-12-17-2200-a-block-holds-only-the-launch.md: a block holds the unowned and past-Todo unblocked waits, never
// a staged card's staging wait.
const waitsOf = (item, { threads = {}, events = [], delivered = {} } = {}) => orchestratorWaits(buildBoard({ now: Date.parse(at(59)), owner: {}, events, threads,
  delivered, prs: {}, files: [{ slug: 'w', agents: item.lane === 'progress' ? { A1: { main: { kind: 'claude', started: at(1), done: at(2) } } } : {}, itemFile: { internal: true, items: [card(item)] } }] }));
const UNOWNED = { lane: 'progress', phase: 'ready' };
const held = [['unowned', UNOWNED], ['unblocked', { lane: 'review', unblocked_at: at(3), unblock_check: '#9' }]];

test('an unowned wait, or one to check the task still applies, drops while its card is blocked', () => {
  for (const [kind, item] of held) {
    assert.equal(waitsOf(item).some((w) => w.kind === kind), true, kind);
    assert.equal(waitsOf({ ...item, blocked_until: 'the API ships' }).some((w) => w.kind === kind), false, `${kind} blocked`);
  }
});

test('an unowned wait picked up, blocked and unblocked comes back unpicked, owed from the unblock', () => {
  const pickup = { 'w/A1': [{ ts: at(4), who: 'claude', text: 'Picked up.' }] };
  const item = UNOWNED;
  const before = waitsOf(item, { threads: pickup }).filter((w) => w.kind === 'unowned');
  assert.equal(before[0].picked, at(4));
  const after = waitsOf({ ...item, unblocked_at: at(30) }, { threads: pickup }).filter((w) => w.kind === 'unowned');
  assert.deepEqual([after[0].since, after[0].picked], [at(30), null]);
  const again = waitsOf({ ...item, unblocked_at: at(30) }, { threads: { 'w/A1': [...pickup['w/A1'], { ts: at(32), who: 'claude', text: 'On it.' }] } });
  assert.equal(again.find((w) => w.kind === 'unowned').picked, at(32), 'a pickup after the unblock stands');
  assert.equal(waitsOf({ ...item, unblocked_at: '2026-11-16T09:00:00.000Z' }, { threads: pickup }).find((w) => w.kind === 'unowned').since, at(2), 'an unblock before the wait changes nothing');
});

test("a staging wait stays open while its card is blocked, its pickup kept through the block's end", () => {
  const pickup = { 'w/A1': [{ ts: at(4), who: 'claude', text: 'Picked up.' }] };
  const item = { phase: 'staging', staged_at: at(3) };
  for (const block of [{ blocked_until: 'the API ships' }, { held: true, block_time:'2026-11-19T00:00:00Z' }]) {
    const blocked = waitsOf({ ...item, ...block }, { threads: pickup }).find((w) => w.kind === 'staging');
    assert.deepEqual([blocked?.since, blocked?.picked], [at(3), at(4)]);
  }
  const after = waitsOf({ ...item, unblocked_at: at(30) }, { threads: pickup }).find((w) => w.kind === 'staging');
  assert.deepEqual([after.since, after.picked], [at(3), at(4)], 'the unblock changes nothing');
  const events = [{ id: 'e1', ts: at(4), kind: 'card-unblocked', data: { key: 'w/A1' }, reply: null }];
  assert.equal(waitsOf({ ...item, unblocked_at: at(30) }, { events, delivered: { events: { e1: at(5) } } }).find((w) => w.kind === 'staging').picked, at(5), "an event's handover stands");
});

test("a card's blocked words, the owner's block and a task's, carry the info colour", () => {
  // A rule may list them among other blue selectors.
  assert.match(css, /\.card-owner-block[^{}]*\{ color: var\(--color-info\); \}/);
  assert.match(css, /\.card-blocked[^{}]*\{ color: var\(--color-info\); \}/);
});

test('a blocked In Review card has no action, and its Merge button reads disabled with the blocked words',  () => {
  const clean = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const b = buildBoard({ now: Date.parse(at(59)), owner: {}, events: [], threads: {}, working: {}, branch: 'trunk', prs: { 'o/r#7': clean },
    files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', created: at(0), prs: [{ number: 7 }], blocked_until: 'the API ships' }] } }] });
  const c = b.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([c.lane, c.action, c.mergeWait], ['review', null, 'Blocked until the API ships']);
  // ui.test.mjs: mergeWait draws the disabled Merge button with these words as its tooltip.
});
