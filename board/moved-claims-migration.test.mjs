// docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { onHome, site, write } from './board-fixture.mjs';

test('a claim with no time of its own is kept only while the process it names is one launched as it was written', async (t) => {
  onHome(t);
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  const claim = (name) => site('orch', 'data', 'launches', name);
  write(claim('live'), { owner: process.pid, pid: child.pid, agent: true });
  // As one copied from another host: written long after the process that has its pid here started.
  write(claim('moved'), { owner: process.pid, pid: child.pid, agent: true });
  const later = new Date(Date.now() + 3_600_000);
  fs.utimesSync(claim('moved'), later, later);
  write(claim('under-way'), { owner: process.pid });
  write(claim('timed'), { owner: 1, pid: 2 ** 22 + 7, at: new Date().toISOString() });
  const list = MIGRATIONS.filter((m) => m.id === 'moved-claims');
  const ran = await runMigrations('board', { site: site('orch'), list, log: () => {}, error: (...said) => assert.fail(said.join(' ')) });
  assert.deepEqual([ran, fs.readdirSync(site('orch', 'data', 'launches')).sort()], [['moved-claims'], ['live', 'timed']]);
});
