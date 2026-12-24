// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import readline from 'node:readline';
import { pidAlive, startedBy, stopAll } from './process-tree.mjs';

const STAY = 'setInterval(() => {}, 1000)';
// Script text: the process stays until the test tells it to end by itself, with SIGUSR2.
const UNTIL_TOLD = `process.once('SIGUSR2', () => process.exit()); ${STAY};`;
// Script text: a process running code, whose pid the run reports under name as it is spawned, and itself under "up:"
// and name once it runs, in its own group or session by then, and the run again under "gone:" and name as it ends. how:
// a group of its own is made by perl, which node can't, and which keeps the pid as it runs node; a session of its own is
// node's detached.
const child = (name, how = 'plain', code = STAY) => {
  const argv = [process.execPath, '-e', `console.log(${JSON.stringify(`up:${name}`)}, process.pid); ${code}`];
  const [cmd, ...args] = how === 'group' ? ['perl', '-e', 'setpgrp(0, 0); exec @ARGV', ...argv] : argv;
  return `{ const c = require('node:child_process').spawn(${JSON.stringify(cmd)}, ${JSON.stringify(args)}, { detached: ${how === 'session'}, stdio: ['ignore', 'inherit', 'inherit'] }); console.log(${JSON.stringify(name)}, c.pid); c.once('exit', () => console.log(${JSON.stringify(`gone:${name}`)}, c.pid)); }`;
};
// A run as kickflip starts one, detached, whose script is code. → {pid, pids(...names): each named process's pid once
// all run, reported(...names): once each has been reported under that very name, ended: the script's own end}
function run(t, code) {
  const root = spawn(process.execPath, ['-e', code], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const heard = new Map();
  let look = () => {};
  readline.createInterface({ input: root.stdout }).on('line', (line) => { const [name, pid] = line.split(' '); heard.set(name, Number(pid)); look(); });
  t.after(() => { for (const pid of [root.pid, ...heard.values()]) try { process.kill(pid, 'SIGKILL'); } catch {} });
  const reported = (...names) => new Promise((resolve, reject) => {
    look = () => {
      if (names.every((n) => heard.has(n))) resolve(names.map((n) => heard.get(n)));
      // One that ended before it ran, as on an error in its code, never says it is up.
      const failed = names.find((n) => n.startsWith('up:') && !heard.has(n) && heard.has(n.replace('up:', 'gone:')));
      if (failed) reject(new Error(`${failed.slice(3)} ended before it ran`));
    };
    look();
  });
  const pids = (...names) => reported(...names.map((n) => `up:${n}`));
  return { pid: root.pid, pids, reported, ended: once(root, 'exit') };
}
const running = (pids) => pids.filter(pidAlive);

test('a stop ends what left the run’s group, what lost its parent and what made a session of its own, and names each', async (t) => {
  const { pid, pids, reported } = run(t, [child('plain'), child('group', 'group'), child('session', 'session'),
    child('parent', 'plain', `${UNTIL_TOLD} ${child('orphan', 'group')}`), STAY].join('\n'));
  const all = await pids('plain', 'group', 'session', 'parent', 'orphan');
  const [, , , parent, orphan] = all;
  process.kill(parent, 'SIGUSR2');
  await reported('gone:parent');
  const stopped = await stopAll([pid], { grace: Infinity });
  assert.deepEqual(running([pid, ...all]), []);
  assert.deepEqual(new Set(stopped.map((p) => p.pid)), new Set([pid, ...all.filter((p) => p !== parent)]));
  assert.ok(stopped.find((p) => p.pid === orphan).args.includes('setInterval'));
});

test('what a script that ended by itself left in a group of its own is still found, by its session', async (t) => {
  const { pid, pids, ended } = run(t, `${UNTIL_TOLD} ${child('left', 'group')}`);
  const [left] = await pids('left');
  process.kill(pid, 'SIGUSR2');
  await ended;
  assert.deepEqual((await startedBy([pid])).map((p) => p.pid), [left]);
  await stopAll([pid], { grace: Infinity });
  assert.deepEqual(running([left]), []);
});

test('stopping one run leaves another, and this process, running', async (t) => {
  const [one, other] = [run(t, `${child('one', 'group')} ${STAY}`), run(t, `${child('other', 'group')} ${STAY}`)];
  const [[mine], [theirs]] = await Promise.all([one.pids('one'), other.pids('other')]);
  await stopAll([one.pid], { grace: Infinity });
  assert.deepEqual(running([one.pid, mine, other.pid, theirs]), [other.pid, theirs]);
});

test('what a process starts as it is asked to stop is stopped too, and what ignores the ask is killed after the grace', async (t) => {
  const late = run(t, `process.on('SIGTERM', () => { ${child('late', 'group')} process.exit(); }); ${child('ready')} ${STAY}`);
  await late.pids('ready');
  await stopAll([late.pid], { grace: Infinity });
  assert.deepEqual(running([late.pid, ...await late.reported('late')]), []);

  const stubborn = run(t, `process.on('SIGTERM', () => {}); ${child('ready')} ${STAY}`);
  await stubborn.pids('ready');
  await stopAll([stubborn.pid], { grace: 100 });
  assert.deepEqual(await stubborn.ended, [null, 'SIGKILL']);
});

test('with no process table a stop refuses and stops nothing, or for a caller that can’t refuse stops the run’s own group and says so', async (t) => {
  const { pid, pids } = run(t, `${child('plain')} ${child('group', 'group')} ${STAY}`);
  const [plain, group] = await pids('plain', 'group');
  let asked = 0;
  const ps = () => { asked += 1; return null; };
  await assert.rejects(stopAll([pid], { ps }), /ps gave no answer, so nothing was stopped/);
  assert.equal(asked, 2, 'it is read twice before the refusal');
  assert.deepEqual(running([pid, plain, group]), [pid, plain, group]);
  let unread = 0;
  await stopAll([pid], { ps, grace: Infinity, unread: () => { unread += 1; } });
  assert.equal(unread, 1);
  assert.deepEqual(running([pid, plain, group]), [group]);
});
