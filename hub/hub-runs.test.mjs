import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { askStop, askedStop, auditStart, auditStop, auditUpdate, crashed, dropStopAsk } from './hub-runs.mjs';
import { hubAudit, readAudit } from '../shared/audit.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const fresh = () => fs.realpathSync(tempDir('hub-runs-'));
const now = new Date('2026-12-07T12:00:00Z');
const lines = (home) => readAudit(hubAudit(home), { now }).map((e) => [e.call, e.result, e.reason]);

test('each start says how the run before ended: its stop, or no stop at all', () => {
  const home = fresh();
  auditStart({ home, now, pid: 10, version: '0.27.5', commit: 'abc1234' });
  auditStop('Restart hub tap', { home, now, pid: 10, version: '0.27.5' });
  auditStart({ home, now, pid: 11, version: '0.27.5', commit: 'abc1234' });
  auditStart({ home, now, pid: 12, version: '0.27.6', commit: null });
  assert.deepEqual(lines(home), [
    ['hub-start', 'started', 'No run before it in the audit.'],
    ['hub-stop', 'stopping', 'Restart hub tap'],
    ['hub-start', 'started', 'The run before stopped: Restart hub tap'],
    ['hub-start', 'started', 'The run before ended without a stop: crashed or killed.'],
  ]);
  const entries = readAudit(hubAudit(home), { now });
  assert.deepEqual(entries[1].inputs, { pid: 10, version: '0.27.5' });
  assert.deepEqual(entries[2].inputs, { pid: 11, version: '0.27.5', commit: 'abc1234', before: 10 });
  assert.deepEqual(entries[3].inputs, { pid: 12, version: '0.27.6', commit: null, before: 11 });
});

test("kickflip's why reaches the hub's stop once; a start or a failed signal drops one left behind", () => {
  const home = fresh();
  assert.equal(askedStop({ home }), null, 'a SIGTERM nobody explained');
  askStop('kickflip restart', { home });
  assert.equal(askedStop({ home }), 'kickflip restart');
  assert.equal(askedStop({ home }), null, 'read once');

  askStop('kickflip update finished', { home });
  dropStopAsk({ home });
  assert.equal(askedStop({ home }), null, 'the signal failed, so its why goes');

  askStop('kickflip restart', { home });
  auditStart({ home, now, pid: 1, version: '0.27.5', commit: null });
  assert.equal(askedStop({ home }), null, 'a why left for a hub that was not running is not the next stop’s');
});

test('a crash writes a stop with its error’s first line', () => {
  const home = fresh();
  const error = new TypeError("Cannot read properties of undefined (reading 'x')\n    at tick (hub.mjs:1:1)");
  crashed(error, { home, now, pid: 7, version: '0.27.5' });
  crashed('a bare string thrown', { home, now, pid: 7, version: '0.27.5' });
  assert.deepEqual(lines(home), [
    ['hub-stop', 'stopping', "crashed: TypeError: Cannot read properties of undefined (reading 'x')"],
    ['hub-stop', 'stopping', 'crashed: a bare string thrown'],
  ]);
});

test('each update writes its versions, outcome, error and log', () => {
  const home = fresh();
  auditUpdate({ from: '0.27.5', to: '0.27.6', outcome: 'installed', log: '/l/kickflip-update-x.log' }, { home, now });
  auditUpdate({ from: '0.27.5', to: null, outcome: 'failed', error: 'npm update failed' }, { home, now });
  auditUpdate({ from: '0.27.5', to: '0.27.6', outcome: 'killed after 10 minutes', log: '/l/y.log' }, { home, now });
  assert.deepEqual(lines(home), [
    ['hub-update', 'installed', 'From 0.27.5 to 0.27.6.'],
    ['hub-update', 'failed', 'From 0.27.5 to npm latest. npm update failed'],
    ['hub-update', 'killed after 10 minutes', 'From 0.27.5 to 0.27.6.'],
  ]);
  assert.deepEqual(readAudit(hubAudit(home), { now })[0].inputs, { from: '0.27.5', to: '0.27.6', log: '/l/kickflip-update-x.log' });
  assert.deepEqual(readAudit(hubAudit(home), { now })[1].inputs, { from: '0.27.5', to: null, log: null });
});
