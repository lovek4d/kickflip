// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
import { home, inProcessHub, placeBoard, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

const { ps: realPs } = await import('./live.mjs');
const { oneAtATime, sharedPs } = await import('./one-check.mjs');
const { readJSON, resumeStateFile } = await import('./boards.mjs');

const START = 'Thu Nov  5 00:00:00 2026';
// The table one ps prints for this process alone, as live.mjs psOnce asks for it.
const TABLE = `${process.pid} ${process.ppid} 501 ttys001 01:02 0.5 ${START} node wait-events.mjs`;

test('the questions of one check share one ps, and the next check, or a question long after, asks again', async () => {
  let now = 0;
  let asked = 0;
  const checked = sharedPs({ clock: () => now, ps: async () => { asked++; return TABLE; } });
  const parent = () => checked.ps(['-o', 'ppid=', '-p', String(process.pid)]);
  checked.begin();
  assert.deepEqual(await Promise.all([parent(), parent(), checked.ps(['-axo', 'pid='])]), [String(process.ppid), String(process.ppid), String(process.pid)]);
  assert.equal(asked, 1);
  now = 4000;
  await parent();
  assert.equal(asked, 1, 'a page redrawn just after the check');
  now = 5000;
  await parent();
  assert.equal(asked, 2, 'a page drawn between checks');
  checked.begin();
  await parent();
  assert.equal(asked, 3);
});

test('a job called while its last run still goes is skipped, not queued, and runs again after it, failed or not', async () => {
  const runs = [];
  const job = oneAtATime(() => { const run = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers()); runs.push(run); return run.promise; });
  const first = job();
  assert.equal(job(), first);
  runs[0].resolve();
  await first;
  assert.equal(runs.length, 1, 'the skipped call left nothing behind');
  const second = job();
  runs[1].reject(new Error('no answer'));
  await assert.rejects(second);
  job();
  assert.equal(runs.length, 3);
});

// A board whose recorded session names this process, with procStart the start it gives, and a wait only it can answer.
async function boardWithSession(title, procStart) {
  const route = await placeBoard(title, { session: `s-${title}` });
  const data = path.join(web, 'sites', route, 'data');
  write(path.join(home, '.claude', 'sessions', `${process.pid}.json`), { pid: process.pid, sessionId: `s-${title}`, cwd: home, kind: 'bg', procStart });
  write(path.join(data, 'orchestrator-waits.json'), { waits: [{ key: 'w/T-1', ref: 'T-1', title: 'Fix it', kind: 'intake', since: '2026-11-04T10:00:00.000Z', picked: null, next: 'Act.' }] });
  return route;
}

test('while ps is slow the hub answers its health address, and a check that comes meanwhile starts no second ps', async (t) => {
  await boardWithSession('slow', START);
  const asked = [];
  const heard = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const slow = /** @type {PromiseWithResolvers<string>} */ (Promise.withResolvers());
  const hub = await inProcessHub(t, { ps: (argv) => { asked.push(argv); heard.resolve(); return slow.promise; } });
  const checks = [hub.tick()];
  await heard.promise;
  // The hub's own answer, whatever it says.
  const answers = () => fetch(`${hub.base}/_claude/health`);
  try {
    await answers();
    checks.push(hub.tick());
    await answers();
    assert.equal(asked.length, 1);
  } finally { slow.resolve(TABLE); }
  await Promise.all(checks);
  assert.deepEqual(asked.map((argv) => argv[0]), ['-axo'], 'one ps for the whole check');
});

test('a ps that never answers calls no session ended, and the first check it answers does', async (t) => {
  // The session's record is of an earlier process with this pid, so a ps that answers shows it ended.
  const route = await boardWithSession('silent', 'Thu Oct  1 00:00:00 2026');
  const never = () => ({ kill() {} });
  let ask = (argv) => realPs(argv, { run: never, limit: 5 });
  const hub = await inProcessHub(t, { ps: (argv) => ask(argv) });
  const outage = () => readJSON(resumeStateFile(), {})[route];
  await hub.tick();
  assert.equal(outage(), undefined, 'no start, stop or outage from no answer');
  ask = async () => TABLE;
  await hub.tick();
  assert.ok(outage(), 'the session it shows ended is started again');
});
