// [A task's merge mark owes a PR's merged reaction for a week](../docs/adr/2026-12-29-1310-a-tasks-merge-mark-owes-a-prs-merged-reaction-for-a-week.md)
// [A reopened task's merged PR is in no digest](../docs/adr/2026-12-30-2150-a-reopened-tasks-merged-pr-is-in-no-digest.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annReviewer, at, board, hubReviewers, site, slackAnswered, slackOwed, write } from './board-fixture.mjs';
import { recordReaction } from './slack-store.mjs';

const now = '2026-11-20T17:00:00Z';
const daysAgo = (days) => new Date(Date.parse(now) - days * 86400000).toISOString();
const due = () => slackOwed('reviewDue', now).reactions.map((r) => [r.pr, r.reply ?? 'link', r.kind]);
const done = (id, pr, mergedAt) => ({ id, title: id, lane: 'done', closed_at: daysAgo(1), prs: [{ number: pr, ...(mergedAt ? { merged_at: mergedAt } : {}) }] });
const archived = (item) => ({ key: `w/${item.id}`, file: 'w', closed_at: item.closed_at, archived_at: daysAgo(0), item, questions: [], asks: [] });
const sent = (ts, reactions = []) => ({ channel: 'D1', ts, reactions });
// The hub's last read of each PR, from before the task went Done.
const open = { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED' };

async function slackOn() {
  slackAnswered();
  assert.equal((await board('slack', 'set', '--timezone', 'America/Los_Angeles')).code, 0);
  hubReviewers('orch', annReviewer);
  write(site('orch', 'data', 'review-digests.json'), {});
}

test("a PR kickflip merged owes merged on its link and its digest reply once each, beside approved, while the hub's read still says open", async () => {
  await slackOn();
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [done('A1', 1, daysAgo(1))] });
  write(site('orch', 'data', 'pr-slack.json'), { 'o/r#1': {
    links: { Ann: sent('1.1', [{ kind: 'approved', name: 'white_check_mark' }]) },
    replies: [{ id: 'digest-2026-11-18', text: 'One', to: { Ann: sent('1.2') } }],
  } });
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': { ...open, reviewDecision: 'APPROVED' } } });
  const owed = slackOwed('reviewDue', now).reactions;
  assert.deepEqual(owed.map((r) => [r.reply ?? 'link', r.kind]), [['link', 'merged'], [0, 'merged']]);
  for (const reaction of owed) await recordReaction(site('orch'), reaction);
  assert.deepEqual(due(), []);
});

test('a merge mark owes merged for seven days, and a merge GitHub read owes it whenever it was', async () => {
  await slackOn();
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [
    done('week', 1, daysAgo(7)), done('older', 2, daysAgo(8)), done('untimed', 3, true), done('github', 4, daysAgo(30)),
  ] });
  write(site('orch', 'data', 'pr-slack.json'), Object.fromEntries([1, 2, 3, 4].map((pr) => [`o/r#${pr}`, { links: { Ann: sent(`${pr}.1`) }, replies: [] }])));
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': open, 'o/r#2': open, 'o/r#3': open, 'o/r#4': { state: 'MERGED' } } });
  assert.deepEqual(due(), [['o/r#1', 'link', 'merged'], ['o/r#4', 'link', 'merged']]);
});

test("a reopened task's merged PR is in no digest and owed no link, however long ago it merged", async () => {
  await slackOn();
  // Reopened for a second PR: the first merged 30 days ago, and its saved read never moved on from open.
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [{ id: 'A1', title: 'A1', lane: 'progress', prs: [{ number: 1, merged_at: daysAgo(30) }, { number: 2 }] }] });
  write(site('orch', 'data', 'pr-slack.json'), {});
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': open, 'o/r#2': open } });
  assert.deepEqual(slackOwed('reviewDigest', now).reviewers.map((r) => r.items.map((i) => i.pr)), [['o/r#2']]);
  assert.deepEqual(slackOwed('reviewDue', now).links.map((l) => l.pr), ['o/r#2']);
});

test('an archived task owes merged for a merge of the last seven days, and nothing for an older one', async () => {
  await slackOn();
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [] });
  write(site('orch', 'data', 'done-archive.json'), { cards: [archived(done('recent', 1, daysAgo(2))), archived(done('older', 2, daysAgo(8)))] });
  write(site('orch', 'data', 'pr-slack.json'), Object.fromEntries([1, 2].map((pr) => [`o/r#${pr}`, { links: { Ann: sent(`${pr}.1`) }, replies: [] }])));
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': open, 'o/r#2': { ...open, reviewDecision: 'APPROVED' } } });
  assert.deepEqual(due(), [['o/r#1', 'link', 'merged']]);
});
