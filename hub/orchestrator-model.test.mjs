// docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md: every board's session runs on Hub settings'
// Orchestrators, and no board overrides it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('orchestrator-model-'));
process.env.HOME = home;
const { readOrchestratorModel, setOrchestratorModel, setThinking } = await import('../shared/hub-settings.mjs');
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

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("a start passes the level picked for the orchestrator's own model, and no --effort when none is", async () => {
  const effort = (argv) => (argv.includes('--effort') ? argv[argv.indexOf('--effort') + 1] : null);
  const start = () => effort(startArgv({ route: 'shop', name: 'Shop', first: undefined }));
  await setOrchestratorModel('sonnet', home);
  await setThinking('orchestrators', 'opus', 'max', home);
  await setThinking('builders', 'sonnet', 'low', home);
  assert.equal(start(), null, "neither the other model's level nor a builder's");
  await setThinking('orchestrators', 'sonnet', 'high', home);
  assert.equal(start(), 'high');
  assert.equal(effort(resumeArgv({ id: OLD, route: 'shop', name: 'Shop', prompt: undefined, background: false })), 'high');
  await setThinking('orchestrators', 'sonnet', 'default', home);
  assert.equal(start(), null);
});

test("Hub settings' Orchestrators takes opus or sonnet, and a refused value keeps the saved one", async () => {
  await setOrchestratorModel('sonnet', home);
  await assert.rejects(() => setOrchestratorModel('auto', home), { status: 400, message: 'orchestrator-model takes opus or sonnet' });
  assert.equal(readOrchestratorModel(home), 'sonnet');
});
