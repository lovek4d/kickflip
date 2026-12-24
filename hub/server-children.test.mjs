// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
import { inProcessHub, serverSignals, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePorts } from '../shared/test-helpers.mjs';
import { pidAlive } from '../shared/process-tree.mjs';

test('an agent a board’s server launched outlives the server the hub stops', async (t) => {
  const [port] = await freePorts(1);
  const dir = path.join(web, 'sites', 'shop');
  const pids = path.join(dir, 'pids.json');
  // It launches its agent as a board server does, detached, before it listens.
  write(path.join(dir, 'server.mjs'), `import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
const agent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ server: process.pid, agent: agent.pid }));
http.createServer((req, res) => res.end()).listen(${port}, '127.0.0.1');
`);
  const signal = await serverSignals(t);
  write(path.join(web, 'manifest.json'), { version: 1, sites: { shop: { dir, port, cmd: [process.execPath, ...signal.args, path.join(dir, 'server.mjs')] } } });
  const hub = await inProcessHub(t);
  await signal.up();
  const { server, agent } = JSON.parse(fs.readFileSync(pids, 'utf8'));
  t.after(() => { try { process.kill(agent, 'SIGKILL'); } catch {} });
  await hub.close();
  assert.deepEqual([pidAlive(server), pidAlive(agent)], [false, true]);
});
