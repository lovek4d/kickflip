// [A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOST_BUSY, HOST_EASING, untilHostEases } from './host-eases.mjs';
import { kickflipDir, moveQueuedLand, queueDir } from './land-queue.mjs';
import { RANK } from './page-enums.mjs';
import { hubAudit, readAudit } from '../shared/audit.mjs';
import { machineFile } from '../shared/machine-gate.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { gate } from '../shared/test-helpers.mjs';

function home(t) {
  const old = process.env.HOME;
  process.env.HOME = tempDir('host-eases-');
  t.after(() => { process.env.HOME = old; });
  fs.mkdirSync(kickflipDir(), { recursive: true });
}
const host = (state) => fs.writeFileSync(machineFile(), JSON.stringify({ state, reason: 'load high' }));
// The last start was long enough ago for the next.
const minuteOver = () => fs.writeFileSync(path.join(kickflipDir(), 'busy-started.json'), JSON.stringify({ at: '2026-01-01T00:00:00.000Z' }));
const queued = () => { try { return fs.readdirSync(queueDir('busy')).length; } catch { return 0; } };

// A job that waits, looking again each time look() lets it. started holds the cards in the order they went.
function waiting(started, card, job = {}) {
  let waits = gate();
  let goes;
  const wait = () => { goes = gate(); waits.resolve(); return goes.promise; };
  const said = [];
  const done = untilHostEases({ job: { card, kind: 'command', ...job }, say: (words) => said.push(words), wait }).then(() => { started.push(card); });
  const ready = () => waits.promise;
  // One look, until the job waits again or has started.
  const look = async () => { await ready(); waits = gate(); goes.resolve(); await Promise.race([ready(), done]); };
  return { said, ready, look };
}

test('a job waits while the host is busy, saying so once, and its wait is counted by kind', async (t) => {
  home(t);
  host('busy');
  const said = [];
  let looks = 0;
  const wait = async () => { if (++looks === 2) host('normal'); };
  const update = async (words, how) => { said.push([words, how.hostBusy]); };
  assert.equal(await untilHostEases({ job: { card: 'T-1', kind: 'land' }, say: (words) => said.push(words), report: { update }, wait }), true);
  assert.deepEqual([said, looks, queued()], [[HOST_BUSY, [HOST_BUSY, true]], 2, 0]);
  const [logged] = readAudit(hubAudit()).filter((e) => e.call === 'busy-wait');
  assert.deepEqual([logged.result, logged.inputs.kind], ['started', 'land']);
  assert.equal(await untilHostEases({ job: { card: 'T-2', kind: 'land' }, wait: async () => assert.fail('nothing to wait for') }), false);
});

test('jobs that waited start one at a time, a minute apart, a tap then the bumped first, and a new one joins them', async (t) => {
  home(t);
  host('busy');
  const started = [];
  const plain = waiting(started, 'plain');
  await plain.ready();
  const bumped = waiting(started, 'bumped', { first: RANK.bumped });
  await bumped.ready();
  const tapped = waiting(started, 'tapped', { kind: 'build', tap: true });
  await tapped.ready();
  const all = [plain, bumped, tapped];
  const round = async () => { for (const j of all) await j.look(); };
  host('normal');
  await round();
  assert.deepEqual(started, ['tapped']);
  const late = waiting(started, 'late');
  await late.ready();
  assert.deepEqual(late.said, [HOST_EASING]);
  all.splice(all.indexOf(tapped), 1);
  await round();
  assert.deepEqual(started, ['tapped'], 'the minute is not over');
  minuteOver();
  await round();
  assert.deepEqual(started, ['tapped', 'bumped']);
  // Its start turned the host busy again.
  host('busy');
  minuteOver();
  await plain.look();
  assert.deepEqual(started, ['tapped', 'bumped']);
  host('normal');
  await plain.look();
  minuteOver();
  await late.look();
  assert.deepEqual([started, queued()], [['tapped', 'bumped', 'plain', 'late'], 0]);
});

test("a bump moves a job already waiting ahead, and Force run ends its wait at once", async (t) => {
  home(t);
  host('busy');
  const started = [];
  const site = '/sites/one';
  const first = waiting(started, 'first', { site, key: 'w/A1' });
  await first.ready();
  const second = waiting(started, 'second', { site, key: 'w/B1' });
  await second.ready();
  await moveQueuedLand(site, 'w/B1', RANK.bumped);
  host('normal');
  await first.look();
  assert.deepEqual(started, []);
  await second.look();
  assert.deepEqual(started, ['second']);
  host('busy');
  let on = false;
  assert.equal(await untilHostEases({ job: { card: 'T-1', kind: 'test' }, say() {}, forced: async () => on, wait: async () => { on = true; } }), true);
  assert.equal(await untilHostEases({ job: { card: 'T-1', kind: 'test' }, forced: async () => true, wait: async () => assert.fail('it waits for nothing') }), false);
  host('normal');
  minuteOver();
  await first.look();
});

test('a job stopped while it waits leaves the queue, so the next one goes', async (t) => {
  home(t);
  host('busy');
  const over = new AbortController();
  const why = new Error('its task closed');
  const wait = async () => { over.abort(why); };
  await assert.rejects(untilHostEases({ job: { card: 'T-1', kind: 'test' }, say() {}, wait, signal: over.signal }), why);
  assert.equal(queued(), 0);
  assert.equal(readAudit(hubAudit()).at(-1).result, 'left');
});
