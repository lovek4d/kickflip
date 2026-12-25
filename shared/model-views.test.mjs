import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoViews } from './model-views.mjs';
import { BOARD_DEFAULT_BUILT_INS } from './hub-settings.mjs';

const mirror = (over) => autoViews({ ...BOARD_DEFAULT_BUILT_INS, ...over }).find((v) => v.name === 'linear_mirror').description;

test("Mirror Linear issues says what Off and On do, naming your issues only while Pull in issues is Assigned", () => {
  assert.equal(mirror({ linear_mirror: false, pull_issues: 'assigned' }), 'Responds on Linear only to comments that say kickflip or !kf.');
  for (const pull_issues of ['off', 'all']) assert.equal(mirror({ linear_mirror: true, pull_issues }), 'Mirrors each task’s conversation between Linear and kickflip.');
  assert.equal(mirror({ linear_mirror: true, pull_issues: 'assigned' }), 'Mirrors each task’s conversation between Linear and kickflip, on issues assigned to you.');
});
