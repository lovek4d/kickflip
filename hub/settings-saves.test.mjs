// docs/adr/2026-12-24-0951-every-setting-change-is-an-audit-line-kept-for-good.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inProcessHub, web, write } from './hub-fixture.mjs';
import { HUB, OWNER, actorNow, asActor } from '../board/actor.mjs';
import { boardAudit, hubAudit } from '../shared/audit.mjs';
import { readSettingLines } from '../shared/setting-audit.mjs';
import { savedByOwner } from './settings-saves.mjs';

test("a change on Hub settings is the owner's, and what the hub does over it is the hub's", async (t) => {
  const dir = path.join(web, 'sites', 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/items.json' });
  write(path.join(dir, 'data', 'items.json'), { title: 'Shop', items: [] });
  write(path.join(web, 'secrets.json'), { linear: { key: 'lin_api_x', workspace: 'Acme' } });
  const hub = await inProcessHub(t);
  const post = async (name, body) => {
    const r = await fetch(`${hub.base}/_hub/settings/${name}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
    assert.equal(r.status, 200, await r.text());
  };
  // A board on Linear, which the hub moves off it once the key goes.
  write(path.join(web, 'manifest.json'), { sites: { shop: { dir, cmd: ['node', '/k/board/server.mjs', dir], title: 'Shop' } } });
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/items.json', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Shop' } });
  await post('tasks-in-progress', 'value=7');
  await post('resume-up-to', 'value=200');
  await post('auto-merge', 'value=on');
  await post('linear', 'remove=1');
  const said = (log) => readSettingLines(log).map(({ at, call, ...e }) => e).filter((e) => e.setting !== 'push key');
  assert.deepEqual(said(hubAudit()), [
    { setting: 'tasksInProgress', new: 7, actor: OWNER },
    { setting: 'resumeUpTo', new: 200, actor: OWNER },
    { setting: 'boardDefaults.auto_merge', new: true, boards: ['/shop'], actor: OWNER },
    { setting: 'linear key', change: 'removed', workspace: 'Acme', actor: OWNER },
  ]);
  const [fell] = said(boardAudit(dir));
  assert.deepEqual([fell.setting, fell.old.source, fell.new, fell.actor], ['tickets', 'linear', undefined, HUB]);
});

test('only a settings path runs as the owner', () => {
  const at = (pathname) => asActor(HUB, () => savedByOwner({ pathname }, actorNow));
  assert.deepEqual([at('/_hub/settings/tasks-in-progress'), at('/_hub/route'), at('/_hub/api/settings')], [OWNER, HUB, HUB]);
});
