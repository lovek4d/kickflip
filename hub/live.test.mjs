import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { liveOf, liveSessions, parentOf, processStarts, ps as realPs, psOnce, sessionGone, sessionGoneWhy } from './live.mjs';
import { fakePs } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const dir = tempDir('live-');
// ps answers for this process and its parent, both started at START; a pid that no longer runs is never asked about.
const START = 'Thu Nov  5 00:00:00 2026';
const started = Date.parse(`${START} UTC`);
const ps = fakePs([{ pid: process.pid, ppid: process.ppid, start: started }, { pid: process.ppid, ppid: 1, start: started }]);
const silent = () => null;
const GONE = 0x7ffffffe;
const record = (pid, sessionId, extra = {}) => fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: '/repo', kind: 'bg', ...extra }));


test('a record is live while its pid runs and that process started when the record says', () => {
  const start = Date.parse('2026-10-29T21:35:54Z');
  const starts = new Map([[1, start], [2, start + 3_600_000]]);
  const ids = (records) => liveOf(records, starts).map((r) => r.sessionId);
  assert.deepEqual(ids([{ pid: 1, sessionId: 'a', procStart: 'Thu Oct 29 21:35:54 2026' }]), ['a']);
  assert.deepEqual(ids([{ pid: 1, sessionId: 'a', procStart: 'Thu Oct 29 21:35:55 2026' }]), ['a']);
  assert.deepEqual(ids([{ pid: 2, sessionId: 'b', procStart: 'Thu Oct 29 21:35:54 2026' }]), []);
  assert.deepEqual(ids([{ pid: 3, sessionId: 'c', procStart: 'Thu Oct 29 21:35:54 2026' }]), []);
  assert.deepEqual(ids([{ pid: 2, sessionId: 'd' }]), ['d']);
});

test('liveSessions reads the session records and checks each pid and its start time with ps', async () => {
  record(process.pid, 'live-one', { procStart: START });
  record(process.ppid, 'reused-pid', { procStart: 'Thu Oct 01 00:00:00 2026' });
  record(GONE, 'exited', { procStart: START });
  fs.writeFileSync(path.join(dir, 'broken.json'), '{');
  const live = await liveSessions({ dir, ps });
  assert.deepEqual([...live.keys()], ['live-one']);
  assert.equal(live.get('live-one').cwd, '/repo');
  assert.deepEqual([...(await liveSessions({ dir, ps, session: 'live-one' })).keys()], ['live-one']);
  assert.equal((await liveSessions({ dir: path.join(dir, 'none'), ps })).size, 0);
});

test("a watcher's session is gone once its shell or the shell's parent changes, or the session stops running", async () => {
  const live = (...ids) => () => new Map(ids.map((id) => [id, {}]));
  const parent = (map) => (pid) => map[pid] ?? null;
  const at = { ppid: 20, parent: parent({ 20: 10 }), live: live('s1') };
  assert.equal(await sessionGone('s1', [20, 10], at), false);
  assert.equal(await sessionGone('s1', [20, 10], { ...at, ppid: 1 }), true, 'the shell died and the watcher went to launchd');
  assert.equal(await sessionGone('s1', [20, 10], { ...at, parent: parent({ 20: 1 }) }), true, 'the session died and its shell went to launchd');
  assert.equal(await sessionGone('s1', [20, 10], { ...at, parent: parent({}) }), true, 'the shell no longer runs');
  assert.equal(await sessionGone('s1', [20, 10], { ...at, live: live('s2') }), true, 'the session no longer runs');
  assert.equal(await sessionGone('s1', [20, 10], { ...at, live: () => null }), false, 'ps gave no answer for the session');
  assert.equal(await sessionGone('s1', [20, 10], { ...at, parent: () => undefined }), false, "ps gave no answer for the shell's parent");
  assert.equal(await sessionGone('s1', [20, undefined], at), false, "the shell's parent wasn't known at start");
  assert.equal(await sessionGone('s1', [20, undefined], { ...at, ppid: 1 }), true);
});

test("a ps that gives no answer leaves every liveness unknown, so a live session's watcher isn't told it is gone", async () => {
  record(process.pid, 'stalled', { procStart: START });
  assert.deepEqual([...(await liveSessions({ dir, ps, session: 'stalled' })).keys()], ['stalled'], 'ps answers for it');
  assert.equal(await processStarts([process.pid], { ps: silent }), null);
  assert.equal(await liveSessions({ dir, ps: silent }), null);
  assert.equal(await parentOf(process.pid, { ps: silent }), undefined);
  const live = (o) => liveSessions({ dir, ps: silent, ...o });
  assert.equal(await sessionGone('stalled', [process.ppid, 1], { ppid: process.ppid, parent: (pid) => parentOf(pid, { ps: silent }), live }), false);
  assert.equal((await processStarts([GONE], { ps: () => assert.fail('asked ps') })).size, 0, 'a pid that no longer runs is known gone without asking ps');
});

test("parentOf reads a running process's parent with ps, and null once it no longer runs", async () => {
  assert.equal(await parentOf(process.pid, { ps }), process.ppid);
  assert.equal(await parentOf(GONE, { ps }), null);
});

test("a record file read mid-rewrite leaves liveness unknown, so its session isn't told it is gone", async () => {
  const torn = tempDir('live-torn-');
  const write = (text) => fs.writeFileSync(path.join(torn, `${process.pid}.json`), text);
  const live = () => liveSessions({ dir: torn, ps, session: 'mine' });
  const gone = () => sessionGone('mine', [process.ppid, 1], { ppid: process.ppid, parent: (pid) => parentOf(pid, { ps }), live });
  for (const text of ['', '{"pid":']) {
    write(text);
    assert.equal(await live(), null, `reads ${JSON.stringify(text)}`);
    assert.equal(await gone(), false);
  }
  write(JSON.stringify({ pid: process.pid, sessionId: 'mine', procStart: START }));
  assert.deepEqual([...(await live()).keys()], ['mine'], 'the finished write reads live');
  fs.writeFileSync(path.join(torn, `${GONE}.json`), '{');
  assert.deepEqual([...(await live()).keys()], ['mine'], "a torn record of a pid that doesn't run is no session");
  assert.equal((await liveSessions({ dir: path.join(torn, 'none'), ps })).size, 0, 'a missing folder has no sessions');
});

test('a running pid ps leaves out of its answer is unknown, not gone', async () => {
  assert.equal(await processStarts([process.pid], { ps: () => '' }), null);
  assert.equal(await parentOf(process.pid, { ps: () => '' }), undefined);
  assert.equal(await parentOf(GONE, { ps: () => '' }), null, 'a pid that no longer runs is gone');
});

// A ps process as execFile starts one: done(error, stdout) ends it, and killed holds the signal it got.
function psProcess() {
  const at = { killed: null, done: null };
  const run = (command, argv, options, done) => { at.done = done; return { kill: (signal) => { at.killed = signal; } }; };
  return Object.assign(at, { run });
}

test('a ps past its limit is killed and is no answer, while a nonzero exit is still its answer', async () => {
  const never = psProcess();
  assert.equal(await realPs(['-p', '1'], { run: never.run, limit: 1 }), null);
  assert.equal(never.killed, 'SIGKILL');
  const ask = (argv) => realPs(argv, { run: psProcess().run, limit: 1 });
  assert.equal(await parentOf(process.pid, { ps: ask }), undefined);
  assert.equal(await processStarts([process.pid], { ps: ask }), null);
  assert.equal(await sessionGone('s', [process.ppid, 1], { ppid: process.ppid, parent: (pid) => parentOf(pid, { ps: ask }), live: () => null }), false);
  const ends = (error, stdout) => {
    const one = psProcess();
    const answer = realPs(['-p', '1'], { run: one.run });
    one.done(error, stdout);
    return answer;
  };
  assert.equal(await ends(Object.assign(new Error('exit 1'), { code: 1, signal: null }), ''), '');
  assert.equal(await ends(Object.assign(new Error('killed'), { code: null, signal: 'SIGTERM' }), ''), null);
  assert.equal(await ends(Object.assign(new Error('spawn ps ENOENT'), { code: 'ENOENT' }), ''), null);
  assert.equal(await ends(null, '1\n'), '1\n');
});

test('sessionGoneWhy names the check that read gone', async () => {
  const at = { ppid: 20, parent: () => 10, live: () => new Map([['s1', {}]]) };
  assert.equal(await sessionGoneWhy('s1', [20, 10], at), null);
  assert.match(await sessionGoneWhy('s1', [20, 10], { ...at, ppid: 1 }), /ppid changed/);
  assert.match(await sessionGoneWhy('s1', [20, 10], { ...at, live: () => new Map() }), /not in liveSessions/);
});

// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
// The table ps prints of these processes, for psOnce's columns.
const table = (...rows) => rows.map(([pid, ppid, command]) => `${pid} ${ppid} 501 ttys001 01:02 0.5 ${START} ${command}`).join('\n');

test('psOnce answers every question of a check from one ps', async () => {
  const asked = [];
  const once = psOnce((argv) => { asked.push(argv); return Promise.resolve(table([process.pid, process.ppid, 'node hub.mjs  --port 4500'], [process.ppid, 1, 'zsh'], [GONE, 1, 'ended since'])); });
  const [starts, parent, args, all] = await Promise.all([
    processStarts([process.pid, process.ppid, GONE], { ps: once }),
    parentOf(process.pid, { ps: once }),
    once(['-o', 'command=', '-p', String(process.pid)]),
    once(['-axo', 'pid=,command=']),
  ]);
  assert.deepEqual([...starts], [[process.pid, started], [process.ppid, started]]);
  assert.equal(parent, process.ppid);
  assert.equal(args, 'node hub.mjs  --port 4500');
  assert.equal(all.split('\n').length, 3);
  assert.equal(asked.length, 1);
  assert.equal(await parentOf(GONE, { ps: once }), null, 'a pid in the table that ended since is gone');
});

test('psOnce asks again about a running pid that started after its table, and says nothing when the table had no answer', async () => {
  const asked = [];
  const late = psOnce((argv) => { asked.push(argv[0]); return Promise.resolve(argv[0] === '-axo' ? table([1, 0, 'launchd']) : ps(argv)); });
  assert.equal(await parentOf(process.pid, { ps: late }), process.ppid);
  assert.deepEqual(asked, ['-axo', '-o']);
  const none = psOnce(() => Promise.resolve(null));
  assert.equal(await liveSessions({ dir, ps: none }), null);
  assert.equal(await parentOf(process.pid, { ps: none }), undefined);
});
