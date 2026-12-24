// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md
// An answer's reply can mark its task for Start or Done, and a thread line on a task with an unanswered submission is
// refused, naming the reply command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { home, site, read, board, boardWith, question } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const t1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'T-1');
const PLANNER = { KICKFLIP_ACTOR: JSON.stringify({ role: 'planner', run: { key: 'audit/T-1', agent: 'grill', label: 'Grill planner' } }) };
const reply = (...args) => board('reply', ...args, '--site', 'audit');
const thread = (...args) => board('thread', 'audit/T-1', ...args, '--site', 'audit');

// The card has the owner's answer to q1 and a typed message, and the open questions named in open.
async function answeredCard(ts = '2026-12-10T10:00:00.000Z', open = []) {
  fs.appendFileSync(audit('data', 'events.jsonl'), [{ id: 'a1', ts: '2026-12-10T09:00:00Z', kind: 'ask', data: { text: 'Fix the header' } },
    { id: 'ans1', ts, kind: 'owner-answer', data: { id: 'q1', choice: 'A' } },
    { id: 'm1', ts, kind: 'item-message', data: { key: 'audit/T-1', text: 'Typed.' } }].map((e) => JSON.stringify(e) + '\n').join(''));
  fs.writeFileSync(audit('data', 'owner.json'), JSON.stringify({ topics: [], items: ['q1', ...open].map((id) => question(id, { topic: 'item:audit/T-1' })) }));
  process.env.HOME = home;
  await (await import('./store.mjs')).fileAsk(audit(), 'a1');
  assert.equal((await board('item', 'triage', 'audit/T-1', '--title', 'fix(board): the header', '--phase', 'discussing', '--site', 'audit')).code, 0);
}

test('a reply to an answer or a typed message takes --implement or --close, marking the task as thread does', async () => {
  await answeredCard();
  const r = await reply('ans1', '--text', 'Tap Start to build it.', '--implement');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(t1().waits_on_owner.on, 'implement');
  assert.equal(fs.existsSync(audit('data', 'replies', 'ans1.md')), true);
  const c = await reply('m1', '--text', 'Only Done is left.', '--close');
  assert.deepEqual([c.code, c.err], [0, '']);
  assert.equal(t1().waits_on_owner.on, 'close');
});

test('a reply to an event takes the marks thread refuses, before it writes', async () => {
  await answeredCard(undefined, ['q2']);
  const both = await reply('ans1', '--text', 'x', '--implement', '--close');
  assert.match(both.err, /not both/);
  const open = await reply('ans1', '--text', 'Done is left.', '--close');
  assert.match(open.err, /open question q2/);
  assert.equal(fs.existsSync(audit('data', 'replies', 'ans1.md')), false);
  const none = await reply('nobody', '--text', 'x', '--implement');
  assert.match(none.err, /--implement and --close/);
});

test('a thread line is refused while an answer has no reply, naming the command, and passes after it', async () => {
  await answeredCard();
  const refused = await thread('--text', 'Tap Start.', '--implement');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /reply ans1 --text "<your line>" --implement instead of thread/);
  assert.equal(t1().waits_on_owner, undefined);
  assert.equal((await thread('--text', 'plain')).code, 1);
  assert.equal((await thread('--text', 'held', '--keep')).code, 0);
  assert.equal((await boardWith(['thread', 'audit/T-1', '--text', 'Planning.', '--site', 'audit'], PLANNER)).code, 0);
  assert.equal((await reply('ans1', '--text', 'Answered.')).code, 0);
  assert.equal((await thread('--text', 'now it passes')).code, 0);
});

test('an answer from before the rule\'s cutoff refuses no thread line', async () => {
  await answeredCard('2026-12-01T10:00:00.000Z');
  assert.equal((await thread('--text', 'plain')).code, 0);
});
