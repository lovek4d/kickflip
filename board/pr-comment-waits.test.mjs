// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildBoard, orchestratorWaits, shownWait, waitTone } from './domain.mjs';
import { sendRecommend } from './recommend.mjs';
import { fakeGh, writeAccounts, tokens, writePRCommits, writePR, writePostFail, writeReviews, prView } from '../shared/fake-gh.mjs';
import { boardWith, home, at, site, write, read, lines } from './board-fixture.mjs';

const t = (minute) => `2026-11-28T10:${String(minute).padStart(2, '0')}:00Z`;
const url = (anchor) => `https://github.com/o/r/pull/53#${anchor}`;
const queued = [
  { id: 5, kind: 'issue_comment', repo: 'o/r', pr: 53, at: t(3), who: 'Ann', words: 'Why this name?', url: url('issuecomment-5') },
  { id: 23, kind: 'review', repo: 'o/r', pr: 53, at: t(7), who: 'bea', words: '@kickflip split the file.', url: url('pullrequestreview-23'), kickflip: true },
  { id: 31, kind: 'review_comment', repo: 'o/r', pr: 53, at: t(9), who: 'Ann', words: 'Agreed, kickflip.', url: url('discussion_r31'), in_reply_to: 30, kickflip: true },
  { id: 2, kind: 'issue_comment', repo: 'o/site', pr: 2, at: t(10), who: 'love', words: 'kickflip, link this.', url: 'https://github.com/o/site/pull/2#issuecomment-2', kickflip: true },
];
const card = (item = {}) => ({ id: 'A1', title: 'Rename it', created: t(0), lane: 'review', phase: 'ready', prs: [{ number: 53 }, { repo: 'o/site', number: 2 }], pr_comments: queued, ...item });
const built = (items) => buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: {}, working: {}, delivered: {},
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, repo: 'o/r', items } }] });

test('each queued PR comment is its own orchestrator wait, from when it was written, to handle; only one naming kickflip takes a reply', () => {
  const waits = orchestratorWaits(built([card()])).filter((w) => w.kind === 'pr-comment');
  assert.deepEqual(waits.map(({ key, since, who, words, url: link, next }) => ({ key, since, who, words, url: link, next })), [
    { key: 'w/A1', since: t(3), who: 'Ann', words: 'Why this name?', url: url('issuecomment-5'),
      next: 'Handle Ann\'s comment on PR #53: act on it (a fix, a question for the owner, or nothing), then pr skip w/A1 5 --why "<what you did>", or, when it wants the owner\'s answer, item recommend w/A1 5 --text "<the reply you recommend>"; a pushed fix ends it with pr fixed w/A1 5 --verb removed|fixed|added --commit <sha>; it names no kickflip, so nothing posts back to it' },
    { key: 'w/A1', since: t(7), who: 'bea', words: '@kickflip split the file.', url: url('pullrequestreview-23'),
      next: 'Handle bea\'s review on PR #53, which names kickflip: answer it where it was written with pr comment 53 --answers 23 --body "<answer>", or act on it and pr skip w/A1 23 --why "<what you did>"; a pushed fix ends it with pr fixed w/A1 23 --verb removed|fixed|added --commit <sha>' },
    // A reply in an inline thread is answered in that thread, which GitHub names by its first comment.
    { key: 'w/A1', since: t(9), who: 'Ann', words: 'Agreed, kickflip.', url: url('discussion_r31'),
      next: 'Handle Ann\'s inline comment on PR #53, which names kickflip: answer it where it was written with pr reply 53 30 --body "<answer>", or act on it and pr skip w/A1 31 --why "<what you did>"; a pushed fix ends it with pr fixed w/A1 31 --verb removed|fixed|added --commit <sha>' },
    { key: 'w/A1', since: t(10), who: 'love', words: 'kickflip, link this.', url: 'https://github.com/o/site/pull/2#issuecomment-2',
      next: 'Handle love\'s comment on PR o/site#2, which names kickflip: answer it where it was written with pr comment o/site#2 --answers 2 --body "<answer>", or act on it and pr skip w/A1 2 --why "<what you did>"; a pushed fix ends it with pr fixed w/A1 2 --verb removed|fixed|added --commit <sha>' },
  ]);
});

test("queued PR comments leave the card's status line to its PR, and count on its badge, in every lane they can wait in", () => {
  const [item] = built([card()]).items;
  assert.equal(shownWait(item), null, 'the status line keeps saying what the PR is doing');
  assert.equal(item.queuedComments, 4);
  assert.equal(built([card({ pr_comments: undefined })]).items[0].queuedComments, 0);
  // A merged card's comment still waits: none drops.
  const done = built([card({ lane: 'done', phase: 'closed', closed_at: t(20), prs: [{ number: 53, merged_at: t(20) }] })]);
  assert.deepEqual(orchestratorWaits(done).map((w) => w.kind), ['pr-comment', 'pr-comment', 'pr-comment', 'pr-comment']);
  // Beside another wait, the other one is the card's.
  const owed = built([card({ next: undefined, lane: 'progress', phase: 'ready', prs: [] })]).items[0];
  assert.notEqual(shownWait(owed)?.kind, 'pr-comment');
});

// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)
test("builder resume to a running builder hands it the PR comments waiting then, until a build's next done", () => {
  const told = { ts: t(20), who: 'claude', kind: 'hub', line: 'builder-told', text: 'Passed to the builder: answer Codex after your push' };
  const later = { id: 7, kind: 'issue_comment', repo: 'o/r', pr: 53, at: t(25), who: 'Ann', words: 'One more.', url: url('issuecomment-7') };
  const progress = card({ lane: 'progress', pr_comments: [...queued, later] });
  const waitsWith = (record) => orchestratorWaits(buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: { 'w/A1': [told] }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: { main: record } }, itemFile: { internal: true, repo: 'o/r', items: [progress] } }] })).filter((w) => w.kind === 'pr-comment');
  const running = waitsWith({ started: t(1), kind: 'claude' });
  assert.deepEqual(running.map((w) => [w.id, w.owed, w.next === 'The builder answers after its push']),
    [[7, t(25), false], [5, null, true], [23, null, true], [31, null, true], [2, null, true]], 'one after the words stays the orchestrator\'s, ahead of the builder\'s');
  assert.equal(waitTone(running[1],Date.parse(t(59))), 'grey');
  const done = waitsWith({ started: t(1), kind: 'claude', done: t(40) });
  assert.deepEqual(done.map((w) => [w.id, w.owed]), [[5, t(40)], [23, t(40)], [31, t(40)], [2, t(40)], [7, t(25)]], "owed from the build's done");
  assert.match(done[0].next, /^Handle Ann's comment/);
});

// A review's inline comments wait in its one wait, each answered in its own thread. 63 replies in the thread 40 opened,
// and 61 was queued before findings kept their words and place.
const review = { id: 60, kind: 'review', repo: 'o/r', pr: 53, at: t(11), who: 'bea', words: 'Looks good, see the comments, kickflip.', url: url('pullrequestreview-60'),
  findings: [{ id: 61, url: url('discussion_r61') }, { id: 62, url: url('discussion_r62'), words: 'Add a log link', path: 'a.mjs', line: 3 },
    { id: 63, url: url('discussion_r63'), words: 'Rename it', path: 'b.mjs', in_reply_to: 40 }], kickflip: true };
// cqBoard with comments as what waits on A1, and its queue as ids with each review's inline comments.
function reviewBoard(...comments) {
  const board = cqBoard();
  const items = read(site('cq', 'data', 'items.json'));
  items.items[0].pr_comments = comments;
  write(site('cq', 'data', 'items.json'), items);
  const left = () => (read(site('cq', 'data', 'items.json')).items[0].pr_comments || []).map((c) => (c.findings ? [c.id, c.findings.map((f) => f.id)] : c.id));
  writePRCommits(board.dir, 53, [{ sha: SHA }]);
  return { ...board, left, fixed: (id) => board.cli('pr', 'fixed', 'cq/A1', id, '--verb', 'fixed', '--commit', SHA) };
}
const replies = (thread) => `repos/o/r/pulls/53/comments/${thread}/replies`;

test("a review's wait lists each inline comment with its id, words and place, and how to answer it in its thread", () => {
  const [wait] = orchestratorWaits(built([card({ pr_comments: [review] })]));
  assert.equal(wait.next, 'Handle bea\'s review and its 3 inline comments on PR #53, which names kickflip: answer each in its own thread. '
    + '61: pr reply 53 61 --body "<answer>". 62 (a.mjs:3) "Add a log link": pr reply 53 62 --body "<answer>". 63 (b.mjs) "Rename it": pr reply 53 40 --body "<answer>". '
    + 'Or act on one and pr skip w/A1 <its id> --why "<what you did>"; a pushed fix ends one with pr fixed w/A1 <its id> --verb removed|fixed|added --commit <sha>; '
    + 'the review\'s own words are answered with pr comment 53 --answers 60 --body "<answer>", which ends the whole review');
  const [plain] = orchestratorWaits(built([card({ pr_comments: [{ ...review, kickflip: undefined, findings: [review.findings[1]] }] })]));
  assert.equal(plain.next, 'Handle bea\'s review and its 1 inline comment on PR #53: 62 (a.mjs:3) "Add a log link". '
    + 'For each, act on it (a fix, a question for the owner, or nothing), then pr skip w/A1 <its id> --why "<what you did>", or, when it wants the owner\'s answer, item recommend w/A1 <its id> --text "<the reply you recommend>"; '
    + 'a pushed fix ends one with pr fixed w/A1 <its id> --verb removed|fixed|added --commit <sha>; '
    + 'item recommend w/A1 60 answers the review\'s own words in the conversation and ends the whole review; it names no kickflip, so nothing posts back to it');
});

// The recommendations stored on card cq/A1, and where the owner's Send posts each.
async function sentTo(id) {
  const posts = [];
  await sendRecommend(site('cq'), 'cq/A1', id, { writers: { post: async (args) => { posts.push(args); return url('sent'); }, linear: () => null, queue: async () => {} } });
  return posts.map(({ repo, pr, replyTo }) => [repo, pr, replyTo]);
}
const recommended = () => read(site('cq', 'data', 'items.json')).items[0].recommends;

test("a reply recommended to one inline comment of a review posts in its thread and leaves the others waiting; the review ends with its last", async () => {
  // Neither names kickflip: a comment that does takes its words from pr reply.
  const two = { ...review, kickflip: undefined, findings: [review.findings[1], review.findings[2]] };
  const { cli, left } = reviewBoard(two);
  const recommend = (id) => cli('item', 'recommend', 'cq/A1', id, '--text', `Words for ${id}.`);
  const first = await recommend('63');
  assert.equal(first.code, 0, first.err);
  assert.deepEqual(left(), [[60, [62]]]);
  const [{ id, at: when, ...rec }] = recommended();
  assert.deepEqual(rec, { message: '63', source: 'github', url: url('discussion_r63'), repo: 'o/r', pr: 53, thread: 40, by: 'bea' });
  assert.deepEqual(await sentTo(id), [['o/r', 53, '40']]);
  const last = await recommend('62');
  assert.equal(last.code, 0, last.err);
  assert.deepEqual(left(), []);
  assert.deepEqual(await sentTo(recommended().at(-1).id), [['o/r', 53, '62']]);
});

test("a reply recommended to a review's own id answers it whole, in the conversation", async () => {
  const { cli, left } = reviewBoard({ ...review, kickflip: undefined });
  const r = await cli('item', 'recommend', 'cq/A1', '60', '--text', 'Thanks, agreed.');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(left(), []);
  const [rec] = recommended();
  assert.equal(rec.thread, null);
  assert.deepEqual(await sentTo(rec.id), [['o/r', 53, undefined]]);
});

test('each inline comment of a review is fixed or skipped in its own thread, and the review clears with the last one', async () => {
  const { fixed, cli, left, thread, bodies } = reviewBoard(review);
  const whole = await fixed('60');
  assert.equal(whole.code, 1);
  assert.match(whole.err, /review 60 has 3 inline comments, each answered in its own thread: pr fixed takes one of 61, 62, 63/);
  assert.deepEqual(bodies(), []);
  const first = await fixed('62');
  assert.equal(first.code, 0, first.err);
  assert.equal(first.out, `posted on PR #53: https://github.com/o/r/pulls/53/comments/62/replies\nfixed bea's PR comment 62 on cq/A1\n`);
  assert.deepEqual(left(), [[60, [61, 63]]]);
  assert.equal((await fixed('62')).code, 1, 'one already answered is not waiting');
  // The same commit fixed this one too: a line in its thread, which GitHub names by its first comment.
  assert.equal((await fixed('63')).code, 0);
  assert.deepEqual(left(), [[60, [61]]]);
  assert.equal((await cli('pr', 'skip', 'cq/A1', '61', '--why', 'Agreed')).code, 0);
  assert.deepEqual(left(), []);
  assert.deepEqual(bodies().map(([endpoint]) => endpoint), [replies(62), replies(40)]);
  assert.deepEqual(thread().map(([line, , link]) => [line, link]), [
    ['pr-comment-fixed', 'https://github.com/o/r/pulls/53/comments/62/replies'],
    ['pr-comment-fixed', 'https://github.com/o/r/pulls/53/comments/40/replies'],
    ['pr-comment-skipped', url('discussion_r61')],
  ]);
});

test('a review with one inline comment left is fixed by its own id, in that comment\'s thread', async () => {
  const one = { ...review, findings: [review.findings[2]] };
  for (const id of ['60', '63']) {
    const { fixed, left, bodies } = reviewBoard(one);
    const before = bodies().length;
    const r = await fixed(id);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(bodies().slice(before).map(([endpoint]) => endpoint), [replies(40)]);
    assert.deepEqual(left(), []);
  }
});

test("pr reply in one inline comment's thread answers that one alone, and pr skip by the review's id ends it whole", async () => {
  const { cli, left } = reviewBoard(review);
  const reply = await cli('pr', 'reply', '53', '40', '--body', 'Renamed.');
  assert.equal(reply.code, 0, reply.err);
  assert.match(reply.out, /answered bea's PR comment 63 on cq\/A1/);
  assert.deepEqual(left(), [[60, [61, 62]]]);
  assert.equal((await cli('pr', 'skip', 'cq/A1', '60', '--why', 'Done')).code, 0);
  assert.deepEqual(left(), []);
});

// The board "cq" on o/r with card A1 holding queued, and gh faked with the board's github-login's token.
function cqBoard() {
  const dir = path.join(home, 'fake-gh-cq');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  write(at('kickflip', 'manifest.json'), { sites: { cq: { dir: site('cq'), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', site('cq')] } } });
  write(site('cq', 'board.json'), { title: 'CQ', items: 'data/items.json', slug: 'cq' });
  write(site('cq', 'data', 'items.json'), { repo: 'o/r', items: [{ ...card(), gh_since: t(1) }, { id: 'A2', title: 'Other', lane: 'review', prs: [{ number: 54 }] }] });
  const cli = (...args) => boardWith(['--site', 'cq', ...args], env);
  const posts = () => tokens(dir).filter((c) => c.args[0] === 'api').map(({ args }) => args[1]);
  const waiting = () => (read(site('cq', 'data', 'items.json')).items[0].pr_comments || []).map((c) => c.id);
  const thread = (id = 'A1') => lines(site('cq', 'data', 'threads', `cq__${id}.jsonl`)).map((l) => [l.line, l.text, l.link]);
  const bodies = () => tokens(dir).filter((c) => c.args[0] === 'api' && c.args[2] === '-f').map(({ args }) => [args[1], args[3]]);
  return { dir, cli, posts, waiting, thread, bodies };
}

test('pr reply clears the inline comment it answers and the replies in its thread; pr comment --answers clears the ones it names', async () => {
  const { cli, posts, waiting, thread } = cqBoard();
  const reply = await cli('pr', 'reply', '53', '30', '--body', 'Fixed in abc1234.');
  assert.equal(reply.code, 0, reply.err);
  assert.equal(reply.out, 'posted on PR #53: https://github.com/o/r/pulls/53/comments/30/replies\nanswered Ann\'s PR comment 31 on cq/A1\n');
  assert.deepEqual(waiting(), [5, 23, 2]);
  const answered = await cli('pr', 'comment', '53', '--answers', '23', '--body', 'Split.');
  assert.equal(answered.code, 0, answered.err);
  assert.deepEqual(waiting(), [5, 2]);
  assert.equal((await cli('pr', 'comment', 'o/site#2', '--answers', '2', '--body', 'Linked.')).code, 0);
  assert.deepEqual(waiting(), [5]);
  assert.deepEqual(thread(), [
    ['pr-comment-answered', 'Answered the PR comment from Ann', 'https://github.com/o/r/pulls/53/comments/30/replies'],
    ['pr-comment-answered', 'Answered the PR comment from bea', 'https://github.com/o/r/issues/53/comments'],
    ['pr-comment-answered', 'Answered the PR comment from love', 'https://github.com/o/site/issues/2/comments'],
  ]);
  assert.equal(posts().length, 3);
});

// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
test('a pr comment GitHub refuses writes one red line on the task it answers, a retry none, and the comment that goes clears it', async () => {
  const { dir, cli, waiting, thread } = cqBoard();
  writePostFail(dir, 'HTTP 502: Bad Gateway');
  for (let n = 0; n < 2; n++) {
    const r = await cli('pr', 'comment', '53', '--answers', '23', '--body', 'Split.');
    assert.equal(r.code, 1);
    assert.match(r.err, /o\/r#53: HTTP 502: Bad Gateway/);
  }
  assert.deepEqual(waiting(), [5, 23, 31, 2], 'nothing it answers is cleared');
  assert.deepEqual(thread(), [['post-failed', "Couldn't post a PR comment to PR {ref1}: o/r#53: HTTP 502: Bad Gateway", undefined]]);
  writePostFail(dir, null);
  assert.equal((await cli('pr', 'comment', '53', '--answers', '23', '--body', 'Split.')).code, 0);
  assert.deepEqual(thread().map(([line, text]) => [line, text]), [
    ['post-failed', "Couldn't post a PR comment to PR {ref1}: o/r#53: HTTP 502: Bad Gateway"],
    ['post-cleared', 'Posted a PR comment to PR {ref1} after it failed'],
    ['pr-comment-answered', 'Answered the PR comment from bea'],
  ]);
});

test('pr reply and pr comment refuse words back to a comment that names no kickflip, each judged on its own, before posting', async () => {
  const { cli, posts, waiting } = cqBoard();
  // A thread nothing kickflip waits in takes no reply, whether a plain comment waits there or nothing does.
  const plain = await cli('pr', 'reply', '53', '77', '--body', 'Thanks.');
  assert.equal(plain.code, 1);
  assert.match(plain.err, /pr reply posts words back only to a comment that names kickflip; no comment waiting in inline thread 77 on PR #53 does: act on it and pr skip it instead/);
  // --answers refuses the whole post for one id that names no kickflip, naming it, though the other does.
  const mixed = await cli('pr', 'comment', '53', '--answers', '5,23', '--body', 'Renamed and split.');
  assert.equal(mixed.code, 1);
  assert.match(mixed.err, /pr comment posts words back only to a comment that names kickflip; Ann's comment 5 on PR #53 names none: act on it and pr skip cq\/A1 5 instead/);
  // With no --answers, it posts only on a PR where a waiting comment names kickflip.
  assert.equal((await cli('pr', 'comment', '53', '--body', 'A note.')).code, 0);
  assert.equal((await cli('pr', 'skip', 'cq/A1', '23', '--why', 'Split')).code, 0);
  assert.equal((await cli('pr', 'skip', 'cq/A1', '31', '--why', 'Agreed')).code, 0);
  const bare = await cli('pr', 'comment', '53', '--body', 'A note.');
  assert.equal(bare.code, 1);
  assert.match(bare.err, /pr comment without --answers posts only on a PR where a waiting comment names kickflip; none on PR #53 does/);
  assert.deepEqual([posts().length, waiting()], [1, [5, 2]]);
});

test('pr comment --answers refuses a comment that is not waiting before it posts anything', async () => {
  const { cli, posts, waiting } = cqBoard();
  const r = await cli('pr', 'comment', '53', '--answers', '23,99', '--body', 'Renamed.');
  assert.equal(r.code, 1);
  assert.match(r.err, /no PR comment 99 waits on PR #53/);
  // An id on another PR of the card is not this PR's.
  assert.match((await cli('pr', 'comment', '53', '--answers', '2', '--body', 'x')).err, /no PR comment 2 waits on PR #53/);
  assert.deepEqual([posts(), waiting()], [[], [5, 23, 31, 2]]);
});

test('pr skip clears a waiting comment with a thread line giving the reason, and refuses one not waiting or no reason', async () => {
  const { cli, posts, waiting, thread } = cqBoard();
  const r = await cli('pr', 'skip', 'cq/A1', '23', '--why', "Same as Ann's, answered there");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "skipped bea's PR comment 23 on cq/A1\n");
  assert.deepEqual(waiting(), [5, 31, 2]);
  assert.deepEqual(thread(), [['pr-comment-skipped', "Skipped the PR comment from bea: Same as Ann's, answered there", url('pullrequestreview-23')]]);
  assert.match((await cli('pr', 'skip', 'cq/A1', '23', '--why', 'again')).err, /no PR comment 23 waits on cq\/A1/);
  assert.equal((await cli('pr', 'skip', 'cq/A1', '5')).code, 2);
  assert.deepEqual(posts(), []);
});

test('item set --gh-since refuses a time past a comment still waiting, and takes one before it', async () => {
  const { cli } = cqBoard();
  const past = await cli('item', 'set', 'cq/A1', '--gh-since', t(3));
  assert.equal(past.code, 1);
  assert.match(past.err, /--gh-since 2026-11-28T10:03:00Z passes Ann's PR comment 5, still waiting: answer it \(pr reply or pr comment --answers\) or pr skip cq\/A1 5 --why "<reason>" first/);
  assert.equal((await cli('item', 'set', 'cq/A1', '--gh-since', t(2))).code, 0);
  assert.equal(read(site('cq', 'data', 'items.json')).items[0].gh_since, t(2));
  assert.equal((await cli('item', 'set', 'cq/A2', '--gh-since', t(50))).code, 0, 'a card with nothing waiting takes any time');
});

const SHA = 'abc1234def5678abc1234def5678abc1234def56';
test('pr fixed posts only "🛹 <verb> in <commit>" where the comment was written, whoever wrote it, and clears its wait with a green line', async () => {
  const { dir, cli, waiting, thread, bodies } = cqBoard();
  writePRCommits(dir, 53, [{ sha: '0000000aaaa' }, { sha: SHA }]);
  const link = `[abc1234](https://github.com/o/r/pull/53/commits/${SHA})`;
  // An inline comment's line goes in its thread, which GitHub names by its first comment.
  const inline = await cli('pr', 'fixed', 'cq/A1', '31', '--verb', 'fixed', '--commit', 'abc1234');
  assert.equal(inline.code, 0, inline.err);
  assert.equal(inline.out, "posted on PR #53: https://github.com/o/r/pulls/53/comments/30/replies\nfixed Ann's PR comment 31 on cq/A1\n");
  // A comment naming no kickflip takes the fixed line too. GitHub has no threads in the PR's conversation, so there the
  // verb links the comment the line answers, a plain comment or a review with only a body.
  assert.equal((await cli('pr', 'fixed', 'cq/A1', '5', '--verb', 'removed', '--commit', SHA)).code, 0);
  assert.equal((await cli('pr', 'fixed', 'cq/A1', '23', '--verb', 'added', '--commit', SHA)).code, 0);
  assert.deepEqual(bodies(), [
    ['repos/o/r/pulls/53/comments/30/replies', `body=🛹 fixed in ${link}\n\n<!-- claude-bridge -->`],
    ['repos/o/r/issues/53/comments', `body=🛹 [removed](${url('issuecomment-5')}) in ${link}\n\n<!-- claude-bridge -->`],
    ['repos/o/r/issues/53/comments', `body=🛹 [added](${url('pullrequestreview-23')}) in ${link}\n\n<!-- claude-bridge -->`],
  ]);
  assert.deepEqual(waiting(), [2]);
  assert.deepEqual(thread(), [
    ['pr-comment-fixed', 'Fixed the PR comment from Ann: fixed in abc1234', 'https://github.com/o/r/pulls/53/comments/30/replies'],
    ['pr-comment-fixed', 'Fixed the PR comment from Ann: removed in abc1234', 'https://github.com/o/r/issues/53/comments'],
    ['pr-comment-fixed', 'Fixed the PR comment from bea: added in abc1234', 'https://github.com/o/r/issues/53/comments'],
  ]);
});

test('pr fixed refuses a verb past removed, fixed and added, a commit not on the PR\'s branch and a comment not waiting, before posting', async () => {
  const { dir, cli, waiting, bodies } = cqBoard();
  writePRCommits(dir, 53, [{ sha: SHA }]);
  const verb = await cli('pr', 'fixed', 'cq/A1', '23', '--verb', 'split', '--commit', SHA);
  assert.equal(verb.code, 1);
  assert.match(verb.err, /--verb is removed, fixed or added, not "split"/);
  const off = await cli('pr', 'fixed', 'cq/A1', '23', '--verb', 'fixed', '--commit', 'fedcba9');
  assert.equal(off.code, 1);
  assert.match(off.err, /commit fedcba9 is not on PR #53's branch/);
  assert.match((await cli('pr', 'fixed', 'cq/A1', '23', '--verb', 'fixed', '--commit', 'not a sha')).err, /--commit takes a commit's sha/);
  assert.match((await cli('pr', 'fixed', 'cq/A1', '99', '--verb', 'fixed', '--commit', SHA)).err, /no PR comment 99 waits on cq\/A1/);
  assert.equal((await cli('pr', 'fixed', 'cq/A1', '23', '--commit', SHA)).code, 2);
  assert.equal((await cli('pr', 'fixed', 'cq/A1', '23', '--verb', 'fixed')).code, 2);
  assert.deepEqual([bodies(), waiting()], [[], [5, 23, 31, 2]]);
});

test('pr rereview asks the newest approver of each PR that changed after its approval to look again, in a fixed line, and refuses when none did', async () => {
  const { dir, cli, thread, bodies } = cqBoard();
  const head = 'bbb2222ccc3333ddd4444eee5555fff6666aaa77';
  writePR(dir, 'o/r#53', prView({ head, reviewDecision: 'APPROVED' }));
  writeReviews(dir, 'o/r#53', [
    { id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: t(1), commit_id: 'aaa' },
    { id: 2, user: { login: 'bea' }, state: 'APPROVED', submitted_at: t(2), commit_id: 'aaa' },
  ]);
  // o/site#2 is approved at its head, so nothing changed after.
  writePR(dir, 'o/site#2', prView({ head: 'ccc' }));
  writeReviews(dir, 'o/site#2', [{ id: 3, user: { login: 'cy' }, state: 'APPROVED', submitted_at: t(2), commit_id: 'ccc' }]);
  const r = await cli('pr', 'rereview', 'cq/A1');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'asked bea to look again at PR #53: https://github.com/o/r/issues/53/comments\n');
  assert.deepEqual(bodies(), [['repos/o/r/issues/53/comments', `body=🛹 @bea, changed after your approval in [bbb2222](https://github.com/o/r/pull/53/commits/${head}): please look again\n\n<!-- claude-bridge -->`]]);
  assert.deepEqual(thread(), [['rereview-asked', 'Asked bea to look again at PR {ref1} at bbb2222', 'https://github.com/o/r/issues/53/comments']]);
  // A2's PR has no approval to look again at.
  writePR(dir, 'o/r#54', prView({ head }));
  const none = await cli('pr', 'rereview', 'cq/A2');
  assert.equal(none.code, 1);
  assert.match(none.err, /no PR on cq\/A2 changed after its approval/);
  assert.equal(bodies().length, 1);
});

test('pr rereview asks once per head: a PR already asked at its head is skipped, and a new head asks again', async () => {
  const { dir, cli, thread, bodies } = cqBoard();
  const approved = (n) => writeReviews(dir, `o/r#${n}`, [{ id: n, user: { login: 'bea' }, state: 'APPROVED', submitted_at: t(2), commit_id: 'aaa' }]);
  writePR(dir, 'o/r#53', prView({ head: 'bbb2222' }));
  approved(53);
  writePR(dir, 'o/site#2', prView({ head: 'ccc' }));
  // A message that reads like the ask is not one: the board goes by the ask it stored.
  const threadFile = site('cq', 'data', 'threads', 'cq__A1.jsonl');
  const lookalike = { ts: t(3), who: 'claude', kind: 'hub', line: 'rereview-asked', text: 'Asked bea to look again at PR {ref1} at bbb2222', refs: [{ type: 'pr', project: 'o/r', id: 53 }] };
  write(threadFile, `${JSON.stringify(lookalike)}\n`);
  assert.equal((await cli('pr', 'rereview', 'cq/A1')).code, 0);
  assert.equal(bodies().length, 1);
  assert.deepEqual(lines(threadFile).at(-1).rereview, { repo: 'o/r', pr: 53, who: 'bea', head: 'bbb2222' });
  // Its words can change, and it still stands.
  write(threadFile, lines(threadFile).slice(1).map((m) => `${JSON.stringify({ ...m, text: 'Asked for another look' })}\n`).join(''));
  // Every PR already asked at its head: refused, saying so, with nothing posted.
  const again = await cli('pr', 'rereview', 'cq/A1');
  assert.equal(again.code, 1);
  assert.match(again.err, /every PR on cq\/A1 that changed after its approval was already asked to be looked at again at its head \(PR #53 at bbb2222\)/);
  // One PR asked at its head is skipped while another, new to it, is asked.
  writePR(dir, 'o/site#2', prView({ head: 'ddd4444' }));
  writeReviews(dir, 'o/site#2', [{ id: 3, user: { login: 'cy' }, state: 'APPROVED', submitted_at: t(2), commit_id: 'ccc' }]);
  const one = await cli('pr', 'rereview', 'cq/A1');
  assert.equal(one.code, 0, one.err);
  assert.equal(one.out, 'asked cy to look again at PR o/site#2: https://github.com/o/site/issues/2/comments\nskipped PR #53: already asked at bbb2222\n');
  // A push past the asked head asks again.
  writePR(dir, 'o/r#53', prView({ head: 'eee5555' }));
  assert.equal((await cli('pr', 'rereview', 'cq/A1')).code, 0);
  assert.deepEqual(bodies().map(([endpoint]) => endpoint), ['repos/o/r/issues/53/comments', 'repos/o/site/issues/2/comments', 'repos/o/r/issues/53/comments']);
  assert.deepEqual(thread().map(([, text]) => text), ['Asked for another look', 'Asked cy to look again at PR {ref1} at ddd4444', 'Asked bea to look again at PR {ref1} at eee5555']);
});
