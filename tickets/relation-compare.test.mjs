// [Linear's relations and a board's match, both ways](../docs/adr/2026-12-31-2210-linears-relations-and-a-boards-match-both-ways.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRelations } from './relation-compare.mjs';

const TICKETS = ['A-1', 'A-2', 'A-3'];
const rel = (kind, from, to) => ({ kind, from, to });
const related = rel('related', 'A-1', 'A-2');
const blocks = rel('blocks', 'A-1', 'A-2');
const parent = rel('parent', 'A-1', 'A-2');

// The comparison of a board's relations with Linear's (there), every ticket a task and every issue read open and whole.
// over: what differs for an issue; tasks: what differs for a ticket's task; unread: the issues Linear's read missed.
function compare({ here = [], there = [], seen = [], over = {}, tasks = {}, unread = [] }) {
  const issues = new Map(TICKETS.filter((t) => !unread.includes(t)).map((ticket) => [ticket, {
    open: true, whole: true, parent: there.find((r) => r.kind === 'parent' && r.from === ticket)?.to ?? null,
    relations: there.filter((r) => r.kind !== 'parent' && [r.from, r.to].includes(ticket)).map((r) => ({ id: `${r.kind}-id`, ...r })), ...over[ticket],
  }]));
  const facts = new Map(TICKETS.map((t) => [t, { done: false, parent: here.some((r) => r.kind === 'parent' && r.from === t), ...tasks[t] }]));
  const { keep, board, linear, duplicates } = compareRelations({ here, tasks: facts, issues, seen });
  return { keep, toBoard: board.add, offBoard: board.remove, toLinear: linear.add, offLinear: linear.remove, duplicates };
}
// The comparison's answer, which holds only what parts says.
const is = (sides, parts, why) => assert.deepEqual(compare(sides), { keep: [], toBoard: [], offBoard: [], toLinear: [], offLinear: [], duplicates: [], ...parts }, why);

test('a relation on one side alone is added to the other when it is new, and taken off when both had it', () => {
  is({ here: [related, rel('blocks', 'A-2', 'A-3')], there: [rel('related', 'A-3', 'A-1')] },
    { toLinear: [related, rel('blocks', 'A-2', 'A-3')], toBoard: [rel('related', 'A-1', 'A-3')] }, 'the first read only adds, both ways');
  is({ here: [related], there: [rel('related', 'A-2', 'A-1')] }, { keep: [related] }, 'related runs neither way');
  is({ there: [blocks], seen: [blocks] }, { offLinear: [{ id: 'blocks-id', ...blocks }] });
  is({ here: [blocks], seen: [blocks] }, { offBoard: [blocks] });
  is({ here: [related], there: [rel('blocks', 'A-3', 'A-2')], seen: [related, rel('blocks', 'A-3', 'A-2')] },
    { offBoard: [related], offLinear: [{ id: 'blocks-id', ...rel('blocks', 'A-3', 'A-2') }] }, 'a change on each side is made side by side');
  is({ seen: [related] }, {}, 'one both took off is forgotten');
});

test('a removal in Linear counts only where both issues were read open and whole', () => {
  const sides = { here: [related], seen: [related] };
  is({ ...sides, over: { 'A-2': { open: false } } }, { keep: [related] }, 'closed');
  is({ ...sides, unread: ['A-2'] }, { keep: [related] }, 'not read');
  is({ ...sides, over: { 'A-1': { whole: false } } }, { keep: [related] }, 'read in part');
  is({ here: [related], unread: ['A-1', 'A-2'] }, {}, 'and nothing is written between two issues it has not read');
});

test('a parent is added only where the child has none, and a new one takes the place of the one both had', () => {
  const other = rel('parent', 'A-1', 'A-3');
  is({ here: [parent] }, { toLinear: [parent] });
  is({ there: [parent] }, { toBoard: [parent] });
  is({ here: [parent], there: [other] }, {}, 'two different ones from the start both stay');
  is({ there: [parent], tasks: { 'A-1': { parent: true } } }, {}, "a Parent with no issue isn't overwritten");
  is({ here: [parent], there: [other], seen: [parent] }, { offBoard: [parent], toBoard: [other] }, 'changed in Linear');
  is({ here: [other], there: [parent], seen: [parent] }, { offLinear: [parent], toLinear: [other] }, 'changed on the board');
});

test('a relation that Linear could put in the place of another is left as it is on both sides', () => {
  is({ here: [related, blocks], there: [blocks], seen: [related, blocks] }, { keep: [blocks] }, 'a related beside a block');
  const reverse = rel('blocks', 'A-2', 'A-1');
  is({ here: [blocks], there: [reverse] }, { toBoard: [reverse] }, 'a block the other way stays in Linear, and the board refuses the circle');
  is({ here: [reverse], there: [blocks], seen: [blocks] }, { offLinear: [{ id: 'blocks-id', ...blocks }], toLinear: [reverse] }, 'one turned round is taken off first');
  const duplicate = rel('duplicate', 'A-1', 'A-2');
  is({ here: [related, blocks], there: [duplicate] }, { duplicates: [duplicate] }, 'anything beside a duplicate');
});

test("what the board can't tell of says nothing: an issue with no task, and a Done task's blockers", () => {
  is({ there: [rel('related', 'A-1', 'B-9')], seen: [rel('related', 'A-1', 'B-9')] }, {});
  is({ there: [blocks], seen: [blocks], tasks: { 'A-2': { done: true } } }, {}, 'Done clears its blockers, which stay in Linear');
});
