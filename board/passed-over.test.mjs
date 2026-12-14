// A ready card the pull passes over waits on the orchestrator
// (docs/adr/2026-12-10-2345-a-ready-card-the-pull-passes-over-waits-on-the-orchestrator.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { passedOverStep, passedOverWaits, PASSED_OVER_AFTER } from './passed-over.mjs';

const todo = (key, more = {}) => ({ key, ref: key, lane: 'todo', kind: 'work', title: 'fix(board): a task', buildable: true, phase: 'ready', blocked: false, blockedBy: [], agents: [], ...more });
const running = (key) => ({ key, ref: key, lane: 'progress', kind: 'work', title: 'fix(board): a build', blockedBy: [], agents: [] });
const gate = { manual: null, machine: { state: 'normal' }, state: 'open', codex: { past: false } };
const t0 = new Date('2026-12-10T12:00:00.000Z');
const later = (ms) => new Date(t0.getTime() + ms);

test('a ready card with free slots that the pull skips for over 10 minutes raises the wait, and a pull that takes it ends the wait', () => {
  const items = [todo('w/T1'), running('w/R')];
  const first = passedOverStep({}, items, { cap: 3, gate, now: t0 });
  assert.deepEqual([first.seen, first.waits], [{ 'w/T1': t0.toISOString() }, []], 'seen at once, no wait yet');
  const early = passedOverStep(first.seen, items, { cap: 3, gate, now: later(PASSED_OVER_AFTER - 1) });
  assert.deepEqual(early.waits, [], 'under 10 minutes is a pull still on its way');
  const late = passedOverStep(early.seen, items, { cap: 3, gate, now: later(PASSED_OVER_AFTER) });
  assert.equal(late.waits.length, 1);
  const [wait] = late.waits;
  assert.deepEqual([wait.key, wait.kind, wait.since, wait.picked], ['w/T1', 'passed-over', t0.toISOString(), null]);
  assert.match(wait.next, /not blocked/);
  assert.match(wait.next, /2 of 3 slots free/);
  assert.match(wait.next, /1 held/);
  const taken = passedOverStep(late.seen, [{ ...items[0], lane: 'progress', buildable: false }, items[1]], { cap: 3, gate, now: later(PASSED_OVER_AFTER + 1) });
  assert.deepEqual([taken.seen, taken.waits], [{}, []], 'taken, it drops out and its wait ends');
});

test('no wait for a card the pull rightly leaves: no slot free, a triage holds it, a pause holds the pull, or it is not ready', () => {
  const at = { 'w/T1': t0.toISOString() };
  const step = (items, more = {}) => passedOverStep(at, items, { cap: 1, gate, now: later(PASSED_OVER_AFTER * 3), ...more });
  assert.deepEqual(step([todo('w/T1'), running('w/R')]), { seen: {}, waits: [] }, 'every slot held');
  assert.deepEqual(step([todo('w/T1')], { hold: ['w/T1'] }), { seen: {}, waits: [] }, 'an overnight triage holds it');
  assert.deepEqual(step([todo('w/T1')], { gate: { ...gate, manual: 'hub' } }), { seen: {}, waits: [] }, 'Pause hub holds the pull');
  assert.deepEqual(step([todo('w/T1')], { gate: { ...gate, machine: { state: 'busy' } } }), { seen: {}, waits: [] }, 'a busy host holds an unbumped card');
  assert.equal(step([todo('w/T1', { bumpedAt: t0.toISOString() })], { gate: { ...gate, machine: { state: 'busy' } } }).waits.length, 1, 'a bumped card goes past a busy host');
  assert.deepEqual(step([todo('w/T1', { blocked: true })]), { seen: {}, waits: [] }, 'blocked');
  assert.deepEqual(step([todo('w/T1', { refusal: 'refused' })]), { seen: {}, waits: [] }, 'a standing refusal is the refused wait');
});

test('a task readied while its prototype round had no take picked waits naming the round, rather than being skipped silently', () => {
  const items = [todo('w/T1', { storedPhase: 'ready', phase: 'prototyping', unpicked: true })];
  const first = passedOverStep({}, items, { cap: 3, gate, now: t0 });
  assert.deepEqual(first.waits, []);
  const [wait] = passedOverStep(first.seen, items, { cap: 3, gate, now: later(PASSED_OVER_AFTER) }).waits;
  assert.deepEqual([wait.key, wait.kind], ['w/T1', 'passed-over']);
  assert.match(wait.next, /no take picked/);
  const held = passedOverStep(first.seen, [{ ...items[0], blocked: true }], { cap: 3, gate, now: later(PASSED_OVER_AFTER) });
  assert.deepEqual(held.waits, [], 'a blocked task waits on its block');
});

test('the seen times last between checks in data/passed-over.json', async () => {
  const data = tempDir('passed-over-');
  const items = [todo('w/T1')];
  assert.deepEqual(await passedOverWaits(data, items, { cap: 1, gate, now: t0 }), []);
  assert.deepEqual(JSON.parse(await readFile(path.join(data, 'passed-over.json'), 'utf8')), { 'w/T1': t0.toISOString() });
  const [wait] = await passedOverWaits(data, items, { cap: 1, gate, now: later(PASSED_OVER_AFTER) });
  assert.deepEqual([wait.key, wait.since], ['w/T1', t0.toISOString()]);
  assert.deepEqual(await passedOverWaits(data, [], { cap: 1, gate, now: later(PASSED_OVER_AFTER) }), []);
  assert.deepEqual(JSON.parse(await readFile(path.join(data, 'passed-over.json'), 'utf8')), {});
});

test('only the cards the free slots would take are passed over; the rest wait their turn', () => {
  const { seen } = passedOverStep({}, [todo('w/T1'), todo('w/T2')], { cap: 1, gate, now: t0 });
  assert.deepEqual(Object.keys(seen), ['w/T1']);
});
