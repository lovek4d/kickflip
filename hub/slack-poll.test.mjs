// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventLog, fakeConnector } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fakeDevice } from './fake-device.mjs';

// push.mjs, boards.mjs and store.mjs read HOME as they load, so it is set before they are imported.
const home = tempDir('slack-poll-');
process.env.HOME = home;
const { slackPoll, recordSends, taggedReads } = await import('./slack-poll.mjs');
const { noteOurs } = await import('./our-posts.mjs');
const { slackStatus } = await import('./slack.mjs');
const { slackOwed, recordSent, skipSend } = await import('./slack-out.mjs');
const store = await import('../board/store.mjs');
const { queueSlackReply, slackThread, slackAnswer, slackTask, slackSay, slackLink } = await import('../board/slack-store.mjs');
const { queuedSlack, queueSlack } = await import('./slack-queue.mjs');
const { SLACK_TRIES } = await import('./slack-failures.mjs');
const { runCommand } = await import('../board/commands.mjs');

const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const site = kf('sites', 'orch');
const boards = [{ route: 'orch', dir: site, title: 'Orch' }];
const waveFile = path.join(home, '.claude', 'waves', 'w', 'wave.json');
const eventsFile = path.join(site, 'data', 'events.jsonl');
const addEvent = (e) => { fs.mkdirSync(path.dirname(eventsFile), { recursive: true }); fs.appendFileSync(eventsFile, JSON.stringify(e) + '\n'); };
const ann = { id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann' };
const pr = (over = {}) => ({ state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', head: 'aaa0000000', title: 'Fix limiter', additions: 84, deletions: 12, files: 5, approved: false, ...over });
const setPRs = (prs) => write(kf('github-state.json'), { prs });
// Before the fake connector's first ts, so every message it holds is newer than intake's mark; a Sunday in Los Angeles.
const START = 1792790000000;

beforeEach(() => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [ann.id] });
  write(kf('reviewers.json'), { reviewers: [ann] });
  write(kf('slack.json'), { timezone: 'America/Los_Angeles', owner_slack_user: 'U0', slack_domain: 'acme' });
  write(kf('settings.json'), { nightly: '00:00' });
});

// A poll over a fake connector. → {poll, world, connector, at, lines, pushes, routes, tick()}: tick(s) moves the clock
// s seconds on and runs the poll. push and withdraw, when given, stand in for push.mjs's instead of recording titles;
// call, when given, answers in the fake connector's place.
/** @param {{ push?: any, withdraw?: any, call?: any }} [stand] */
function poller({ push, withdraw = async () => ({ dropped: [], closed: [] }), call = undefined } = {}) {
  const world = { owner: 'U0', dms: { U1: 'D1', U2: 'D2' }, url: 'https://acme.slack.com/', messages: [], reactions: [] };
  const connector = fakeConnector(world);
  const at = { now: START };
  const lines = [];
  const pushes = [];
  const bodies = [];
  const routes = [];
  const poll = slackPoll({ boards: () => boards, log: (...l) => lines.push(l.join(' ')), clock: () => at.now, call: call || connector.call,
    push: push || (async (p) => { pushes.push(p.title); bodies.push(p.body); return {}; }), withdraw, route: async () => { routes.push(at.now); return { routed: [] }; }, listening: () => false });
  return { poll, world, connector, at, lines, pushes, bodies, routes, tick: async (s = 60) => { at.now += s * 1000; return poll.run(); } };
}
const SIGN = '\n\n_- written by Claude Opus :skateboard:_';

test("a reviewer's day thread opens with the digest, its PR's link as its reply, in one call; the digest has no count and nothing goes twice", async () => {
  const p = poller();
  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'Limits', prs: [{ number: 1 }], risk: 'low' }] });
  setPRs({ 'o/r#1': pr() });
  // The first call reads the connector; review sends wait until it has answered once.
  await p.poll.run();
  assert.deepEqual(p.connector.calls[0].sends, []);
  assert.equal(p.connector.calls[0].reads.asks_since, null);
  await p.tick();
  const [header, link] = p.connector.calls[1].sends;
  // The reviewer's DM is their user id until a post names it, and the link replies to the header posted in the same call.
  // Code alone writes a digest, so it goes unsigned, and the connector gets no mark of that
  // ([Only a Slack post with a model's words is signed](../docs/adr/2026-12-14-1632-only-a-slack-post-with-a-models-words-is-signed.md)).
  assert.deepEqual([header.channel, header.text, link.thread_of, link.text], ['U1', 'Orch Digest', header.id, '> **[Fix limiter](https://github.com/o/r/pull/1)**\n> _+84/-12 · 5 files · low risk_']);
  assert.deepEqual(['signed' in header, 'signed' in link], [false, false]);
  const [opener, reply] = p.world.messages;
  assert.deepEqual([opener.channel, reply.channel, reply.thread_ts], ['D1', 'D1', opener.ts]);
  const record = read(path.join(site, 'data', 'pr-slack.json'))['o/r#1'].links.Ann;
  assert.deepEqual([record.channel, record.thread_ts, record.ts], ['D1', opener.ts, reply.ts]);
  await p.tick();
  assert.deepEqual(p.connector.calls[2].sends, []);
  assert.equal(p.world.messages.length, 2);

  // Each state's reaction is added once; the connector can't remove one, so approved stays beside merged.
  setPRs({ 'o/r#1': pr({ reviewDecision: 'APPROVED', approved: true }) });
  await p.tick();
  setPRs({ 'o/r#1': pr({ reviewDecision: 'APPROVED', approved: true, state: 'MERGED' }) });
  await p.tick();
  await p.tick();
  assert.deepEqual(p.world.reactions.map((r) => [r.ts, r.name]), [[reply.ts, 'white_check_mark'], [reply.ts, 'large_purple_circle']]);
  assert.deepEqual(p.connector.calls.at(-1).sends, []);
});

test("a reviewer's message in the day thread wakes the board with its words; slack thread shows them and slack answer queues the reply the hub posts", async () => {
  const p = poller();
  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'Limits', prs: [{ number: 1 }] }] });
  setPRs({ 'o/r#1': pr() });
  await p.poll.run();
  await p.tick();
  const opener = p.world.messages[0];
  p.connector.say({ channel: 'D1', user: 'U1', name: 'Ann', text: '@kickflip is the limit per key?', thread_ts: opener.ts });
  await p.tick();
  const [q] = eventLog(site).filter((e) => e.kind === 'slack-question');
  assert.deepEqual([q.data.reviewer, q.data.from, q.data.answer, q.data.name, q.data.text], ['Ann', 'reviewer', true, 'Ann', '@kickflip is the limit per key?']);
  assert.deepEqual((await slackThread(site, q.id)).lines, ['→ Ann: @kickflip is the limit per key?']);
  assert.deepEqual((await slackAnswer(site, q.id, 'Yes, **per key**.')).lines, ["queued the answer for Ann's day thread; the hub posts it within a minute"]);
  await p.tick(15);
  assert.deepEqual([p.world.messages.at(-1).text, p.world.messages.at(-1).thread_ts], [`Yes, **per key**.${SIGN}`, opener.ts]);
  // The hub's own answer, signed off, wakes nobody.
  await p.tick();
  assert.equal(eventLog(site).filter((e) => e.kind === 'slack-question').length, 1);
  const filed = await slackTask(site, q.id, 'waves', { title: 'per-key limits', notes: 'From Ann.' }).catch((e) => e);
  assert.ok(!(filed instanceof Error) || !/kept its words/.test(filed.message));
  // docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md:
  // a reviewer's message naming no kickflip still wakes the board, but takes no words back.
  p.connector.say({ channel: 'D1', user: 'U1', name: 'Ann', text: 'And per user?', thread_ts: opener.ts });
  await p.tick();
  const plain = eventLog(site).filter((e) => e.kind === 'slack-question').at(-1);
  assert.deepEqual([plain.data.text, plain.data.answer], ['And per user?', false]);
  await assert.rejects(slackAnswer(site, plain.id, 'Per key only.'), /slack answer posts words back only to a message that names kickflip; Ann's names none: act on it \(slack task for a request for work\) or slack skip it instead/);
});

test("slack say queues the words, signed off, for the reviewer's day thread once it is open, else their DM; the next call posts them verbatim", async () => {
  const p = poller();
  write(waveFile, { repo: 'o/r', items: [] });
  await p.poll.run();
  const now = new Date(START);
  assert.deepEqual((await slackSay(site, '@ann', 'Batching is **filed**.', { now })).lines, ["queued for Ann; the hub posts it within a minute"]);
  assert.equal((await queuedSlack()).length, 1);
  await p.tick(15);
  // No day thread is open with nothing in review, so the words go in the DM itself.
  assert.deepEqual(p.connector.calls.at(-1).sends.map((s) => [s.channel, s.thread_ts, s.text]), [['U1', undefined, `Batching is **filed**.${SIGN}`]]);
  assert.deepEqual([p.world.messages.at(-1).text, await queuedSlack()], [`Batching is **filed**.${SIGN}`, []]);

  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'Limits', prs: [{ number: 1 }] }] });
  setPRs({ 'o/r#1': pr() });
  await p.tick();
  const opener = p.world.messages.find((m) => m.text === 'Orch Digest');
  await slackSay(site, 'Ann', 'Merged.', { now });
  await p.tick(15);
  assert.deepEqual([p.world.messages.at(-1).text, p.world.messages.at(-1).thread_ts], [`Merged.${SIGN}`, opener.ts]);

  await assert.rejects(slackSay(site, 'Ann', 'x'.repeat(251), { now }), /runs to 251 characters, past the orchestrator's 250/);
  await assert.rejects(slackSay(site, 'Zed', 'hi', { now }), /no reviewer "Zed" on this board; its reviewers are Ann/);
  assert.deepEqual(await queuedSlack(), []);
});

test("slack link queues a PR's message in the one layout; the next call posts it verbatim, unsigned, and records it, so the board sends no second", async () => {
  const p = poller();
  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'Limits', prs: [{ number: 1 }], risk: 'low' }] });
  await p.poll.run();
  const now = new Date(START);
  // A PR on no card, its size from GitHub.
  const sizes = [];
  const readPR = async (q) => { sizes.push(q); return { title: 'Retry <slow> jobs', additions: 3, deletions: 1, files: 1 }; };
  assert.deepEqual((await slackLink(site, 'https://github.com/o/r/pull/2', 'Ann', { now, readPR })).lines, ["queued o/r#2 for Ann; the hub posts it within a minute"]);
  assert.deepEqual(sizes.map((q) => [q.repo, q.pr]), [['o/r', 2]]);
  await p.tick(15);
  assert.deepEqual(p.connector.calls.at(-1).sends.map((s) => [s.text, 'signed' in s]), [['> **[Retry slow jobs](https://github.com/o/r/pull/2)**\n> _+3/-1 · 1 file_', false]]);
  const posted = p.world.messages.at(-1);
  const record = read(path.join(site, 'data', 'pr-slack.json'))['o/r#2'].links.Ann;
  assert.deepEqual([record.channel, record.ts, 'posting_at' in record], ['D1', posted.ts, false]);
  await assert.rejects(slackLink(site, 'o/r#2', 'Ann', { now, readPR }), /already sent o\/r#2 to Ann/);

  // A card's PR the hub holds state for takes its size from that state and its risk from the card; once queued, the
  // board owes no link of its own.
  setPRs({ 'o/r#1': pr() });
  await slackLink(site, 'o/r#1', 'U1', { now, readPR: () => assert.fail('read from the hub state') });
  await p.tick(15);
  await p.tick();
  const queuedLink = p.connector.calls.flatMap((c) => c.sends).find((s) => s.id.startsWith('q-') && s.text.includes('pull/1)'));
  assert.equal(queuedLink.text, '> **[Fix limiter](https://github.com/o/r/pull/1)**\n> _+84/-12 · 5 files · low risk_');
  assert.deepEqual(p.connector.calls.flatMap((c) => c.sends).filter((s) => s.id.startsWith('link:')), [], 'the board sent no link of its own');
  assert.ok(read(path.join(site, 'data', 'pr-slack.json'))['o/r#1'].links.Ann.ts);
  await assert.rejects(slackLink(site, 'nope', 'Ann', { now, readPR }), /"nope" is no PR/);
});

test('a kickflip in a 1:1 DM is filed once and routed at once, with its thread up to it; its 👀 goes on the next call', async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  const opener = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: 'the export button 500s' });
  const ask = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip can you look?', thread_ts: opener });
  p.connector.say({ channel: 'G5', user: 'U2', name: 'Bob', text: 'kickflip in a group DM' });
  // Our own post is passed over by its noted ts, as recordSends notes it.
  await noteOurs('slack', p.connector.say({ channel: 'D2', user: 'U0', text: `kickflip, our own post${SIGN}` }));
  await p.tick();
  assert.ok(p.connector.calls[1].reads.asks_since);
  const [queued] = read(kf('route-queue.json')).queue;
  assert.deepEqual([queued.text, queued.from.by, queued.from.slack], ['Bob: the export button 500s\n\nBob: @kickflip can you look?', 'Bob', { channel: 'D2', thread_ts: opener, ts: ask, reacted: 'eyes' }]);
  assert.equal(p.routes.length, 1, 'routed at once');
  // The reaction was queued, so the next tick posts it at once.
  await p.tick(15);
  assert.deepEqual(p.world.reactions, [{ channel: 'D2', ts: ask, name: 'eyes' }]);
  await p.tick();
  assert.equal(read(kf('route-queue.json')).queue.length, 1, 'filed once');
});

test("a digest naming kickflip in the owner's DM goes unsigned and is not filed as an ask: it is ours by its ts", async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Kickflip', items: 'waves', reviewer_picks: [ann.id] });
  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'kickflip limits', prs: [{ number: 1 }] }] });
  setPRs({ 'o/r#1': pr({ title: 'kickflip: fix limiter' }) });
  await p.poll.run();
  await p.tick();
  await p.tick();
  assert.deepEqual(p.world.messages.map((m) => [m.channel, m.text.split('\n').at(0), m.text.includes(SIGN)]),
    [['D1', 'Kickflip Digest', false], ['D1', '> **[kickflip: fix limiter](https://github.com/o/r/pull/1)**', false]]);
  assert.ok(p.connector.calls[1].reads.asks_since, 'the call that posted them searched the DMs');
  assert.equal(fs.existsSync(kf('route-queue.json')), false, 'nothing filed');
});

test("a Slack-filed task's replies post into its thread once, signed off; later replies there land on the task", async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewer_picks: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', lane: 'todo', phase: 'discussing' }] });
  const asked = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' });
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s',
    routed: { reason: 'the only board', via: 'slack', by: 'Bob', link: `https://acme.slack.com/archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked, reacted: 'eyes' }, at: '2026-11-15T09:00:00Z' } } });
  const written = await store.writeReply(site, 'ea', 'Looking: the export job times out at 30s.');
  await queueSlackReply(site, written.queued.key, written.queued.name, written.queued.thread);
  await p.poll.run();
  await p.tick();
  const inThread = () => p.world.messages.filter((m) => m.thread_ts === asked).map((m) => m.text);
  assert.deepEqual(inThread(), [`Looking: the export job times out at 30s.${SIGN}`]);
  p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: 'Still 500s', thread_ts: asked });
  // docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md:
  // every reply wakes the orchestrator: a teammate's who didn't ask, and the owner's own naming no kickflip, under their name.
  p.connector.say({ channel: 'D2', user: 'U3', name: 'Cat', text: 'Same here', thread_ts: asked });
  p.connector.say({ channel: 'D2', user: 'U0', name: 'Love', text: 'Thanks both', thread_ts: asked });
  p.connector.say({ channel: 'D2', user: 'U0', name: 'Love', text: 'kickflip, check the logs', thread_ts: asked });
  await p.tick();
  await p.tick();
  assert.deepEqual(inThread().length, 5, 'posted once, and our own post is not copied back');
  const copied = eventLog(site).filter((e) => e.kind === 'item-message');
  assert.deepEqual(copied.map((e) => [e.data.key, e.data.text, e.data.slack.by]), [['items/T-1', 'Still 500s', 'Bob'], ['items/T-1', 'Same here', 'Cat'], ['items/T-1', 'Thanks both', 'Love'], ['items/T-1', 'kickflip, check the logs', undefined]]);
  // Words back go only to a message naming kickflip, each judged on its own: the ask, earlier in the thread, opens nothing.
  await assert.rejects(store.writeReply(site, copied[0].id, 'Fixed now.'), /reply posts words back to Slack only for a message that names kickflip; Bob's names none: act on it and mark it with reply [\w-]+ --no-reply instead/);
  assert.ok((await store.writeReply(site, copied[3].id, 'The logs show a timeout.')).queued);
  assert.ok(p.world.reactions.some((r) => r.ts === asked && r.name === 'white_check_mark'), 'the answered ask shows done');
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
test("each message the poll posts is noted as ours, so following its thread passes over it even unsigned; a reaction's message is not ours", async () => {
  // Slack reads back every message with its sign-off dropped, as a post with no LLM words goes.
  const unsigned = (answer) => ({ ...answer, threads: answer.threads.map((t) => ({ ...t, messages: t.messages.map((m) => ({ ...m, text: m.text.replace(SIGN, '') })) })) });
  /** @type {any} */
  let p = null;
  p = poller({ call: async (batch) => unsigned(await p.connector.call(batch)) });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewer_picks: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', lane: 'todo', phase: 'discussing' }] });
  const asked = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' });
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s',
    routed: { reason: 'the only board', via: 'slack', by: 'Bob', link: `https://acme.slack.com/archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked, reacted: 'eyes' }, at: '2026-11-15T09:00:00Z' } } });
  await queueSlack({ what: ':eyes: on the ask', react: { channel: 'D2', ts: asked, name: 'eyes' } });
  const written = await store.writeReply(site, 'ea', 'Looking.');
  await queueSlackReply(site, written.queued.key, written.queued.name, written.queued.thread);
  await p.poll.run();
  await p.tick();
  const reply = p.world.messages.find((m) => m.thread_ts === asked && m.user === 'U0');
  assert.ok(p.world.reactions.some((r) => r.ts === asked), 'the reaction went');
  const noted = read(kf('our-posts.json')).slack;
  assert.deepEqual([Object.hasOwn(noted, reply.ts), Object.hasOwn(noted, asked)], [true, false]);
  await p.tick();
  assert.deepEqual(eventLog(site).filter((e) => e.kind === 'item-message'), [], 'our reply is not copied back onto its task');
});

test('every ask and thread message the poll read says whether kickflip posted it, and an ask whether kickflip opened its thread', async () => {
  await noteOurs('slack', '10.000000');
  const { asks, threads } = taggedReads({
    asks: [{ ts: '10.000000' }, { ts: '11.000000', thread_ts: '10.000000' }, { ts: '12.000000', thread_ts: '12.000000' }],
    threads: [{ channel: 'D1', thread_ts: '10.000000', messages: [{ ts: '10.000000' }, { ts: '11.000000' }] }],
  });
  assert.deepEqual(asks.map((m) => [m.ours, m.thread_ours]), [[true, true], [false, true], [false, false]]);
  assert.deepEqual(threads[0].messages.map((m) => m.ours), [true, false]);
});

test('a message the call posted is noted as ours even when recording it throws', async () => {
  const sends = [{ id: 's1', what: 'the reply', record: async () => { throw new Error('disk full'); } }];
  const sent = await recordSends(sends, { sent: [{ id: 's1', channel: 'D1', ts: '1792790001.000100' }], failed: [] });
  assert.deepEqual(sent.failed, ['recording the reply: disk full']);
  assert.ok(Object.hasOwn(read(kf('our-posts.json')).slack, '1792790001.000100'));
});

// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
test("a Slack reply that fails writes one red line on its task, retries write none, and the post that goes clears it and stamps the reply's time and link", async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewer_picks: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', lane: 'todo', phase: 'discussing' }] });
  const asked = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' });
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s',
    routed: { reason: 'the only board', via: 'slack', by: 'Bob', link: `https://acme.slack.com/archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked, reacted: 'eyes' }, at: '2026-11-15T09:00:00Z' } } });
  const written = await store.writeReply(site, 'ea', 'Looking.');
  await queueSlackReply(site, written.queued.key, written.queued.name, written.queued.thread);
  p.world.failing = ['reply:orch:items/T-1:ea'];
  await p.poll.run();
  await p.tick();
  await p.tick();
  const thread = () => fs.readFileSync(path.join(site, 'data', 'threads', 'items__T-1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((l) => l.kind === 'hub');
  assert.deepEqual(thread().map((l) => [l.line, l.text]), [['post-failed', "Couldn't post a reply to its Slack thread: channel_not_found"]]);
  delete p.world.failing;
  await p.tick();
  await p.tick();
  assert.deepEqual(thread().map((l) => [l.line, l.text]), [['post-failed', "Couldn't post a reply to its Slack thread: channel_not_found"], ['post-cleared', 'Posted a reply to its Slack thread after it failed']]);
  const posted = p.world.messages.find((m) => m.thread_ts === asked && m.user === 'U0');
  const { withReply } = await import('../board/snapshot.mjs');
  assert.deepEqual((await withReply(site, eventLog(site).find((e) => e.id === 'ea'))).reply.posted, {
    source: 'slack', at: new Date(Number(posted.ts) * 1000).toISOString(), link: `https://acme.slack.com/archives/D2/p${posted.ts.replace('.', '')}?thread_ts=${asked}&cid=D2` });
});

// docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
test("the owner's own later reply in a Slack-filed task's thread clears the recommended reply waiting there; a teammate's doesn't", async () => {
  const p = poller();
  const asked = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' });
  const rec = (id, thread_ts) => ({ id, source: 'slack', at: '2026-01-01T00:00:00.000Z', url: 'https://acme.slack.com/x', message: 's1', channel: 'D2', thread_ts });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewer_picks: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', lane: 'todo', phase: 'discussing', recommends: [rec('r1', asked), rec('r2', '9.9')] }] });
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s',
    routed: { reason: 'the only board', via: 'slack', by: 'Bob', link: `https://acme.slack.com/archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked, reacted: 'eyes' }, at: '2026-11-15T09:00:00Z' } } });
  await p.poll.run();
  const left = () => (read(path.join(site, 'items.json')).items[0].recommends || []).map((r) => r.id);
  p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: 'Any news?', thread_ts: asked });
  await p.tick();
  assert.deepEqual(left(), ['r1', 'r2']);
  p.connector.say({ channel: 'D2', user: 'U0', name: 'Love', text: 'Friday.', thread_ts: asked });
  await p.tick();
  assert.deepEqual(left(), ['r2'], 'only the one on that thread');
  const lines = fs.readFileSync(path.join(site, 'data', 'threads', 'items__T-1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.filter((l) => l.command === 'recommend-cleared').map((l) => l.text), ['Reply to Slack message cleared: you answered there']);
});

test("a call the connector can't answer reads red with why at once, is pushed once after 10 minutes down, and the next answer clears it; nothing it was handed counts as sent", async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  p.world.unreachable = 'not-found';
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  const failed = await p.tick();
  assert.equal(failed.error, 'not-found');
  assert.equal(slackStatus().error, 'not-found');
  assert.equal(p.lines.filter((l) => l.includes('the connector call failed')).length, 1);
  await p.tick(); await p.tick(); await p.tick(240);
  assert.deepEqual(p.pushes, [], 'under 10 minutes down');
  await p.tick(120);
  await p.tick(120);
  assert.deepEqual(p.pushes, ['Claude’s Slack connector didn’t answer']);
  assert.deepEqual(p.bodies, ['Slack sends and reads wait until it does: Slack connector not found']);
  assert.equal(p.lines.filter((l) => l.includes('the connector call failed')).length, 1);
  assert.equal((await slackOwed({ boards })).sends.length, 1, 'the send stays owed');
  delete p.world.unreachable;
  await p.tick(480);
  assert.deepEqual(Object.keys(slackStatus()).sort(), ['answered_at', 'read_at']);
  assert.deepEqual([p.world.messages.map((m) => m.text), (await slackOwed({ boards })).sends], [[`hello${SIGN}`], []]);
});

test('a call whose Slack tools fail after it posted records what it posted, so the next call posts none of it again', async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  Object.assign(p.world, { unreachable: 'refused', postsFirst: true });
  const failed = await p.tick();
  assert.deepEqual([failed.error, failed.posted, slackStatus().error], ['refused', ['a test'], 'refused']);
  assert.deepEqual(await queuedSlack(), [], 'nothing stays owed');
  delete p.world.unreachable;
  await p.tick();
  assert.deepEqual(p.world.messages.map((m) => m.text), [`hello${SIGN}`]);
});

test("a call that times out after it posted loses its answer; the next is handed the send with when it first went, and finds it there instead of posting it again", async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  p.world.lost = true;
  const first = (await p.tick()) && p.at.now;
  delete p.world.lost;
  const again = await p.tick();
  assert.deepEqual(p.connector.calls.at(-2).sends.map((s) => s.since), [undefined], 'a first try reads nothing first');
  assert.deepEqual(p.connector.calls.at(-1).sends.map((s) => s.since), [(first / 1000).toFixed(6)]);
  assert.deepEqual([again.posted, p.world.messages.map((m) => m.text)], [['a test'], [`hello${SIGN}`]]);
  assert.deepEqual(await queuedSlack(), []);
});

test('one failed call between working ones pushes nothing, and a working call ends the outage so the next one counts from its own first failure', async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  p.world.unreachable = 'not-found';
  await p.tick();
  delete p.world.unreachable;
  await p.tick();
  p.world.unreachable = 'not-found';
  await p.tick(); await p.tick(480);
  assert.deepEqual(p.pushes, [], 'nine minutes since this outage began');
  await p.tick(120);
  assert.equal(p.pushes.length, 1);
});

test('an outage that spans a restart pushes once, at 10 minutes from its first failure, and not again after the restart', async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  p.world.unreachable = 'not-found';
  await p.tick();
  const restart = () => slackPoll({ boards: () => boards, log: (...l) => p.lines.push(l.join(' ')), clock: () => p.at.now, call: p.connector.call,
    push: async (x) => { p.pushes.push(x.title); return {}; }, route: async () => ({ routed: [] }), listening: () => false });
  let again = restart();
  p.at.now += 300_000;
  await again.run();
  assert.deepEqual(p.pushes, [], 'five minutes since the first failure');
  again = restart();
  p.at.now += 300_000;
  await again.run();
  assert.equal(p.pushes.length, 1, 'ten minutes since the first failure, across a restart');
  again = restart();
  p.at.now += 60_000;
  await again.run();
  assert.equal(p.pushes.length, 1, 'once per outage, across a restart');
  assert.equal(p.lines.filter((l) => l.includes('the connector call failed')).length, 1, 'the log line on the first failure only');
  assert.ok(slackStatus().down_since && slackStatus().pushed_at);
});

// [The Slack poll backs off while the connector is unreachable](../docs/adr/2026-12-14-1338-the-slack-poll-backs-off-while-the-connector-is-unreachable.md)
// A poll whose connector answers unreachable → {p, minutes(n)}: minutes(n) ticks n more minutes and returns the
// minutes, counted from the first failed call at 0, at which a call was made.
async function gone(word = 'not-found') {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  p.world.unreachable = word;
  await p.poll.run();
  let minute = 0;
  const minutes = async (n) => {
    const called = [];
    for (let i = 0; i < n; i++) {
      minute++;
      if (await p.tick()) called.push(minute);
    }
    return called;
  };
  return { p, minutes };
}

test('an unreachable connector is called less and less often, down to every 15 minutes, and is still pushed at 10', async () => {
  for (const word of ['not-found', 'refused']) {
    fs.rmSync(path.join(home, '.claude', 'kickflip', 'slack-call.json'), { force: true });
    const { p, minutes } = await gone(word);
    assert.deepEqual(await minutes(10), [1, 2, 4, 8, 10], word);
    assert.equal(p.pushes.length, 1, 'pushed ten minutes after the first failure');
    assert.deepEqual(await minutes(50), [25, 40, 55], word);
  }
});

test('a backed-off poll starts no call for a new send or after a restart before it is due, and one answer brings back the minute', async () => {
  const { p, minutes } = await gone();
  await minutes(4);
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  assert.equal(await p.tick(15), null, 'a new send waits');
  const again = slackPoll(/** @type {any} */ ({ boards: () => boards, log: () => {}, clock: () => p.at.now, call: p.connector.call, listening: () => false }));
  assert.equal(await again.run(), null, 'a restart keeps the backoff');
  delete p.world.unreachable;
  p.at.now += 4 * 60_000;
  assert.ok(await p.poll.run(), 'the next due call');
  assert.equal(p.world.messages.at(-1).text.split('\n')[0], 'hello');
  assert.ok(await p.tick(), 'and every minute again');
  assert.ok(await p.tick());
});

test('Retry calls at once; a retry that fails leaves the backoff where it was, and one that answers ends it', async () => {
  const { p, minutes } = await gone();
  assert.deepEqual(await minutes(8), [1, 2, 4, 8]);
  p.at.now += 60_000;
  assert.ok(await p.poll.run({ retry: true }), 'at once, at minute 9');
  assert.equal(p.connector.calls.length, 6);
  assert.equal(slackStatus().misses, 5);
  // The wait is the same 8 minutes, from the retry: the push's 10-minute mark comes first, then 15.
  assert.equal(await p.tick(30), null);
  assert.ok(await p.tick(30), 'minute 10');
  delete p.world.unreachable;
  assert.ok(await p.poll.run({ retry: true }));
  assert.equal(slackStatus().misses, undefined);
  assert.ok(await p.tick(), 'the usual minute');
});

test('a call that throws neither counts toward the backoff nor ends it, and a send that fails in Slack counts nothing', async () => {
  let thrown = false;
  const connector = poller();
  const p = poller({ call: async (batch) => { if (thrown) throw new Error('claude -p failed'); return connector.connector.call(batch); } });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  connector.world.failing = [(await slackOwed({ boards: anyBoards })).sends[0].id];
  await p.poll.run();
  assert.equal(slackStatus().misses, undefined);
  delete connector.world.failing;
  connector.world.unreachable = 'not-found';
  await p.tick(); await p.tick(); await p.tick();
  assert.equal(slackStatus().misses, 3);
  thrown = true;
  p.at.now += 120_000;
  assert.ok(await p.poll.run());
  assert.equal(slackStatus().misses, 3);
});

// An outage pushed through push.mjs itself, to a fake device: → {p, device, flush()}, flush() sending what the queue
// holds, as the hub's flush after its checks does.
async function outageToDevice() {
  const push = await import('./push.mjs');
  const device = fakeDevice('https://phone.push.test/device');
  write(kf('push', 'subs.json'), [device.subscription]);
  const fetch = (url, init) => device.fetch(url, init);
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  const p = poller({ push: push.deliver, withdraw: (tags, route) => push.withdraw(tags, route, { fetch }) });
  await p.poll.run();
  p.world.unreachable = 'not-found';
  await p.tick(); await p.tick(600);
  assert.ok(slackStatus().pushed_at, 'the outage was pushed');
  assert.deepEqual(push.queueStatus().count, 1, 'the fault push waits in the queue');
  return { p, device, flush: () => push.flushQueue({ fetch }) };
}

test('a queued connector fault push is dropped once a call answers again, so the flush after sends nothing', async () => {
  const { p, device, flush } = await outageToDevice();
  delete p.world.unreachable;
  await p.tick();
  assert.equal(await flush(), null);
  assert.deepEqual(device.received, []);
});

test('a connector fault push still current at the flush goes', async () => {
  const { p, device, flush } = await outageToDevice();
  await p.tick();
  assert.equal((await flush()).sent, 1);
  assert.deepEqual(device.received.map((m) => [m.title, m.tag]), [['Claude’s Slack connector didn’t answer', 'slack-connector']]);
});

test('a connector fault push already sent is closed once a call answers again, and an answer with no pushed outage closes nothing', async () => {
  const { p, device, flush } = await outageToDevice();
  await flush();
  delete p.world.unreachable;
  await p.tick();
  await p.tick();
  assert.deepEqual(device.received.map((m) => m.close || m.title), ['Claude’s Slack connector didn’t answer', 'slack-connector']);
});

test('the poll calls every minute, at once on a tick when a new send waits, and a send that keeps failing waits for the minute', async () => {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  assert.equal(await p.tick(15), null);
  assert.equal(await p.tick(15), null);
  assert.ok(await p.tick(15), 'a minute, give or take a tick');
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  p.world.failing = [(await slackOwed({ boards })).sends[0].id];
  assert.ok(await p.tick(15), 'a new send goes at once');
  assert.equal(await p.tick(15), null, 'a failed one waits');
  delete p.world.failing;
  await p.tick(45);
  assert.deepEqual(p.world.messages.map((m) => m.text), [`hello${SIGN}`]);
  assert.deepEqual((await slackOwed({ boards })).sends, []);
});

test('slack sent records one of slack owed by its id, as posted, so it never goes again', async () => {
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  const [send] = (await slackOwed({ boards })).sends;
  assert.equal(send.text, `hello${SIGN}`);
  assert.equal(await recordSent(send.id, { channel: 'D2', ts: '1.0' }, { boards }), 'a test');
  assert.deepEqual((await slackOwed({ boards })).sends, []);
  await assert.rejects(recordSent(send.id, { channel: 'D2', ts: '1.0' }, { boards }), /nothing owed to Slack has id/);
});

const runLines = () => fs.readFileSync(kf('slack-runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('each connector run appends one line to slack-runs.jsonl, and the file keeps only the last 7 days', async () => {
  const old = { start: new Date(START - 8 * 86_400_000).toISOString(), ms: 1, handed: 0, done: 0, asks: 0, threads: 0, outcome: 'ok' };
  const recent = { ...old, start: new Date(START - 6 * 86_400_000).toISOString() };
  fs.mkdirSync(kf(), { recursive: true });
  fs.writeFileSync(kf('slack-runs.jsonl'), `${JSON.stringify(old)}\n${JSON.stringify(recent)}\n`);
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  const { queueSlack } = await import('./slack-queue.mjs');
  await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  await p.tick();
  Object.assign(p.world, { unreachable: 'refused' });
  await queueSlack({ what: 'another', channel: 'D2', text: 'again' });
  await p.tick();
  const lines = runLines();
  assert.deepEqual(lines[0], recent, 'the 8-day-old line is dropped');
  assert.deepEqual(lines.slice(1).map(({ start, handed, done, asks, threads, outcome, unreachable }) => ({ start, handed, done, asks, threads, outcome, unreachable })), [
    { start: new Date(START).toISOString(), handed: 0, done: 0, asks: 0, threads: 0, outcome: 'ok', unreachable: undefined },
    { start: new Date(START + 60_000).toISOString(), handed: 1, done: 1, asks: 0, threads: 0, outcome: 'ok', unreachable: undefined },
    { start: new Date(START + 120_000).toISOString(), handed: 1, done: 0, asks: 0, threads: 0, outcome: 'unreachable', unreachable: 'refused' },
  ]);
  assert.ok(lines.slice(1).every((l) => Number.isInteger(l.ms) && l.ms >= 0), 'each line has its wall ms');
});

test('a connector call that throws logs a line with outcome error and why', async () => {
  const p = poller({ call: async () => { throw new Error('timed out'); } });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  const [line] = runLines();
  assert.deepEqual([line.outcome, line.error, line.done], ['error', 'timed out', 0]);
});

// A board with no reviewers and a poll that has made its first call. → the poll
async function quietPoll() {
  const p = poller();
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  await p.poll.run();
  return p;
}
// The connector sends handed over every call, as their ids.
const handedIds = (p) => p.connector.calls.flatMap((c) => c.sends.map((s) => s.id));

test('a send that keeps failing is tried SLACK_TRIES times, then dropped from the queue with one log line', async () => {
  const p = await quietPoll();
  const id = await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  p.world.failing = [id];
  for (let i = 0; i < SLACK_TRIES + 3; i++) await p.tick();
  assert.equal(handedIds(p).length, SLACK_TRIES);
  assert.deepEqual(await queuedSlack(), []);
  assert.deepEqual(p.lines.filter((l) => l.includes('gave up')), [`slack: gave up on a test: channel_not_found`]);
});

for (const reason of ['message-not-found', 'already-reacted']) {
  test(`a send failed with the reason ${reason} is dropped at once`, async () => {
    const p = await quietPoll();
    const id = await queueSlack({ what: ':eyes: on a message', react: { channel: 'D2', ts: '1.0', name: 'eyes' } });
    Object.assign(p.world, { failing: [id], reason });
    await p.tick();
    await p.tick();
    assert.deepEqual([handedIds(p), await queuedSlack()], [[id], []]);
  });
}

test("a failure's words give nothing up: without a reason the send is tried again", async () => {
  const p = await quietPoll();
  const id = await queueSlack({ what: ':eyes: on a message', react: { channel: 'D2', ts: '1.0', name: 'eyes' } });
  Object.assign(p.world, { failing: [id], error: 'An API error occurred: message_not_found' });
  await p.tick();
  await p.tick();
  assert.deepEqual([handedIds(p), (await queuedSlack()).map((s) => s.id)], [[id, id], [id]]);
});

test("a failure while the connector can't reach Slack doesn't count against the send", async () => {
  const p = await quietPoll();
  const id = await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  Object.assign(p.world, { failing: [id], unreachable: 'refused', postsFirst: true });
  for (let i = 0; i < SLACK_TRIES + 1; i++) await p.tick();
  assert.deepEqual((await queuedSlack()).map((s) => s.id), [id]);
});

// A task filed from Bob's Slack message. → that message's ts
function slackFiled(p, item) {
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewer_picks: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', ...item }] });
  const asked = p.connector.say({ channel: 'D2', user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' });
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s',
    routed: { reason: 'the only board', via: 'slack', by: 'Bob', link: `https://acme.slack.com/archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked, reacted: 'eyes' }, at: '2026-11-15T09:00:00Z' } } });
  return asked;
}
const taskLines = () => fs.readFileSync(path.join(site, 'data', 'threads', 'items__T-1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'hub').map((l) => [l.line, l.text]);
// The test's boards and runCommand's site, as the typed signatures won't take them.
const anyBoards = /** @type {any} */ (boards);
const onSite = /** @type {any} */ ({ site });

test("a task reply that is given up writes one more line on its task, and the thread's next reply then goes", async () => {
  const p = poller();
  const asked = slackFiled(p, { lane: 'todo', phase: 'discussing' });
  for (const words of ['Looking.', 'Fixed.']) {
    const written = await store.writeReply(site, 'ea', words);
    await queueSlackReply(site, written.queued.key, written.queued.name, written.queued.thread);
  }
  p.world.failing = ['reply:orch:items/T-1:ea'];
  Object.assign(p.world, { error: 'message_not_found', reason: 'message-not-found' });
  await p.poll.run();
  await p.tick();
  await p.tick();
  assert.deepEqual(taskLines(), [
    ['post-failed', "Couldn't post a reply to its Slack thread: message_not_found"],
    ['post-dropped', 'Gave up posting a reply to its Slack thread: message_not_found'],
  ]);
  assert.deepEqual(p.world.messages.filter((m) => m.thread_ts === asked && m.user === 'U0').map((m) => m.text), [`Fixed.${SIGN}`]);
});

test("a task's status reaction that can't find its message is given up once, with one line on the task, and not re-derived", async () => {
  const p = poller();
  const asked = slackFiled(p, { lane: 'done' });
  write(path.join(site, 'data', 'slack-threads.json'), { reactions: { [`D2:${asked}`]: [{ kind: 'received', name: 'eyes' }] } });
  const id = `status:orch:D2:${asked}:white_check_mark`;
  Object.assign(p.world, { failing: [id], error: 'message_not_found', reason: 'message-not-found' });
  await p.poll.run();
  await p.tick();
  await p.tick();
  assert.deepEqual(handedIds(p), [id]);
  assert.deepEqual(taskLines(), [['post-dropped', 'Gave up posting a :white_check_mark: reaction to its Slack thread: message_not_found']]);
});

test("a digest header given up takes its link reply with it, so the link never posts outside a thread", async () => {
  const p = poller();
  write(waveFile, { repo: 'o/r', items: [{ id: 'A1', title: 'Limits', prs: [{ number: 1 }], risk: 'low' }] });
  setPRs({ 'o/r#1': pr() });
  await p.poll.run();
  const [header] = (await slackOwed({ boards: anyBoards, now: new Date(START + 60_000) })).sends;
  Object.assign(p.world, { failing: [header.id], error: 'message_not_found', reason: 'message-not-found' });
  await p.tick();
  await p.tick();
  await p.tick();
  assert.deepEqual([p.connector.calls.slice(2).flatMap((c) => c.sends), p.world.messages], [[], []]);
});

test('slack skip drops an owed send by its id, a queued one or a status reaction, and says so', async () => {
  const p = poller();
  const asked = slackFiled(p, { lane: 'done' });
  write(path.join(site, 'data', 'slack-threads.json'), { reactions: { [`D2:${asked}`]: [{ kind: 'received', name: 'eyes' }] } });
  const queued = await queueSlack({ what: 'a test', channel: 'D2', text: 'hello' });
  const status = `status:orch:D2:${asked}:white_check_mark`;
  assert.deepEqual(await runCommand('slack skip', [queued], {}, onSite), ['dropped a test; it won’t be sent']);
  assert.equal(await skipSend(status, { boards: anyBoards }), 'orch items/T-1: :white_check_mark:');
  assert.deepEqual([await queuedSlack(), (await slackOwed({ boards: anyBoards })).sends], [[], []]);
  assert.deepEqual(taskLines(), [['post-dropped', 'Gave up posting a :white_check_mark: reaction to its Slack thread: skipped by hand']]);
  await assert.rejects(runCommand('slack skip', [queued], {}, onSite), /nothing owed to Slack has id/);
});
