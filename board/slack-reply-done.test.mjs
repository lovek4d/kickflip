// docs/adr/2026-12-10-1915-a-reply-that-cant-post-to-its-outside-thread-is-refused.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, site, write, read, onOrch, slackAnswered } from './board-fixture.mjs';

// a1 became w/A1; a2, a later @kickflip in another Slack thread, was folded into it (data/ask-links.json).
const ask = (id, thread_ts) => ({ id, ts: `2026-12-04T10:0${id.at(-1)}:00Z`, kind: 'ask', data: { text: `Sam: @kickflip review it (${id})`, routed: { via: 'slack', by: 'Sam', link: `https://acme.slack.com/archives/D1/p${thread_ts}`, slack: { channel: 'D1', thread_ts, ts: thread_ts } } } });
function board(lane) {
  slackAnswered();
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'chore: review the setup PR', lane, ...(lane === 'done' ? { phase: 'closed' } : {}), from_ask: 'a1' }] });
  write(site('orch', 'data', 'events.jsonl'), [ask('a1', '1.0'), ask('a2', '2.0')].map((e) => `${JSON.stringify(e)}\n`).join(''));
  write(site('orch', 'data', 'ask-links.json'), { links: { a2: 'w/A1' } });
}
const replyFile = (id) => site('orch', 'data', 'replies', `${id}.md`);
const queued = () => { try { return read(site('orch', 'data', 'slack-threads.json')).replies; } catch { return {}; } };

test("a reply to a Slack ask folded into an open task queues to that ask's own Slack thread", async () => {
  board('progress');
  const r = await onOrch('reply', 'a2', '--text', 'Reviewed it.');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(queued(), { a2: { key: 'w/A1', thread: { channel: 'D1', thread_ts: '2.0' } } });
});

// docs/adr/2026-12-22-1212-linear-and-slack-start-off.md
test('with Slack off a reply to a Slack ask is refused with where to turn it on, and --no-reply still marks it', async () => {
  board('progress');
  write(at('kickflip', 'slack.json'), { on: false });
  assert.deepEqual(await onOrch('reply', 'a2', '--text', 'Reviewed it.'), { code: 1, out: '', err: `Slack is off (turn it on in Hub › Integrations), so a reply to "a2" can't post to its Slack thread: handle it, then mark it with reply a2 --no-reply\n` });
  assert.deepEqual([fs.existsSync(replyFile('a2')), queued()], [false, {}]);
  const r = await onOrch('reply', 'a2', '--no-reply');
  assert.equal(r.code, 0, r.err);
});

test('a reply to a Slack ask whose task is Done is refused with nothing written, folded or not', async () => {
  board('done');
  for (const id of ['a2', 'a1']) {
    assert.deepEqual(await onOrch('reply', id, '--text', 'Reviewed it.'), { code: 1, out: '', err: `w/A1 is Done, so a reply to "${id}" can't post to its Slack thread: answer the asker there yourself, or the owner's Reopen opens the task to post again\n` });
    assert.equal(fs.existsSync(replyFile(id)), false, id);
  }
  assert.deepEqual(queued(), {});
});
