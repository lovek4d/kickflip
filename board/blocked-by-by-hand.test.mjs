// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: the owner's pick or × in the open card's
// Blocked by row (a card-block tap) adds or takes off one blocker, or sets or clears the card's condition, through the
// same steps as item set's (a pause, the unblocked line, blockEnded), with the owner's line; a blocker that
// already waits on the card is refused everywhere, naming the chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { home, at, site, lines, read, write, boardsManifest, boardWith, wave } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { tapPlan } from './domain.mjs';
import { timeWords } from './hub-lines.mjs';
import { recordOwnerTap } from './cards.mjs';
import { checkBlocker } from './outside-deps.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { EVENT_KINDS, recordOnly } from '../bin/event-lines.mjs';

const itemsFile = () => site('audit', 'data', 'items.json');
const item = (id) => read(itemsFile()).items.find((it) => it.id === id);
const thread = (id) => {
  const file = site('audit', 'data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const events = () => eventLog(site('audit'));
const cards = (...list) => write(itemsFile(), { ...read(itemsFile()), items: [...read(itemsFile()).items, ...list.map(([id, extra]) => ({ id, title: `feat: ${id}`, ...extra }))] });
const block = (id, fields, sendId) => recordOwnerTap(site('audit'), 'card-block', { key: `audit/${id}`, ...fields, ...(sendId ? { sendId } : {}) });
const owners = (id) => thread(id).filter((m) => m.who === 'love').map((m) => [m.command, fillRefs(m.text, m.refs), m.card, m.sendId]);
const asHome = (t) => { const old = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = old; }); };
const DONE = { lane: 'done', closed_at: '2026-11-20T00:00:00.000Z', lane_at: '2026-11-20T00:00:00.000Z' };

test("the owner's pick adds one blocker, keeping the rest; a ready task stays ready; a × takes one off, and the last one's going ends the block", async () => {
  cards(['K1'], ['K2'], ['R1', { phase: 'ready', ready_at: '2026-12-01T00:00:00.000Z', deps: ['o/r#5'], deps_ended: { 'o/r#5': { at: 't', how: 'merged' } }, block_reason: 'waits on the API' }]);
  assert.ok(await block('R1', { dep: 'audit/K1', on: true }, 's1'));
  assert.deepEqual(item('R1').deps, ['o/r#5', 'K1'], 'a card on its own file is stored by id, the ended PR kept');
  assert.deepEqual(item('R1').deps_ended, { 'o/r#5': { at: 't', how: 'merged' } });
  assert.equal(item('R1').phase, 'ready', 'a block holds only the launch');
  assert.ok(await block('R1', { dep: 'audit/K2', on: true }, 's2'));
  assert.deepEqual(item('R1').deps, ['o/r#5', 'K1', 'K2']);
  assert.equal(await block('R1', { dep: 'audit/K2', on: true }), null, 'a blocker it has changes nothing');
  assert.ok(await block('R1', { dep: 'audit/K1', on: false }, 's3'));
  assert.deepEqual(item('R1').deps, ['o/r#5', 'K2']);
  assert.equal(thread('R1').some((m) => m.line === 'unblocked'), false, 'K2 still blocks it');
  assert.equal(item('R1').block_reason, 'waits on the API');
  assert.ok(await block('R1', { dep: 'audit/K2', on: false }, 's4'));
  assert.deepEqual(item('R1').deps, ['o/r#5']);
  assert.equal('block_reason' in item('R1'), true, 'a dep stays, so the reason does');
  assert.equal(await block('R1', { dep: 'audit/K2', on: false }), null, 'a blocker it lacks changes nothing');
  assert.deepEqual(thread('R1').filter((m) => m.line === 'unblocked').map((m) => m.text), ['Unblocked: no task blocks it now']);
  assert.ok(item('R1').unblocked_at);
  assert.deepEqual(events().filter((e) => e.kind === 'card-unblocked').map((e) => e.data.key), ['audit/R1']);
  assert.deepEqual(owners('R1'), [['blocked-by', 'Blocked by', 'audit/K1', 's1'], ['blocked-by', 'Blocked by', 'audit/K2', 's2'],
    ['blocker-removed', 'Removed blocker', 'audit/K1', 's3'], ['blocker-removed', 'Removed blocker', 'audit/K2', 's4']]);
  assert.deepEqual(owners('K1'), [['unblocks', 'Unblocks', 'audit/R1', undefined], ['blocks-removed', 'No longer blocks', 'audit/R1', undefined]]);
  assert.ok(await block('R1', { dep: 'o/r#5', on: false }, 's5'));
  assert.deepEqual(['deps' in item('R1'), 'deps_ended' in item('R1'), 'block_reason' in item('R1')], [false, false, false]);
  assert.deepEqual(owners('R1').at(-1), ['blocker-removed', 'Removed blocker o/r#5', undefined, 's5'], 'an outside blocker is named in the words');
});

test("another board's task that already ended is recorded ended and blocks nothing; a condition is set, replaced and cleared, its clearing ending the block", async (t) => {
  asHome(t);
  const orchWave = wave();
  orchWave.items[0] = { ...orchWave.items[0], ...DONE };
  write(at('waves', 'w', 'wave.json'), orchWave);
  cards(['C1', { phase: 'staging', staged_at: '2026-12-01T00:00:00.000Z' }]);
  assert.ok(await block('C1', { dep: 'orch:w/A1', on: true }, 'o1'));
  assert.deepEqual(item('C1').deps, ['orch:w/A1']);
  assert.equal(item('C1').deps_ended['orch:w/A1'].how, 'closed');
  assert.deepEqual(owners('C1'), [['blocked-by', 'Blocked by Orch A1', undefined, 'o1']]);
  assert.ok(await block('C1', { until: '  Apple approves build 214 ', on: true }, 'u1'));
  assert.equal(item('C1').blocked_until, 'Apple approves build 214');
  assert.equal(await block('C1', { until: 'Apple approves build 214', on: true }), null, 'the same condition changes nothing');
  assert.ok(await block('C1', { until: 'The API ships', on: true }, 'u2'));
  assert.equal(item('C1').blocked_until, 'The API ships', 'a task holds one condition: a new one replaces it');
  assert.equal(await block('C1', { until: 'Apple approves build 214', on: false }), null, 'a clear naming a condition since replaced leaves the new one');
  assert.equal(item('C1').blocked_until, 'The API ships');
  assert.ok(await block('C1', { until: 'The API ships', on: false }, 'u3'));
  assert.equal('blocked_until' in item('C1'), false);
  assert.equal(await block('C1', { until: '', on: false }), null, 'no condition, nothing to clear');
  assert.deepEqual(owners('C1').slice(1), [['blocked-until', 'Blocked until Apple approves build 214', undefined, 'u1'],
    ['blocked-until', 'Blocked until The API ships', undefined, 'u2'], ['until-cleared', 'Cleared blocked until The API ships', undefined, 'u3']]);
  assert.deepEqual(thread('C1').filter((m) => m.line === 'unblocked').map((m) => m.text), ['Unblocked: The API ships']);
  await assert.rejects(block('C1', { until: '   ', on: true }), /a condition names what must happen first/);
  const at9 = '2099-11-06T17:00:00.000Z';
  cards(['C2', { blocked_until: at9 }], ['C3', { blocked_until: 'The API ships' }]);
  assert.ok(await block('C2', { until: timeWords(at9), on: false }), "a time is named by its chip's words");
  assert.ok(await block('C3', { until: '', on: false }), 'an Unblock names none and clears whichever stands');
  assert.deepEqual(['C2', 'C3'].map((id) => 'blocked_until' in item(id)), [false, false]);
});

test('a task is never blocked by itself, nor by one that already waits on it, by the owner or the orchestrator; a Done task waits on nothing', async () => {
  cards(['W1'], ['W2', { deps: ['W3'] }], ['W3', { deps: ['W1'] }], ['W4', { ...DONE, deps: ['W1'] }]);
  await assert.rejects(block('W1', { dep: 'audit/W1', on: true }), /W1 can't be blocked by itself/);
  await assert.rejects(block('W1', { dep: 'audit/W3', on: true }), /W3 already waits on W1, so it can't block it/);
  await assert.rejects(block('W1', { dep: 'audit/W2', on: true }), /W2 already waits on W1 \(W2 → W3 → W1\), so it can't block it/);
  const set = await boardWith(['--site', 'audit', 'item', 'set', 'audit/W1', '--blocked-by', 'W2']);
  assert.equal(set.code, 1);
  assert.match(set.err, /W2 already waits on W1 \(W2 → W3 → W1\), so it can't block it/);
  assert.equal('deps' in item('W1'), false, 'nothing was written');
  assert.ok(await block('W1', { dep: 'audit/W4', on: true }), 'a Done blocker waits on nothing, so it makes no circle');
});

test('on a Done task an add or a remove only changes the record', async () => {
  cards(['K1'], ['D1', DONE]);
  assert.ok(await block('D1', { dep: 'audit/K1', on: true }));
  assert.deepEqual(item('D1').deps, ['K1']);
  assert.ok(await block('D1', { until: 'Someone checks it', on: true }));
  assert.ok(await block('D1', { dep: 'audit/K1', on: false }));
  assert.equal('deps' in item('D1'), false);
  assert.equal(item('D1').lane, 'done');
  assert.deepEqual(thread('D1').filter((m) => m.line || m.command === 'staged').map((m) => m.line || m.command), []);
});

test('a card-block tap is written to the item file; only a condition put on records an event, which wakes the orchestrator once to check it', () => {
  const tapCard = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'progress' };
  const plan = (body) => tapPlan(tapCard, 'card-block', { key: 'w/A1', ...body });
  assert.deepEqual(plan({ dep: 'w/T-9', on: true }), [{ do: 'record', nothing: '#1 is already blocked by T-9, so nothing changed.', stops: false }]);
  assert.deepEqual(plan({ dep: 'o/r#12', on: false }), [{ do: 'record', nothing: '#1 isn’t blocked by o/r#12, so nothing changed.', stops: false }]);
  assert.deepEqual(plan({ until: 'The API ships', on: true }), [{ do: 'record', nothing: '#1 is already blocked until The API ships, so nothing changed.', stops: false }, { do: 'event' }]);
  assert.deepEqual(plan({ until: '', on: false }), [{ do: 'record', nothing: '#1 has no condition to clear, so nothing changed.', stops: false }]);
  assert.equal(tapPlan({ ...tapCard, condition: 'The API ships' }, 'card-block', { key: 'w/A1', until: 'Apple approves', on: false })[0].nothing, '#1 is blocked until The API ships now, so nothing changed.');
  const e = { id: 'e1', ts: '2026-12-04T10:00:00Z', kind: 'card-block', data: { key: 'w/A1', until: 'The API ships', on: true } };
  assert.equal(recordOnly(JSON.stringify(e)), false);
  assert.equal(EVENT_KINDS['card-block'].line(e, '#1', {}), '#1: the owner added the condition "The API ships" to its Blocked by: check it now; if it already holds, clear it with item set w/A1 --blocked-until ""; if you can\'t tell how to check it, or only the owner can judge it, say so in its thread; after that, check it on your usual passes');
});

test("the page's check of a typed outside blocker answers its stored name and whether it already ended, or why it can't be one", async (t) => {
  asHome(t);
  cards(['K1']);
  boardsManifest();
  assert.deepEqual(await checkBlocker(site('audit'), 'audit/K1', ' orch:w/A1 '), { name: 'orch:w/A1', ref: 'Orch A1', url: '/orch/#selectedCard=w%2FA1', kind: 'task', route: 'orch', ended: null });
  const fault = (typed) => checkBlocker(site('audit'), 'audit/K1', typed).then(() => null, (e) => e.message);
  assert.equal(await fault('nowhere:w/A1'), 'nowhere:w/A1: no board at route nowhere');
  assert.equal(await fault('audit:audit/K1'), 'audit:audit/K1 names this board; pass audit/K1');
  assert.match(await fault('orch:w/A9'), /^orch:w\/A9: /);
  assert.equal(await fault('#12'), '#12: this board has no GitHub repo, so name the PR as owner/repo#12');
  assert.equal(await fault('K1'), '"K1" names no pull request or other board’s task');
});
