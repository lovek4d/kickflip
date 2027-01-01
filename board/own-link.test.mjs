// [An install's address is made when it is used](../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The tailnet adapter is chosen as shared/tailnet.mjs loads, so what reaches it is imported after.
process.env.KICKFLIP_TAILNET_ADAPTER = fileURLToPath(new URL('../shared/fake-tailnet.mjs', import.meta.url));
const tailnet = await import('../shared/fake-tailnet.mjs');
const { hubPath, setTailnet } = await import('../shared/tailnet.mjs');
const { setMainInstall } = await import('./install-link.mjs');
const { hubAddress } = await import('../shared/hub-call.mjs');

tailnet.setNode({ login: 'love@github', addresses: ['100.81.98.101'], name: 'mac.ts.net' });
await setTailnet(true, home);

test('a full address of the hub’s own pages is its path, and any other stays', async () => {
  assert.equal(await hubPath('https://mac.ts.net/b/x.html?q=1#a'), '/b/x.html?q=1#a');
  assert.equal(await hubPath(hubAddress('/b/')), '/b/');
  assert.equal(await hubPath(hubAddress('/b/').replace('127.0.0.1', 'localhost')), '/b/');
  for (const away of ['https://mac.ts.net:8501/', 'https://example.com/b/', 'prototype-a.html?q=1', '/b/']) assert.equal(await hubPath(away), away);
});

test('an install named by the hub’s own address is stored without a host', async () => {
  const site = fs.mkdtempSync(path.join(home, 'site-'));
  fs.mkdirSync(path.join(site, 'data'));
  const stored = async (install) => {
    await setMainInstall(site, { install });
    return JSON.parse(fs.readFileSync(path.join(site, 'data', 'main.json'), 'utf8')).install.url;
  };
  const ios = (manifest) => `itms-services://?action=download-manifest&url=${manifest}`;
  assert.equal(await stored(ios('https://mac.ts.net/b/installs/main/manifest.plist')), ios('/b/installs/main/manifest.plist'));
  assert.equal(await stored('https://mac.ts.net/b/installs/main/app.apk'), '/b/installs/main/app.apk');
  assert.equal(await stored('https://example.com/app.apk'), 'https://example.com/app.apk');
});
