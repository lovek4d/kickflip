// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
import { home, placeBoard, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { spawnAndWait } from '../shared/waiting-command.mjs';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));

// Loaded into the server's process: once it listens, a wait on a command is tried there, and the process says how it went.
const probe = path.join(home, 'try-a-wait.mjs');
write(probe, `import net from 'node:net';
const { spawnAndWait } = await import(${JSON.stringify(new URL('../shared/waiting-command.mjs', import.meta.url).href)});
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    let went = 'it waited';
    try { spawnAndWait('true', []); } catch (e) { went = e.message; }
    process.stdout.write('WAIT ' + went + '\\n', () => process.exit(0));
  });
  return listen.apply(this, args);
};
`);
const waitIn = async (...argv) => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', probe, ...argv], { env: { ...process.env, PORT: '0', KICKFLIP_HUB_PORT: '0' } });
  return stdout.split('\n').find((line) => line.startsWith('WAIT '));
};

test('the hub and a board server, each run as its own process, refuse to wait on a command, and a server in a test does not', async () => {
  const route = await placeBoard('Waits');
  assert.match(await waitIn(file('../board/server.mjs'), path.join(web, 'sites', route)), /^WAIT a board server would answer nobody while it waited on true: run it without waiting /);
  assert.match(await waitIn(file('./hub.mjs')), /^WAIT the hub would answer nobody while it waited on true: run it without waiting /);
  assert.equal(spawnAndWait('true', []).status, 0);
});
