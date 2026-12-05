import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { BoardError } from './checks.mjs';

// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md
test("Publish's POST starts the card's publish and answers at once; a page it refuses is a 400 with the reason", async (t) => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'app');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'App', items: 'data/items.json', slug: 'app' }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ title: 'App', items: [{ id: 'T-1', title: 'Flow' }] }));
  const asked = [];
  let finish;
  const publish = async (at, key, link) => {
    if (link === 'visuals/T-1/nope.html') throw new BoardError('no artifact at visuals/T-1/nope.html');
    asked.push([at, key, link]);
    return { done: new Promise((resolve) => { finish = resolve; }) };
  };
  const { base } = await startBoard(t, { site, publish });
  const post = async (body) => { const r = await fetch(`${base}/api/artifact-publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  assert.deepEqual(await post({ key: 'app/T-1', link: 'visuals/T-1/flow.html' }), [202, { ok: true }], 'it answers before the publish ends');
  assert.deepEqual(asked, [[site, 'app/T-1', 'visuals/T-1/flow.html']]);
  finish();
  assert.deepEqual(await post({ key: 'app/T-1', link: 'visuals/T-1/nope.html' }), [400, { error: 'no artifact at visuals/T-1/nope.html' }]);
});
