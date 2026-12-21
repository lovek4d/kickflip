// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md):
// the owner's bell on a card (a card-bell tap) is its item's own bell field, each set and cancel the owner's line in its
// thread; the board server pushes each change (bell-step.mjs bellStep; server.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, lines, read, write } from './board-fixture.mjs';
import { tapPlan, ownerActions } from './domain.mjs';
import { bellStep, newestMessage } from './bell-step.mjs';
import { recordOwnerTap, remindItem } from './cards.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const items = () => read(site('audit', 'data', 'items.json')).items;
const item = (id) => items().find((it) => it.id === id);
const stored = (id) => [item(id).bell, item(id).remind_when];
const thread = (id) => {
  const file = site('audit', 'data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const card = (id, extra = {}) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id, title: `feat: ${id}`, lane: 'progress', ...extra }] });
};
const bell = (id, on) => recordOwnerTap(site('audit'), 'card-bell', { key: `audit/${id}`, on, sendId: `s-${id}-${on}` });
const bellLines = (id) => thread(id).filter((m) => m.command === 'belled' || m.command === 'unbelled').map((m) => [m.who, m.text, m.sendId]);

test("the owner's bell and a reminder stand side by side on a task, and the lit bell's tap takes off both, each the owner's line", async () => {
  card('B1');
  assert.ok(await bell('B1', true));
  assert.deepEqual(stored('B1'), [true, undefined]);
  assert.equal(await bell('B1', true), null, 'a second bell changes nothing');
  assert.ok(await bell('B1', false));
  assert.deepEqual(stored('B1'), [undefined, undefined]);
  assert.equal(await bell('B1', false), null, 'no bell or reminder, nothing to take off');
  card('B2', { remind_when: 'done' });
  assert.ok(await bell('B2', false), "the lit bell cancels the orchestrator's reminder too");
  assert.deepEqual(stored('B2'), [undefined, undefined]);
  card('B3', { remind_when: 'needs-you' });
  assert.ok(await bell('B3', true));
  assert.deepEqual(stored('B3'), [true, 'needs-you'], 'a bell leaves the reminder');
  await remindItem(site('audit'), 'audit/B3', { when: 'done', cancel: false });
  assert.deepEqual(stored('B3'), [true, 'done'], 'a reminder leaves the bell');
  assert.ok(await bell('B3', false));
  assert.deepEqual(stored('B3'), [undefined, undefined]);
  assert.deepEqual(bellLines('B1'), [['love', 'Bell on', 's-B1-true'], ['love', 'Bell off', 's-B1-false']]);
  assert.deepEqual(bellLines('B2'), [['love', 'Bell off', 's-B2-false']]);
});

test('a bell on a Done task changes nothing', async () => {
  card('B4', { lane: 'done', closed_at: '2026-11-20T00:00:00.000Z' });
  assert.equal(await bell('B4', true), null);
  assert.deepEqual(stored('B4'), [undefined, undefined]);
  assert.deepEqual(bellLines('B4'), []);
});

test('a bell stored as an every-stage reminder becomes the bell field, once', async () => {
  card('B5', { remind_when: 'every-stage' });
  card('B6', { remind_when: 'done' });
  const list = MIGRATIONS.filter((m) => m.id === 'bell-field');
  const said = [];
  assert.deepEqual(await runMigrations('board', { site: site('audit'), list, log: (l) => said.push(l), error: (...e) => assert.fail(e.join(' ')) }), ['bell-field']);
  assert.deepEqual([stored('B5'), stored('B6')], [[true, undefined], [undefined, 'done']]);
  assert.deepEqual(said, ['items.json: moved the bell of B5 to its own field']);
});

test("a card-bell tap is written to the item file with no event, refused with why when it changes nothing", () => {
  const tapCard = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'progress' };
  assert.deepEqual(tapPlan(tapCard, 'card-bell', { key: 'w/A1', on: true }), [{ do: 'record', nothing: '#1 already has its bell or is done, so nothing changed.', stops: false }]);
  assert.deepEqual(tapPlan(tapCard, 'card-bell', { key: 'w/A1', on: false }), [{ do: 'record', nothing: '#1 has no bell or reminder, so nothing changed.', stops: false }]);
});

// A built card with its bell and its action as domain.mjs ownerActions reads it.
const belled = (over = {}) => ({ key: 'w/A1', ref: '#7', title: 'Ship the bell', lane: 'progress', bell: true, newMessage: null, ...over });
const implement = { tag: 'item-w/A1', kind: 'implement', title: '#7: Start', body: 'Ship the bell', url: '#selectedCard=w%2FA1', questions: [] };
const asking = (...ids) => ({ tag: 'item-w/A1', kind: 'questions', title: `#7: Answer ${ids.length} question`, body: 'Which colour?', url: '#questions=w%2FA1',
  questions: ids.map((id) => ({ id, question: `Question ${id}?` })) });
const said = (at, text = '') => ({ newMessage: { at, text } });
const STAGE = { lane: 'progress', action: null, questions: [], message: '' };

test('bellStep records a newly belled task without a push, and pushes nothing while it stands unchanged', () => {
  const first = bellStep([belled()], [], {});
  assert.deepEqual(first.pushes, []);
  assert.deepEqual(first.seen, { 'w/A1': STAGE });
  const again = bellStep([belled()], [], first.seen);
  assert.deepEqual(again.pushes, []);
  assert.deepEqual(again.seen, first.seen);
  assert.deepEqual(bellStep([belled({ bell: false, remindWhen: 'done' })], [], {}), { pushes: [], quiet: [], seen: {} }, 'only a belled task pushes');
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md):
// a message, a lane move and landed are news, unseen; Action needed and a question always push.
test('bellStep pushes once at each change: a message, a lane move, Action needed, a question asked, landed, the news ones unseen', () => {
  let seen = bellStep([belled({ lane: 'todo' })], [], {}).seen;
  const step = (it, actions = []) => {
    const r = bellStep([it], actions, seen);
    seen = r.seen;
    return r.pushes.map(({ stage, title, body, url, unseen }) => [stage, title, body, url, Boolean(unseen)]);
  };
  const card = '#selectedCard=w%2FA1';
  assert.deepEqual(step(belled()), [['lane', '#7 moved to In Progress', 'Ship the bell', card, true]]);
  assert.deepEqual(step(belled()), [], 'unchanged');
  assert.deepEqual(step(belled(said('2026-12-20T10:00:00Z', 'Both fit.\nI took the first.'))), [['message', '#7 has a new message', 'Both fit.\nI took the first.', card, true]], 'a message goes whole');
  assert.deepEqual(step(belled(said('2026-12-20T10:00:00Z', 'Both fit.\nI took the first.'))), [], 'the same message');
  assert.deepEqual(step(belled(said('2026-12-20T10:05:00Z', ''))), [['message', '#7 has a new message', 'Ship the bell', card, true]], 'one with no words shows the title');
  const now = said('2026-12-20T10:06:00Z', 'Ready');
  assert.deepEqual(step(belled(now), [implement]), [['action', '#7: Action needed', 'Start · Ship the bell', card, false]], 'an action over a message');
  assert.deepEqual(step(belled(now), [implement]), [], 'the same wait');
  assert.deepEqual(step(belled(now), [asking('q1')]), [['question', '#7 asked a question', 'Question q1?', '#questions=w%2FA1', false]]);
  assert.deepEqual(step(belled(now), [asking('q1', 'q2')]), [['question', '#7 asked a question', 'Question q2?', '#questions=w%2FA1', false]], 'each new question');
  assert.deepEqual(step(belled(now), [asking('q2')]), [], 'an answer is no change');
  assert.deepEqual(step(belled(now), []), [], 'a wait ending is no change');
  assert.deepEqual(step(belled({ ...now, lane: 'review' }), [implement]), [['action', '#7: Action needed', 'Start · Ship the bell', card, false]], 'several changes at once push the one that asks most of the owner');
  assert.deepEqual(step(belled({ ...now, lane: 'done', commit: { sha: 'abc1234' } })), [['done', '#7 landed', 'Ship the bell', card, true]]);
  assert.deepEqual(seen, {}, "a done task's bell is gone");
});

test('newestMessage reads the later of the last counted thread message, its refs written out, and the last reply', () => {
  const heard = [{ ts: '2026-12-20T10:00:00Z', text: 'First' }, { ts: '2026-12-20T10:05:00Z', text: 'See {ref1}', refs: [{ type: 'pr', project: 'acme/app', id: '9' }] }];
  assert.equal(newestMessage([], []), null);
  assert.deepEqual(newestMessage(heard, [{ reply: null }]), { at: '2026-12-20T10:05:00Z', text: 'See acme/app#9' });
  assert.deepEqual(newestMessage(heard, [{ reply: { at: '2026-12-20T10:06:00Z', md: 'Yes, **keep** it' } }]), { at: '2026-12-20T10:06:00Z', text: 'Yes, **keep** it' });
});

test('bellStep reads a task closed without a commit as done, and pushes it even on its first check', () => {
  const r = bellStep([belled({ lane: 'done' })], [], {});
  assert.deepEqual(r.pushes.map((p) => [p.key, p.title, p.stage]), [['w/A1', '#7 is done', 'done']]);
  assert.deepEqual(r.seen, {});
});

// docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md: a belled task waiting on the owner's Done, saved with no
// action before the Done wait became one, pushes Action needed once at the first check after, then nothing while it stands.
test("bellStep pushes one Action needed for a belled task whose Done wait became its close action, and none after", () => {
  const card = belled({ lane: 'review', action: { kind: 'close', url: '#selectedCard=w%2FA1&reply', label: 'Tap Done' } });
  const actions = ownerActions({ items: [card], needs: [], owner: [], reviews: { cards: [] } });
  const first = bellStep([card], actions, { 'w/A1': { ...STAGE, lane: 'review' } });
  assert.deepEqual(first.pushes.map(({ title, body, url }) => [title, body, url]), [['#7: Action needed', 'Tap Done · Ship the bell', '#selectedCard=w%2FA1']]);
  assert.deepEqual(bellStep([card], actions, first.seen).pushes, []);
});

// docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md
test('bellStep pushes nothing when an Action needed ends and only a question already pushed is left, and a question asked meanwhile once', () => {
  const start = bellStep([belled()], [asking('q1')], {}).seen;
  const during = bellStep([belled()], [implement], start);
  assert.deepEqual(during.pushes.map((p) => p.title), ['#7: Action needed']);
  assert.deepEqual(bellStep([belled()], [asking('q1')], during.seen).pushes, []);
  assert.deepEqual(bellStep([belled()], [asking('q1', 'q2')], during.seen).pushes.map((p) => [p.title, p.body]), [['#7 asked a question', 'Question q2?']]);
});

// The owner knows the task they closed is done.
test("bellStep ends the bell of a task the owner's own Done closed with no push, and a land or another Done still pushes", () => {
  const seen = { 'w/A1': { ...STAGE, lane: 'review' } };
  const quiet = bellStep([belled({ lane: 'done', ownerClosed: true })], [], seen);
  assert.deepEqual([quiet.pushes, quiet.quiet, quiet.seen], [[], ['w/A1'], {}]);
  const landedThenOwnerDone = bellStep([belled({ lane: 'done', ownerClosed: true, commit: { sha: 'abc1234' } })], [], seen);
  assert.deepEqual([landedThenOwnerDone.pushes, landedThenOwnerDone.quiet], [[], ['w/A1']], "the owner's Done on a landed task waiting on them is quiet too");
  const landed = bellStep([belled({ lane: 'done', commit: { sha: 'abc1234' } })], [], seen);
  assert.deepEqual([landed.pushes.map((p) => [p.title, p.stage]), landed.quiet], [[['#7 landed', 'done']], []]);
});
