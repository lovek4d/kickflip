// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempDir } from './temp-dir.mjs';
import { addReviewer, editReviewer, enlistReviewers, pickedReviewers, readReviewerList, removeReviewer, reviewerListFile } from './reviewer-list.mjs';

test("a board's picks resolve through the list as it is read, in the list's order, an id the list lacks dropping out", async () => {
  const home = tempDir('reviewer-list-');
  assert.deepEqual(readReviewerList(home), []);
  const { entry: ann } = await addReviewer({ name: 'Ann', slack_user: 'U1', github: '' }, home);
  const { entry: bob } = await addReviewer({ name: 'Bob', github: 'bob' }, home);
  assert.deepEqual(readReviewerList(home), [ann, bob]);
  const cfg = { reviewer_picks: [bob.id, 'rgone', ann.id] };
  assert.deepEqual(pickedReviewers(cfg, readReviewerList(home)), [{ id: ann.id, name: 'Ann', slack_user: 'U1', dm: '', github: '' }, { id: bob.id, name: 'Bob', slack_user: '', dm: '', github: 'bob' }]);
  await editReviewer(ann.id, { github: 'ann' }, home);
  assert.equal(pickedReviewers(cfg, readReviewerList(home))[0].github, 'ann', 'an edit reaches the picks with no write to the board');
  await removeReviewer(ann.id, home);
  assert.deepEqual(pickedReviewers(cfg, readReviewerList(home)).map((r) => r.name), ['Bob']);
  assert.deepEqual(pickedReviewers({}, readReviewerList(home)), []);
});

test("enlisting a board's old reviewers matches each by name ignoring case and fills only what the entry lacks", async () => {
  const home = tempDir('reviewer-list-');
  const { entry: ann } = await addReviewer({ name: 'Ann', slack_user: 'U1', github: '' }, home);
  const { ids } = await enlistReviewers([{ name: 'ANN', slack_user: 'U9', github: 'ann', dm: 'D1' }, { name: ' Cy ', slack_user: 'U3' }, { name: 'cy', github: 'cy' }], home);
  const list = readReviewerList(home);
  assert.deepEqual(list.map(({ id, ...r }) => r), [{ name: 'Ann', slack_user: 'U1', github: 'ann', dm: 'D1' }, { name: 'Cy', slack_user: 'U3', github: 'cy' }]);
  assert.deepEqual(ids, [ann.id, list[1].id, list[1].id]);
  assert.deepEqual(JSON.parse(fs.readFileSync(reviewerListFile(home), 'utf8')), { reviewers: list });
});

test('an edit keeps the id and DM, and refuses a name another reviewer has or an entry left with no Slack or GitHub', async () => {
  const home = tempDir('reviewer-list-');
  await enlistReviewers([{ name: 'Ann', slack_user: 'U1', github: 'ann', dm: 'D1' }], home);
  const [ann] = readReviewerList(home);
  await addReviewer({ name: 'Bob', slack_user: 'U2' }, home);
  const { entry, before } = await editReviewer(ann.id, { name: 'Ann Lee', slack_user: 'W4' }, home);
  assert.deepEqual([entry, before.name], [{ id: ann.id, name: 'Ann Lee', slack_user: 'W4', github: 'ann', dm: 'D1' }, 'Ann']);
  await assert.rejects(editReviewer(ann.id, { name: 'bob' }, home), /already have bob/);
  await assert.rejects(editReviewer(ann.id, { slack_user: '', github: '' }, home), /needs a Slack member ID or a GitHub login/);
  await assert.rejects(editReviewer(ann.id, { github: '-x' }, home), /github must be a GitHub login/);
  assert.equal(readReviewerList(home)[0].name, 'Ann Lee', 'a refused edit writes nothing');
});
