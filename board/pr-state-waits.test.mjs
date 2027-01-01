// [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { site, read, write, at, itemOf, onOrch, wave } from './board-fixture.mjs';

const t = (minute) => `2026-12-29T10:${String(minute).padStart(2, '0')}:00Z`;
const open = { state: 'OPEN', isDraft: false, headRefOid: 'aaa', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
const refused = { repo: 'o/r', pr: 7, head: 'aaa', why: 'merge', said: 'commits after the approval', at: t(5) };
const FIRST = "The task's PR is up for review: do what this board's rules ask for then, or nothing if they ask nothing; a thread line ends the wait";
/** @param {object} item @param {{prs?: Record<string, object>, lines?: object[], agents?: object}} [more] */
const waits = (item,{ prs = { 'o/r#7': open }, lines = [], agents = {} } = {}) => orchestratorWaits(buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], working: {}, delivered: {}, prs, threads: { 'w/A1': lines },
  files: [{ slug: 'w', agents: { A1: agents }, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', created: t(0), lane: 'review', phase: 'ready', prs: [{ number: 7 }], ...item }] } }] }))
  .filter((w) => w.kind === 'pr-state').map((w) => [w.since, w.next]);
const line = (minute, role) => ({ ts: t(minute), who: 'claude', text: 'Seen.', actor: { role } });

test('what auto merge was refused waits while the PR is as it was then, until the orchestrator writes', () => {
  const said = [[t(5), 'Auto merge left PR #7 unmerged: commits after the approval. See to that; a thread line ends the wait']];
  assert.deepEqual(waits({ pr_refused: [refused] }), said);
  assert.deepEqual(waits({ pr_refused: [refused] }, { lines: [line(4, 'orchestrator'), line(6, 'board')] }), said, "a line before it, or the board's own, ends nothing");
  assert.deepEqual(waits({ pr_refused: [refused] }, { lines: [line(6, 'orchestrator')] }), []);
  for (const gh of [{ ...open, headRefOid: 'bbb' }, { ...open, state: 'CLOSED' }]) assert.deepEqual(waits({ pr_refused: [refused] }, { prs: { 'o/r#7': gh } }), []);
  const blocked = { ...refused, state: 'BLOCKED' };
  assert.deepEqual([waits({ pr_refused: [blocked] }), waits({ pr_refused: [blocked] }, { prs: { 'o/r#7': { ...open, mergeStateStatus: 'BLOCKED' } } }).length], [[], 1]);
  const update = { ...refused, repo: 'o/site', pr: 2, why: 'update', onto: 'main', said: 'no' };
  assert.deepEqual(waits({ prs: [{ number: 7 }, { repo: 'o/site', number: 2 }], pr_refused: [update] }, { prs: { 'o/r#7': open, 'o/site#2': open } }),
    [[t(5), "Auto merge couldn't bring PR o/site#2 up to date with main: no. Update its branch another way; a thread line ends the wait"]]);
});

test("a task's first PR waits until the orchestrator writes, a draft's too, and ends with its PR", () => {
  const item = { first_pr_at: t(5) };
  assert.deepEqual(waits(item), [[t(5), FIRST]]);
  assert.deepEqual(waits(item, { prs: { 'o/r#7': { ...open, isDraft: true } } }), [[t(5), FIRST]]);
  assert.deepEqual(waits(item, { lines: [line(6, 'orchestrator')] }), []);
  assert.deepEqual(waits(item, { prs: { 'o/r#7': { ...open, state: 'MERGED' } } }), []);
});

test("a task's first PR is stamped once, on a board with rules of its own for the orchestrator alone", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }, { id: 'A2', title: 'Two', lane: 'progress' }, { id: 'A3', title: 'Three', lane: 'progress' }] });
  const cfg = read(site('orch', 'board.json'));
  const link = async (id, ...args) => { const r = await onOrch('item', 'set', `w/${id}`, ...args); assert.equal(r.code, 0, r.err); };
  await link('A1', '--pr', 'o/r#7');
  assert.equal(itemOf('A1').first_pr_at, undefined);
  write(site('orch', 'board.json'), { ...cfg, rules: [{ id: 'r1', text: 'Run the linter.', for: ['builders'] }] });
  await link('A3', '--pr', 'o/r#12');
  assert.equal(itemOf('A3').first_pr_at, undefined, "a builders' rule asks the orchestrator nothing");
  write(site('orch', 'board.json'), { ...cfg, rules: [{ id: 'r1', text: 'Post each PR to the channel.' }] });
  await link('A1', '--pr', 'o/r#8');
  assert.equal(itemOf('A1').first_pr_at, undefined, 'its first came before the rules');
  await link('A2', '--pr', 'o/r#9');
  const first = itemOf('A2').first_pr_at;
  assert.equal(typeof first, 'string');
  await link('A2', '--pr', 'o/r#10');
  await link('A2', '--unpr', 'o/r#9');
  await link('A2', '--unpr', 'o/r#10');
  await link('A2', '--pr', 'o/r#11');
  assert.equal(itemOf('A2').first_pr_at, first);
});
