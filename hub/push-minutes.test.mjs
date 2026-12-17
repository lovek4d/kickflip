import { web, write, inProcessHub } from './hub-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-12-17-0500-no-board-pushes-when-it-goes-idle.md
test("Hub settings has no Idle notification: its route is gone and its data has no idle key", async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const post = await fetch(`${hub.base}/_hub/settings/idle-notification`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal(post.status, 404);
  const data = await (await fetch(`${hub.base}/_hub/api/settings`)).json();
  assert.equal('idle' in data, false);
});

// docs/adr/2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md
test("Hub settings' Push after N minutes reads 15, saves a step of 5 as pushMinutes and refuses another value", async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const saved = () => JSON.parse(fs.readFileSync(path.join(web, 'settings.json'), 'utf8')).pushMinutes;
  const post = (value) => fetch(`${hub.base}/_hub/settings/push-minutes`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: `value=${value}` });
  const shown = async () => (await (await fetch(`${hub.base}/_hub/api/settings`)).json()).pushAfter.minutes;

  assert.equal(await shown(), 15);
  const set = await post(30);
  assert.deepEqual([set.status, (await set.json()).pushAfter.minutes, saved()], [200, 30, 30]);
  const refused = await post(7);
  assert.deepEqual([refused.status, (await refused.json()).error, saved()], [400, 'push-minutes takes 5 to 240 minutes, in steps of 5', 30]);
});
