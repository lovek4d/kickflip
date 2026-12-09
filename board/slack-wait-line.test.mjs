// docs/adr/2026-12-09-0043-the-hub-posts-no-wait-or-end-line-on-a-slack-filed-task.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, write } from './board-fixture.mjs';
import { slackOutbox, queueSlackReply } from './slack-store.mjs';

const ask = { id: 'a1', ts: '2026-11-24T10:00:00Z', kind: 'ask', data: { text: 'kickflip, rename it', routed: { via: 'slack', slack: { channel: 'D1', thread_ts: '1.0' } } } };
const asked = (id) => ({ id, topic: 'item:w/A1', question: 'Keep the old export?', options: [{ label: 'A' }, { label: 'B' }], created: '2026-11-24T10:01:00Z' });
const board = (lane) => {
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', lane, from_ask: 'a1' }] });
  write(site('orch', 'data', 'events.jsonl'), `${JSON.stringify(ask)}\n`);
};

test('a Slack-filed task with an open question, or Done, owes its thread no wait or end line', async () => {
  board('progress');
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [asked('q1')] });
  assert.deepEqual(await slackOutbox(site('orch')), []);
  board('done');
  assert.deepEqual(await slackOutbox(site('orch')), []);
  assert.equal(fs.existsSync(site('orch', 'data', 'slack-threads.json')), false, 'nothing is recorded for them either');
});

test('a reply still posts to its task\'s thread', async () => {
  board('progress');
  write(site('orch', 'data', 'replies', 'r1.md'), 'Renamed.');
  await queueSlackReply(site('orch'), 'w/A1', 'r1');
  const [thread] = await slackOutbox(site('orch'));
  assert.deepEqual([thread.channel, thread.thread_ts, thread.replies.map((r) => r.text)], ['D1', '1.0', ['Renamed.']]);
});
