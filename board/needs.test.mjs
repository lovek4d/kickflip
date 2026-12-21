// docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md: the board's one Action needed
// count, and the lane counts that the hub's sidebar chips show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_KIND } from './domain.mjs';
import { actionNeeded, needsAnswer } from './needs.mjs';

const task = (lane, kind, more = {}) => ({ lane, action: kind ? { kind } : null, ...more });
const held = (...states) => ({ cards: states.map((state) => ({ state })) });

test('Action needed counts each open task waiting on an act of the owner, a draft waiting on Ready among them, and never a question or a pick', () => {
  for (const kind of Object.values(ACTION_KIND)) {
    const asks = [ACTION_KIND.questions, ACTION_KIND.pick].includes(kind);
    assert.equal(actionNeeded([task('review', kind)], held(), []), asks ? 0 : 1, kind);
  }
  const script = task('todo', ACTION_KIND.script, { questions: { state: 'open', open: 3 } });
  assert.equal(actionNeeded([script], held(), []), 1, 'a task with open questions beside its action counts once');
});

test('Action needed leaves out a Done task and one still in the New strip, and adds the pending prompts and the held reviews', () => {
  const items = [task('done', ACTION_KIND.script), task('todo', ACTION_KIND.close, { isNew: true }), task('progress', ACTION_KIND.stalled), task('progress', null)];
  assert.equal(actionNeeded(items, held(), []), 1);
  assert.equal(actionNeeded(items, held('needs', 'reviewing', 'posted', 'needs'), [{ id: 'p1' }]), 4);
});

test("the needs answer's lanes leave out a task still in the New strip, as the lanes' headers do", () => {
  const items = [task('todo', null, { isNew: true }), task('todo', null), task('review', null), task('done', null)];
  assert.deepEqual(needsAnswer({ items, needs: [], actionNeeded: 0, working: 0, needsSummary: '' }).lanes, { review: 1, progress: 0, todo: 1 });
});
