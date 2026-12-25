import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { boardAudit, readAudit } from '../shared/audit.mjs';
import { ended, freePorts } from '../shared/test-helpers.mjs';

// docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md
const { STOP_CAP, STOP_WITHIN, stopServer } = await import('./site-stop.mjs');

// A server the hub would run, leading its own process group. → its process, its first line of output and its exit
async function serverOf(t, name, code, env = {}) {
  const file = path.join(home, `${name}.mjs`);
  write(file, code);
  const child = spawn(process.execPath, [file], { detached: true, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
  const { pid } = child;
  assert.ok(pid);
  t.after(() => { try { process.kill(-pid, 'SIGKILL'); } catch {} });
  const exited = once(child, 'exit');
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const says = async (text) => { while (!out.includes(text)) await once(child.stdout, 'data'); };
  return { pid, exited, says, out: () => out };
}

test('the stop signals the server alone, so the git it waits on finishes, and what is left in its group goes once it has exited', async (t) => {
  const release = path.join(home, 'release-git');
  const server = await serverOf(t, 'waits-on-a-child', `import { spawn } from 'node:child_process';
const git = spawn(process.execPath, ['-e', "setInterval(() => { if (require('fs').existsSync(process.env.RELEASE)) process.exit(0); }, 5)"], { stdio: 'ignore' });
const left = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
git.on('exit', (code, signal) => { console.log('git ' + (signal ?? code) + ' left ' + left.pid + ' end'); process.exit(0); });
process.on('SIGTERM', () => console.log('stopping'));
console.log('up');
`, { RELEASE: release });
  await server.says('up');
  const lines = [];
  const stopped = stopServer({ pid: server.pid, exited: server.exited, route: 'shop', site: { dir: home, port: 1, cmd: ['node', 'x.mjs'] }, log: (...parts) => lines.push(parts.join(' ')) });
  await server.says('stopping');
  fs.writeFileSync(release, '');
  await stopped;
  assert.deepEqual(await server.exited, [0, null]);
  const [, how, left] = server.out().match(/git (\w+) left (\d+) end/) ?? [];
  assert.equal(how, '0', 'the child ended by itself');
  await ended([Number(left)]);
  assert.deepEqual(lines, []);
});

test("a board's server past its time is killed, and what it still ran is in the hub's log and the board's audit", async (t) => {
  const [port] = await freePorts(1);
  const server = await serverOf(t, 'never-ends', `import http from 'node:http';
process.on('SIGTERM', () => {});
http.createServer((req, res) => res.end(JSON.stringify({ running: ['POST /_claude/events ping', 'Auto check'] }))).listen(${port}, '127.0.0.1', () => console.log('up'));
`);
  await server.says('up');
  const dir = path.join(home, 'forced');
  write(path.join(dir, 'board.json'), { title: 'Forced', items: 'data/cards.json' });
  const lines = [];
  await stopServer({ pid: server.pid, exited: server.exited, route: 'forced', site: { dir, port, cmd: [process.execPath, 'board/server.mjs', dir] }, log: (...parts) => lines.push(parts.join(' ')), cap: 100 });
  assert.deepEqual(await server.exited, [null, 'SIGKILL']);
  assert.deepEqual(lines, [`forced (pid ${server.pid}) didn't stop within 0.1 s, so it was killed, still running: POST /_claude/events ping, Auto check`]);
  const [entry, ...more] = readAudit(boardAudit(dir)).filter((e) => e.call === 'server-stop');
  assert.deepEqual([entry.result, entry.inputs.pid, entry.inputs.running, more], ['forced', server.pid, ['POST /_claude/events ping', 'Auto check'], []]);
  assert.ok(entry.inputs.waited >= 90, String(entry.inputs.waited));
});

test("a server has 15 seconds, and the hub's own stop outlasts that within launchd's 20", () => {
  assert.equal(STOP_CAP, 15_000);
  assert.ok(STOP_WITHIN > STOP_CAP && STOP_WITHIN < 20_000);
});

test('a change sent through the hub while its board restarts does nothing on the old server and goes to the new one', async (t) => {
  const signals = await serverSignals(t);
  const pkg = path.join(home, 'pkg');
  const release = path.join(home, 'release-stop');
  // Stands in for a board server that is slow to stop: from SIGTERM on it turns changes away, and it exits once released.
  write(path.join(pkg, 'board', 'server.mjs'), `import http from 'node:http';
import fs from 'node:fs';
let stopping = false;
http.createServer((req, res) => {
  if (stopping && req.method === 'POST') { fs.appendFileSync(process.env.REFUSED, 'x'); res.writeHead(503, { 'x-kickflip-restarting': '1' }); res.end('restarting'); req.resume(); return; }
  let body = '';
  req.on('data', (c) => { body += c; }).on('end', () => res.end(JSON.stringify({ pid: process.pid, body, stopping })));
}).listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => { stopping = true; setInterval(() => { if (fs.existsSync(process.env.RELEASE)) process.exit(0); }, 5); });
`);
  const dir = path.join(web, 'sites', 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  const [port] = await freePorts(1);
  const refused = path.join(home, 'refused');
  const shop = { title: 'Shop', dir, port, env: { RELEASE: release, REFUSED: refused }, cmd: [process.execPath, ...signals.args, path.join(pkg, 'board', 'server.mjs'), dir] };
  const writeShop = (fields) => write(path.join(web, 'manifest.json'), { version: 1, sites: { shop: { ...shop, ...fields } } });
  writeShop({});
  const hub = await inProcessHub(t, { codeRestarts: false, backoff: () => 0 });
  const send = (body) => fetch(`${hub.base}/shop/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then((r) => r.json());
  await hub.reconcile();
  const first = await signals.up();
  await hub.reconcile();
  assert.equal((await send('{"n":1}')).pid, first);

  writeShop({ restart_at: 1 });
  await hub.reconcile();
  const held = send('{"n":2}');
  // A read is answered by the server that is stopping.
  let read = { stopping: false };
  while (!read.stopping) read = await (await fetch(`${hub.base}/shop/api/thread`)).json();
  fs.writeFileSync(release, '');
  await hub.logged(/^shop exited/);
  await hub.reconcile();
  const second = await signals.up();
  assert.notEqual(second, first);
  const { pid, body } = await held;
  assert.deepEqual([pid, body], [second, '{"n":2}']);
  assert.equal(fs.existsSync(refused), false, 'the hub held it, so the old server never saw it');
});
