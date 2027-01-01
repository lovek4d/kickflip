// docs/adr/2026-12-22-1157-a-moved-slack-ask-keeps-its-sender-and-thread.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, write, board, boardsManifest, addEvents } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { outsideOf } from './domain.mjs';
import { queueSlackReply, slackOutbox, slackStatusDue } from './slack-store.mjs';
import { followReads, followSlackAsks } from '../hub/slack-intake.mjs';

const THREAD = { channel: 'D1', thread_ts: '100.000000' };
const LINK = 'https://acme.slack.com/archives/D1/p100000000';
const ROUTED = { via: 'slack', by: 'Sam', link: LINK, slack: { ...THREAD, ts: '100.000000', reacted: 'eyes' } };
const events = (route) => eventLog(site(route));
const boards = () => /** @type {any} */ (['orch', 'audit'].map((route) => ({ route, dir: site(route) })));
const addAsk = (id, routed) => addEvents({ id, ts: '2026-12-22T10:00:00Z', kind: 'ask', data: { text: 'Sam: @kickflip the export button 500s', routed } });
const move = async (...args) => {
  const r = await board('ask', 'move', ...args, '--site', 'orch');
  assert.equal(r.code, 0, r.err);
};
// A later message in the ask's thread, read by the hub's Slack call for every board that follows it.
const hearReply = async () => {
  const { follows } = await followReads(boards());
  const messages = [{ ts: '101.000000', user: 'U3', name: 'Sam', text: 'kickflip, any news?' }];
  const out = await followSlackAsks({ follows, threads: [{ ...THREAD, messages }] });
  assert.deepEqual(out.failed, []);
  return out;
};
const slackAsk = async (route) => {
  const [moved, ...others] = events(route).filter((e) => e.kind === 'ask');
  assert.equal(others.length, 0);
  return moved;
};
// The moved ask's card on audit, which the running board would file.
const fileOn = async (route, ask) => {
  const r = await board('item', 'set', 'audit/T-1', '--from-ask', ask.id, '--phase', 'discussing', '--site', route, '--text', 'Filed.');
  assert.equal(r.code, 0, r.err);
};

test('a moved Slack ask names its sender and thread on the new board, which alone follows the thread and replies into it', async () => {
  boardsManifest();
  write(site('audit', 'data', 'items.json'), { items: [{ id: 'T-1', title: 'fix: export', lane: 'todo', phase: 'discussing' }] });
  addAsk('k1', ROUTED);
  await move('k1', '--to', 'audit');
  const moved = await slackAsk('audit');
  assert.deepEqual(outsideOf(moved), { source: 'slack', link: LINK, by: 'Sam', thread: THREAD });
  assert.deepEqual(moved.data.routed, ROUTED);
  await fileOn('audit', moved);

  const { copied } = await hearReply();
  assert.deepEqual(copied, ['audit audit/T-1: Sam']);
  const messages = events('audit').filter((e) => e.kind === 'item-message');
  assert.deepEqual(messages.map((e) => [e.data.key, e.data.slack.by]), [['audit/T-1', 'Sam']]);
  assert.deepEqual(events('orch').filter((e) => e.kind === 'item-message'), []);
  // It arrives once, however often the thread is read.
  assert.deepEqual((await hearReply()).copied, []);

  write(site('audit', 'data', 'replies', 'r1.md'), 'Fixed.');
  await queueSlackReply(site('audit'), 'audit/T-1', 'r1', THREAD);
  assert.deepEqual((await slackOutbox(site('audit'))).map((t) => [t.key, t.channel, t.thread_ts, t.replies.map((x) => x.text)]), [['audit/T-1', 'D1', '100.000000', ['Fixed.']]]);
  assert.deepEqual(await slackOutbox(site('orch')), []);
  assert.deepEqual(await slackStatusDue(site('orch'), { emojis: { received: 'eyes', thinking: 'thinking_face', waiting: 'raised_hand', done: 'white_check_mark' }, listening: () => true }), []);
});

test('a Slack ask the router passes on keeps its sender and thread', async () => {
  boardsManifest();
  addAsk('k1', { ...ROUTED, id: 'r1', reason: 'export', next: [{ route: 'audit', reason: 'export is audit’s' }] });
  await move('k1', '--next', 'not an orch job');
  const { data: { routed } } = await slackAsk('audit');
  assert.deepEqual([routed.via, routed.by, routed.link, routed.slack], ['slack', 'Sam', LINK, ROUTED.slack]);
});

test("the owner's own ask moves with no sender or thread, and with the time they wrote it", async () => {
  boardsManifest();
  addEvents({ id: 'k1', ts: '2026-12-22T10:00:00Z', kind: 'ask', data: { text: 'Fix the header' } });
  await move('k1', '--to', 'audit');
  const moved = await slackAsk('audit');
  assert.equal(moved.data.routed, undefined);
  assert.equal(outsideOf(moved), null);
  assert.equal(moved.made, '2026-12-22T10:00:00Z');
});
