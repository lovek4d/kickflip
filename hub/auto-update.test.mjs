import { web, write, inProcessHub } from './hub-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-11-13-2345-a-checkbox-under-the-hubs-version-turns-auto-update-off.md
test('the auto update box is stored as autoUpdate: false, unset is on, and the hub page data carries it', async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const saved = () => JSON.parse(fs.readFileSync(path.join(web, 'settings.json'), 'utf8')).autoUpdate;
  const post = (value) => fetch(`${hub.base}/_hub/settings/auto-update`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ auto_update: value }) });
  const shown = async () => (await (await fetch(`${hub.base}/_hub/api/hub`)).json()).update;

  assert.equal((await shown()).auto, true);
  assert.equal((await post('off')).status, 200);
  assert.equal(saved(), false);
  assert.equal((await shown()).auto, false);
  assert.equal((await post('on')).status, 200);
  assert.equal(saved(), undefined);
  assert.equal((await shown()).auto, true);
});

// docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md
test("each answer of the hub page's and Hub settings' data, a save's included, is stamped higher than the last, and a save sends the stream's hub event while a refused one sends none", async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const get = async (p) => (await fetch(`${hub.base}${p}`)).json();
  const post = (p, body) => fetch(`${hub.base}${p}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const from = Date.now();
  const stamps = [(await get('/_hub/api/hub')).stamp, (await get('/_hub/api/settings')).stamp];
  const saved = await (await post('/_hub/settings/auto-update', { auto_update: 'off' })).json();
  assert.equal(saved.update.auto, false, 'the save answers with the hub page’s own data');
  stamps.push(saved.stamp, (await (await post('/_hub/settings/notifications', { set: 'weekends', value: 'on' })).json()).stamp, (await get('/_hub/api/hub')).stamp);
  assert.ok(stamps[0] >= from);
  assert.deepEqual(stamps, [...new Set(stamps)].sort((a, b) => a - b));

  const stop = new AbortController();
  const stream = (await fetch(`${hub.base}/_hub/stream`, { signal: stop.signal })).body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => stop.abort());
  let text = '';
  const heard = async (words) => {
    while (!text.includes(words)) {
      const { done, value } = await stream.read();
      assert.equal(done, false, `the stream ended before ${words}`);
      text += value;
    }
  };
  await heard('event: sidebar');
  text = '';
  assert.equal((await post('/_hub/settings/notifications', { snooze: '2000-01-01T00:00:00.000Z' })).status, 400);
  // A board's change goes down the same stream, so whatever the refusal sent would come before the save's.
  await post('/_hub/settings/auto-update', { auto_update: 'on' });
  await heard('event: hub');
  assert.equal(text.split('event: hub').length, 2);
});

// docs/adr/2026-11-16-0300-auto-restart-is-always-on-and-auto-update-is-the-only-update-setting.md
test('there is no auto restart setting: its route is gone and the hub reports none', async (t) => {
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const post = await fetch(`${hub.base}/_hub/settings/auto-restart`, { method: 'POST', headers: { accept: 'application/json' }, body: '' });
  assert.equal(post.status, 404);
  const update = (await (await fetch(`${hub.base}/_hub/api/hub`)).json()).update;
  assert.equal('restart' in update, false);
});
