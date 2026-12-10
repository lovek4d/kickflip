// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md: a board asks only boards on its own hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { boardWith, boardsManifest, site, write, at } from './board-fixture.mjs';

const QUESTION = 'Why does land rebase first?';
const setUp = () => {
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: shared header', lane: 'progress' }] });
};

// A stand-in for this hub's loopback that records every request, so a test can say none went to it. → {port, got}
async function localHub(t) {
  const got = [];
  const server = http.createServer((req, res) => { got.push(`${req.method} ${req.url}`); res.writeHead(404).end(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: String(server.address().port), got };
}

test('ask <hub>/<route> is refused as a board this hub lacks, records nothing and calls no hub', async (t) => {
  setUp();
  const hub = await localHub(t);
  const r = await boardWith(['ask', 'macb/audit', QUESTION, '--from', 'w/A1', '--site', 'orch'], { KICKFLIP_HUB_PORT: hub.port });
  assert.equal(r.code, 1);
  assert.match(r.err, /ask macb\/audit: no board at \/macb\/audit in the hub's manifest; the boards are orch, audit/);
  assert.deepEqual(hub.got, []);
  assert.equal(fs.existsSync(site('orch', 'data', 'board-asks.jsonl')), false);
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false);
});

test('boards lists only this hub\'s boards and calls no hub', async (t) => {
  setUp();
  const hub = await localHub(t);
  const r = await boardWith(['boards'], { KICKFLIP_HUB_PORT: hub.port });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'orch: Orch\naudit: Audit\n');
  assert.deepEqual(hub.got, []);
});
