import { web, write, inProcessHub } from './hub-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-12-05-1700-the-idle-push-is-one-hub-setting-on-by-default.md
test("Hub settings' Idle notification is on until its box is cleared, saved as idleNotification: false", async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const saved = () => JSON.parse(fs.readFileSync(path.join(web, 'settings.json'), 'utf8')).idleNotification;
  const post = (body) => fetch(`${hub.base}/_hub/settings/idle-notification`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
  const shown = async () => (await (await fetch(`${hub.base}/_hub/api/settings`)).json()).idle.on;

  assert.equal(await shown(), true);
  const off = await post('');
  assert.deepEqual([off.status, (await off.json()).idle.on, saved()], [200, false, false]);
  const on = await post('value=on');
  assert.deepEqual([on.status, (await on.json()).idle.on, saved()], [200, true, undefined]);
});
