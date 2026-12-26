// [The owner's confirmed tap sends a recommended reply](../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, lines, onHome, slackAnswered } from './board-fixture.mjs';
import { buildBoard } from './domain.mjs';
import { clearRecommends, dismissRecommend, sendRecommend, recommendPosted, recommendDropped } from './recommend.mjs';
import { recommendStates } from './recommend-state.mjs';
import { CLAUDE_MARK } from '../hub/our-posts.mjs';
import { slackOwed, sendShape } from '../hub/slack-out.mjs';

const t = (minute) => `2026-12-14T10:${String(minute).padStart(2, '0')}:00.000Z`;
const rec = (id, source, extra = {}) => ({ id, source, at: t(6), url: `https://x/${id}`, message: id, ...extra });
const dir = () => site('orch');
const stored = () => read(site('orch', 'data', 'w.json')).items[0];
const recOf = (id) => stored().recommends.find((r) => r.id === id);
const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
// A board whose card A1 waits on recommends, each with its line, the orchestrator's words reading "Words for <id>.".
function sendBoard(recommends) {
  slackAnswered();
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/w.json' });
  write(site('orch', 'data', 'w.json'), { repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'review', phase: 'ready', recommends }] });
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), recommends.map((r) => `${JSON.stringify({ ts: r.at, who: 'claude', text: `Words for ${r.id}.`, recommend: { id: r.id, source: r.source, url: r.url } })}\n`).join(''));
}
// Each writer as a fake that keeps what it was handed.
function writers({ fails = null } = {}) {
  const sent = [];
  return {
    sent,
    post: async (args) => { sent.push(['github', args]); if (fails) throw new Error(fails); return `https://github.com/o/r/pull/53#issuecomment-${sent.length}`; },
    linear: () => ({ postComment: async (issue, body) => { sent.push(['linear', issue, body]); if (fails) throw new Error(fails); return { id: 'c9', url: 'https://linear.app/acme/issue/ENG-10#comment-c9' }; } }),
    queue: async (send) => { sent.push(['slack', send]); return 'q-1'; },
  };
}

test('Send posts the words unsigned to GitHub, on the conversation or in the inline thread, and the reply reads sent', async () => {
  sendBoard([rec('r1', 'github', { repo: 'o/r', pr: 53, thread: null }), rec('r2', 'github', { repo: 'o/r', pr: 53, thread: 30 })]);
  const w = writers();
  await sendRecommend(dir(), 'w/A1', 'r1', { writers: w });
  await sendRecommend(dir(), 'w/A1', 'r2', { writers: w });
  // Unsigned: the words, then only the marker that keeps the PR poll from hearing it as the owner's.
  assert.deepEqual(w.sent.map(([, a]) => [a.repo, a.pr, a.replyTo, a.body]), [
    ['o/r', 53, undefined, `Words for r1.\n\n${CLAUDE_MARK}`],
    ['o/r', 53, '30', `Words for r2.\n\n${CLAUDE_MARK}`],
  ]);
  assert.equal(recOf('r1').sent.url, 'https://github.com/o/r/pull/53#issuecomment-1');
  assert.ok(recOf('r1').sent.at);
  assert.equal(recOf('r2').sent.url, 'https://github.com/o/r/pull/53#issuecomment-2');
  // Sent twice is refused, as is one the card doesn't have.
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: w }), /the recommended reply r1 on w\/A1 is already sent/);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'zz', { writers: w }), /no recommended reply zz waits on w\/A1/);
  assert.equal(w.sent.length, 2);
});

test("a GitHub send never stores sending, and a second Send while its post awaits is refused", async () => {
  sendBoard([rec('r1', 'github', { repo: 'o/r', pr: 53, thread: null })]);
  let posted;
  let started;
  const awaiting = new Promise((resolve) => { started = resolve; });
  const post = () => { started(); return new Promise((done) => { posted = done; }); };
  const first = sendRecommend(dir(), 'w/A1', 'r1', { writers: { ...writers(), post } });
  await awaiting;
  // While the post awaits, the card holds the reply open: a server that dies now leaves it to Send again.
  assert.equal(recOf('r1').sending, undefined);
  const w = writers();
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: w }), /the recommended reply r1 on w\/A1 is already sending/);
  assert.equal(w.sent.length, 0);
  posted('https://github.com/o/r/pull/53#issuecomment-1');
  await first;
  assert.equal(recOf('r1').sent.url, 'https://github.com/o/r/pull/53#issuecomment-1');
  assert.equal(recOf('r1').sending, undefined);
  // Once settled, the guard is gone: the next refusal is the stored sent, not the flight.
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: w }), /is already sent/);
});

test('Send posts to Linear through its client, and a failure reads not sent with a red line until a retry goes', async () => {
  sendBoard([rec('r1', 'linear', { issue: 'ENG-10' })]);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: writers({ fails: 'Linear refused the key.' }) }), /Linear refused the key/);
  assert.equal(recOf('r1').failed, 'Linear refused the key.');
  assert.equal(recOf('r1').sent, undefined);
  const w = writers();
  await sendRecommend(dir(), 'w/A1', 'r1', { writers: w });
  assert.deepEqual(w.sent, [['linear', 'ENG-10', 'Words for r1.']]);
  assert.deepEqual(recOf('r1').sent.url, 'https://linear.app/acme/issue/ENG-10#comment-c9');
  assert.equal(recOf('r1').failed, undefined);
  assert.deepEqual(thread().filter((l) => l.kind === 'hub').map((l) => l.line), ['post-failed', 'post-cleared']);
});

// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test("a reply that is known not to have arrived is the page's to send again, and records nothing; Linear's is one comment by its id", async () => {
  sendBoard([rec('r1', 'linear', { issue: 'ENG-10' }), rec('r2', 'github', { repo: 'o/r', pr: 53, thread: null })]);
  const ids = [];
  const down = (error) => ({ ...writers(), post: async () => { throw error; }, linear: () => ({ postComment: async (_issue, _body, { id }) => { ids.push(id); throw error; } }) });
  const again = (e) => e.status === 503;
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { sendId: 's1', writers: down(Object.assign(new Error('Could not reach Linear'), { status: 502 })) }), again);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { sendId: 's1', writers: down(Object.assign(new Error('Could not reach Linear'), { status: 502 })) }), again);
  assert.equal(new Set(ids).size, 1);
  assert.match(ids[0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r2', { sendId: 's2', writers: down(Object.assign(new Error('GitHub rate limited'), { limited: 9 })) }), again);
  assert.deepEqual([recOf('r1').failed, recOf('r2').failed, recOf('r2').posting], [undefined, undefined, undefined]);
  assert.deepEqual(thread().filter((l) => l.kind === 'hub'), []);
  const w = writers();
  await sendRecommend(dir(), 'w/A1', 'r2', { sendId: 's2', writers: w });
  await sendRecommend(dir(), 'w/A1', 'r2', { sendId: 's2', writers: w });
  assert.equal(w.sent.length, 1, 'the same send again answers as sent');
});

test("a reply GitHub never answered, or that a server died in the middle of, posts again only on a new Send", async () => {
  sendBoard([rec('r1', 'github', { repo: 'o/r', pr: 53, thread: null }), rec('r2', 'github', { repo: 'o/r', pr: 53, thread: null, posting: t(7), send: 's2' })]);
  const w = writers();
  const cut = { ...w, post: async () => { throw Object.assign(new Error('cut off'), { unsure: true }); } };
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { sendId: 's1', writers: cut }), /didn’t say whether it took this reply/);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { sendId: 's1', writers: w }), /didn’t say whether it took this reply/);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r2', { sendId: 's2', writers: w }), /didn’t say whether it took this reply/);
  assert.equal(w.sent.length, 0);
  assert.deepEqual(recommendStates([{ recommend: { id: 'r1' } }], stored().recommends)[0].recommend.state, 'unsure');
  await sendRecommend(dir(), 'w/A1', 'r1', { sendId: 's3', writers: w });
  await sendRecommend(dir(), 'w/A1', 'r2', { sendId: 's4', writers: w });
  assert.equal(w.sent.length, 2);
  assert.deepEqual([recOf('r1').unsure, recOf('r1').posting], [undefined, undefined]);
});

test("Send queues a Slack reply unsigned in the message's thread; it reads sending until the hub posts it, then sent, or not sent once given up", async (ctx) => {
  onHome(ctx);
  sendBoard([rec('r1', 'slack', { channel: 'D2', thread_ts: '1.1' }), rec('r2', 'slack', { channel: 'D2', thread_ts: '1.1' })]);
  const w = writers();
  await sendRecommend(dir(), 'w/A1', 'r1', { writers: w });
  await sendRecommend(dir(), 'w/A1', 'r2', { writers: w });
  assert.deepEqual(w.sent[0], ['slack', { what: "w/A1's recommended reply", channel: 'D2', thread_ts: '1.1', text: 'Words for r1.', signed: false, recommend: { site: dir(), key: 'w/A1', id: 'r1' } }]);
  assert.ok(recOf('r1').sending);
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: w }), /the recommended reply r1 on w\/A1 is already sending/);
  // With no Slack domain known, Sent links the message it answered.
  await recommendPosted({ site: dir(), key: 'w/A1', id: 'r1' }, { channel: 'D2', ts: '3.3', thread_ts: '1.1' });
  assert.equal(recOf('r1').sent.url, 'https://x/r1');
  assert.equal(recOf('r1').sending, undefined);
  write(`${process.env.HOME}/.claude/kickflip/slack.json`, { slack_domain: 'acme' });
  await recommendDropped({ site: dir(), key: 'w/A1', id: 'r2' }, 'channel_not_found');
  assert.equal(recOf('r2').failed, 'channel_not_found');
  assert.equal(recOf('r2').sending, undefined);
  await sendRecommend(dir(), 'w/A1', 'r2', { writers: w });
  await recommendPosted({ site: dir(), key: 'w/A1', id: 'r2' }, { channel: 'D2', ts: '4.4', thread_ts: '1.1' });
  assert.equal(recOf('r2').sent.url, 'https://acme.slack.com/archives/D2/p44?thread_ts=1.1&cid=D2');
});

// docs/adr/2026-12-22-1212-linear-and-slack-start-off.md
test('with Slack off Send says so and leaves the reply open', async (ctx) => {
  onHome(ctx);
  sendBoard([rec('r1', 'slack', { channel: 'D2', thread_ts: '1.1' })]);
  write(at('kickflip', 'slack.json'), { on: false });
  const w = writers();
  await assert.rejects(sendRecommend(dir(), 'w/A1', 'r1', { writers: w }), /Slack is off \(turn it on in Hub › Integrations\), so this reply can't be sent/);
  assert.deepEqual([w.sent, recOf('r1').sending], [[], undefined]);
});

test("the hub's Slack queue posts a sent reply unsigned and records it sent, or not sent once it gives it up", async (ctx) => {
  onHome(ctx);
  sendBoard([rec('r1', 'slack', { channel: 'D2', thread_ts: '1.1' }), rec('r2', 'slack', { channel: 'D2', thread_ts: '1.1' })]);
  await sendRecommend(dir(), 'w/A1', 'r1');
  await sendRecommend(dir(), 'w/A1', 'r2');
  const [one, two] = (await slackOwed({ boards: [] })).sends;
  assert.deepEqual(sendShape(one), { id: one.id, what: "w/A1's recommended reply", channel: 'D2', thread_ts: '1.1', text: 'Words for r1.' });
  await one.record({ channel: 'D2', ts: '3.3', thread_ts: '1.1' });
  assert.equal(recOf('r1').sent.url, 'https://x/r1');
  // While it waits in the queue it takes no skip, and the owner's answer there leaves it.
  await assert.rejects(dismissRecommend(dir(), 'w/A1', 'r2'), /the recommended reply r2 on w\/A1 is sending or sent, so it takes no skip/);
  await clearRecommends(dir(), 'w/A1', { source: 'slack', at: t(9), channel: 'D2', thread_ts: '1.1' });
  await two.drop('channel_not_found');
  assert.equal(recOf('r2').failed, 'channel_not_found');
  assert.deepEqual((await slackOwed({ boards: [] })).sends, []);
  // One the card no longer holds once its send goes records nothing, and its send still leaves the queue.
  await sendRecommend(dir(), 'w/A1', 'r2');
  const [three] = (await slackOwed({ boards: [] })).sends;
  write(site('orch', 'data', 'w.json'), { ...read(site('orch', 'data', 'w.json')), items: [{ ...stored(), recommends: [recOf('r1')] }] });
  await three.record({ channel: 'D2', ts: '5.5', thread_ts: '1.1' });
  assert.deepEqual(stored().recommends.map((r) => r.id), ['r1']);
  assert.deepEqual((await slackOwed({ boards: [] })).sends, []);
});

test("a sent reply is off the card's Action needed and Next, and the owner's later answer there leaves it", async () => {
  const built = (recommends) => buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: {}, working: {}, delivered: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: t(0), lane: 'todo', phase: 'discussing', recommends }] } }] }).items[0];
  const sent = rec('r1', 'slack', { channel: 'D2', thread_ts: '1.1', sent: { at: t(7), url: 'https://x/p' } });
  assert.equal(built([sent]).action, null);
  const two = built([sent, rec('r2', 'linear', { issue: 'ENG-10' })]);
  assert.deepEqual([two.action.id, two.ownerNext], ['r2', 'Reply to Linear message']);
  sendBoard([sent]);
  await clearRecommends(dir(), 'w/A1', { source: 'slack', at: t(9), channel: 'D2', thread_ts: '1.1' });
  assert.deepEqual(stored().recommends.map((r) => r.id), ['r1']);
});

test("each recommend line carries its reply's state: open, sending, sent, not sent, or gone once cleared, dismissed or replaced", () => {
  const line = (id) => ({ ts: t(6), who: 'claude', text: 'Hi.', recommend: { id, source: 'github', url: `https://x/${id}` } });
  const plain = { ts: t(5), who: 'love', text: 'Hello.' };
  const states = recommendStates([plain, line('r1'), line('r2'), line('r3'), line('r4'), line('r5')], [
    rec('r1', 'github', { by: 'Ann' }), rec('r2', 'github', { sending: t(7) }), rec('r3', 'github', { sent: { at: t(7), url: 'https://x/c' } }), rec('r4', 'github', { failed: 'boom' }),
  ]);
  assert.equal(states[0], plain);
  assert.deepEqual(states.slice(1).map((m) => m.recommend), [
    { id: 'r1', source: 'github', url: 'https://x/r1', state: 'open', by: 'Ann' },
    { id: 'r2', source: 'github', url: 'https://x/r2', state: 'sending' },
    { id: 'r3', source: 'github', url: 'https://x/r3', state: 'sent', sent: { at: t(7), url: 'https://x/c' } },
    { id: 'r4', source: 'github', url: 'https://x/r4', state: 'failed' },
    { id: 'r5', source: 'github', url: 'https://x/r5', state: 'gone' },
  ]);
  // The board's thread view draws them the same.
  const board = buildBoard({ now: Date.parse(t(59)), owner: {}, events: [], threads: { 'w/A1': [line('r1')] }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: t(0), lane: 'todo', phase: 'discussing', recommends: [rec('r1', 'github')] }] } }] });
  assert.equal(board.threadViews['w/A1'].find((m) => m.recommend).recommend.state, 'open');
});
