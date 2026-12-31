// [One place says what a stop or a restart does to a landing](../docs/adr/2026-12-31-1547-one-place-says-what-a-stop-or-a-restart-does-to-a-landing.md)
// What happened to a build's run, against what its land becomes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landAfter } from './land-after.mjs';

const T = '2026-12-31T10:00:00.000Z';
const check = { at: T, commit: 'abc' };
const run = (more) => ({ label: 'Builder', kind: 'claude', started: T, ...more });

// The build's records.
const RUNS = {
  open: run({}),
  stopped: run({ stopped: { run: 'build', at: T } }),
  'stopped by you': run({ stopped: { run: 'build', at: T, by: 'owner' } }),
  'handed back': run({ done: T, handed_back: T, calls: [{ at: T, text: 'Kept it' }] }),
  verified: run({ done: T, handed_back: T, verified: { at: T } }),
  'due to resume': run({ done: T, handed_back: T, verified: { at: T }, rerun: { from: 'orchestrator' } }),
  'due after its check': run({ done: T, handed_back: T, rerun: { from: 'check' } }),
  'due, but stopped': run({ done: T, handed_back: T, stopped: { run: 'build', at: T }, rerun: { from: 'orchestrator' } }),
};
// The lands a card has, by the name the table gives them.
const LANDS = {
  none: null,
  checking: { state: 'checking', check },
  'fixing its check': { state: 'fixing', from: 'check', reason: 'x', check },
  'fixing its land': { state: 'fixing', from: 'land', reason: 'x' },
  'fixing new words': { state: 'fixing', from: 'orchestrator', reason: 'x' },
  verified: { state: 'verified' },
  landing: { state: 'landing', run: { pid: 1 } },
  failed: { state: 'failed', reason: 'tests failed' },
  unpushed: { state: 'unpushed', base: 'main', error: 'offline' },
  landed: { state: 'landed', sha: 'f00' },
};
const SAME = 'same';
const failed = (reason, more = {}) => ({ state: 'failed', reason, ...more });
const WAS_STOPPED = failed('its run was stopped');
const LAND_STOPPED = failed('its merge was stopped');
const fixing = (from, more = {}) => ({ state: 'fixing', from, reason: 'why', ...more });

/** @type {[import('./land-after.mjs').Happened, any, string, string, any][]} what happened, its facts, the land, the build, the land after */
const TABLE = [
  // A build started anew, or handed back with calls, has no land.
  ...Object.keys(LANDS).map((land) => /** @type {any} */ (['started', {}, land, 'open', land === 'none' ? SAME : null])),
  ['handed-off', { check }, 'none', 'handed back', { state: 'checking', check }],
  ['checked', {}, 'checking', 'handed back', null],

  // A builder up again ends a failed land, and no other.
  ...Object.keys(LANDS).map((land) => /** @type {any} */ (['up', {}, land, 'open', land === 'failed' ? null : SAME])),

  // A stop of a running builder.
  ['stopped', { run: 'build' }, 'none', 'open', SAME],
  ['stopped', { run: 'build' }, 'checking', 'open', null],
  ['stopped', { run: 'build' }, 'fixing its check', 'open', null],
  ['stopped', { run: 'build' }, 'fixing new words', 'open', null],
  ['stopped', { run: 'build' }, 'fixing new words', 'verified', WAS_STOPPED],
  ['stopped', { run: 'build' }, 'fixing its land', 'open', WAS_STOPPED],
  ['stopped', { run: 'build' }, 'verified', 'open', WAS_STOPPED],
  ['stopped', { run: 'build' }, 'landing', 'open', WAS_STOPPED],
  ['stopped', { run: 'build' }, 'failed', 'open', SAME],
  ['stopped', { run: 'build' }, 'landed', 'open', SAME],
  // Of a land's own process, or its wait for its turn.
  ['stopped', { run: 'land' }, 'checking', 'handed back', null],
  ['stopped', { run: 'land' }, 'landing', 'verified', LAND_STOPPED],
  ['stopped', { run: 'land', by: 'owner' }, 'verified', 'verified', failed('you stopped it', { stopped_by: 'owner' })],
  ['stopped', { run: 'land' }, 'landed', 'verified', SAME],
  // Of a check or a resume to come, with no agent.
  ['stopped', { run: 'wait' }, 'none', 'stopped', SAME],
  ['stopped', { run: 'wait' }, 'checking', 'handed back', null],
  ['stopped', { run: 'wait' }, 'fixing its check', 'handed back', null],
  ['stopped', { run: 'wait' }, 'fixing its land', 'verified', WAS_STOPPED],
  ['stopped', { run: 'wait' }, 'verified', 'verified', SAME],
  ['stopped', { run: 'wait' }, 'landing', 'verified', SAME],
  ['stopped', { run: 'wait' }, 'unpushed', 'verified', SAME],

  // The builder fixing it closed without finishing.
  ['left', {}, 'fixing its land', 'verified', { state: 'verified' }],
  ['left', {}, 'fixing new words', 'verified', null],
  ['left', {}, 'fixing its check', 'handed back', null],

  // The orchestrator flagged the card.
  ['stalled', {}, 'failed', 'verified', SAME],
  ['stalled', {}, 'fixing its land', 'stopped', WAS_STOPPED],
  ['stalled', {}, 'landing', 'verified', { state: 'verified' }],

  // No land runs, so the records say.
  ['settled', {}, 'none', 'open', SAME],
  ['settled', {}, 'landing', 'open', fixing('land')],
  ['settled', {}, 'fixing its land', 'open', SAME],
  ['settled', {}, 'landing', 'stopped', WAS_STOPPED],
  ['settled', {}, 'verified', 'stopped by you', failed('you stopped it', { stopped_by: 'owner' })],
  ['settled', {}, 'fixing its check', 'stopped', null],
  ['settled', {}, 'none', 'stopped', SAME],
  ['settled', {}, 'failed', 'due to resume', fixing('orchestrator')],
  ['settled', {}, 'checking', 'due after its check', fixing('check', { check })],
  ['settled', {}, 'failed', 'due, but stopped', SAME],
  ['settled', {}, 'none', 'verified', { state: 'verified' }],
  ['settled', {}, 'landing', 'verified', { state: 'verified' }],
  ['settled', {}, 'failed', 'verified', { state: 'verified' }],
  ['settled', { refused: 'a conflict' }, 'verified', 'verified', { state: 'verified', refused: 'a conflict' }],
  ['settled', { unpushed: { base: 'main' } }, 'landing', 'verified', { state: 'unpushed', base: 'main', error: 'its merge stopped before the push' }],
  ['settled', {}, 'checking', 'handed back', SAME],
  ['settled', {}, 'fixing its check', 'handed back', { state: 'checking', check }],
  ['settled', {}, 'fixing new words', 'handed back', null],
  ['settled', {}, 'landed', 'open', SAME],
];

for (const [what, facts, had, build, becomes] of TABLE) {
  const by = Object.entries(facts).map(([name, value]) => `${name} ${typeof value === 'string' ? value : 'given'}`).join(', ');
  test(`${what}${by ? ` (${by})` : ''}: a land ${had}, its build ${build}`, () => {
    const land = LANDS[had];
    const after = landAfter(what, { item: { lane: 'progress', land }, land, records: [RUNS[build]], reason: 'why', ...facts });
    if (becomes === SAME) assert.equal(after, land); else assert.deepEqual(after, becomes);
  });
}

test('a stop that fails a land not yet checked keeps its check', () => {
  const land = { state: 'verified', check };
  assert.deepEqual(landAfter('stopped', { item: {}, land, records: [RUNS.verified], run: 'land' }), { ...LAND_STOPPED, check });
});

test("a closed card's land stays as it is, whatever is stopped, left or settled", () => {
  for (const what of /** @type {const} */ (['stopped', 'left', 'stalled', 'settled'])) {
    for (const land of Object.values(LANDS)) assert.equal(landAfter(what, { item: { lane: 'done' }, land, records: [RUNS.stopped], run: 'land' }), land);
  }
});
