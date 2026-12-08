// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildBoard, orchestratorWaits, shownWait } from './domain.mjs';
import { fakeGh, writeAccounts, tokens } from '../shared/fake-gh.mjs';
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
      next: 'Handle Ann\'s comment on PR #53: act on it (a fix, a question for the owner, or nothing), then pr skip w/A1 5 --why "<what you did>"; it names no kickflip, so nothing posts back to it' },
    { key: 'w/A1', since: t(7), who: 'bea', words: '@kickflip split the file.', url: url('pullrequestreview-23'),
      next: 'Handle bea\'s review on PR #53, which names kickflip: answer it where it was written with pr comment 53 --answers 23 --body "<answer>", or act on it and pr skip w/A1 23 --why "<what you did>"' },
    // A reply in an inline thread is answered in that thread, which GitHub names by its first comment.
    { key: 'w/A1', since: t(9), who: 'Ann', words: 'Agreed, kickflip.', url: url('discussion_r31'),
      next: 'Handle Ann\'s inline comment on PR #53, which names kickflip: answer it where it was written with pr reply 53 30 --body "<answer>", or act on it and pr skip w/A1 31 --why "<what you did>"' },
    { key: 'w/A1', since: t(10), who: 'love', words: 'kickflip, link this.', url: 'https://github.com/o/site/pull/2#issuecomment-2',
      next: 'Handle love\'s comment on PR o/site#2, which names kickflip: answer it where it was written with pr comment o/site#2 --answers 2 --body "<answer>", or act on it and pr skip w/A1 2 --why "<what you did>"' },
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

// The board "cq" on o/r with card A1 holding queued, and gh faked with the board's github-login's token.
function cqBoard() {
  const dir = path.join(home, 'fake-gh-cq');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  write(at('kickflip', 'manifest.json'), { sites: { cq: { dir: site('cq'), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', site('cq')] } } });
  write(site('cq', 'board.json'), { title: 'CQ', items: 'data/items.json', slug: 'cq' });
  write(site('cq', 'data', 'items.json'), { repo: 'o/r', items: [{ ...card(), gh_since: t(1) }, { id: 'A2', title: 'Other', lane: 'review', pr: 54 }] });
  const cli = (...args) => boardWith(['--site', 'cq', ...args], env);
  const posts = () => tokens(dir).filter((c) => c.args[0] === 'api').map(({ args }) => args[1]);
  const waiting = () => (read(site('cq', 'data', 'items.json')).items[0].pr_comments || []).map((c) => c.id);
  const thread = () => lines(site('cq', 'data', 'threads', 'cq__A1.jsonl')).map((l) => [l.line, l.text, l.link]);
  return { cli, posts, waiting, thread };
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
