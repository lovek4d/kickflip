// docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md: every board's session runs on Hub settings'
// Orchestrators, and no board overrides it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('orchestrator-model-'));
process.env.HOME = home;
const { readOrchestratorModel, setOrchestratorModel } = await import('../shared/hub-settings.mjs');
const { startArgv, resumeArgv } = await import('./sessions.mjs');
const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const OLD = '11111111-1111-1111-1111-111111111111';
const flag = (argv) => argv[argv.indexOf('--model') + 1];

test("every start and resume runs on Hub settings' Orchestrators, Opus until it says Sonnet, whatever model a caller passes", async () => {
  for (const value of ['opus', 'sonnet']) {
    await setOrchestratorModel(value, home);
    const other = value === 'opus' ? 'sonnet' : 'opus';
    assert.equal(flag(startArgv({ route: 'shop', name: 'Shop', model: other })), value);
    assert.equal(flag(resumeArgv({ id: OLD, route: 'shop', name: 'Shop', model: other, background: false })), value);
  }
  fs.rmSync(web('settings.json'));
  assert.equal(flag(startArgv({ route: 'shop', name: 'Shop' })), 'opus');
});

test("Hub settings' Orchestrators takes opus or sonnet, and a refused value keeps the saved one", async () => {
  await setOrchestratorModel('sonnet', home);
  await assert.rejects(() => setOrchestratorModel('auto', home), { status: 400, message: 'orchestrator-model takes opus or sonnet' });
  assert.equal(readOrchestratorModel(home), 'sonnet');
});
