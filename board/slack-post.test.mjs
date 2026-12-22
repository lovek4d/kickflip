// docs/adr/2026-12-18-1500-a-slack-post-goes-only-into-a-thread-the-owner-linked-on-the-task.md
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appendEvent, readEvents } from './files.mjs';
import { annReviewer, board, home, hubReviewers, site, write, read, lines, at, slackAnswered } from './board-fixture.mjs';
import { slackThreadOf, slackThreadsIn } from './slack-threads.mjs';
import { signedOff } from '../hub/slack.mjs';

const top = 'https://acme.slack.com/archives/C1/p1792801001000100';
const reply = 'https://acme.slack.com/archives/C1/p1792801009000200?thread_ts=1792801001.000100&cid=C1';
const other = 'https://acme.slack.com/archives/C2/p1792801002000300';
const orch = () => site('orch');
const queued = () => read(at('kickflip', 'slack-queue.json')).sends;
const threadLines = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
const post = (link, words = 'Shipped.') => board('slack', 'post', 'w/A1', link, '--text', words, '--site', 'orch');

// slack-out.mjs and the queue read HOME as each call runs.
const realHome = process.env.HOME;
afterEach(() => { process.env.HOME = realHome; });
beforeEach(() => {
  process.env.HOME = home;
  slackAnswered();
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'progress', from_ask: 'a1' }, { id: 'A2', title: 'feat: two', lane: 'progress' }] });
  write(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'a1', ts: '2026-12-18T10:00:00Z', kind: 'ask', data: { text: 'Do A1' } }) + '\n');
});

test('a permalink gives its thread: a reply names its thread in thread_ts, a top message is its own', () => {
  assert.deepEqual(slackThreadOf(top), { channel: 'C1', thread_ts: '1792801001.000100' });
  assert.deepEqual(slackThreadOf(reply), { channel: 'C1', thread_ts: '1792801001.000100' });
  assert.equal(slackThreadOf('https://example.com/archives/C1/p1792801001000100'), null);
  assert.deepEqual(slackThreadsIn(`see ${top} and ${reply}, then ${other}.`), [{ channel: 'C1', thread_ts: '1792801001.000100' }, { channel: 'C2', thread_ts: '1792801002.000300' }]);
});

test("the owner's words are saved with the threads they link; another's, and an agent's ask, with none", async () => {
  const ids = await Promise.all([
    appendEvent(orch(), 'item-message', { key: 'w/A1', text: `post in ${top}` }),
    appendEvent(orch(), 'item-message', { key: 'w/A1', text: `post in ${top}`, slack: { by: 'Sam', link: 'x', thread: { channel: 'C9', thread_ts: '1.1' } } }),
    appendEvent(orch(), 'ask', { text: `post in ${top}`, asked: { by: 'orchestrator' } }),
    appendEvent(orch(), 'item-message', { key: 'w/A1', text: 'no link here' }),
  ]);
  const saved = Object.fromEntries((await readEvents(orch())).map((e) => [e.id, e.data]));
  assert.deepEqual(saved[ids[0]].slackThreads, [{ channel: 'C1', thread_ts: '1792801001.000100' }]);
  assert.equal(saved[ids[1]].slackThreads, undefined);
  assert.equal(saved[ids[2]].slackThreads, undefined);
  assert.equal(saved[ids[3]].slackThreads, undefined);
});

test("an ask the owner added on the hub page counts; a handoff and an external session's don't", async () => {
  const ids = await Promise.all([
    appendEvent(orch(), 'ask', { text: top, routed: { via: 'hub', by: 'love' } }),
    appendEvent(orch(), 'ask', { text: top, routed: { via: 'handoff', by: 'a session' } }),
    appendEvent(orch(), 'ask', { text: top, routed: { via: 'external', by: 'tool' } }),
    appendEvent(orch(), 'ask', { text: top, routed: { via: 'slack', by: 'Sam' } }),
  ]);
  const saved = Object.fromEntries((await readEvents(orch())).map((e) => [e.id, e.data.slackThreads]));
  assert.deepEqual(ids.map((id) => saved[id]?.length), [1, undefined, undefined, undefined]);
});

test("a link in the note of an answer to a question on the task counts; one on another task's question doesn't", async () => {
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [{ id: 'q1', topic: 'item:w/A1' }, { id: 'q2', topic: 'item:w/A2' }] });
  await appendEvent(orch(), 'owner-answer', { id: 'q2', note: `see ${other}` });
  await appendEvent(orch(), 'owner-answer', { id: 'q1', note: `see ${top}` });
  assert.equal((await post(top)).code, 0);
  const r = await post(other);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /not a Slack thread the owner linked on w\/A1/);
});

test("a thread the owner linked on the task posts signed, and the task's line appears only once Slack has it", async () => {
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: `post the sign-off in ${top}` });
  await board('slack', 'set', '--domain', 'acme');
  const r = await post(top);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /queued/);
  const [q] = queued();
  assert.deepEqual([q.channel, q.thread_ts, q.text], ['C1', '1792801001.000100', 'Shipped.']);
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false, 'nothing says posted before Slack has answered');

  const { slackOwed, recordSent } = await import('../hub/slack-out.mjs');
  const owed = (await slackOwed({ boards: [] })).sends.find((s) => s.id === q.id);
  assert.equal(owed.text, signedOff('Shipped.'));
  await recordSent(q.id, { channel: 'C1', ts: '1792801050.000900', thread_ts: '1792801001.000100' }, { boards: [] });
  const line = threadLines().at(-1);
  assert.equal(line.line, 'slack-posted');
  assert.equal(line.link, 'https://acme.slack.com/archives/C1/p1792801050000900?thread_ts=1792801001.000100&cid=C1');
  assert.deepEqual(queued(), []);
});

test('a permalink to a reply posts into the reply\'s thread, named by the owner linking either', async () => {
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: `here: ${top}` });
  assert.equal((await post(reply)).code, 0);
  assert.equal(queued()[0].thread_ts, '1792801001.000100');
});

test('a thread nobody linked on the task is refused, naming it: another task, someone else, the notes, another thread', async () => {
  await appendEvent(orch(), 'item-message', { key: 'w/A2', text: `on the other task: ${top}` });
  write(site('orch', 'data', 'notes', 'w-a1-notes.md'), `the notes link ${other}`);
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: `Sam says ${other}`, slack: { by: 'Sam', link: 'https://acme.slack.com/archives/C3/p1', thread: { channel: 'C3', thread_ts: '1.0' } } });
  for (const link of [top, other]) {
    const r = await post(link);
    assert.notEqual(r.code, 0);
    assert.match(r.err, new RegExp(`${link.replace(/[.?]/g, '\\.')}`));
    assert.match(r.err, /not a Slack thread the owner linked on w\/A1/);
  }
  assert.equal(fs.existsSync(at('kickflip', 'slack-queue.json')), false);
});

test("a link the owner pasted before the board stored them is refused, saying to paste it again", async () => {
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'old', ts: '2026-12-01T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: `old ${top}` } }) + '\n');
  const r = await post(top);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /pastes it again/);
});

test('the thread the task was filed from works with no link', async () => {
  const filed = { id: 'a1', ts: '2026-12-18T10:00:00Z', kind: 'ask', data: { text: 'kickflip, do A1', routed: { via: 'slack', by: 'Sam', link: top, slack: { channel: 'C1', thread_ts: '1792801001.000100', ts: '1792801001.000100' } } } };
  write(site('orch', 'data', 'events.jsonl'), JSON.stringify(filed) + '\n');
  assert.equal((await post(top)).code, 0);
  assert.deepEqual([queued()[0].channel, queued()[0].thread_ts], ['C1', '1792801001.000100']);
});

// docs/adr/2026-12-22-1212-linear-and-slack-start-off.md
test('with Slack off a post and a DM are refused with where to turn it on, and nothing is queued', async () => {
  hubReviewers('orch', annReviewer);
  write(at('kickflip', 'slack.json'), { on: false });
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: top });
  for (const r of [await post(top), await board('slack', 'say', 'ann', '--text', 'Hello.', '--site', 'orch')]) {
    assert.notEqual(r.code, 0);
    assert.match(r.err, /^Slack is off \(turn it on in Hub › Integrations\), so nothing was queued/);
  }
  assert.equal(fs.existsSync(at('kickflip', 'slack-queue.json')), false);
});

test('words past 250 characters are refused', async () => {
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: top });
  const r = await post(top, 'x'.repeat(251));
  assert.notEqual(r.code, 0);
  assert.match(r.err, /past the orchestrator's 250/);
});

test('a post given up says so on the task', async () => {
  await appendEvent(orch(), 'item-message', { key: 'w/A1', text: top });
  await post(top);
  const { skipSend } = await import('../hub/slack-out.mjs');
  await skipSend(queued()[0].id, { boards: [] });
  assert.equal(threadLines().at(-1).line, 'post-dropped');
});
