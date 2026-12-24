// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, home, site, write, wave } from './board-fixture.mjs';
import { recordPost } from './outside-posts.mjs';
import { withReply } from './snapshot.mjs';

// The board's item files live under HOME, which the writes in this process read.
let savedHome;
beforeEach(() => { savedHome = process.env.HOME; process.env.HOME = home; });
afterEach(() => { process.env.HOME = savedHome; });

const orch = () => site('orch');
const threadLines = () => {
  const file = site('orch', 'data', 'threads', 'w__A1.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
const slack = { by: 'Bob', link: 'https://acme.slack.com/archives/D2/p1', thread: { channel: 'D2', thread_ts: '1.0' } };
function board() {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', ticket: 'ENG-12' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves' });
  write(site('orch', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'm1', ts: '2026-12-09T08:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'kickflip, why?', slack } })}\n`);
  write(site('orch', 'data', 'replies', 'm1.md'), 'Because.');
}
// An injected clock: each post's time.
const clock = (iso) => new Date(iso);
const ENG12 = { type: 'linear', project: 'ENG', id: 12 };

test('a posted reply is stamped with where it went, when and its link, and writes no line', async () => {
  board();
  await recordPost(orch(), { key: 'w/A1', source: 'slack', what: 'a reply', reply: 'm1', link: 'https://acme.slack.com/archives/D2/p2' }, clock('2026-12-09T08:21:00Z'));
  assert.deepEqual(threadLines(), []);
  const event = await withReply(orch(), { id: 'm1', kind: 'item-message', data: { key: 'w/A1', slack } });
  assert.deepEqual(event.reply.posted, { source: 'slack', at: '2026-12-09T08:21:00.000Z', link: 'https://acme.slack.com/archives/D2/p2' });
});

test("a post that is no thread message, such as the mirror's copy, writes nothing when it goes", async () => {
  board();
  await recordPost(orch(), { key: 'w/A1', source: 'linear', what: "the thread's new lines", ticket: ENG12, link: 'https://linear.app/c' }, clock('2026-12-09T08:21:00Z'));
  assert.deepEqual(threadLines(), []);
  assert.equal(fs.existsSync(site('orch', 'data', 'outside-posts.json')), false);
});

test("a failed post's line says the reason and folds the whole error its sender gave", async () => {
  board();
  await recordPost(orch(), { key: 'w/A1', source: 'github', what: 'a PR comment', pr: { type: 'pr', project: 'o/r', id: 3 }, error: 'o/r#3: HTTP 502', whole: 'HTTP 502\nBad Gateway' });
  const [line] = threadLines();
  assert.deepEqual([line.text, line.detail, line.fold, line.reason], ["Couldn't post a PR comment to PR {ref1}: o/r#3: HTTP 502", 'HTTP 502\nBad Gateway', true, 'o/r#3: HTTP 502']);
  fs.rmSync(site('orch', 'data', 'threads', 'w__A1.jsonl'));
  fs.rmSync(site('orch', 'data', 'outside-posts.json'));
});

test('the first failure writes one red line naming where and why; retries write nothing; the post that goes writes one line clearing it', async () => {
  board();
  const post = { key: 'w/A1', source: 'linear', what: 'a reply', ticket: ENG12, reply: 'm1' };
  await recordPost(orch(), { ...post, error: 'Linear is down' }, clock('2026-12-09T08:00:00Z'));
  await recordPost(orch(), { ...post, error: 'Linear is still down' }, clock('2026-12-09T08:01:00Z'));
  let lines = threadLines();
  assert.deepEqual(lines.map((l) => [l.line, l.text, l.refs]), [['post-failed', "Couldn't post a reply to {ref1} on Linear: Linear is down", [ENG12]]]);
  assert.equal(lines[0].detail, 'Linear is down');
  await recordPost(orch(), { ...post, link: 'https://linear.app/c1' }, clock('2026-12-09T08:02:00Z'));
  await recordPost(orch(), { ...post, reply: 'm1~2', link: 'https://linear.app/c2' }, clock('2026-12-09T08:03:00Z'));
  lines = threadLines();
  assert.deepEqual(lines.map((l) => [l.line, l.text]), [['post-failed', "Couldn't post a reply to {ref1} on Linear: Linear is down"], ['post-cleared', 'Posted a reply to {ref1} on Linear after it failed']]);
  await recordPost(orch(), { ...post, error: 'Linear is down again' }, clock('2026-12-09T08:04:00Z'));
  assert.equal(threadLines().filter((l) => l.line === 'post-failed').length, 2, 'a new failure after it cleared writes a line again');
});

test("each post's failure stands on its own: a reply going clears nothing of the mirror's on the same issue", async () => {
  board();
  await recordPost(orch(), { key: 'w/A1', source: 'linear', what: "the thread's new lines", ticket: ENG12, error: 'refused' }, clock('2026-12-09T08:00:00Z'));
  await recordPost(orch(), { key: 'w/A1', source: 'linear', what: 'a reply', ticket: ENG12, reply: 'm1', link: 'https://linear.app/c' }, clock('2026-12-09T08:01:00Z'));
  assert.deepEqual(threadLines().map((l) => l.line), ['post-failed']);
  await recordPost(orch(), { key: 'w/A1', source: 'linear', what: "the thread's new lines", ticket: ENG12, link: 'https://linear.app/c2' }, clock('2026-12-09T08:02:00Z'));
  assert.deepEqual(threadLines().map((l) => [l.line, l.text]), [['post-failed', "Couldn't post the thread's new lines to {ref1} on Linear: refused"], ['post-cleared', "Posted the thread's new lines to {ref1} on Linear after it failed"]]);
});

test('a Slack thread and a PR are named as the place a post failed', async () => {
  board();
  const pr = { type: 'pr', project: 'o/r', id: 7 };
  await recordPost(orch(), { key: 'w/A1', source: 'slack', what: 'a reply', reply: 'm1', error: 'channel_not_found' });
  await recordPost(orch(), { key: 'w/A1', source: 'github', what: 'a PR comment', pr, error: 'HTTP 502' });
  assert.deepEqual(threadLines().map((l) => [l.text, l.refs]), [["Couldn't post a reply to its Slack thread: channel_not_found", undefined], ["Couldn't post a PR comment to PR {ref1}: HTTP 502", [pr]]]);
});
