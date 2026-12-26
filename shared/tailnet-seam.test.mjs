// The tailnet seam (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md): shared/tailnet.mjs
// loads one adapter, and every adapter answers the same interface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adapterFile, INTERFACE } from './tailnet.mjs';
import { tempDir } from './temp-dir.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ADAPTERS = ['tailscale.mjs', 'no-tailnet.mjs', 'fake-tailnet.mjs'];

test('the adapter is the one KICKFLIP_TAILNET_ADAPTER names, else Tailscale while its file is there, else none', () => {
  assert.equal(adapterFile({ env: { KICKFLIP_TAILNET_ADAPTER: '/x/fake.mjs' }, exists: () => true }), '/x/fake.mjs');
  assert.equal(adapterFile({ env: {}, exists: () => true }), path.join(here, 'tailscale.mjs'));
  assert.equal(adapterFile({ env: {}, exists: () => false }), path.join(here, 'no-tailnet.mjs'));
});

test('every adapter exports the whole interface and nothing kickflip reads beyond it', async () => {
  for (const file of ADAPTERS) {
    const adapter = await import(path.join(here, file));
    for (const name of INTERFACE) assert.ok(Object.hasOwn(adapter, name), `${file} exports ${name}`);
  }
});

test('tailnet.mjs loads the adapter the environment names', () => {
  const load = (env) => execFileSync(process.execPath, ['--input-type=module', '-e', `const { adapter } = await import(${JSON.stringify(path.join(here, 'tailnet.mjs'))}); console.log(adapter.name);`],
    { env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
  assert.equal(load({ KICKFLIP_TAILNET_ADAPTER: path.join(here, 'no-tailnet.mjs') }), 'no tailnet');
  assert.equal(load({ KICKFLIP_TAILNET_ADAPTER: path.join(here, 'fake-tailnet.mjs') }), 'fake tailnet');
});

test('the refusal pages name the tailnet in the words of the adapter that is loaded', () => {
  const refusals = (file) => execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { refusalPage } = await import(${JSON.stringify(path.join(here, '..', 'hub', 'front-door.mjs'))}); console.log(refusalPage('other') + refusalPage('unread'));`],
    { env: { ...process.env, KICKFLIP_TAILNET_ADAPTER: path.join(here, file) }, encoding: 'utf8' });
  const tailscale = refusals('tailscale.mjs');
  assert.match(tailscale, /<p class="rf-sub">Only its owner’s Tailscale account opens it\.<\/p>/);
  assert.match(tailscale, /<p class="rf-line">Tailscale didn’t answer, so this kickflip can’t tell who you are\.<\/p>/);
  const none = refusals('no-tailnet.mjs');
  assert.match(none, /<p class="rf-sub">Only its owner’s tailnet account opens it\.<\/p>/);
  assert.match(none, /<p class="rf-line">The tailnet didn’t answer, so this kickflip can’t tell who you are\.<\/p>/);
  assert.doesNotMatch(none, /Tailscale/);
});

test('with no tailnet adapter, every serve refuses with NO_TAILNET, nobody is named, and doctor and readiness say why', async () => {
  const none = await import('./no-tailnet.mjs');
  await assert.rejects(none.address(), (e) => e.code === 'NO_TAILNET');
  await assert.rejects(none.serveHub({ port: 1 }), (e) => e.code === 'NO_TAILNET');
  await assert.rejects(none.servePort(8500, 'http://127.0.0.1:1'), (e) => e.code === 'NO_TAILNET');
  assert.equal(await none.unserveHub({}), '');
  assert.deepEqual(await none.servedPorts(), {});
  assert.equal(await none.node(), null);
  assert.equal(await none.nodeName('100.70.1.2'), '');
  assert.equal(none.visitor({ headers: { 'tailscale-user-login': 'x@github' } }), '');
  assert.deepEqual(none.refusalWords, { account: 'tailnet account', subject: 'The tailnet' });
  assert.deepEqual(none.identityHeaders, []);
  const state = await none.check({});
  assert.deepEqual(state.prereqs.map((row) => [row.item, row.state]), [['Tailnet', 'yours']]);
  assert.equal(state.root, null);
  assert.deepEqual(none.readinessRow(state), { ready: false, missing: "This kickflip has no tailnet adapter", fix: { text: 'Restore shared/tailscale.mjs' } });
});

test('the fake adapter keeps what it serves in its home, records each call, and names the node it was given', async () => {
  const home = tempDir('fake-tailnet-');
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    const fake = await import('./fake-tailnet.mjs');
    await assert.rejects(fake.address(), (e) => e.code === 'NO_TAILNET');
    fake.setNode({ login: 'love@github', addresses: ['100.81.98.101'], name: 'mac.ts.net', names: { '100.70.1.2': 'phone' } });
    assert.equal(await fake.address(), 'https://mac.ts.net');
    await fake.servePort(8500, 'http://127.0.0.1:4');
    await fake.servePort(8501, 'http://127.0.0.1:5');
    await fake.unservePort(8501);
    assert.deepEqual(await fake.servedPorts(), { 8500: 'http://127.0.0.1:4' });
    assert.equal(await fake.nodeName('100.70.1.2'), 'phone');
    assert.equal(fake.visitor({ headers: { 'tailnet-user-login': 'love@github' } }), 'love@github');
    fake.failServes(true);
    await assert.rejects(fake.servePort(8502, 'http://127.0.0.1:6'), /fake tailnet refused/);
    fake.failServes(false);
    assert.deepEqual(fake.calls(), ['serve 8500 http://127.0.0.1:4', 'serve 8501 http://127.0.0.1:5', 'unserve 8501', 'served', 'serve 8502 http://127.0.0.1:6']);
    assert.equal(fs.existsSync(path.join(home, 'tailnet.json')), true);
  } finally { process.env.HOME = previous; }
});
