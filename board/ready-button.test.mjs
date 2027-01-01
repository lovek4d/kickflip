import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fakeGh, writeReady, calls } from '../shared/fake-gh.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { shAwaits, shWrites, writeWhole, written } from '../shared/test-helpers.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { buildBoard } from './domain.mjs';

// docs/adr/2026-12-26-0530-one-button-says-ready-on-a-draft-and-merge-after.md

const EARLIER = '2026-12-26T01:00:00Z';
const clean = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, failing: [], reviews: {}, headRefOid: 'aaa', baseRefName: 'main', updatedAt: EARLIER };
const draft = { ...clean, isDraft: true, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'DRAFT' };
const build = (item, prs, more = {}) => buildBoard({
  fromWaves: false, prs: Object.fromEntries(prs.map((pr, i) => [`o/r#${i + 1}`, pr])), ...more,
  files: [{ slug: 't', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: prs.map((_, i) => ({ number: i + 1 })), ...item }, { id: 'B2', title: 'Two' }] } }],
}).items.find((i) => i.key === 't/A1');
const waitOf = (...prs) => build({}, prs).mergeWait;

test('a waiting Merge says what it waits for in plain words, and nothing once GitHub would merge it', () => {
  assert.equal(waitOf(clean), null);
  assert.equal(waitOf({ ...clean, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', checks: { state: 'pending', pending: 2 } }), 'Waiting for a review and 2 checks');
  assert.equal(waitOf({ ...clean, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' }), 'Waiting for a review');
  assert.equal(waitOf({ ...clean, mergeStateStatus: 'UNSTABLE', checks: { state: 'pending', pending: 1 } }), 'Waiting for 1 check');
  assert.equal(waitOf({ ...clean, reviewDecision: 'CHANGES_REQUESTED', mergeStateStatus: 'BLOCKED' }), 'A reviewer asked for changes');
  assert.equal(waitOf({ ...clean, mergeStateStatus: 'DIRTY' }), 'Has conflicts with main');
  assert.equal(waitOf({ ...clean, mergeStateStatus: 'BEHIND' }), 'Is behind main');
  assert.equal(waitOf({ ...clean, mergeStateStatus: 'UNKNOWN' }), 'GitHub is still checking');
  assert.equal(waitOf({ ...clean, mergeStateStatus: 'BLOCKED' }), 'GitHub’s rules for main hold it back');
});

test('a waiting Merge names each failed check', () => {
  const red = (...failing) => ({ ...clean, mergeStateStatus: 'BLOCKED', checks: { state: 'fail', fail: failing.length }, failing });
  assert.equal(waitOf(red('typecheck')), 'A check failed: typecheck');
  assert.equal(waitOf(red('lint', 'typecheck')), '2 checks failed: lint, typecheck');
});

test("a task's several PRs each say their own wait; a draft among them waits on nothing, and a merged one says nothing", () => {
  const waiting = { ...clean, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' };
  assert.equal(waitOf(clean, waiting), 'r#2: Waiting for a review');
  assert.equal(waitOf(waiting, { ...clean, mergeStateStatus: 'DIRTY' }), 'r#1: Waiting for a review · r#2: Has conflicts with main');
  assert.equal(waitOf(clean, draft), null);
  assert.equal(waitOf({ ...clean, state: 'MERGED' }, clean), null);
  assert.equal(build({}, []).mergeWait, null);
});

// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
test("a stack's Merge goes by its lowest open PR alone, and waits on no other while an earlier tap covers the rest", () => {
  const waiting = { ...clean, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' };
  const stack = { base: 'main', prs: [1, 2, 3].map((number) => ({ number, branch: `b${number}` })) };
  const of = (prs, more = {}) => build({ stack: { ...stack, ...more } }, prs);
  const first = of([clean, waiting, draft]);
  assert.deepEqual([first.mergeWait, first.action?.kind, first.prs.map((p) => p.stacked.n)], [null, 'merge', [1, 2, 3]]);
  assert.equal(of([{ ...clean, state: 'MERGED' }, waiting, clean]).mergeWait, 'r#2: Waiting for a review');
  assert.equal(of([{ ...clean, state: 'MERGED' }, clean, clean], { tap: { at: EARLIER, heads: {} } }).action, null);
});

test("a PR marked ready reads out of draft until the hub's check reads it, and one turned back into a draft since reads as a draft", () => {
  const marked = { prs: [{ number: 1, ready_at: '2026-12-26T02:00:00.000Z' }] };
  const before = build(marked, [draft]);
  assert.deepEqual([before.prs[0].status, before.mergeWait], ['open', 'Waiting for a review']);
  assert.equal(build(marked, [{ ...draft, updatedAt: '2026-12-26T02:30:00Z' }]).prs[0].status, 'draft');
  assert.equal(build(marked, [{ ...draft, reviewDecision: null }]).mergeWait, 'GitHub is still checking');
});

test('a draft being marked ready reads so, with no Action needed', () => {
  const marking = build({ readying: { at: EARLIER, pid: 1 } }, [draft]);
  assert.deepEqual([marking.readying, marking.action], [true, null]);
  const idle = build({}, [draft]);
  assert.deepEqual([idle.readying, idle.action.kind], [false, 'ready']);
});

test('a refused Ready is the red line of its task while the PR is a draft and the line is newest, and no wait of the orchestrator', () => {
  const line = { ts: '2026-12-26T02:00:00Z', who: 'claude', kind: 'hub', line: 'ready-refused', text: 'Not marked ready: no access', detail: 'no access' };
  const of = (pr, ...more) => build({}, [pr], { threads: { 't/A1': [line, ...more] } });
  const refused = of(draft);
  assert.deepEqual([refused.refusal, refused.refusedAt, (refused.waits ?? []).map((w) => w.kind)], ['Not marked ready: no access', line.ts, []]);
  assert.equal(of(clean).refusal, null);
  assert.equal(of(draft, { ts: '2026-12-26T03:00:00Z', who: 'claude', text: 'On it.' }).refusal, null);
});

// A gh whose ready of PR 7 says it started, then waits to be released, ahead of the fake one.
const fake = fakeGh(home);
const held = path.join(home, 'held');
const started = path.join(home, 'ready-started');
const release = path.join(home, 'ready-release');
fs.mkdirSync(held);
fs.writeFileSync(path.join(held, 'gh'), `#!/bin/sh
if [ "$1 $2 $3" = "pr ready 7" ]; then ${shWrites(started, 'started')}; ${shAwaits(release)}; fi
exec '${fake}/gh' "$@"
`, { mode: 0o755 });
process.env.PATH = `${held}:${process.env.PATH}`;

let sites = 0;
// A board of its own with items, the hub's last check of their PRs as prs says ({<number>: its summary}).
function boardOf(items, prs) {
  const site = path.join(home, `site-${++sites}`);
  const data = path.join(site, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: items.map((it) => ({ title: it.id, lane: 'review', ...it })) }));
  fs.writeFileSync(path.join(data, 'owner.json'), '{"items":[]}');
  const state = path.join(home, '.claude', 'kickflip', 'github-state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ prs: Object.fromEntries(Object.entries(prs).map(([n, pr]) => [`o/r#${n}`, pr])) }));
  const lines = (id) => {
    const file = path.join(data, 'threads', `t__${id}.jsonl`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  };
  return {
    site, lines, words: (id) => lines(id).map((l) => fillRefs(l.text, l.refs)),
    stored: (id) => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.find((it) => it.id === id),
    events: () => (fs.existsSync(path.join(data, 'events.jsonl')) ? fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8') : ''),
  };
}
const client = (base) => ({
  tap: (id, sendId) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-ready', key: `t/${id}`, sendId }) }),
  sent: async (id, sendId) => (await (await fetch(`${base}/api/sent?id=${sendId}&key=t%2F${id}`)).json()).recorded,
  card: async (id) => (await (await fetch(`${base}/api/board`)).json()).items.find((it) => it.key === `t/${id}`),
});
const readied = (n) => calls(home).filter((a) => a[0] === 'pr' && a[1] === 'ready' && a[2] === String(n)).length;

test('a Ready tap answers at once and reads marking until GitHub answers, a second tap starts no second call, and the button then turns into Merge', async (t) => {
  const { site, lines, words, stored, events } = boardOf([{ id: 'A1', prs: [{ number: 7 }] }], { 7: draft });
  // Ahead of startBoard's close, which waits for the held call.
  const letGo = () => writeWhole(release, '');
  t.after(letGo);
  const { base, settled } = await startBoard(t, { site });
  const { tap, sent, card } = client(base);
  assert.equal((await tap('A1', 'one')).status, 200);
  await written(started);
  assert.deepEqual([(await card('A1')).readying, words('A1')], [true, []]);
  assert.equal((await tap('A1', 'two')).status, 200);
  letGo();
  await settled();
  assert.equal(readied(7), 1);
  assert.deepEqual([words('A1'), lines('A1')[0].who, stored('A1').readying], [['Marked ready'], 'love', undefined]);
  assert.equal(await sent('A1', 'one'), true);
  const after = await card('A1');
  assert.deepEqual([after.readying, after.prs[0].status, after.mergeWait], [false, 'open', 'Waiting for a review']);
  assert.equal((await tap('A1', 'one')).status, 200, 'a resend is a quiet success');
  await settled();
  assert.equal(readied(7), 1);
  assert.doesNotMatch(events(), /card-ready/);
});

test('a Ready GitHub refuses writes why in place of Marked ready, and leaves the draft; of two drafts, the one GitHub took stays ready', async (t) => {
  const why = 'GraphQL: Resource not accessible by personal access token';
  writeReady(home, 12, { error: why });
  const { site, words, stored } = boardOf([{ id: 'A1', prs: [{ number: 12 }] }, { id: 'A2', prs: [{ number: 11 }, { number: 12 }, { number: 13 }] }], { 11: draft, 12: draft, 13: clean });
  const { base, settled } = await startBoard(t, { site });
  const { tap, card } = client(base);
  for (const id of ['A1', 'A2']) assert.equal((await tap(id, id)).status, 200);
  await settled();
  assert.deepEqual([words('A1'), stored('A1').readying], [[`Not marked ready: ${why}`], undefined]);
  const refused = await card('A1');
  assert.deepEqual([refused.refusal, refused.prs[0].status, refused.action.kind], [`Not marked ready: ${why}`, 'draft', 'ready']);
  assert.deepEqual(words('A2'), [`Not marked ready: #12 ${why}`]);
  assert.deepEqual((await card('A2')).prs.map((p) => p.status), ['open', 'draft', 'open']);
  assert.equal(readied(13), 0, 'a PR already ready is left alone');
});

test('a blocked draft is not marked ready, and a tap on a task with no draft changes nothing', async (t) => {
  const { site, words } = boardOf([{ id: 'A1', prs: [{ number: 21 }], blocked_until: 'the API ships' }, { id: 'A2', prs: [{ number: 22 }] }, { id: 'A3', lane: 'todo' }], { 21: draft, 22: clean });
  const { base, settled } = await startBoard(t, { site });
  const { tap, card } = client(base);
  const blocked = await tap('A1', 'a');
  assert.deepEqual([blocked.status, (await blocked.json()).error, (await card('A1')).mergeWait], [400, 'Not marked ready: blocked until the API ships.', 'Blocked until the API ships']);
  for (const id of ['A2', 'A3']) assert.equal((await tap(id, id)).status, 200);
  await settled();
  assert.deepEqual([readied(21), readied(22), words('A1'), words('A2'), words('A3')], [0, 0, [], [], []]);
});

test('a marking whose process died ends at the next check, with why', async (t) => {
  const { site, words, stored } = boardOf([{ id: 'A1', prs: [{ number: 31 }], readying: { at: EARLIER, pid: spawnSync('true').pid } }], { 31: draft });
  const { settled } = await startBoard(t, { site });
  await settled();
  assert.deepEqual([stored('A1').readying, words('A1')], [undefined, ['Not marked ready: the board stopped before GitHub answered']]);
});
