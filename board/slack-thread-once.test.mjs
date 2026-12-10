// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, write } from './board-fixture.mjs';
import { followedSlackThreads, slackOutbox, queueSlackReply } from './slack-store.mjs';

// Two asks name one Slack thread: a1 filed it, a2 a later @kickflip in it, folded into a1's card.
const ask = (id, ts) => ({ id, ts: '2026-12-09T10:00:00Z', kind: 'ask', data: { text: 'kickflip, rename it', routed: { via: 'slack', by: 'Sam', link: `https://acme.slack.com/archives/D1/p${ts}`, slack: { channel: 'D1', thread_ts: '1.0', ts } } } });
const board = () => {
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'progress', from_ask: 'a1' }] });
  write(site('orch', 'data', 'events.jsonl'), [ask('a1', '1.0'), ask('a2', '5.0')].map((e) => `${JSON.stringify(e)}\n`).join(''));
  write(site('orch', 'data', 'ask-links.json'), { links: { a2: 'w/A1' } });
};

test('a thread two asks name is followed once, so each reply is copied once', async () => {
  board();
  const follows = await followedSlackThreads(site('orch'));
  assert.deepEqual(follows.map((t) => [t.key, t.channel, t.thread_ts]), [['w/A1', 'D1', '1.0']]);
});

test("a thread two asks name gets each of its task's replies once", async () => {
  board();
  write(site('orch', 'data', 'replies', 'r1.md'), 'Renamed.');
  await queueSlackReply(site('orch'), 'w/A1', 'r1', { channel: 'D1', thread_ts: '1.0' });
  const out = await slackOutbox(site('orch'));
  assert.deepEqual(out.map((t) => [t.key, t.thread_ts, t.replies.map((r) => r.text)]), [['w/A1', '1.0', ['Renamed.']]]);
});
