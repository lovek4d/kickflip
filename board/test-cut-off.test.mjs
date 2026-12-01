import assert from 'node:assert/strict';
import test from 'node:test';
import { stalledMessage } from './test-cut-off.mjs';

// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
// stalledMessage is the error exit-with-run.mjs writes as it ends a test file's process that went its per-file limit
// with no test finishing, from numbers and names alone.
const MIN = 60000;

test('a test file stuck before any test finished fails after the limit, by what holds it and the commands it waits on', () => {
  assert.equal(stalledMessage({ limit: 4000, finished: false, running: [], holding: 'Timeout', waiting: [] }),
    'Error: test file still running after 4 seconds, held open by Timeout\n');
  assert.equal(stalledMessage({ limit: 10 * MIN, finished: false, running: ['first'], holding: 'ProcessWrap, Timeout', waiting: ['node -e x slow-command', 'sleep 9'] }),
    'Error: test file still running after 10 minutes, in "first", held open by ProcessWrap, Timeout, waiting on node -e x slow-command; sleep 9\n');
});

test('a test file whose tests stopped finishing fails the limit after its last finished one, naming the tests it is in', () => {
  assert.equal(stalledMessage({ limit: 10 * MIN, finished: true, running: ['lands > pushes', 'lands'], holding: 'PipeWrap', waiting: ['git push'] }),
    'Error: test file still running 10 minutes after its last finished test, in "lands > pushes", "lands", held open by PipeWrap, waiting on git push\n');
  assert.equal(stalledMessage({ limit: 4000, finished: true, running: [], holding: 'Timeout', waiting: [] }),
    'Error: test file still running 4 seconds after its last finished test, held open by Timeout\n');
});
