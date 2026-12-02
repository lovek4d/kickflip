import { web, write, inProcessHub } from './hub-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fakePs } from '../shared/test-helpers.mjs';
import { awakeUnsupported, caffeinate, setKeepAwake } from './awake.mjs';

test('Keep awake is refused off macOS and says why', async () => {
  assert.equal(awakeUnsupported('darwin'), null);
  assert.equal(awakeUnsupported('linux'), 'macOS only · this host runs Linux');
  await assert.rejects(() => setKeepAwake(true, { platform: 'linux' }), { status: 409, message: 'Keep awake runs caffeinate, macOS only · this host runs Linux.' });
});

// A host whose caffeinates are fakes: rows is what its ps lists, runs each caffeinate spawned, in order, kills each pid
// sent a signal. silent makes ps give no answer, as on a heavily loaded Mac.
function fakeHost() {
  const host = { rows: [], runs: [], kills: [], silent: false };
  const gone = (pid) => host.rows.splice(0, host.rows.length, ...host.rows.filter((r) => r.pid !== pid));
  const answer = fakePs(host.rows);
  host.die = gone;
  host.options = {
    platform: 'darwin',
    spawn: (command, args, { detached, stdio }) => {
      const child = Object.assign(new EventEmitter(), { pid: 1000 + host.runs.length, unref: () => { run.unref = true; } });
      const run = { pid: child.pid, command, args, detached, stdio, unref: false };
      host.runs.push(run);
      host.rows.push({ pid: child.pid, ppid: 1, pgid: child.pid, args: [command, ...args].join(' '), start: 0 });
      return child;
    },
    ps: (argv) => (host.silent ? null : answer(argv)),
    kill: (pid, signal) => { host.kills.push([pid, signal]); gone(pid); },
  };
  return host;
}
const savedPid = path.join(web, 'caffeinate.pid');
const settings = path.join(web, 'settings.json');
const on = () => write(settings, { keep_awake: true });
const off = () => write(settings, {});

test('the hub runs one detached caffeinate -s while Keep awake is on, leaves it running through a restart, ends it when turned off, and carries only a saved forever over as on', { skip: process.platform !== 'darwin' }, async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const host = fakeHost();
  let hub;
  // A restart: the running hub stops, and a new one starts on the same files.
  const startHub = async () => {
    if (hub) await hub.close();
    hub = await inProcessHub(t, { awake: caffeinate(host.options) });
  };
  const saved = () => JSON.parse(fs.readFileSync(settings, 'utf8')).keep_awake;
  const post = async (keepAwake) => (await fetch(`${hub.base}/_hub/settings/keep-awake`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ keep_awake: keepAwake }) })).status;
  const awake = async () => (await (await fetch(`${hub.base}/_hub/api/hub`)).json()).awake.on;

  await startHub();
  assert.equal(await awake(), false);
  assert.deepEqual(host.runs, []);

  assert.equal(await post('on'), 200);
  assert.equal(await awake(), true);
  assert.deepEqual(host.runs, [{ pid: 1000, command: 'caffeinate', args: ['-s'], detached: true, stdio: 'ignore', unref: true }]);
  assert.equal(saved(), true);
  assert.equal(await post('on'), 200);
  await hub.close();
  assert.deepEqual(host.kills, [], 'a hub that stops leaves it running');
  await startHub();
  await hub.tick();
  assert.equal(host.runs.length, 1, 'and the new hub takes it over');

  assert.equal(await post('off'), 200);
  assert.equal(await awake(), false);
  assert.deepEqual(host.kills, [[1000, 'SIGTERM']], 'a hub that took it over ends it');
  assert.equal(fs.existsSync(savedPid), false);
  assert.equal(saved(), undefined);

  // A setting saved by the timed Keep awake: forever reads as on, a time as off.
  write(settings, { keep_awake_until: 'forever' });
  await startHub();
  assert.equal(host.runs.length, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')).keep_awake_until, undefined);
  assert.equal(saved(), true);
  write(settings, { keep_awake_until: new Date(Date.now() + 3_600_000).toISOString() });
  await startHub();
  assert.equal(host.runs.length, 2);
  assert.deepEqual(host.kills.at(-1), [1001, 'SIGTERM']);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { boardDefaults: {} }, 'only the Board defaults migration mark stays');
});

test('apply starts another caffeinate once the one it took over is dead or its pid is another process', async () => {
  const host = fakeHost();
  on();
  await caffeinate(host.options).apply();
  const { apply } = caffeinate(host.options);
  await apply();
  assert.equal(host.runs.length, 1);

  host.die(1000);
  await apply();
  assert.equal(host.runs.length, 2);
  assert.equal(fs.readFileSync(savedPid, 'utf8'), '1001');

  host.rows[0].args = 'caffeinate -i';
  await apply();
  assert.equal(host.runs.length, 3);
  assert.deepEqual(host.kills, []);
  off();
  await apply();
  assert.deepEqual(host.kills, [[1002, 'SIGTERM']]);
});

test('turning off never signals a pid another process has taken, and drops it', async () => {
  const host = fakeHost();
  host.rows.push({ pid: 77, ppid: 1, pgid: 77, args: 'node server.mjs', start: 0 });
  write(savedPid, '77');
  off();
  await caffeinate(host.options).apply();
  assert.deepEqual(host.kills, []);
  assert.equal(fs.existsSync(savedPid), false);
});

test('while ps gives no answer, apply starts and ends nothing and keeps the saved pid', async () => {
  const host = fakeHost();
  on();
  const { apply } = caffeinate(host.options);
  await apply();
  host.silent = true;
  await apply();
  off();
  await apply();
  assert.deepEqual([host.runs.length, host.kills, fs.readFileSync(savedPid, 'utf8')], [1, [], '1000']);
  host.silent = false;
  await apply();
  assert.deepEqual(host.kills, [[1000, 'SIGTERM']]);
});

test('a caffeinate that fails to start is logged, and the next apply tries again', async () => {
  const lines = [];
  const host = fakeHost();
  const children = [];
  const spawn = () => { const child = Object.assign(new EventEmitter(), { pid: undefined, unref: () => {} }); children.push(child); return child; };
  on();
  const { apply } = caffeinate({ ...host.options, spawn, log: (line) => lines.push(line) });
  await apply();
  children[0].emit('error', new Error('spawn caffeinate ENOENT'));
  assert.deepEqual(lines, ['keep awake: caffeinate failed: spawn caffeinate ENOENT']);
  assert.equal(fs.existsSync(savedPid), false);
  await apply();
  assert.equal(children.length, 2);
  off();
});
