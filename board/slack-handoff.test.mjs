// docs/adr/2026-12-22-1215-a-handed-slack-task-takes-its-thread-with-it.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { home, site, at, write, read, board, boardsManifest, addEvents, slackAnswered } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { outsideOf } from './domain.mjs';
import { slackOutbox, slackStatusDue } from './slack-store.mjs';
import { followReads, followSlackAsks } from '../hub/slack-intake.mjs';

const THREAD = { channel: 'D1', thread_ts: '100.000000' };
const LINK = 'https://acme.slack.com/archives/D1/p100000000';
const ROUTED = { via: 'slack', by: 'Sam', link: LINK, slack: { ...THREAD, ts: '100.000000', reacted: 'eyes' } };
const WORDS = 'Sam: @kickflip the export button 500s';
const EMOJIS = { received: 'eyes', thinking: 'thinking_face', waiting: 'raised_hand', done: 'white_check_mark' };
const FIRST = { ts: '101.000000', user: 'U3', name: 'Sam', text: 'kickflip, any news?' };
const SECOND = { ts: '102.000000', user: 'U3', name: 'Sam', text: 'kickflip, still there?' };

const events = (route) => eventLog(site(route));
const boards = () => /** @type {any} */ (['orch', 'audit'].map((route) => ({ route, dir: site(route) })));
const messages = (route) => events(route).filter((e) => e.kind === 'item-message');
const run = async (...args) => {
  const r = await board(...args);
  assert.equal(r.code, 0, r.err);
  return r;
};
// The hub's Slack call: the thread as read, copied onto every task that follows it.
const hear = async (...replies) => {
  const { follows } = await followReads(boards());
  const out = await followSlackAsks({ follows, threads: [{ ...THREAD, messages: replies }] });
  assert.deepEqual(out.failed, []);
  return out.copied;
};
// The board's orchestrator reads the messages copied, which its next command there would else be refused over
// (refuse-unseen.mjs).
const readWords = (route) => run('inbox', 'read', '--site', route);
// A Slack request sorted on orch as w/A1, and audit with somewhere to file a task.
const sorted = () => {
  // orch keeps its items in the waves under HOME, which the calls made in this process read too.
  process.env.HOME = home;
  slackAnswered();
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'fix: export', lane: 'todo', phase: 'discussing', from_ask: 'k1' }] });
  write(site('audit', 'data', 'items.json'), { items: [] });
  addEvents({ id: 'k1', ts: '2026-12-22T10:00:00Z', kind: 'ask', data: { text: WORDS, routed: ROUTED } });
};
const handOver = async () => {
  await run('handoff', 'w/A1', '--to', 'audit', '--site', 'orch');
  const [ask, ...others] = events('audit').filter((e) => e.kind === 'ask');
  assert.equal(others.length, 0);
  const card = read(site('audit', 'data', 'items.json')).items.find((i) => i.from_ask === ask.id);
  return { ask, key: `audit/${card.id}` };
};
// The new card waits in New until its board sorts it.
const sortThere = (key) => run('item', 'triage', key, '--title', 'fix: export', '--phase', 'discussing', '--site', 'audit');
const noReply = () => Object.keys(read(at('waves', 'w', 'wave.json')).items[0].no_reply || {});

test('a sorted Slack task handed to another board names its sender there, with their words and a link to its notes', async () => {
  sorted();
  const { ask } = await handOver();
  assert.deepEqual(outsideOf(ask), { source: 'slack', link: LINK, by: 'Sam', thread: THREAD });
  assert.deepEqual([ask.data.routed, ask.data.asked, ask.data.text], [ROUTED, undefined, WORDS]);
  assert.deepEqual(ask.data.from, { route: 'orch', title: 'Orch', key: 'w/A1', ref: 'A1' });
});

test('only the new board follows the thread and replies into it', async () => {
  sorted();
  const { ask, key } = await handOver();
  assert.deepEqual(await hear(FIRST), [`audit ${key}: Sam`]);
  assert.deepEqual(await hear(FIRST), []);
  assert.deepEqual(messages('orch'), []);
  assert.deepEqual(await slackStatusDue(site('orch'), { emojis: EMOJIS, listening: () => true }), []);

  const refused = await board('reply', 'k1', '--text', 'Fixed.', '--site', 'orch');
  assert.notEqual(refused.code, 0);
  assert.match(refused.err, /\/audit/);
  await readWords('audit');
  await sortThere(key);
  await run('reply', ask.id, '--text', 'Fixed.', '--site', 'audit');
  assert.deepEqual((await slackOutbox(site('audit'))).map((t) => [t.key, t.thread_ts, t.replies.map((r) => r.text)]), [[key, '100.000000', ['Fixed.']]]);
  assert.deepEqual(await slackOutbox(site('orch')), []);
});

test('a message the first board has not answered is owed on the new board, not the first; an answered one is not copied again', async () => {
  sorted();
  await hear(FIRST);
  const [first] = messages('orch');
  await readWords('orch');
  await run('reply', 'k1', '--text', 'Looking.', '--site', 'orch');
  await run('reply', first.id, '--text', 'Soon.', '--site', 'orch');
  await hear(FIRST, SECOND);
  const second = messages('orch')[1];
  await readWords('orch');
  const { key } = await handOver();
  // The first board's card owes nothing more, and its replies written before the handoff still post.
  assert.deepEqual(noReply(), [second.id]);
  assert.deepEqual((await slackOutbox(site('orch'))).flatMap((t) => t.replies.map((r) => r.text)), ['Looking.', 'Soon.']);
  assert.deepEqual(await slackStatusDue(site('orch'), { emojis: EMOJIS, listening: () => true }), []);
  await hear(FIRST, SECOND);
  assert.deepEqual(messages('audit').map((e) => [e.data.key, e.data.text]), [[key, SECOND.text]]);
});

test('the new board starts where the first had read when nothing is owed', async () => {
  sorted();
  await hear(FIRST);
  await readWords('orch');
  await run('reply', 'k1', '--text', 'Looking.', '--site', 'orch');
  await run('reply', messages('orch')[0].id, '--text', 'Soon.', '--site', 'orch');
  await handOver();
  await hear(FIRST);
  assert.deepEqual(messages('audit'), []);
});

test('a task handed back is followed again by the first board', async () => {
  sorted();
  const { key } = await handOver();
  await sortThere(key);
  await run('handoff', key, '--to', 'orch', '--site', 'audit');
  await hear(FIRST);
  assert.deepEqual(messages('audit'), []);
  assert.equal(messages('orch').length, 1);
});
