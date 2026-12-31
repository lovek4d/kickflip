// The hub's stall line (stall.mjs), with a clock, processor and load the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stallWatch } from './stall.mjs';
import { startClocks } from './clock.mjs';
import { CLOCKS, dueOn } from '../shared/polls.mjs';

function watched() {
  const lines = [];
  const at = { ms: 0, userCPUTime: 0, systemCPUTime: 0, majorPageFault: 0 };
  const stall = stallWatch({ log: (line) => lines.push(line), now: () => at.ms, usage: () => /** @type {any} */ ({ ...at }), load: () => 155 });
  stall.beat();
  // Time passes: the thread held for ms, cpu of them on the processor, with faults.
  const pass = (ms, { cpu = 0, faults = 0 } = {}) => { at.ms += ms; at.userCPUTime += cpu * 1000; at.majorPageFault += faults; };
  return { stall, lines, pass };
}
const request = (method, url) => /** @type {[any, any]} */ ([{ method, url }, { headersSent: false, destroyed: false }]);

test('a beat a job held up writes one line, naming the job though it has ended, and a beat on time writes none', () => {
  const { stall, lines, pass } = watched();
  stall.job('hung-check', () => {});
  pass(200);
  stall.beat();
  pass(1200);
  stall.beat();
  assert.deepEqual(lines, [], 'a second late is not yet a stall');
  assert.equal(stall.job('tick', () => { pass(3400, { cpu: 2900, faults: 12 }); return 'its answer'; }), 'its answer');
  stall.beat();
  assert.deepEqual(lines, ['stalled 3.2 s: processor 2.9 s, major page faults 12, load 155.0; under way: tick']);
  pass(200);
  stall.beat();
  assert.equal(lines.length, 1);
});

test('a job is under way until its answer settles, and a request until its head is sent, each named with how many', async () => {
  const { stall, lines, pass } = watched();
  let done;
  stall.job('slack-poll', () => new Promise((resolve) => { done = resolve; }));
  const [stream, page, again] = [request('GET', '/_hub/stream'), request('GET', '/orch/api/board?full=1'), request('GET', '/orch/api/board')];
  for (const of of [stream, page, again]) stall.request(...of);
  stream[1].headersSent = true;
  pass(200);
  stall.beat();
  pass(5000);
  stall.beat();
  assert.match(lines[0], /under way: slack-poll, GET \/orch\/api\/board ×2$/, 'an open stream is not named, nor a query');
  done();
  await new Promise(setImmediate);
  page[1].headersSent = true;
  again[1].destroyed = true;
  pass(200);
  stall.beat();
  pass(5000);
  stall.beat();
  assert.match(lines[1], /under way: nothing named$/);
});

test('each job of the hub’s clock runs under its name in the registry', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const due = dueOn('quarter', 1).map((p) => p.id);
  const ran = [];
  const jobs = Object.fromEntries(due.map((id) => [id, () => ran.push(id)]));
  const named = [];
  const stall = { job: (name, work) => { named.push(name); return work(); } };
  const timers = startClocks({ jobs, begin: () => ran.push('begin'), stall });
  t.mock.timers.tick(CLOCKS.quarter);
  for (const timer of timers) clearInterval(timer);
  assert.deepEqual(named, due);
  assert.deepEqual(ran, ['begin', ...due]);
});
