// [A weekday digest goes only when it carries a new PR](../docs/adr/2026-12-21-1115-a-weekday-digest-goes-only-when-it-carries-a-new-pr.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { annReviewer, at, board, bobReviewer, home, hubReviewers, read, site, slackAnswered, slackOwed, write } from './board-fixture.mjs';

// Monday and the days after it, at 09:00 in America/Los_Angeles.
const MONDAY = '2026-11-02';
const morning = (date) => `${date}T17:00:00Z`;
const digests = () => site('orch', 'data', 'review-digests.json');

// The board's PRs open for review, each one's link already with Ann, so no link is owed.
async function waiting(...prs) {
  slackAnswered();
  assert.equal((await board('slack', 'set', '--timezone', 'America/Los_Angeles')).code, 0);
  hubReviewers('orch', annReviewer);
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: prs.map((pr) => ({ id: `A${pr}`, title: `PR ${pr}`, prs: [{ number: pr }] })) });
  write(site('orch', 'data', 'pr-slack.json'), Object.fromEntries(prs.map((pr) => [`o/r#${pr}`, { links: { Ann: { channel: 'D1', ts: '1.1', reactions: [] } }, replies: [] }])));
  write(at('kickflip', 'github-state.json'), { prs: Object.fromEntries(prs.map((pr) => [`o/r#${pr}`, { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED' }])) });
}
// Ann's digest of date, with a reply for each PR, all sent.
const digestOf = (date, ...prs) => ({ date, reviewer: 'Ann', channel: 'D1', ts: '2.1', replies: prs.map((pr) => ({ pr: `o/r#${pr}`, text: 'x', ts: '2.2' })) });
const ann = (date) => {
  const digest = slackOwed('reviewDigest', morning(date));
  const r = digest.reviewers.find((x) => x.name === 'Ann');
  return { due: digest.due, owed: r.owed, prs: r.items.map((i) => i.pr) };
};

test("a reviewer's first digest goes with every PR waiting on them", async () => {
  await waiting(1, 2);
  assert.deepEqual(ann(MONDAY), { due: true, owed: true, prs: ['o/r#1', 'o/r#2'] });
  // A thread opened with no digest is not one.
  write(digests(), { digests: [{ date: '2026-10-30', reviewer: 'Ann', channel: 'D1', ts: '1.0' }] });
  assert.equal(ann(MONDAY).owed, true);
});

test('no digest goes on a day with no PR the last one did not carry, however many wait', async () => {
  await waiting(1, 2);
  write(digests(), { digests: [digestOf(MONDAY, 1, 2, 3)] });
  assert.deepEqual(ann('2026-11-03'), { due: false, owed: false, prs: ['o/r#1', 'o/r#2'] });
});

test('one new PR brings a digest listing every waiting PR', async () => {
  await waiting(1, 2);
  write(digests(), { digests: [digestOf('2026-10-30', 2), digestOf(MONDAY, 1)] });
  assert.deepEqual(ann('2026-11-03'), { due: true, owed: true, prs: ['o/r#1', 'o/r#2'] });
});

test("a reply the last digest never sent did not carry its PR", async () => {
  await waiting(1);
  write(digests(), { digests: [{ ...digestOf(MONDAY), replies: [{ pr: 'o/r#1', text: 'x' }] }] });
  assert.equal(ann('2026-11-03').owed, true);
});

test("a reviewer's last digest is kept past the days the hub hears, so a quiet week does not send it again", async () => {
  await waiting(1);
  write(digests(), { digests: [digestOf('2026-10-20', 9), digestOf(MONDAY, 1)] });
  // Another reviewer's thread, opened two weeks later, drops the days no longer heard.
  const script = `import { digestSends } from ${JSON.stringify(new URL('./slack-store.mjs', import.meta.url).href)};
    await digestSends(${JSON.stringify(site('orch'))}, '2026-11-16', { name: '${bobReviewer.name}', items: [] }, 'D2');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(read(digests()).digests.map((d) => [d.reviewer, d.date]), [['Ann', MONDAY], ['Bob', '2026-11-16']]);
  assert.equal(ann('2026-11-17').owed, false);
});
