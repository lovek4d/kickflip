import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, prView, writePR, writeReviews, calls } from '../shared/fake-gh.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { buildBoard, tapPlan } from './domain.mjs';

// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md

const clean = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {}, headRefOid: 'bbb' };
const refusal = (ts, why, anyway) => ({ ts, who: 'claude', kind: 'hub', line: 'merge-refused', text: `Not merged: ${why}`, detail: why, ...(anyway ? { anyway } : {}) });
const card = ({ pr = clean, item = {}, thread = [] } = {}) => buildBoard({
  fromWaves: false, prs: { 'o/r#7': pr }, threads: { 'w/A1': thread },
  files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], ...item }] } }],
}).items[0];

test("a card whose newest Merge refusal was for the owner's judgment alone offers Merge anyway, its Next naming the reasons, while its PR's head is the one refused", () => {
  const why = 'commits after the approval';
  const offered = card({ thread: [refusal('2026-12-10T10:00:00Z', why, ['bbb'])] });
  assert.deepEqual([offered.action?.kind, offered.mergeAnyway, offered.next], ['merge', why, `Not merged: ${why} · tap Merge anyway`]);
  assert.equal(card({ thread: [refusal('2026-12-10T10:00:00Z', why, ['aaa'])] }).mergeAnyway, null, 'a push since the refusal asks for a plain Merge again');
  const hard = card({ thread: [refusal('2026-12-10T10:00:00Z', why, ['bbb']), refusal('2026-12-10T10:05:00Z', 'failing: build')] });
  assert.equal(hard.mergeAnyway, null, 'a newer refusal for a failing check offers none');
  assert.equal(card().mergeAnyway, null);
});

test("a card with manual steps shows Merge beside its steps once its PR could merge, and a refusal for the steps alone offers Merge anyway", () => {
  const steps = card({ item: { manual_steps: ['Run the backfill'] } });
  assert.deepEqual([steps.action?.kind, steps.action?.merge], ['steps', true]);
  const unclean = card({ pr: { ...clean, mergeStateStatus: 'BLOCKED' }, item: { manual_steps: ['Run the backfill'] } });
  assert.deepEqual([unclean.action?.kind, unclean.action?.merge], ['steps', undefined]);
  const refused = card({ item: { manual_steps: ['Run the backfill'] }, thread: [refusal('2026-12-10T10:00:00Z', 'manual steps', ['bbb'])] });
  assert.equal(refused.mergeAnyway, 'manual steps');
});

test('a Merge anyway tap is a merge effect that carries anyway; a plain Merge carries none', () => {
  const line = { do: 'line', command: 'merge' };
  assert.deepEqual(tapPlan(undefined, 'card-merge', { key: 'w/A1', anyway: true }), [line, { do: 'merge', held: false, anyway: true }]);
  assert.deepEqual(tapPlan(undefined, 'card-merge', { key: 'w/A1' }), [line, { do: 'merge', held: false }]);
});

test("a Merge tap refused only for commits after the approval or manual steps marks its refusal for Merge anyway, whose tap merges and says so in the thread; a failing check refuses both", async (t) => {
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: [
    { id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review' },
    { id: 'A2', title: 'Two', prs: [{ number: 8 }], lane: 'review', manual_steps: ['Run the backfill'] },
    { id: 'A3', title: 'Three', prs: [{ number: 9 }], lane: 'review' },
  ] }));
  fs.writeFileSync(path.join(data, 'owner.json'), '{"items":[]}');
  const approval = (head) => [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-12-10T09:00:00Z', commit_id: head }];
  writePR(home, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'bbb' })); writeReviews(home, 7, approval('aaa'));
  writePR(home, 8, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'ccc' })); writeReviews(home, 8, approval('ccc'));
  writePR(home, 9, prView({ failing: ['build'], head: 'ddd' })); writeReviews(home, 9, approval('aaa'));
  process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
  const { base } = await startBoard(t, { site });
  const tap = (key, anyway) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-merge', key, ...(anyway ? { anyway } : {}) }) });
  const lines = (key) => fs.readFileSync(path.join(data, 'threads', `${key.replace('/', '__')}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const thread = (key) => lines(key).map((l) => fillRefs(l.text, l.refs));
  const merges = () => calls(home).filter((a) => a[1] === 'merge').map((a) => a[2]);

  for (const [key, why, head] of [['t/A1', 'commits after the approval', 'bbb'], ['t/A2', 'manual steps', 'ccc']]) {
    const refused = await tap(key);
    assert.equal(refused.status, 409, key);
    assert.deepEqual(await refused.json(), { error: `Not merged: ${why}.` });
    assert.deepEqual([lines(key).at(-1).line, lines(key).at(-1).anyway], ['merge-refused', [head]]);
    assert.equal((await tap(key, true)).status, 200, key);
    assert.deepEqual(thread(key).slice(-2), [`Merged PR o/r#${key === 't/A1' ? 7 : 8}`, `Merged anyway on your tap, past: ${why}`]);
  }
  assert.deepEqual(merges(), ['7', '8']);

  // A push after the refusal: a page not yet refreshed still sends anyway, and the tap refuses as a plain Merge.
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: [...JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items, { id: 'A4', title: 'Four', prs: [{ number: 10 }], lane: 'review' }] }));
  writePR(home, 10, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'aaa1' })); writeReviews(home, 10, approval('aaa0'));
  assert.equal((await tap('t/A4')).status, 409);
  assert.deepEqual(lines('t/A4').at(-1).anyway, ['aaa1']);
  writePR(home, 10, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'bbb1' }));
  const stale = await tap('t/A4', true);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: 'Not merged: commits after the approval.' });
  assert.deepEqual(lines('t/A4').filter((l) => l.line === 'merge-refused').map((l) => l.anyway), [['aaa1'], ['bbb1']], 'a new refusal names the head the owner now sees');
  assert.deepEqual(merges(), ['7', '8']);

  const red = await tap('t/A3');
  assert.equal(red.status, 409);
  assert.equal(lines('t/A3').at(-1).anyway, undefined, 'a failing check offers no Merge anyway');
  const anyway = await tap('t/A3', true);
  assert.equal(anyway.status, 409);
  assert.match((await anyway.json()).error, /failing: build/);
  assert.deepEqual(merges(), ['7', '8']);
});
