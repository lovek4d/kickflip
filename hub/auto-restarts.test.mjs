import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

process.env.HOME = fs.realpathSync(tempDir('auto-restarts-'));
const { logRestart, readRestarts, restartHeld, codeRestartHeld, autoRestartsFile } = await import('./auto-restarts.mjs');
const { dayFile } = await import('../shared/retention.mjs');

test("each automatic restart is one line of the hub's log", () => {
  const t0 = Date.parse('2026-11-15T12:00:00Z');
  const at = (min) => new Date(t0 + min * 60_000);
  logRestart({ board: 'shop', what: 'server', why: 'not answering', outcome: 'restarted' }, { now: at(0) });
  logRestart({ board: 'shop', what: 'server', why: 'not answering', outcome: 'back' }, { now: at(0.5) });
  logRestart({ board: 'orch', what: 'session', why: 'not listening', outcome: 'restarted' }, { now: at(3) });
  logRestart({ board: 'orch', what: 'session', why: 'not listening', outcome: 'failed', error: 'claude stop failed' }, { now: at(4) });
  fs.appendFileSync(dayFile(autoRestartsFile(), at(4)), '{"cut short');
  assert.deepEqual(fs.readdirSync(path.dirname(autoRestartsFile())), [path.basename(dayFile(autoRestartsFile(), at(0)))], "one file for the day's restarts");
  assert.deepEqual(readRestarts({ now: at(5) }).map((e) => [e.at, e.board, e.what, e.why, e.outcome, e.error]), [
    [at(0).toISOString(), 'shop', 'server', 'not answering', 'restarted', undefined],
    [at(0.5).toISOString(), 'shop', 'server', 'not answering', 'back', undefined],
    [at(3).toISOString(), 'orch', 'session', 'not listening', 'restarted', undefined],
    [at(4).toISOString(), 'orch', 'session', 'not listening', 'failed', 'claude stop failed'],
  ]);
});

test('an automatic restart waits while its session is busy, a builder of the board is open, or a land is queued or landing', async () => {
  const none = { builders: async () => [], lands: async () => [] };
  assert.equal(await restartHeld({ dir: '/b', record: { status: 'idle' }, ...none }), null);
  assert.equal(await restartHeld({ dir: '/b', record: null, ...none }), null);
  assert.equal(await restartHeld({ dir: '/b', record: { status: 'busy' }, ...none }), 'its session is busy');
  assert.equal(await restartHeld({ dir: '/b', builders: async (dir) => (dir === '/b' ? [{ key: 'a/1' }] : []), lands: async () => [] }), 'a builder is open');
  assert.equal(await restartHeld({ dir: '/b', builders: async () => [], lands: async () => [{ card: 'x', running: true, first: false }] }), 'a merge is queued or running');
});

// A restart for new code stops a board server or the hub, whose builders, sessions and lands run in processes of their
// own; only a land mid-flight holds it, since the land is moving the code the restart would load.
test('a restart for new code waits only while a land is landing, not on a queued land, a builder or a busy session', async () => {
  assert.equal(await codeRestartHeld({ lands: () => [] }), null);
  assert.equal(await codeRestartHeld({ lands: () => [{ card: 'x', running: false }] }), null);
  assert.equal(await codeRestartHeld({ lands: () => [{ card: 'x', running: true }, { card: 'y', running: false }] }), 'a task is merging');
});
