// docs/adr/2027-01-01-1410-run-release-script-is-the-one-session-permission.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { at, home, onHome, site, write } from './board-fixture.mjs';

test('the three rules whose switches went are taken out of the board folder’s settings, and every other rule stays', async (t) => {
  onHome(t);
  const folder = path.join(home, 'repo');
  const local = path.join(folder, '.claude', 'settings.local.json');
  const kept = ['Bash(.kickflip/release *)', 'Bash(npm test)', 'Bash(gh pr *)'];
  write(local, { env: { A: '1' }, permissions: { allow: ['Bash(gh pr create --draft *)', kept[0], 'Bash(gh pr review *)', kept[1], 'Bash(gh pr update-branch *)', kept[2]] } });
  write(at('kickflip', 'manifest.json'),{ sites: { orch: { dir: site('orch'), port: 1, cmd: ['node', '/x/board/server.mjs'], local: true, owner: { repo: folder } } } });
  const list = MIGRATIONS.filter((m) => m.id === 'pr-permissions');
  const run = () => runMigrations('board', { site: site('orch'), list, log: () => {}, error: (...said) => assert.fail(said.join(' ')) });
  assert.deepEqual(await run(), ['pr-permissions']);
  assert.deepEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { env: { A: '1' }, permissions: { allow: kept } });
});
