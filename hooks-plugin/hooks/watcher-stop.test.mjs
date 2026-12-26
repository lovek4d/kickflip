import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fakePs } from '../../shared/test-helpers.mjs';
import { watcherRunning } from '../../hub/boards.mjs';
import { tempDir } from '../../shared/temp-dir.mjs';

const hook = fileURLToPath(new URL('./watcher-stop.mjs', import.meta.url));
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };

test('the Stop hook blocks once while a board the session owns has no live watcher, with the command that relaunches it', (t) => {
  const home = tempDir('watcher-stop-');
  const dir = (route) => path.join(home, '.claude', 'kickflip', 'sites', route);
  const board = (route, session) => ({ dir: dir(route), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', dir(route)], owner: { session } });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { orch: board('orch', 's1'), shop: board('shop', 's2'), notes: { dir: dir('notes'), port: 1, cmd: ['node', 'server.mjs'], owner: { session: 's1' } } } });
  const stop = (input) => {
    const r = spawnSync(process.execPath, [hook], { input: typeof input === 'string' ? input : JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [], ...input }), env: { ...process.env, HOME: home }, encoding: 'utf8' });
    assert.deepEqual([r.status, r.stderr], [0, '']);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };

  const blocked = stop({ session_id: 's1' });
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reason, /^Your board has no watcher, so its events wait unheard\. Relaunch it as a background Bash task, never with &, then end your turn: \/orch: \S+ \S+wait-events\.mjs orch s1$/);
  assert.equal(stop({ session_id: 's1', stop_hook_active: true }), null);
  assert.equal(stop({ session_id: 's3' }), null);
  assert.equal(stop({ session_id: 's1', hook_event_name: 'SubagentStop' }), null);
  assert.equal(stop('not json'), null);

  const task = (command) => ({ id: 'b1', type: 'shell', status: 'running', description: 'watcher', command });
  assert.equal(stop({ session_id: 's1', background_tasks: [task(`node "${home}/bin/wait-events.mjs" orch s1`)] }), null);
  assert.equal(stop({ session_id: 's1', background_tasks: [task('node wait-events.mjs orchard s1')] }).decision, 'block');

  write(path.join(dir('orch'), 'data', 'watcher.json'), { pid: process.pid, since: new Date().toISOString(), exited_at: new Date().toISOString() });
  assert.equal(stop({ session_id: 's1' }).decision, 'block');
});

// The hook's watcher check, run in process on a ps that answers for this process, which stands for the watcher.
test("a watcher counts while its pid runs and ps names it wait-events.mjs or gives no answer, and not once it exited", async (t) => {
  const dir = tempDir('watcher-stop-');
  const named = (args) => fakePs([{ pid: process.pid, args }]);
  write(path.join(dir, 'data', 'watcher.json'), { pid: process.pid, since: new Date().toISOString() });
  assert.equal(await watcherRunning(dir, Date.now(), { grace: 0, ps: named('node /skill/bin/wait-events.mjs orch s1') }), true);
  assert.equal(await watcherRunning(dir, Date.now(), { grace: 0, ps: () => null }), true, 'ps giving no answer leaves it unknown, not gone');
  assert.equal(await watcherRunning(dir, Date.now(), { grace: 0, ps: named('node other.mjs') }), false, 'a reused pid is not the watcher');
  write(path.join(dir, 'data', 'watcher.json'), { pid: process.pid, since: new Date().toISOString(), exited_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(await watcherRunning(dir, Date.now(), { grace: 0, ps: () => assert.fail('asked ps') }), false);
});

test('the Stop hook also blocks once while a message on a board the session owns reads Working on it with no answer, naming each, and while the task it took up has none', async (t) => {
  const home = tempDir('watcher-stop-');
  let working = [{ id: 'e7', kind: 'ask', card: 'INT-3', since: '2026-11-02T10:00:00Z' }, { id: 'e8', kind: 'overnight-triage', card: null, since: '2026-11-02T10:01:00Z' }];
  let unread = [];
  let topic = null;
  let leftIdle = [];
  const server = http.createServer((req, res) => res.end(JSON.stringify(req.url === '/api/working' ? { working, unread, topic, leftIdle } : {})));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => { server.close(); });
  const dir = path.join(home, '.claude', 'kickflip', 'sites', 'orch');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { orch: { dir, port, cmd: [process.execPath, '/skill/board/server.mjs', dir], owner: { session: 's1' } } } });
  const stop = (extra = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [hook], { env: { ...process.env, HOME: home } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(out ? JSON.parse(out) : null));
    const watcher = { id: 'b1', type: 'shell', status: 'running', description: 'watcher', command: 'node wait-events.mjs orch s1' };
    child.stdin.end(JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [watcher], session_id: 's1', ...extra }));
  });
  assert.deepEqual(await stop(), { decision: 'block', reason: 'These read Working on it with no answer: /orch ask e7 on INT-3; /orch overnight-triage e8. Answer each with board.mjs reply or a thread line on its task, even a short "Looking into it" while an agent works, then end your turn.' });
  assert.equal(await stop({ stop_hook_active: true }), null);
  working = [];
  assert.equal(await stop(), null);
  unread = [{ key: 'w/T1', ref: 'T-1', kind: 'reply', since: '2026-11-18T10:00:00Z' }, { key: 'w/T2', ref: 'T-2', kind: 'intake', since: '2026-11-18T10:01:00Z' }];
  assert.deepEqual(await stop(), { decision: 'block', reason: 'These requests are unread: /orch T-1 reply; /orch T-2 ask. Run board.mjs inbox read to take them in, then end your turn.' });
  assert.equal(await stop({ stop_hook_active: true }), null);
  unread = [];
  assert.equal(await stop(), null);
  topic = { key: 'w/T1', ref: '#7' };
  assert.deepEqual(await stop(), { decision: 'block', reason: 'You took up a task and gave it no answer: /orch #7 (w/T1). Post a thread line, reply or item brief on it, even "waiting on the test, more after", then end your turn.' });
  assert.equal(await stop({ stop_hook_active: true }), null);
  // docs/adr/2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md: a turn held open
  // keeps the task its line held with --keep, and one that ends lets go of it, newer words there unanswered or not.
  const topicFile = path.join(dir, 'data', 'topic.json');
  const held = { key: 'w/T1', since: '2026-12-24T10:00:00.000Z', kept: true, kept_at: '2026-12-24T10:01:00.000Z' };
  const stored = () => JSON.parse(fs.readFileSync(topicFile, 'utf8'));
  write(topicFile, held);
  assert.equal((await stop()).decision, 'block');
  assert.deepEqual(stored(), held);
  topic = null;
  assert.equal(await stop(), null);
  assert.deepEqual(stored(), {});
  const { kept, ...asked } = held;
  write(topicFile, asked);
  assert.equal(await stop({ stop_hook_active: true }), null);
  assert.deepEqual(stored(), {});
  write(topicFile, held);
  assert.equal(await stop({ session_id: 's2' }), null);
  assert.deepEqual(stored(), held, "another session's turn ends nothing here");
  fs.rmSync(topicFile);
  leftIdle = [{ key: 'w/T1', ref: '#7' }];
  assert.deepEqual(await stop(), { decision: 'block', reason: 'You wrote on these Todo tasks and left them owing nobody anything, so nothing brings them back: /orch #7 (w/T1). Give each its next step: ask for Start or Done (thread <key> --text "<why>" --implement or --close), ask a question, block it, or brief an agent, then end your turn.' });
  leftIdle = [];
  assert.equal(await stop(), null, 'let through once the task owes somebody');
});
