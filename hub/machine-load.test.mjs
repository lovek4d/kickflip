// docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etimeSeconds, parsePs, loadGroups, shortCommand, stopOrphan, machineLoad, hostLoad } from './machine-load.mjs';

const UID = 501;
const DAY = 86400;
// ps -axo pid=,ppid=,uid=,tty=,etime=,pcpu=,command=
const PS = `
    1     0     0 ??       10-00:00:00   0.0 /sbin/launchd
  100     1   501 ??       2-00:00:00   6.3 /opt/homebrew/bin/node /Users/me/.claude/skills/kickflip/hub/hub.mjs
  110   100   501 ??       1-23:00:00   1.0 node /Users/me/.claude/kickflip/sites/hub/board/server.mjs --port 4410
  120   110   501 ??          48:00   2.0 claude -p You are the headless builder for card T-171
  121   120   501 ??          12:00   1.5 /bin/zsh -c node --test hub/hub.test.mjs
  122   121   501 ??          12:00  60.0 node --test hub/hub.test.mjs
  123   122   501 ??          11:00  36.0 node /tmp/x/hub/hub.test.mjs
  130   110   501 ??          31:00  14.0 claude -p You are the prototype planner for T-186
  200     1   501 ttys001 09:00:00   3.0 claude
  210   200   501 ttys001    04:00  41.0 node --test board/domain.test.mjs
 4127     1   501 ??       5-02:00:00 200.0 node --test board/server.test.mjs
 4128  4127   501 ??       5-02:00:00  12.0 node /tmp/y/board/server.test.mjs
 5530     1   501 ??       3-01:00:00  38.0 node board/server.mjs --port 4431
 5600     1   501 ??          05:00  80.0 node board/server.mjs --port 4433
 5700     1     0 ??       4-00:00:00  50.0 node /usr/local/lib/root-service.mjs
 5800     1   501 ??       6-00:00:00  60.0 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new about:blank
  300     1   501 ??       2-00:00:00  58.0 /System/Library/Frameworks/CoreServices.framework/mds_stores
  301     1   501 ??       2-00:00:00   4.0 /usr/sbin/cfprefsd agent
 8652     1   501 ??         07:10:00  99.8 yes
 8653     1   501 ??         07:10:00  99.6 /usr/bin/yes
 8700     1   501 ttys002    03:00:00  95.0 yes
 8800     1   501 ??            40:00  90.0 yes
 8900     1   501 ??         05:00:00  12.0 python3 poll.py
`;

const context = {
  uid: UID,
  keep: new Set([100]),
  builders: new Map([[120, { label: 'T-171 build', board: 'Hub Orchestrator' }], [130, { label: 'T-186 prototype', board: 'Hub Orchestrator' }]]),
  sessions: new Map([[200, { label: 'Hub Orchestrator', owner: 'orchestrator' }]]),
};

test('ps elapsed times read as seconds', () => {
  assert.deepEqual(['00:07', '48:00', '09:00:00', '5-02:00:00'].map(etimeSeconds), [7, 2880, 32400, 5 * DAY + 7200]);
});

test('ps rows parse with their command whole', () => {
  const procs = parsePs(PS);
  assert.deepEqual(procs.find((p) => p.pid === 4127), { pid: 4127, ppid: 1, uid: 501, tty: false, age: 5 * DAY + 7200, cpu: 200, command: 'node --test board/server.test.mjs' });
  assert.equal(procs.find((p) => p.pid === 200).tty, true, 'a process in a terminal');
  assert.equal(procs.find((p) => p.pid === 5800).command, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new about:blank');
});

test('a command shortens to its program name, the home folder as ~, and 80 characters', () => {
  assert.equal(shortCommand('/opt/homebrew/bin/node /Users/me/x.mjs --port 1', '/Users/me'), 'node ~/x.mjs --port 1');
  assert.equal(shortCommand('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless', '/Users/me'), 'Google Chrome --headless');
  assert.equal(shortCommand(`node ${'a'.repeat(100)}`, '/Users/me').length, 80);
  assert.match(shortCommand(`node ${'a'.repeat(100)}`, '/Users/me'), /…$/);
  assert.equal(shortCommand('claude -p line one\\012line two', '/Users/me'), 'claude -p line one line two');
});

test('processes sort into orphans, test suites, Claude sessions, builders and planners, and other, each row taking its children’s CPU', () => {
  const groups = loadGroups(parsePs(PS), { ...context, home: '/Users/me' });
  const rows = Object.fromEntries(groups.map((g) => [g.key, g.rows.map((r) => [r.pid, r.cmd, r.cpu, r.owner])]));
  assert.deepEqual(groups.map((g) => [g.key, g.title]), [
    ['orphan', 'Looks orphaned'], ['suite', 'Test suites'], ['session', 'Claude sessions'], ['builder', 'Builders and planners'], ['other', 'Other'],
  ]);
  // Left to launchd by this user and not the hub: a node process older than a day, a stray suite and a stray server,
  // the suite's own child its CPU, not a suite of its own; and, whatever its age or program, one with no terminal that
  // has burned CPU for over an hour, the yes a builder left. A young server, root's, Chrome and the system's mds_stores,
  // a yes still in a terminal, a yes under an hour old, and a quiet script are not orphans.
  assert.deepEqual(rows.orphan, [
    [4127, 'node --test board/server.test.mjs', 212, 'no board or session'], [8652, 'yes', 99.8, 'no board or session'],
    [8653, 'yes', 99.6, 'no board or session'], [5530, 'node board/server.mjs --port 4431', 38, 'no board or session'],
  ]);
  // A suite under a builder or a session names it; its child test files are its CPU; the shell that ran it is the builder's.
  assert.deepEqual(rows.suite, [[122, 'node --test hub/hub.test.mjs', 96, 'T-171 build'], [210, 'node --test board/domain.test.mjs', 41, 'Hub Orchestrator']]);
  assert.deepEqual(rows.session, [[200, 'Hub Orchestrator', 3, 'orchestrator']]);
  assert.deepEqual(rows.builder, [[130, 'T-186 prototype', 14, 'Hub Orchestrator'], [120, 'T-171 build', 3.5, 'Hub Orchestrator']]);
  // Other: what no group holds at 10% CPU or more, the busiest first, five at most.
  assert.deepEqual(rows.other.map(([pid, , cpu]) => [pid, cpu]), [[8700, 95], [8800, 90], [5600, 80], [5800, 60], [300, 58]]);
  assert.equal(rows.other[4][1], 'mds_stores');
  assert.equal(groups.find((g) => g.key === 'orphan').rows[0].age, 5 * DAY + 7200);
});

test('a group with no rows is left out, and a calm Mac may have none', () => {
  const calm = parsePs(`
    1     0     0 ?? 10-00:00:00   0.0 /sbin/launchd
  200     1   501 ttys001 09:00:00   3.0 claude
`);
  assert.deepEqual(loadGroups(calm, { ...context, home: '/Users/me' }).map((g) => g.key), ['session']);
  assert.deepEqual(loadGroups([], { ...context, home: '/Users/me' }), []);
});

test('Stop ends an orphan and its children, and refuses any process that no longer looks orphaned', async () => {
  const signals = [];
  const audits = [];
  const deps = { ...context, home: '/Users/me', ps: () => PS, kill: (pid, sig) => signals.push([pid, sig]), audit: (entry) => audits.push(entry) };
  assert.deepEqual(await stopOrphan(4127, deps), { stopped: [4127, 4128] });
  assert.deepEqual(signals, [[4127, 'SIGTERM'], [4128, 'SIGTERM']]);
  assert.equal(audits[0].call, 'machine-stop');
  assert.match(audits[0].reason, /node --test board\/server\.test\.mjs/);
  assert.deepEqual(await stopOrphan(8652, deps), { stopped: [8652] }, 'a detached yes burning CPU stops too');
  for (const pid of [5600, 122, 100, 999, 8700, 8800, 5800]) {
    await assert.rejects(stopOrphan(pid, deps), (e) => e.status === 409 && /no longer looks orphaned/.test(e.message));
  }
  assert.equal(signals.length, 3, 'nothing else was signalled');
  await assert.rejects(stopOrphan(4127, { ...deps, ps: () => null }), (e) => e.status === 503 && /ps gave no answer/.test(e.message));
});

// docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md
test('what a device keeps of the load is its time, the load, the memory, the hold and the samples after the newest it has, with no process', async () => {
  const samples = [{ at: '2026-11-12T01:00:00.000Z', load: 40, used: 1 }, { at: '2026-11-12T01:01:00.000Z', load: 50, used: 2 }];
  const deps = { samples: () => samples, reading: () => ({ load: 50, cores: 10, pressure: 'normal', stall: null, used: 2, total: 16 }), hold: () => ({ busy: 'load', reason: 'load high' }), now: () => Date.parse('2026-11-12T01:01:15.000Z'), stamp: async () => 7 };
  assert.deepEqual(await hostLoad(deps), {
    stamp: 7, at: '2026-11-12T01:01:15.000Z', load: 50, cores: 10, busy: 'load', memory: { used: 2, total: 16, pressure: 'normal', stall: null, reason: null }, samples,
  });
  assert.deepEqual((await hostLoad({ ...deps, since: samples[0].at })).samples, [samples[1]]);
});

// The hub's 15 second check shares one ps answer with what asks within it (one-check.mjs).
test('the processes are asked for as the load is, without waiting on its stamp or its reading', async () => {
  let asked = 0;
  const reading = /** @type {PromiseWithResolvers<any>} */ (Promise.withResolvers());
  const load = machineLoad({ ...context, ps: () => { asked++; return PS; }, samples: () => [], reading: () => reading.promise, hold: () => ({ busy: null, reason: null }), stamp: () => 1 });
  assert.equal(asked, 1);
  reading.resolve({ load: 1, cores: 10, used: null });
  await load;
});

test('the sheet’s data carries the load now and the kept samples, which the page averages over its window, the cores, and the groups, or null groups when ps gave no answer', async () => {
  const samples = [{ at: '2026-11-12T01:00:00Z', load: 40 }, { at: '2026-11-12T01:01:00Z', load: 50 }];
  const GB = 1024 ** 3;
  const reading = { load: 58.04, cores: 10, pressure: 'warn', stall: null, used: 12 * GB, total: 16 * GB };
  const base = { ...context, home: '/Users/me', ps: () => PS, samples: () => samples, reading: () => reading, hold: () => ({ busy: null, reason: null }), stamp: () => 1 };
  const data = await machineLoad(base);
  assert.equal(data.load, 58.04);
  assert.equal(data.cores, 10);
  assert.equal('average' in data, false, 'the page averages the window it shows');
  assert.equal(data.busy, null);
  assert.deepEqual(data.memory, { used: 12 * GB, total: 16 * GB, pressure: 'warn', stall: null, reason: null });
  const held = (busy) => machineLoad({ ...base, hold: () => ({ busy, reason: busy === 'load' ? 'load high' : 'swapping 400 MB/min, memory pressure warn (largest process: node, 3 GB)' }) });
  assert.equal((await held('load')).busy, 'load');
  assert.equal((await held('load')).memory.reason, null, 'the memory row says why only while memory holds the host');
  assert.equal((await held('both')).busy, 'both');
  assert.equal((await held('memory')).memory.reason, 'swapping 400 MB/min, memory pressure warn (largest process: node, 3 GB)');
  assert.equal((await machineLoad({ ...base, reading: () => ({ ...reading, used: null }) })).memory, null, 'no memory row when used memory was not read');
  assert.deepEqual(Object.keys(data.groups[0].rows[0]).sort(), ['cmd', 'command', 'cpu', 'owner', 'pid', 'ppid', 'startedAt'], 'a start time, not an age that freezes');
  const aged = (await machineLoad({ ...base, now: () => Date.parse('2026-11-12T02:00:00Z') })).groups[0].rows[0];
  const row = parsePs(PS).find((p) => p.pid === aged.pid);
  assert.equal(aged.startedAt, new Date(Date.parse('2026-11-12T02:00:00Z') - row.age * 1000).toISOString());
  assert.deepEqual(data.samples, samples);
  assert.equal(data.groups[0].key, 'orphan');
  assert.equal((await machineLoad({ ...base, ps: () => null })).groups, null);
  assert.deepEqual((await machineLoad({ ...base, samples: () => [] })).samples, []);
});
