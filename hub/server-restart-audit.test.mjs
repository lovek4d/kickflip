import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freePorts } from '../shared/test-helpers.mjs';
import { boardAudit, readAudit } from '../shared/audit.mjs';

test("each restart of a board server writes why and both pids to its board's audit, a crash once per change", async (t) => {
  const signals = await serverSignals(t);
  const pkg = path.join(home, 'pkg');
  write(path.join(pkg, 'board', 'server.mjs'), `import http from 'node:http';
http.createServer((req, res) => res.end('ok')).listen(Number(process.env.PORT), '127.0.0.1');
`);
  const dir = path.join(web, 'sites', 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  const [port] = await freePorts(1);
  const manifest = path.join(web, 'manifest.json');
  const shop = { title: 'Shop', dir, port, cmd: [process.execPath, ...signals.args, path.join(pkg, 'board', 'server.mjs'), dir] };
  const writeShop = (fields) => write(manifest, { version: 1, migrated: ['hub-flag'], sites: { shop: { ...shop, ...fields } } });
  writeShop({});
  const hub = await inProcessHub(t, { codeRestarts: false, backoff: () => 0 });
  const restarts = () => readAudit(boardAudit(dir)).filter((e) => e.call === 'server-restart').map((e) => [e.result, e.reason, e.inputs.before, e.inputs.after]);
  // The hub's nth exit of shop, then the reconcile that starts it again. → the new server's pid
  const comesBack = async (n) => { await hub.logged(/^shop exited/, n); await hub.reconcile(); return signals.up(); };

  await hub.reconcile();
  const first = await signals.up();
  assert.deepEqual(restarts(), [], 'a first start is the hub’s, no restart');

  process.kill(first, 'SIGKILL');
  const second = await comesBack(1);
  process.kill(second, 'SIGKILL');
  const third = await comesBack(2);
  assert.deepEqual(restarts(), [['restarted', 'crashed (SIGKILL)', first, second]], 'a crash loop writes once');

  writeShop({ restart_at: 1 });
  await hub.reconcile();
  const fourth = await comesBack(3);
  writeShop({ restart_at: 1, env: { A: '1' } });
  await hub.reconcile();
  const fifth = await comesBack(4);
  assert.deepEqual(restarts().slice(1), [
    ['restarted', 'asked by hand: Restart tap or kickflip restart', third, fourth],
    ['restarted', 'entry changed', fourth, fifth],
  ]);
});
