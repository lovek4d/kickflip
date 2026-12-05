// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md: hubs no longer talk to each other, so another of the
// owner's hubs and this host's agents get no route of their own between hubs: each old one is an owner's path, behind
// the sign-in, and files nothing.
import { home, web, bin, write, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownerGate } from '../board/on-host.mjs';

const STATUS = { BackendState: 'Running', Self: { UserID: 7, TailscaleIPs: ['100.81.98.101'], DNSName: 'MacA.tail1234.ts.net.' }, User: { 7: { LoginName: 'lovek4d@github' } } };
// A request from the other Mac's hub through tailscale serve: Node's fetch sends no Origin, and serve names the login.
const otherMac = { 'x-forwarded-for': '100.70.1.2', 'tailscale-user-login': 'lovek4d@github' };
const json = { 'content-type': 'application/json' };

// The tailscale the owner gate runs answers `status --json` with STATUS.
write(path.join(bin, 'tailscale'), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify(STATUS))});\n`);
fs.chmodSync(path.join(bin, 'tailscale'), 0o755);
write(path.join(home, 'stand-in', 'board', 'server.mjs'), 'setInterval(() => {}, 2 ** 30);\n');

test("another hub's old peer routes and this host's agent's old peers routes need the sign-in and file nothing", async (t) => {
  const dir = path.join(home, 'audit');
  write(path.join(dir, 'board.json'), { title: 'Audit', items: 'data/items.json' });
  write(path.join(web, 'manifest.json'), { version: 1, migrated: ['hub-flag'], sites: { audit: { port: 1, dir, cmd: [process.execPath, path.join(home, 'stand-in', 'board', 'server.mjs')] } } });
  write(path.join(web, 'settings.json'), { tailnet: true });
  const hub = await inProcessHub(t, { gate: ownerGate(), signedIn: () => false });
  await hub.settled();
  const ask = { hub: 'macb', route: 'audit', text: 'Why does land rebase first?', from: { hub: 'macb', host: 'macb.tail1234.ts.net', route: 'orch', title: 'Orch' } };
  for (const [p, headers] of [['/_hub/peer/ask', otherMac], ['/_hub/peer/answer', otherMac], ['/_hub/peers/ask', {}], ['/_hub/peers/answer', {}]]) {
    const r = await fetch(hub.base + p, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(ask) });
    assert.equal(r.status, 401, p);
  }
  for (const [p, headers] of [['/_hub/peer/boards', otherMac], ['/_hub/peers/boards', {}]]) assert.equal((await fetch(hub.base + p, { headers })).status, 401, p);
  assert.equal(fs.existsSync(path.join(dir, 'data', 'events.jsonl')), false);
});
