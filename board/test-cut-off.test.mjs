import assert from 'node:assert/strict';
import test from 'node:test';
import { CUT_OFF_EXIT, decide } from './test-cut-off.mjs';

// docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
// decide is exit-with-run.mjs's choice for a test file's process, from numbers alone: when it started (began), the
// run's end for its files (ends), the per-file limit and the run's limit, all in ms.
const MIN = 60000;

test("a test file started at or after the run's end is not started, cut off", () => {
  for (const began of [12000, 13000]) {
    assert.deepEqual(decide({ began, ends: 12000, limit: 10 * MIN, runLimit: 15 * MIN }), {
      notStarted: "Error: test file not started: the run's 15-minute cutoff is near\n",
    });
  }
});

test('a test file the per-file limit ends first fails after that limit, by what holds it and the commands it waits on', () => {
  const { delay, exit, message } = decide({ began: 1000, ends: 14 * MIN, limit: 4000, runLimit: 15 * MIN });
  assert.equal(delay, 4000);
  assert.equal(exit, 1);
  assert.equal(message({ elapsed: 4321, holding: 'Timeout', waiting: [] }), 'Error: test file still running after 4 seconds, held open by Timeout\n');
  assert.equal(decide({ began: 0, ends: 14 * MIN, limit: 10 * MIN, runLimit: 15 * MIN }).message({ elapsed: 0, holding: 'Timeout', waiting: [] }),
    'Error: test file still running after 10 minutes, held open by Timeout\n');
});

test("a test file the run's end reaches first is cut off at that end, saying how long it ran", () => {
  const { delay, exit, message } = decide({ began: 1000, ends: 13000, limit: MIN, runLimit: 16000 });
  assert.equal(delay, 12000);
  assert.equal(exit, CUT_OFF_EXIT);
  assert.equal(message({ elapsed: 12400, holding: 'ProcessWrap, Timeout', waiting: ['node -e x slow-command', 'sleep 9'] }),
    "Error: test file still running near the run's 16-second cutoff after 12 seconds, held open by ProcessWrap, Timeout, waiting on node -e x slow-command; sleep 9\n");
  assert.match(decide({ began: 0, ends: 14 * MIN, limit: 20 * MIN, runLimit: 15 * MIN }).message({ elapsed: 14 * MIN, holding: 'Timeout', waiting: [] }),
    /near the run's 15-minute cutoff after 14 minutes,/);
});

// A test file that mocked Date once read "after -1880313 seconds". The elapsed time is the caller's, read from
// performance.now, which a mocked Date can't move.
test("a test file that mocks Date is still cut off saying the time it ran, read from the caller's clock", (t) => {
  t.mock.method(Date, 'now', () => 1e15);
  const { message } = decide({ began: 0, ends: 10000, limit: MIN, runLimit: 15 * MIN });
  assert.equal(message({ elapsed: 10200, holding: 'Timeout', waiting: [] }),
    "Error: test file still running near the run's 15-minute cutoff after 10 seconds, held open by Timeout\n");
});
