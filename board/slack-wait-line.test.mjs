// docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, write } from './board-fixture.mjs';
import { slackOutbox, WAIT_LINE } from './slack-store.mjs';

test("a Slack-filed task's wait line is the board's fixed words, never its open question's", async () => {
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'progress', from_ask: 'a1' }] });
  write(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'a1', ts: '2026-11-24T10:00:00Z', kind: 'ask',
    data: { text: 'kickflip, rename it', routed: { via: 'slack', slack: { channel: 'D1', thread_ts: '1.0' } } } })}\n`);
  const asked = (id, question) => ({ id, topic: 'item:w/A1', question, options: [{ label: 'A' }, { label: 'B' }], created: '2026-11-24T10:01:00Z' });
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [asked('q1', 'Should the rename keep the old export for one release?')] });
  const [thread] = await slackOutbox(site('orch'));
  assert.equal(WAIT_LINE, 'Waiting on owner to answer a question');
  assert.equal(thread.wait, 'q1', 'the wait is keyed by its question, so a new one posts again');
});
