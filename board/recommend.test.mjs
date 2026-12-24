// docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, lines, wave, onOrch } from './board-fixture.mjs';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { clearRecommends, dismissRecommend } from './recommend.mjs';

const t = (minute) => `2026-12-08T10:${String(minute).padStart(2, '0')}:00.000Z`;
const slackLink = 'https://acme.slack.com/archives/D2/p2000?thread_ts=1.1&cid=D2';
const linearLink = 'https://linear.app/acme/issue/ENG-10#comment-c3';
const prUrl = (anchor) => `https://github.com/o/r/pull/53#${anchor}`;
const message = (id, minute, text, extra = {}) => ({ id, ts: t(minute), kind: 'item-message', data: { key: 'w/A1', text, ...extra } });
const events = [
  message('s1', 1, 'Can you share the timeline?', { sendId: 'slack:D2:2.0', slack: { by: 'Bob', link: slackLink, thread: { channel: 'D2', thread_ts: '1.1' } } }),
  message('l2', 2, 'Is this blocking the release?', { sendId: 'linear:c3', linear: { by: 'Ann', link: linearLink, issue: 'ENG-10' } }),
  message('b3', 3, 'From the board'),
];
const comments = [
  { id: 5, kind: 'issue_comment', repo: 'o/r', pr: 53, at: t(4), who: 'Ann', words: 'Why this name?', url: prUrl('issuecomment-5') },
  { id: 31, kind: 'review_comment', repo: 'o/r', pr: 53, at: t(5), who: 'bea', words: 'Agreed?', url: prUrl('discussion_r31'), in_reply_to: 30 },
];
function recommendBoard() {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', ticket: 'ENG-10', lane: 'review', phase: 'ready', prs: [{ number: 53 }], pr_comments: comments }, { id: 'T-3', title: 'feat: three' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves' });
  write(site('orch', 'data', 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
}
const item = () => read(at('waves', 'w', 'wave.json')).items[0];
const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
const recommend = (id, text) => onOrch('item', 'recommend', 'w/A1', String(id), '--text', text);

test("item recommend records a private reply to a Slack, PR or Linear message, and ends that message's wait", async () => {
  recommendBoard();
  for (const [id, text] of [['s1', 'Friday, once the review lands.'], [5, 'It names what it holds.'], [31, 'Yes, agreed.'], ['l2', 'Not yet.']]) {
    const r = await recommend(id, text);
    assert.equal(r.code, 0, r.err);
  }
  const recs = item().recommends.map(({ id, at: when, ...rest }) => (assert.match(id, /^r/), assert.ok(when), rest));
  assert.deepEqual(recs, [
    { source: 'slack', url: slackLink, message: 's1', channel: 'D2', thread_ts: '1.1', by: 'Bob' },
    { source: 'github', url: prUrl('issuecomment-5'), message: '5', repo: 'o/r', pr: 53, thread: null, by: 'Ann' },
    { source: 'github', url: prUrl('discussion_r31'), message: '31', repo: 'o/r', pr: 53, thread: 30, by: 'bea' },
    { source: 'linear', url: linearLink, message: 'l2', issue: 'ENG-10', by: 'Ann' },
  ]);
  // The Slack message is marked as needing no reply, and the PR comments are off their queue.
  assert.deepEqual(Object.keys(item().no_reply), ['s1']);
  assert.equal(item().pr_comments, undefined);
  // Each reply is the orchestrator's line, carrying the source and its link, and nothing queues to post.
  assert.deepEqual(thread().map((l, i) => [l.who, l.text, l.recommend.source, l.recommend.url, l.recommend.id === item().recommends[i].id]), [
    ['claude', 'Friday, once the review lands.', 'slack', slackLink, true],
    ['claude', 'It names what it holds.', 'github', prUrl('issuecomment-5'), true],
    ['claude', 'Yes, agreed.', 'github', prUrl('discussion_r31'), true],
    ['claude', 'Not yet.', 'linear', linearLink, true],
  ]);
  assert.throws(() => read(site('orch', 'data', 'slack-replies.json')));
});

test('item recommend refuses a board message, an unknown id and a task key in the reply, and a second one for the same message replaces the first', async () => {
  recommendBoard();
  assert.match((await recommend('b3', 'Hi.')).err, /item recommend takes a Slack, GitHub or Linear message: "b3" is a board message, which the thread answers/);
  assert.match((await recommend('zz', 'Hi.')).err, /no Slack or Linear message "zz" on w\/A1 and no PR comment zz waits on it/);
  assert.match((await recommend('s1', 'As T-3 did.')).err, /task key/);
  assert.equal((await recommend('s1', 'First.')).code, 0);
  assert.equal((await recommend('s1', 'Second.')).code, 0);
  assert.deepEqual(item().recommends.map((r) => r.message), ['s1']);
  assert.deepEqual(thread().map((l) => l.text), ['First.', 'Second.']);
});

const rec = (id, source, minute, extra = {}) => ({ id, source, at: t(minute), url: `https://x/${id}`, message: id, ...extra });
const built = (item) => buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: {}, working: {}, delivered: {},
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'One', created: t(0), lane: 'todo', phase: 'discussing', ...item }] } }] }).items[0];

test('a recommendation is the owner\'s Action needed, Reply to <source> message linking it, Next naming each of several; the card keeps its lane and owes the orchestrator nothing', () => {
  const one = built({ recommends: [rec('r1', 'slack', 6)] });
  assert.deepEqual(one.action, { kind: 'respond', url: 'https://x/r1', label: 'Reply to Slack message', id: 'r1' });
  assert.equal(one.ownerNext, 'Reply to Slack message');
  assert.equal(one.lane, 'todo');
  const three = built({ recommends: [rec('r1', 'github', 6), rec('r2', 'linear', 7), rec('r3', 'slack', 8)] });
  assert.equal(three.action.label, 'Reply to GitHub message');
  assert.equal(three.ownerNext, 'Reply to GitHub message, Reply to Linear message, Reply to Slack message');
  // Open questions come after it, as after any owed action.
  const asking = buildBoard({ now: Date.parse(t(59)), owner: { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Keep it?', options: [{ id: 'A', label: 'Keep' }] }] }, events: [], threads: {}, working: {}, delivered: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: t(0), lane: 'todo', phase: 'discussing', recommends: [rec('r1', 'slack', 6)] }] } }] });
  assert.equal(asking.items[0].action.kind, 'respond');
  assert.equal(asking.items[0].ownerNext, 'Reply to Slack message, Review question');
  // A Done card still shows it: a PR comment after the merge still wants the owner's answer.
  assert.equal(built({ lane: 'done', phase: 'closed', closed_at: t(3), recommends: [rec('r1', 'github', 6)] }).action.kind, 'respond');
  assert.deepEqual(orchestratorWaits(buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: {}, working: {}, delivered: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: t(0), lane: 'review', phase: 'ready', recommends: [rec('r1', 'slack', 6)] }] } }] })), []);
});

test("the owner's later message at the source clears its recommendation with a grey line saying which; anything else leaves it", async () => {
  // An item file of the site's own: these calls run in this process, outside a command's HOME.
  write(site('orch', 'data', 'w.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'review', phase: 'ready', recommends: [
    rec('r1', 'slack', 6, { channel: 'D2', thread_ts: '1.1' }),
    rec('r2', 'github', 6, { repo: 'o/r', pr: 53, thread: null }),
    rec('r3', 'github', 6, { repo: 'o/r', pr: 53, thread: 30 }),
    rec('r4', 'linear', 6, { issue: 'ENG-10' }),
  ] }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/w.json' });
  const stored = () => read(site('orch', 'data', 'w.json')).items[0];
  const left = () => (stored().recommends || []).map((r) => r.id);
  const dir = site('orch');
  // Another thread, an earlier message, another PR, another inline thread and another issue clear nothing.
  await clearRecommends(dir, 'w/A1', { source: 'slack', at: t(9), channel: 'D2', thread_ts: '9.9' });
  await clearRecommends(dir, 'w/A1', { source: 'slack', at: t(5), channel: 'D2', thread_ts: '1.1' });
  await clearRecommends(dir, 'w/A1', { source: 'github', at: t(9), repo: 'o/r', pr: 54, thread: null });
  await clearRecommends(dir, 'w/A1', { source: 'github', at: t(9), repo: 'o/r', pr: 53, thread: 77 });
  await clearRecommends(dir, 'w/A1', { source: 'linear', at: t(9), issue: 'ENG-11' });
  assert.deepEqual(left(), ['r1', 'r2', 'r3', 'r4']);
  // The owner's reply in the same inline thread clears that one; on the PR's conversation, both of the PR's.
  await clearRecommends(dir, 'w/A1', { source: 'github', at: t(9), repo: 'o/r', pr: 53, thread: 30 });
  assert.deepEqual(left(), ['r1', 'r2', 'r4']);
  await clearRecommends(dir, 'w/A1', { source: 'github', at: t(9), repo: 'o/r', pr: 53, thread: null });
  await clearRecommends(dir, 'w/A1', { source: 'slack', at: t(9), channel: 'D2', thread_ts: '1.1' });
  assert.deepEqual(left(), ['r4']);
  await dismissRecommend(dir, 'w/A1', 'r4');
  assert.equal(stored().recommends, undefined);
  await assert.rejects(dismissRecommend(dir, 'w/A1', 'r4'), /no recommended reply r4 waits on w\/A1/);
  assert.deepEqual(thread().map((l) => [l.who, l.command, l.text]), [
    ['claude', 'recommend-cleared', 'Reply to GitHub message cleared: you answered there'],
    ['claude', 'recommend-cleared', 'Reply to GitHub message cleared: you answered there'],
    ['claude', 'recommend-cleared', 'Reply to Slack message cleared: you answered there'],
    ['love', 'recommend-dismissed', 'Dismissed Reply to Linear message'],
  ]);
});
