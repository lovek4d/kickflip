// [A change on a pull request wakes the orchestrator only through its own wait](../docs/adr/2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md)
import { inProcessHub, placeBoard, web } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { eventLog } from '../shared/test-helpers.mjs';

const HOUR = 3_600_000;

test('a board with nothing to do gets no event for days, through each nightly time', async (t) => {
  const dir = path.join(web, 'sites', await placeBoard('Quiet'));
  const before = eventLog(dir);
  let now = Date.now();
  const hub = await inProcessHub(t, { now: () => now, ps: async () => '' });
  for (let hours = 0; hours < 4 * 24; hours += 3) {
    await Promise.all([hub.tick(), hub.poll()]);
    now += 3 * HOUR;
  }
  await hub.settled();
  assert.deepEqual(eventLog(dir), before);
});
