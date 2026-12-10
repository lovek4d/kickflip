// docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, tapPlan } from './domain.mjs';

const at = (minute) => `2026-12-07T10:${String(minute).padStart(2, '0')}:00.000Z`;
const question = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }], url: null, asked_at: at(1) };
const built = (item) => buildBoard({ now: Date.parse(at(59)), owner: { items: [question] }, events: [], threads: {}, working: {}, prs: {},
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo', ...item }] } }] }).items.find((i) => i.key === 'w/A1');

test('open questions alone are open items, and each action a card owes shows ahead of them', () => {
  const alone = built({});
  assert.deepEqual([alone.action.kind, alone.action.label, alone.questions.open], ['questions', 'Answer 1 question', 1]);
  const owed = [
    ['implement', { waits_on_owner: { on: 'implement', at: at(2), phase: 'discussing', lane: 'todo' } }, 'Tap Implement'],
  ];
  for (const [kind, item, label] of owed) {
    const card = built(item);
    assert.deepEqual([card.action.kind, card.action.label, card.questions.open], [kind, label, 1], kind);
  }
  const stalled = built({ stalled: { reason: 'stuck', at: at(2) } });
  assert.equal(stalled.action.kind, 'stalled');
  assert.equal(stalled.questions.open, 1, 'open items still counted');
});

test('a held Done yields to open questions and returns once they settle', () => {
  const marked = { waits_on_owner: { on: 'close', at: at(2), phase: 'discussing', lane: 'todo' } };
  const asking = built(marked);
  assert.deepEqual([asking.action.kind, asking.questions.open], ['questions', 1]);
  assert.notEqual(asking.ownerNext, 'Done');
  const settled = buildBoard({ now: Date.parse(at(59)), owner: { items: [{ ...question, resolved: 'ANSWERED' }] }, events: [], threads: {}, working: {}, prs: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo', ...marked }] } }] }).items.find((i) => i.key === 'w/A1');
  assert.equal(settled.action.kind, 'close');
});

test('a message keeps a Done wait, and clears an Implement wait', () => {
  const card = (ownerWait) => ({ kind: 'work', key: 'w/A1', lane: 'todo', storedPhase: 'discussing', phase: 'discussing', ownerWait });
  assert.deepEqual(tapPlan(card('close'), 'item-message', { key: 'w/A1', text: 'a thought' }), [{ do: 'event' }]);
  assert.deepEqual(tapPlan(card('implement'), 'item-message', { key: 'w/A1', text: 'a thought' }), [{ do: 'clearOwnerWait' }, { do: 'event' }]);
});
