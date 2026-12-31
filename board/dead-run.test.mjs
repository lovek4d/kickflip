// [One rule says what happens to a run that died](../docs/adr/2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSets, buildStep, runStep } from './dead-run.mjs';

const BUSY = 'the host is busy';
// Each run's facts, then its step and the relaunches kept with it for a build, a rebase run and a land.
/** @type {[string, object, string, string, string][]} */
const TABLE = [
  ['never launched', { launched: false }, 'launch 0', 'launch 0', 'launch 0'],
  ['never launched, held', { launched: false, held: BUSY }, 'held 0', 'held 0', 'held 0'],
  ['works, held', { alive: true, held: BUSY }, 'running 0', 'running 0', 'running 0'],
  ['works after its relaunch', { alive: true, relaunched: 1 }, 'running 1', 'running 1', 'running 1'],
  ['gone the first time', {}, 'launch 1', 'launch 1', 'launch 1'],
  ['gone the first time, held', { held: BUSY }, 'held 0', 'held 0', 'held 0'],
  ['gone again', { relaunched: 1 }, 'fault 1', 'fault 1', 'fault 1'],
  ['gone again, held', { relaunched: 1, held: BUSY }, 'held 1', 'fault 1', 'fault 1'],
  ['ended on the limit', { limited: true }, 'limited 0', 'launch 0', 'launch 0'],
  ['ended on the limit, held', { limited: true, held: BUSY }, 'limited 0', 'held 0', 'held 0'],
  ['ended on the limit after its relaunch', { limited: true, relaunched: 1 }, 'limited 1', 'launch 1', 'launch 1'],
  ['a relaunched build whose next launch was never made', { launched: false, relaunched: true }, 'launch 1', 'launch 1', 'launch 1'],
];

test('one table says what happens to a run that died, for builds, rebase runs and lands', () => {
  for (const [name, facts, ...steps] of TABLE) {
    for (const [i, kind] of /** @type {const} */ (['build', 'rebase', 'land']).entries()) {
      const { step, relaunched } = runStep({ kind, ...facts });
      assert.equal(`${step} ${relaunched}`, steps[i], `${kind}: ${name}`);
    }
  }
});

test("a tracked build's record comes first: closed drops it, stopped hands it back, and paused, blocked or handed back leaves it", () => {
  const card = (key, more) => ({ key, lane: 'progress', builder: { ...more } });
  const sets = buildSets([
    card('w/open'), card('w/stopped', { stopped: true }), card('w/paused', { pause: { paused: 'x' } }), { ...card('w/blocked'), blocked: true },
    { ...card('w/done'), lane: 'done' }, card('w/planner', { planner: true }),
  ]);
  const gone = { pid: 7, relaunched: false, alive: false, limited: null };
  const step = (key, more = {}) => buildStep(key, { ...gone, ...more }, sets).step;
  assert.deepEqual(['w/open', 'w/stopped', 'w/paused', 'w/blocked', 'w/done', 'w/planner', 'w/none'].map((key) => step(key)),
    ['launch', 'stopped', 'keep', 'keep', 'drop', 'drop', 'drop']);
  assert.equal(step('w/open', { relaunched: true }), 'fault');
  assert.equal(step('w/open', { relaunched: true, handedBack: true }), 'keep');
  assert.equal(step('w/open', { pid: null }), 'launch');
});
