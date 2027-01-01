import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchPR, fetchPRs, prForReview, reportOf, reviewsSince, checksPassed, githubLogin, fromOutside, PR_VIEW_FIELDS, PR_BATCH } from './pr-report.mjs';
import { fakeGh, prView, writePR, writePRFiles, writeMergeBase, writeUser, writeIssueComments, writeIssueFeed, writeReviewComments, writeReviews,writeRate, writeTimeout, writeOpen, calls, queried } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const home = tempDir('pr-report-');
const priorHome = process.env.HOME;
const priorPath = process.env.PATH;
process.env.HOME = home;
const { checkGitHub } = await import('./github.mjs');
const { listBoards, linksOf } = await import('./boards.mjs');
let dir;
const since = '2026-10-23T10:00:00Z';
const input = { repo: 'o/r', pr: 7, since };
const comment = (id, login, at, body = `Comment ${id}`) => ({ id, user: { login }, created_at: at, body, html_url: `https://github.com/o/r/issues/7#issuecomment-${id}` });
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const manifestOf = (specs) => ({ sites: Object.fromEntries(specs.map(({ route, login, prs, repo = 'o/r' }) => {
  const site = path.join(dir, route);
  write(path.join(site, 'board.json'), { items: 'data/items.json', slug: route, github_login: login });
  write(path.join(site, 'data/items.json'), { repo, items: prs.map(({ pr, ...rest }) => ({ id: `A${pr}`, prs: [{ number: pr }], ...rest })) });
  return [route, { dir: site, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] }];
})) });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(home, 'fixture-'));
  process.env.PATH = `${fakeGh(dir)}:${priorPath}`;
  fs.rmSync(path.join(home, '.claude/kickflip'), { recursive: true, force: true });
  writePR(dir, 7, prView());
});
after(() => {
  process.env.HOME = priorHome;
  process.env.PATH = priorPath;
  fs.rmSync(home, { recursive: true, force: true });
});

// [Only a repo's owner, members and collaborators wake an agent from GitHub](../docs/adr/2027-01-01-1445-only-a-repos-own-people-wake-an-agent-from-github.md)
test('only an owner, a member or a collaborator of a repo is not from outside it', () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) assert.equal(fromOutside(association), false, association);
  for (const association of ['CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', 'NONE', null, undefined]) assert.equal(fromOutside(association), true, String(association));
});

test("a PR's report marks an outsider's comment and review, never the owner's or Codex's bot", async () => {
  const by = (c, author_association) => ({ ...c, author_association });
  writeIssueComments(dir, 7, [
    by(comment(1, 'owner', '2026-10-23T11:00:00Z'), 'NONE'),
    by(comment(2, 'chatgpt-codex-connector[bot]', '2026-10-23T11:01:00Z'), 'NONE'),
    by(comment(3, 'codex-fan', '2026-10-23T11:02:00Z'), 'NONE'),
    by(comment(4, 'ann', '2026-10-23T11:03:00Z'), 'MEMBER'),
  ]);
  writeReviewComments(dir, 7, [by({ ...comment(5, 'mallory', '2026-10-23T11:04:00Z'), path: 'app.mjs', line: 1 }, null)]);
  writeReviews(dir, 7, [{ id: 6, user: { login: 'mallory' }, author_association: 'CONTRIBUTOR', submitted_at: '2026-10-23T11:05:00Z', body: 'LGTM', state: 'APPROVED' }]);
  const report = reportOf(await fetchPR({ ...input, login: 'owner' }), { ...input, me: 'owner' });
  assert.deepEqual(report.events.map((e) => [e.id, e.who, Boolean(e.outsider)]),
    [[1, 'user', false], [2, 'codex', false], [3, 'reviewer', true], [4, 'reviewer', false], [5, 'reviewer', true], [6, 'reviewer', true]]);
});

test('labels and maps each REST event shape, drops Claude and bots, and merges by string time', async () => {
  writeIssueComments(dir, 7, [
    { ...comment(1, 'owner', '2026-10-23T11:00:00Z'), body: 'Ask Claude to look' },
    comment(2, 'owner', '2026-10-23T11:01:00Z', '🤖 Done\n\n<!-- claude-bridge -->'),
    comment(3, 'chatgpt-codex-connector[bot]', '2026-10-23T11:02:00Z'),
    comment(4, 'renovate[bot]', '2026-10-23T11:03:00Z'),
    comment(5, 'linear', '2026-10-23T11:04:00Z'),
    comment(6, 'linear-app', '2026-10-23T11:05:00Z'),
    comment(7, 'ann', '2026-10-23T11:06:00Z'),
  ]);
  writeReviewComments(dir, 7, [{ ...comment(8, 'bea', '2026-10-23T11:00:30Z'), path: 'app.mjs', line: 12, in_reply_to_id: 88 }]);
  writeReviews(dir, 7, [{ id: 9, user: { login: 'ann' }, submitted_at: '2026-10-23T11:00:15Z', body: '', state: 'APPROVED' }]);
  const fetched = await fetchPR({ ...input, login: 'owner' });
  const copy = structuredClone(fetched);
  const report = reportOf(fetched, { ...input, me: 'owner' });
  assert.deepEqual(report.events, [
    { kind: 'issue_comment', id: 1, login: 'owner', at: '2026-10-23T11:00:00Z', body: 'Ask Claude to look', url: comment(1).html_url, who: 'user' },
    { kind: 'review', id: 9, login: 'ann', at: '2026-10-23T11:00:15Z', body: '', state: 'APPROVED', url: null, who: 'reviewer' },
    { kind: 'review_comment', id: 8, login: 'bea', at: '2026-10-23T11:00:30Z', body: 'Comment 8', path: 'app.mjs', line: 12, in_reply_to: 88, review_id: null, url: comment(8).html_url, who: 'reviewer' },
    { kind: 'issue_comment', id: 3, login: 'chatgpt-codex-connector[bot]', at: '2026-10-23T11:02:00Z', body: 'Comment 3', url: comment(3).html_url, who: 'codex' },
    { kind: 'issue_comment', id: 7, login: 'ann', at: '2026-10-23T11:06:00Z', body: 'Comment 7', url: comment(7).html_url, who: 'reviewer' },
  ]);
  assert.deepEqual(fetched, copy);
});

test('strictly filters since as a string, ignores unsubmitted reviews, and encodes endpoint since', async () => {
  writeIssueComments(dir, 7, [comment(1, 'ann', '2026-10-23T09:59:59Z'), comment(2, 'ann', since), comment(3, 'ann', '2026-10-23T10:00:00.999Z'), comment(4, 'ann', '2026-10-23T10:00:01Z')]);
  writeReviews(dir, 7, [{ id: 5, user: { login: 'ann' }, submitted_at: null }]);
  const report = reportOf(await fetchPR(input), { ...input, me: 'owner' });
  assert.deepEqual(report.events.map((e) => e.id), [4]);
  assert.deepEqual(calls(dir).sort(), [
    ['pr', 'view', '7', '--repo', 'o/r', '--json', PR_VIEW_FIELDS],
    ['api', '--paginate', '--slurp', `repos/o/r/issues/7/comments?since=${encodeURIComponent(since)}`],
    ['api', '--paginate', '--slurp', `repos/o/r/pulls/7/comments?since=${encodeURIComponent(since)}`],
    ['api', '--paginate', '--slurp', 'repos/o/r/pulls/7/reviews'],
  ].sort());
});

test('state fields follow null fallthrough, and failing and pending read each check one way, as the badge counts do', () => {
  const view = prView({ head: '1234567890abcdef', isDraft: true, reviewDecision: '', statusCheckRollup: [
    { name: 'failure', conclusion: 'FAILURE', status: 'COMPLETED' },
    { name: 'error', conclusion: 'ERROR', status: 'COMPLETED' },
    { context: 'legacy', state: 'ERROR' }, { context: 'waiting', state: 'PENDING' },
    { name: 'null conclusion', conclusion: null, state: 'FAILURE' },
    { name: 'empty conclusion', conclusion: '', state: 'FAILURE' },
    { name: '', context: 'fallback', conclusion: 'FAILURE' },
    { name: 'running', status: 'IN_PROGRESS' }, { name: 'blank status', status: '' }, { name: 'null status', status: null },
  ] });
  const report = reportOf({ view, issueComments: [], reviewComments: [], reviews: [] }, { pr: '7', since, me: 'owner' });
  assert.deepEqual(report, { pr: 7, state: 'OPEN', isDraft: true, reviewDecision: '', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', head: '1234567890', failing: ['failure', 'error', 'legacy', 'null conclusion', 'empty conclusion', 'fallback'], pending: 2, events: [],
    title: null, additions: null, deletions: null, files: null, approved: false,
    url: null, mergedAt: null, headRefName: null, headRefOid: '1234567890abcdef', baseRefName: null, baseTip: null, updatedAt: null, checks: { total: 10, fail: 6, pending: 2, state: 'fail' }, reviews: {} });
  const missing = reportOf({ view: {}, issueComments: [{ user: { login: 'ann' }, created_at: '2026-10-23T11:00:00Z' }], reviewComments: [{ created_at: '2026-10-23T12:00:00Z' }], reviews: [{ submitted_at: '2026-10-23T13:00:00Z' }] }, { ...input, me: 'owner' });
  assert.equal(missing.head, null);
  assert.equal(missing.state, null);
  assert.deepEqual(missing.events[0], { kind: 'issue_comment', id: null, login: 'ann', at: '2026-10-23T11:00:00Z', body: null, url: null, who: 'reviewer', outsider: true });
  assert.deepEqual(missing.events[1], { kind: 'review_comment', id: null, login: null, at: '2026-10-23T12:00:00Z', body: null, path: null, line: null, in_reply_to: null, review_id: null, url: null, who: 'reviewer', outsider: true });
  assert.equal(missing.events[2].state, null);
});

test('view failure and unreadable JSON name repo and PR; a failed list throws too', async () => {
  writePR(dir, 7, { fail: true });
  await assert.rejects(fetchPR(input), /^Error: o\/r#7: no fixture for:/);
  fs.writeFileSync(path.join(dir, 'pr/7.json'), 'not json');
  await assert.rejects(fetchPR(input), /^Error: o\/r#7: unreadable output/);
  writePR(dir, 7, prView());
  writeIssueComments(dir, 7, []);
  writeReviewComments(dir, 7, []);
  writeReviews(dir, 7, { fail: true });
  await assert.rejects(fetchPR(input), /^Error: o\/r#7: no fixture for:/);
  writeReviews(dir, 7, []);
  writeIssueComments(dir, 7, { fail: true });
  await assert.rejects(fetchPR(input), /^Error: o\/r#7: no fixture for:/);
  const fetched = await fetchPR({ ...input, comments: false });
  assert.deepEqual([fetched.issueComments, fetched.reviewComments, fetched.reviews], [[], [], []]);
});

test('a configured board login labels posts, and the check never asks gh api user', async () => {
  const manifest = manifestOf([{ route: 'configured', login: 'owner', prs: [{ pr: 7, gh_since: since }] }]);
  writeIssueComments(dir, 7, [comment(1, 'owner', '2026-10-23T11:00:00Z', '<!-- claude-bridge -->')]);
  const poll = await checkGitHub({ every: 15, manifest });
  assert.deepEqual(poll.failed, []);
  assert.deepEqual(poll.checked, ['configured']);
  assert.ok(!calls(dir).some((a) => a[1] === 'user'));
  const waiting = () => listBoards(manifest)[0].files[0].itemFile.items[0].pr_comments?.map((c) => c.id);
  assert.equal(waiting(), undefined);
  writeIssueComments(dir, 7, [comment(2, 'owner', '2026-10-23T11:01:00Z', 'claude, look')]);
  await checkGitHub({ every: 15, manifest });
  assert.deepEqual(waiting(), [2]);
});

test('unconfigured boards take the login from the repos\' query, and an empty manifest runs no gh', async () => {
  const manifest = manifestOf([{ route: 'first', prs: [{ pr: 7 }, { pr: 8 }] }, { route: 'second', login: 'invalid login', prs: [{ pr: 7 }] }]);
  writePR(dir, 8, prView());
  writeUser(dir, { login: 'owner' });
  assert.equal(listBoards(manifest)[1].githubLogin, null);
  const poll = await checkGitHub({ every: 5, manifest });
  assert.deepEqual(poll.failed, []);
  assert.deepEqual(poll.checked, ['first', 'second']);
  assert.deepEqual(poll.rate, { remaining: 4990, resetAt: '2026-10-23T12:00:00Z' });
  assert.deepEqual(queried(dir), [[], ['o/r#7', 'o/r#8']]);
  assert.equal(calls(dir).length, 2);
  await checkGitHub({ every: 5, manifest });
  assert.equal(queried(dir).length, 4);
  fs.unlinkSync(path.join(dir, 'calls.jsonl'));
  assert.equal((await checkGitHub({ every: 5, manifest: {} })).rate, null);
  assert.deepEqual(calls(dir), []);
  // A board with a repo and no PR still asks for its repo's open PRs (hub/github.mjs linkHandPRs).
  await checkGitHub({ every: 5, manifest: manifestOf([{ route: 'idle', prs: [] }]) });
  assert.deepEqual(queried(dir), [[]]);
  assert.equal(calls(dir).length, 1);
});

test('a failed query is reported once and reaches no board; a PR GitHub can\'t resolve leaves only its boards unreached', async () => {
  const manifest = manifestOf([{ route: 'first', prs: [{ pr: 7 }] }, { route: 'second', prs: [{ pr: 8 }] }, { route: 'configured', login: 'owner', prs: [{ pr: 7 }] }]);
  writeUser(dir, { login: 'owner' });
  writeRate(dir, { fail: true });
  const poll = await checkGitHub({ every: 5, manifest });
  assert.equal(poll.failed.length, 1);
  assert.ok(!poll.failed[0].includes('\n'));
  assert.deepEqual(poll.checked, []);
  assert.equal(poll.watched, 2);
  assert.equal(poll.rate, null);
  assert.ok(!fs.existsSync(path.join(dir, 'first/data/checked.json')));
  writeRate(dir, { remaining: 900, resetAt: '2026-10-23T12:00:00Z' });
  const partial = await checkGitHub({ every: 5, manifest });
  assert.deepEqual(partial.failed, ['o/r#8: Could not resolve to a PullRequest with the number of 8.']);
  assert.deepEqual(partial.checked, ['first', 'configured']);
  assert.equal(partial.rate.remaining, 900);
  assert.equal(await githubLogin(), 'owner');
});

test('cards on several boards share one read of their PR while different logins label its comments independently', async () => {
  const manifest = manifestOf([
    { route: 'owner', login: 'owner', prs: [{ pr: 7, gh_since: '2026-10-23T10:30:00Z' }] },
    { route: 'shared', login: 'owner', prs: [{ pr: 7, gh_since: since }] },
    { route: 'other', login: 'other', prs: [{ pr: 7, gh_since: since }] },
  ]);
  writeIssueComments(dir, 7, [comment(1, 'owner', '2026-10-23T11:00:00Z', '<!-- claude-bridge -->')]);
  const poll = await checkGitHub({ every: 5, manifest });
  const waiting = () => listBoards(manifest).map((b) => [b.route, b.files[0].itemFile.items[0].pr_comments?.length ?? 0]);
  assert.deepEqual(waiting(), [['owner', 0], ['shared', 0], ['other', 1]]);
  assert.equal(poll.watched, 1);
  assert.deepEqual(queried(dir), [[], ['o/r#7']]);
  await checkGitHub({ every: 5, manifest });
  assert.deepEqual(waiting(), [['owner', 0], ['shared', 0], ['other', 1]]);
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
test("every review, comment and issue a GitHub read returns says whether it is kickflip's own: one of its logins' with the marker", async () => {
  const at = '2026-10-23T11:00:00Z';
  const mark = 'Done\n\n<!-- claude-bridge -->';
  const three = (id) => [comment(id, 'owner', at, mark), comment(id + 1, 'owner', at), comment(id + 2, 'ann', at, mark)];
  writeUser(dir, { login: 'owner' });
  writeIssueComments(dir, 7, three(1));
  writeReviewComments(dir, 7, three(11).map((c) => ({ ...c, path: 'app.mjs' })));
  writeReviews(dir, 7, three(21).map((r) => ({ ...r, submitted_at: at, state: 'COMMENTED' })));
  writePRFiles(dir, 7, []);
  writeMergeBase(dir, 7, 'base');
  const want = [true, false, false];
  const ours = (list) => list.map((e) => e.ours);
  const shown = ({ issueComments, reviewComments, reviews }) => [issueComments, reviewComments, reviews].map(ours);
  assert.deepEqual(shown(await fetchPR(input)), [want, want, want]);
  assert.deepEqual(shown(await fetchPR({ ...input, login: 'ann' })), [[false, false, true], [false, false, true], [false, false, true]], "the board's own login");
  writeIssueFeed(dir, 'o/r', [{ number: 3, title: 'Ours', url: 'https://github.com/o/r/issues/3', createdAt: at, author: { login: 'owner' }, body: mark, comments: three(31) },
    { number: 4, title: 'Theirs', url: 'https://github.com/o/r/issues/4', createdAt: at, author: { login: 'owner' }, body: 'By hand', comments: [] }]);
  const feeds = [{ repo: 'o/r', since }];
  const all = await fetchPRs([{ repo: 'o/r', pr: 7 }], [], [], feeds);
  assert.deepEqual(shown(all.results[0]), [want, want, want]);
  assert.deepEqual(all.feeds['o/r'].map((i) => [i.ours, ours(i.comments)]), [[true, want], [false, []]]);
  const both = await fetchPRs([{ repo: 'o/r', pr: 7 }], [], [], feeds, ['ann']);
  assert.deepEqual(shown(both.results[0])[0], [true, false, true], "a board's login beside the query's own");
  const byLogin = (list) => list.map((e) => [e.kind, e.login, e.ours]).sort();
  const expected = (kinds) => kinds.flatMap((kind) => [[kind, 'ann', false], [kind, 'owner', false], [kind, 'owner', true]]).sort();
  assert.deepEqual(byLogin(await reviewsSince(input)), expected(['comment', 'comment', 'review']));
  assert.deepEqual(byLogin((await prForReview({ repo: 'o/r', pr: 7, login: undefined })).said), expected(['comment', 'inline', 'review']));
  writeIssueComments(dir, 7, []); writeReviewComments(dir, 7, []); writeReviews(dir, 7, []);
  fs.unlinkSync(path.join(dir, 'calls.jsonl'));
  await fetchPR(input);
  assert.ok(!calls(dir).some((a) => a[1] === 'user'), 'with no marked post, no login is looked up');
});

test('fetchPRs reads a batch of PRs in one GraphQL query, in the shapes reportOf reads, with the login and points left', async () => {
  writeUser(dir, { login: 'owner' });
  writeRate(dir, { remaining: 4321, resetAt: '2026-10-23T12:00:00Z' });
  writePR(dir, 'o/site#3', prView({ isDraft: true, failing: ['lint'], title: 'Fix limiter', additions: 84, deletions: 12, changedFiles: 5,
    latestReviews: { nodes: [{ state: 'COMMENTED' }, { state: 'APPROVED' }] } }));
  writeIssueComments(dir, 7, [
    comment(1, 'owner', '2026-10-23T11:00:00Z', 'kickflip please'),
    comment(2, 'owner', '2026-10-23T11:01:00Z', '🤖 Done\n\n<!-- claude-bridge -->'),
    comment(3, 'chatgpt-codex-connector[bot]', '2026-10-23T11:02:00Z'),
    comment(4, 'renovate[bot]', '2026-10-23T11:03:00Z'),
    comment(5, 'linear', '2026-10-23T11:04:00Z'),
    comment(6, 'ann', '2026-10-23T09:00:00Z'),
  ]);
  writeReviewComments(dir, 7, [{ ...comment(8, 'bea', '2026-10-23T11:00:30Z'), path: 'app.mjs', line: 12, in_reply_to_id: 88 }]);
  writeReviews(dir, 7, [{ id: 9, user: { login: 'ann' }, submitted_at: '2026-10-23T11:00:15Z', body: '', state: 'APPROVED' }]);
  const { login, rate, results } = await fetchPRs([{ repo: 'o/r', pr: 7 }, { repo: 'o/site', pr: 3 }]);
  assert.equal(login, 'owner');
  assert.deepEqual(rate, { remaining: 4321, resetAt: '2026-10-23T12:00:00Z' });
  assert.deepEqual(queried(dir), [[], ['o/r#7', 'o/site#3']]);
  assert.equal(calls(dir).length, 2);
  const report = reportOf(results[0], { ...input, me: login });
  assert.deepEqual(report.events, [
    { kind: 'issue_comment', id: 1, login: 'owner', at: '2026-10-23T11:00:00Z', body: 'kickflip please', url: comment(1).html_url, who: 'user' },
    { kind: 'review', id: 9, login: 'ann', at: '2026-10-23T11:00:15Z', body: '', state: 'APPROVED', url: null, who: 'reviewer' },
    { kind: 'review_comment', id: 8, login: 'bea', at: '2026-10-23T11:00:30Z', body: 'Comment 8', path: 'app.mjs', line: 12, in_reply_to: 88, review_id: null, url: comment(8).html_url, who: 'reviewer' },
    { kind: 'issue_comment', id: 3, login: 'chatgpt-codex-connector[bot]', at: '2026-10-23T11:02:00Z', body: 'Comment 3', url: comment(3).html_url, who: 'codex' },
  ]);
  assert.deepEqual(reportOf(results[0], { ...input, me: login }), reportOf(await fetchPR(input), { ...input, me: login }));
  const site = reportOf(results[1], { repo: 'o/site', pr: 3, since, me: login });
  assert.deepEqual([site.isDraft, site.failing, site.head], [true, ['lint'], 'abc1234567']);
  // The PR's Slack link and its reactions read its title, size and whether anyone approved.
  assert.deepEqual([site.title, site.additions, site.deletions, site.files, site.approved], ['Fix limiter', 84, 12, 5, true]);
});

// docs/adr/2026-11-28-0128-a-check-is-its-newest-run.md
test("a check reads its newest run only, as GitHub's checks view does: a failed run a later pass replaced counts for nothing, the same job in another workflow is its own check, and REST and GraphQL read alike", async () => {
  const run = (name, conclusion, startedAt, workflowName = 'ci') => ({ __typename: 'CheckRun', name, workflowName, status: 'COMPLETED', conclusion, startedAt, completedAt: startedAt });
  const status = (context, state, startedAt) => ({ __typename: 'StatusContext', context, state, startedAt });
  writePR(dir, 7, prView({ statusCheckRollup: [
    run('gate', 'FAILURE', '2026-10-23T10:00:00Z'), run('gate', 'SUCCESS', '2026-10-23T10:06:00Z'),
    status('deploy', 'FAILURE', '2026-10-23T10:01:00Z'), status('deploy', 'SUCCESS', '2026-10-23T10:02:00Z'),
  ] }));
  writePR(dir, 8, prView({ statusCheckRollup: [
    run('gate', 'SUCCESS', '2026-10-23T10:06:00Z'), run('gate', 'FAILURE', '2026-10-23T10:00:00Z', 'nightly'),
    run('lint', 'SUCCESS', '2026-10-23T10:00:00Z'), run('lint', 'TIMED_OUT', '2026-10-23T10:09:00Z'),
  ] }));
  writePR(dir, 9, prView({ statusCheckRollup: [
    run('gate', 'FAILURE', '2026-10-23T10:00:00Z'), { __typename: 'CheckRun', name: 'gate', workflowName: 'ci', status: 'QUEUED', conclusion: null, startedAt: null },
  ] }));
  const { results } = await fetchPRs([7, 8, 9].map((pr) => ({ repo: 'o/r', pr })));
  for (const [i, pr] of [7, 8, 9].entries()) {
    const rest = await fetchPR({ ...input, pr, comments: false });
    const read = (r) => { const { failing, pending, checks } = reportOf(r, { ...input, pr, me: 'owner' }); return { failing, pending, checks, passed: checksPassed(r.view.statusCheckRollup) }; };
    assert.deepEqual(read(results[i]), read(rest), `PR ${pr} reads alike from GraphQL and REST`);
  }
  const read = (i) => { const { failing, pending, checks } = reportOf(results[i], { ...input, me: 'owner' }); return { failing, pending, checks, passed: checksPassed(results[i].view.statusCheckRollup) }; };
  assert.deepEqual(read(0), { failing: [], pending: 0, checks: { total: 2, fail: 0, pending: 0, state: 'pass' }, passed: true });
  assert.deepEqual(read(1), { failing: ['gate', 'lint'], pending: 0, checks: { total: 3, fail: 2, pending: 0, state: 'fail' }, passed: false });
  // A rerun not yet started is newer than the run it replaces.
  assert.deepEqual(read(2), { failing: [], pending: 1, checks: { total: 1, fail: 0, pending: 1, state: 'pending' }, passed: false });
});

test("a bot's APPROVED review does not set approved, a person's does", async () => {
  const bot = { state: 'APPROVED', author: { __typename: 'Bot', login: 'github-actions' } };
  const ann = { state: 'APPROVED', author: { __typename: 'User', login: 'ann' } };
  writePR(dir, 7, prView({ latestReviews: { nodes: [bot] } }));
  writePR(dir, 8, prView({ latestReviews: { nodes: [bot, ann] } }));
  const { results } = await fetchPRs([{ repo: 'o/r', pr: 7 }, { repo: 'o/r', pr: 8 }]);
  assert.deepEqual(results.map((r) => reportOf(r, { ...input, me: 'owner' }).approved), [false, true]);
});

// docs/adr/2026-11-09-1556-boards-read-pr-state-from-the-hubs-check.md
test("the query brings what a board's badges draw: url, merge time, branch, its base's tip, update time, CI counts and each reviewer's state, Codex's bot among them", async () => {
  writeUser(dir, { login: 'owner' });
  writePR(dir, 7, prView({ failing: ['lint'], pending: 1, head: 'f'.repeat(40), url: 'https://github.com/o/r/pull/7', mergedAt: null, headRefName: 'A7', baseRefName: 'main', baseRef: { target: { oid: 'b'.repeat(40) } }, updatedAt: '2026-10-23T11:30:00Z',
    latestReviews: { nodes: [{ state: 'APPROVED', author: { __typename: 'User', login: 'ann' } }, { state: 'CHANGES_REQUESTED', author: { __typename: 'User', login: 'bea' } },
      { state: 'COMMENTED', author: { __typename: 'Bot', login: 'chatgpt-codex-connector' } }] } }));
  const { results } = await fetchPRs([{ repo: 'o/r', pr: 7 }]);
  const report = reportOf(results[0], { ...input, me: 'owner' });
  assert.deepEqual({ url: report.url, mergedAt: report.mergedAt, headRefName: report.headRefName, headRefOid: report.headRefOid, baseRefName: report.baseRefName, baseTip: report.baseTip, updatedAt: report.updatedAt, checks: report.checks, reviews: report.reviews }, {
    url: 'https://github.com/o/r/pull/7', mergedAt: null, headRefName: 'A7', headRefOid: 'f'.repeat(40), baseRefName: 'main', baseTip: 'b'.repeat(40), updatedAt: '2026-10-23T11:30:00Z',
    checks: { total: 2, fail: 1, pending: 1, state: 'fail' }, reviews: { ann: 'APPROVED', bea: 'CHANGES_REQUESTED', 'chatgpt-codex-connector': 'COMMENTED' },
  });
});

test('a PR GitHub can\'t resolve fails alone, and a query that fails fails as a whole', async () => {
  writeUser(dir, { login: 'owner' });
  const { results } = await fetchPRs([{ repo: 'o/r', pr: 7 }, { repo: 'o/r', pr: 9 }]);
  assert.equal(results[0].view.state, 'OPEN');
  assert.match(results[1].error, /^o\/r#9: Could not resolve to a PullRequest/);
  writeRate(dir, { fail: true });
  await assert.rejects(fetchPRs([{ repo: 'o/r', pr: 7 }]), /^Error: GitHub query: no fixture for:/);
});

test('fetchPRs reads the PRs in batches after the repos\' own query; a batch GitHub times out is retried once as two halves, and only a half that fails again goes unanswered, with its reason', async () => {
  const prs = Array.from({ length: 25 }, (_, i) => ({ repo: 'o/r', pr: i + 1 }));
  const names = (from, to) => prs.slice(from - 1, to).map((p) => `o/r#${p.pr}`);
  for (const { pr } of prs) writePR(dir, pr, prView());
  writeUser(dir, { login: 'owner' });
  writeOpen(dir, 'o/r', [{ number: 4, headRefName: 'A4', isCrossRepository: false }]);
  writeTimeout(dir, { prs: ['o/r#3'] });
  const { login, results, open } = await fetchPRs(prs, ['o/r']);
  assert.equal(PR_BATCH, 10);
  assert.deepEqual(queried(dir), [[], names(1, 10), names(1, 5), names(6, 10), names(11, 20), names(21, 25)]);
  assert.equal(login, 'owner');
  assert.deepEqual(open['o/r'].map((p) => p.number), [4]);
  const reason = "HTTP 504: We couldn't respond to your request in time. (https://api.github.com/graphql)";
  assert.deepEqual(results.slice(0, 5), Array(5).fill({ error: `GitHub didn't answer for ${names(1, 5).join(', ')}: ${reason}`, reason }));
  assert.ok(results.slice(5).every((r) => r.view?.state === 'OPEN'));
  // A body cut short is retried the same way, and a one-PR batch as itself.
  fs.unlinkSync(path.join(dir, 'calls.jsonl'));
  writeTimeout(dir, { over: 5, cut: true });
  const cut = await fetchPRs(prs.slice(0, 12));
  assert.deepEqual(queried(dir), [[], names(1, 10), names(1, 5), names(6, 10), names(11, 12)]);
  assert.ok(cut.results.every((r) => r.view?.state === 'OPEN'));
  fs.unlinkSync(path.join(dir, 'calls.jsonl'));
  writeTimeout(dir, { prs: ['o/r#1'], cut: true });
  assert.deepEqual((await fetchPRs(prs.slice(0, 1))).results, [{ error: "GitHub didn't answer for o/r#1: unexpected end of JSON input", reason: 'unexpected end of JSON input' }]);
  assert.deepEqual(queried(dir), [[], names(1, 1), names(1, 1)]);
});

test("a board's GitHub link names the PRs a timed-out batch left unanswered and GitHub's reason, and calls the others checked", async () => {
  const manifest = manifestOf([{ route: 'first', prs: [{ pr: 7 }, { pr: 8 }] }]);
  writePR(dir, 8, prView());
  writeUser(dir, { login: 'owner' });
  writeTimeout(dir, { prs: ['o/r#8'] });
  const reason = "HTTP 504: We couldn't respond to your request in time. (https://api.github.com/graphql)";
  const poll = await checkGitHub({ every: 5, manifest });
  assert.deepEqual(poll.failed, [`GitHub didn't answer for o/r#8: ${reason}`]);
  const state = JSON.parse(fs.readFileSync(path.join(home, '.claude/kickflip/github-state.json'), 'utf8'));
  assert.deepEqual(state.lastCheck.unanswered, { 'o/r#8': reason });
  assert.equal(state.prs['o/r#7'].at, state.lastCheck.at);
  const link = (github) => linksOf(listBoards(manifest)[0], { github, listen: 'listening', faults: {} }).find((l) => l.link === 'github');
  assert.equal(link(state).detail, `GitHub didn't answer the last check for #8: ${reason}.`);
  // A PR the check reached no answer for without a reason still missed it.
  assert.equal(link({ ...state, lastCheck: { ...state.lastCheck, unanswered: {} } }).detail, '#8 missed the last check.');
  // A whole failed check names its reason for every PR.
  writeRate(dir, { fail: true });
  await checkGitHub({ every: 5, manifest });
  const failed = JSON.parse(fs.readFileSync(path.join(home, '.claude/kickflip/github-state.json'), 'utf8'));
  assert.match(link(failed).detail, /^GitHub didn't answer the last check for #7, #8: no fixture for: api graphql/);
});

test("a repo's collaborators come as sorted logins, and a GitHub user is found by login in its own spelling or is null", async () => {
  const { collaborators, githubUser } = await import('./pr-report.mjs');
  const { writeCollaborators, writeGithubUser } = await import('../shared/fake-gh.mjs');
  writeCollaborators(dir, 'o/r', [{ login: 'zed' }, { login: 'Ann' }, { login: 'bob' }]);
  assert.deepEqual(await collaborators('o/r'), ['Ann', 'bob', 'zed']);
  assert.deepEqual(await collaborators('o/other'), []);
  writeGithubUser(dir, 'ann', { login: 'Ann' });
  assert.equal(await githubUser('ann'), 'Ann');
  assert.equal(await githubUser('ghost'), null);
});

test("an organization's members and GitHub's user search come as logins", async () => {
  const { orgMembers, searchGithubUsers } = await import('./pr-report.mjs');
  const { writeOrgMembers, writeUserSearch } = await import('../shared/fake-gh.mjs');
  writeOrgMembers(dir, 'o', [{ login: 'Ann' }, { login: 'bob' }, { login: 'cy' }]);
  assert.deepEqual(await orgMembers('o'), ['Ann', 'bob', 'cy']);
  writeUserSearch(dir, 'grace', [{ login: 'grace' }, { login: 'ghopper' }]);
  assert.deepEqual(await searchGithubUsers('grace'), ['grace', 'ghopper']);
});

// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test("every comment is an event, the owner's with or without a codeword: none is set aside as a thread line only", () => {
  const at = '2026-10-23T11:00:00Z';
  const bodies = ['claude', 'Hey KickFlip, fix', 'nothing here', null];
  const report = reportOf({ view: {}, issueComments: [...bodies.map((body, i) => ({ id: i, user: { login: 'owner' }, created_at: at, body })), { id: 20, user: { login: 'ann' }, created_at: at, body: 'plain' }], reviewComments: [], reviews: [] }, { ...input, me: 'owner' });
  assert.deepEqual(report.events.map((e) => e.id), [0, 1, 2, 3, 20]);
  assert.equal('threadOnly' in report, false);
});
