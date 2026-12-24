// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
import { web, write, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLOCKS } from '../shared/polls.mjs';
import { logName } from '../shared/run-log.mjs';

const read = (name) => JSON.parse(fs.readFileSync(path.join(web, name), 'utf8'));
const log = path.join(web, 'logs', logName('builder', 'T-1'));
const agentReports = (five) => write(log, JSON.stringify({ type: 'rate_limit_event', written_at: new Date().toISOString(), rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: five, resetsAt: Math.round(Date.now() / 1000) + 3600, status: 'allowed' } } } }) + '\n');

test('the hub reads usage as it starts, and a beat whose reading crosses the pause line starts the pause in that beat', async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  agentReports(0.5);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const hub = await inProcessHub(t, { codeRestarts: false, ticks: true });
  assert.equal(read('usage.json').claude.five_hour.used_percentage, 50, 'read before any beat');

  agentReports(0.93);
  t.mock.timers.tick(CLOCKS.quarter);
  await hub.settled();
  assert.equal(read('usage.json').claude.five_hour.used_percentage, 93);
  assert.equal(read('usage-gate-state.json').state, 'paused');
});

test('a reading that fails is logged, keeps the last figure, and the rest of the beat runs', async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  agentReports(0.6);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const hub = await inProcessHub(t, { codeRestarts: false, ticks: true });
  fs.rmSync(path.join(web, 'usage-gate-state.json'), { force: true });
  const real = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (...args) => {
    if (args[0] === path.join(web, 'logs')) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    return Reflect.apply(real, fs, args);
  });
  const figure = read('usage.json').claude;
  t.mock.timers.tick(CLOCKS.quarter);
  await hub.settled();
  assert.ok(hub.lines.some((line) => line.startsWith('usage reading failed, so the last one stands: EMFILE')));
  assert.deepEqual(read('usage.json').claude, figure);
  assert.ok(fs.existsSync(path.join(web, 'usage-gate-state.json')), 'the pause check ran');
});
