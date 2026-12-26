import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoViews, runsViews } from './model-views.mjs';
import { BOARD_DEFAULT_BUILT_INS, DEFAULT_THINKING } from './hub-settings.mjs';

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("a row's second line says both levels on Auto and the fixed model's alone, and its sheet keeps both levels", () => {
  const thinking = { ...DEFAULT_THINKING, builders: { opus: 'high', sonnet: 'default' } };
  const builders = (claudeModel) => runsViews({ claudeModel, agentModel: 'auto', orchestratorModel: 'opus', thinking }).builders;
  assert.deepEqual(['auto', 'opus', 'sonnet'].map((m) => builders(m).sub), ['Auto · Opus high · Sonnet default', 'Opus · high', 'Sonnet · default']);
  assert.deepEqual(builders('sonnet').levels.map((l) => [l.label, l.value, l.action]), [['Opus thinking', 'high', '/_hub/settings/builders-opus-thinking'], ['Sonnet thinking', 'default', '/_hub/settings/builders-sonnet-thinking']]);
});

const mirror = (over) => autoViews({ ...BOARD_DEFAULT_BUILT_INS, ...over }).find((v) => v.name === 'linear_mirror').description;

test("Mirror Linear issues says what Off and On do, naming your issues only while Pull in issues is Assigned", () => {
  assert.equal(mirror({ linear_mirror: false, pull_issues: 'assigned' }), 'Responds on Linear only to comments that say kickflip or !kf.');
  for (const pull_issues of ['off', 'all']) assert.equal(mirror({ linear_mirror: true, pull_issues }), 'Mirrors each task’s conversation between Linear and kickflip.');
  assert.equal(mirror({ linear_mirror: true, pull_issues: 'assigned' }), 'Mirrors each task’s conversation between Linear and kickflip, on issues assigned to you.');
});
