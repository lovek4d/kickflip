// docs/adr/2026-12-25-1130-every-change-the-sidebar-draws-is-sent-as-it-is-made.md
import './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { gateChecks } = await import('./gate-checks.mjs');
/** @type {{usageGate: (state?: any) => any}} */
const { usageGate } = await import('../shared/usage-gate.mjs');

const later = new Date(Date.now() + 3600_000).toISOString();
const claude = (used) => ({ five_hour: { used_percentage: used, resets_at: later, state: 'live' } });
const busy = (reason) => ({ state: 'busy', cause: 'load high', reason, since: later });

// Checks over a gate the test sets, with the boards told so far.
/** @param {{check?: any}} [options] */
function checks({ check = async () => {} } = {}) {
  const told = [];
  const of = { gate: usageGate(), told };
  const made = gateChecks({ boards: () => [{ dir: '/a' }, { dir: '/b' }], readMachine: () => null, log: () => {}, readGate: () => of.gate, check, tell: (dir) => told.push(dir) });
  return Object.assign(of, made, { heard: () => told.splice(0) });
}

test('the host turning busy or easing tells every board once, and an unchanged check tells none', async () => {
  const c = checks();
  await c.host();
  assert.deepEqual(c.heard(), []);
  c.gate = usageGate({ machine: busy('load high') });
  await c.host();
  assert.deepEqual(c.heard(), ['/a', '/b']);
  c.gate = usageGate({ machine: busy('swapping 420 MB/min') });
  await c.host();
  assert.deepEqual(c.heard(), [], 'its reason alone turns nothing');
  c.gate = usageGate();
  await c.host();
  await c.usage();
  assert.deepEqual(c.heard(), ['/a', '/b']);
});

test('the usage check tells every board as a pause starts, and as the near band starts and ends, but not as a figure moves', async () => {
  const c = checks();
  for (const [used, told] of [[50, []], [60, []], [84, ['/a', '/b']], [85, []], [91, ['/a', '/b']], [92, []]]) {
    c.gate = usageGate({ claude: claude(used) });
    await c.usage();
    assert.deepEqual(c.heard(), told, `${used}%`);
  }
});

test('the usage check tells every board as the usage limit starts and ends, extra usage included, with the pause unchanged', async () => {
  const c = checks();
  const at = (used, on) => usageGate({ claude: { five_hour: { ...claude(used).five_hour, extra_usage: { on, at: later } } } });
  for (const [gate, told, why] of [[at(95, false), ['/a', '/b'], 'the pause'], [at(100, false), ['/a', '/b'], 'the limit'], [at(100, false), [], 'no change'], [at(100, true), ['/a', '/b'], 'going on on extra usage'], [at(95, true), [], 'no limit either way']]) {
    c.gate = gate;
    await c.usage();
    assert.deepEqual(c.heard(), told, String(why));
  }
});

test('the usage check tells every board as the first Claude login ends its hold', async () => {
  const c = checks();
  c.gate = usageGate({ claude: claude(50), neverSignedIn: true });
  await c.usage();
  c.heard();
  c.gate = usageGate({ claude: claude(50) });
  await c.usage();
  assert.deepEqual(c.heard(), ['/a', '/b']);
});

test('one machine check runs at a time, and one that fails rejects, telling no board', async () => {
  let runs = 0;
  const c = checks({ check: async () => { runs++; throw new Error('unread'); } });
  const both = [c.host(), c.host()];
  for (const p of both) await assert.rejects(p, /unread/);
  assert.equal(runs, 1);
  await assert.rejects(c.host(), /unread/);
  assert.equal(runs, 2);
  assert.deepEqual(c.heard(), []);
});
