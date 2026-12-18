// A verified build sent to a PR on a board with PRs: its finish opens the draft PR, or a lander's pushes to the one
// already open, and the card stays In Review while GitHub hasn't read the PR yet, so no land pass reads it as a build
// left in Landing and relaunches a lander
// ([A PR GitHub hasn't read yet keeps its card In Review](../docs/adr/2026-12-15-1437-a-pr-github-hasnt-read-yet-keeps-its-card-in-review.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import * as store from './store.mjs';
import { landable } from './landable.mjs';
import { landingLine } from './runs.mjs';
import { fixesDue } from './ci-fix.mjs';
import { boardWith, home, at, site, write, read, commit, boardWorktree as worktree, launched, record, itemOf, remoteBoard, onHome, onOrch } from './board-fixture.mjs';

const lander = () => read(at('waves', 'w', 'agents', 'A1@lander.json'));
// The card as the board draws it, and whether the land pass would land it.
const shown = async () => {
  const card = await store.shownCard(site('orch'), 'w/A1');
  return { lane: card.lane, landable: (await landable(site('orch'))).map((c) => c.key) };
};

test('a PR a verified build opened, and the one a lander pushes to, keep the card In Review before GitHub reads them, with no land due', async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'call', 'w/A1', 'Kept the name')).code, 0);
  const handed = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(handed.code, 0, handed.err);
  const verified = await b('builder', 'verified', 'w/A1', '--title', 'feat(board): the work');
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /A1: judgment calls verified; draft PR #100 opened/);
  assert.deepEqual([itemOf().lane, itemOf().prs], ['review', [{ number: 100 }]]);
  // GitHub's state of the new PR isn't read yet: no github-state.json entry for it.
  assert.deepEqual(await shown(), { lane: 'review', landable: [] });

  // A lander takes the verified build, handed back and In Progress as the board leaves one it launches a lander for,
  // and pushes it to the open PR.
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === 'A1').lane = 'progress';
  write(at('waves', 'w', 'wave.json'), wave);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), handed_back: record().done });
  launched('orch', 'w/A1', 'lander');
  const started = await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander', '--phase', 'landing', '--progress', 'taking up the verified build');
  assert.equal(started.code, 0, started.err);
  const landed = await b('builder', 'done', 'w/A1', '--text', 'Landed it.');
  assert.equal(landed.code, 0, landed.err);
  assert.match(landed.out, /A1: pushed me\/orch\/a1 to PR #100/);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 1, 'no second PR');
  assert.equal(typeof lander().done, 'string', "the lander's own record closed");
  assert.deepEqual([itemOf().lane, await shown()], ['review', { lane: 'review', landable: [] }]);

  // Once GitHub reads it, the open draft keeps it there.
  write(at('kickflip', 'github-state.json'), { prs: { 'owner/project#100': { state: 'OPEN', isDraft: true } } });
  assert.deepEqual(await shown(), { lane: 'review', landable: [] });

  // Red CI on the ready PR, the card stored In Progress. Its land went to the PR, so it isn't left in Landing: no
  // lander and no wait on a check, and it sits In Review with a CI fix run due.
  write(at('kickflip', 'github-state.json'), { prs: { 'owner/project#100': { state: 'OPEN', isDraft: false, checks: { state: 'fail' }, failing: ['unit'], headRefOid: 'a'.repeat(40), headRefName: 'me/orch/a1' } } });
  const red = read(at('waves', 'w', 'wave.json'));
  red.items.find((i) => i.id === 'A1').lane = 'progress';
  write(at('waves', 'w', 'wave.json'), red);
  assert.deepEqual(await shown(), { lane: 'review', landable: [] });
  const card = await store.shownCard(site('orch'), 'w/A1');
  assert.deepEqual([card.waitsOn, card.land], [null, null]);
  assert.deepEqual(fixesDue([card], {}).map((d) => d.failing), [['unit']]);
});

test("a verified build pushed for its merge isn't left in Landing once its card is In Progress again", async (t) => {
  onHome(t);
  remoteBoard((dir) => ({ remote: dir }));
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the name')).code, 0);
  const handed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(handed.code, 0, handed.err);
  const verified = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /pushed me\/orch\/a1 for its merge/);

  // In Progress again, a lander's landing line the card's latest.
  await landingLine(site('orch'), 'w/A1');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === 'A1').lane = 'progress';
  write(at('waves', 'w', 'wave.json'), wave);
  assert.deepEqual((await landable(site('orch'))).map((c) => c.key), []);
});
