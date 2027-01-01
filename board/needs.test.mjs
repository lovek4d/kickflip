// docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md: the board's one Action needed
// count, and the lane counts that the hub's sidebar chips show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_KIND } from './domain.mjs';
import { actionNeeded, needsAnswer } from './needs.mjs';

const task = (lane, kind, more = {}) => ({ lane, action: kind ? { kind } : null, ...more });

test('Action needed counts each open task waiting on an act of the owner, a draft waiting on Ready among them, and a question or a pick only In Progress or In Review', () => {
  const asked = { questions: { state: 'open', open: 2 } };
  for (const kind of Object.values(ACTION_KIND)) {
    const asks = [ACTION_KIND.questions, ACTION_KIND.pick].includes(kind);
    for (const lane of ['todo', 'progress', 'review', 'done']) {
      const counts = lane === 'done' ? 0 : asks && lane === 'todo' ? 0 : 1;
      assert.equal(actionNeeded([task(lane, kind, asks ? asked : {})]), counts, `${kind} in ${lane}`);
    }
  }
  for (const lane of ['todo', 'progress', 'review']) {
    const merge = task(lane, ACTION_KIND.merge, asked);
    assert.equal(actionNeeded([merge]), 1, `a task with open questions beside its action counts once in ${lane}`);
  }
});

test('a task counts when its build starts and stops counting back in Todo, and one with open questions but no action counts where they block it', () => {
  // A builder's deferred asks give the task no action (domain.mjs placeOwnerWait), only its open questions.
  const deferred = (lane, open = 1) => task(lane, null, { questions: { state: open ? 'open' : 'answered', open } });
  assert.deepEqual(['todo', 'progress', 'review', 'todo', 'done'].map((lane) => actionNeeded([deferred(lane)])), [0, 1, 1, 0, 0]);
  assert.equal(actionNeeded([deferred('progress', 0)]), 0, 'answered questions wait on Claude');
  assert.equal(actionNeeded([task('progress', null, { questions: { state: 'resolved', open: 0 } })]), 0);
});

test('Action needed leaves out a Done task and one still in the New strip', () => {
  const items = [task('done', ACTION_KIND.script), task('todo', ACTION_KIND.close, { isNew: true }), task('progress', ACTION_KIND.stalled), task('progress', null)];
  assert.equal(actionNeeded(items), 1);
});

test("the needs answer's lanes leave out a task still in the New strip, as the lanes' headers do", () => {
  const items = [task('todo', null, { isNew: true }), task('todo', null), task('review', null), task('done', null)];
  assert.deepEqual(needsAnswer({ items, boardAsks: [], needs: [], actionNeeded: 0, needsSummary: '' }).lanes, { review: 1, progress: 0, todo: 1 });
});

// [A board's row says only working, thinking or idle](../docs/adr/2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md)
test("the needs answer says any agent's open record is building, and a task or another board's question reading thinking… is thinking, each from the first", () => {
  const [early, late] = ['2026-12-21T10:00:00Z', '2026-12-21T10:05:00Z'];
  const answer = (items, boardAsks = []) => {
    const { building, buildingCount, buildingSince, thinking, thinkingCount, thinkingSince } = needsAnswer({ items, boardAsks, needs: [], actionNeeded: 0, needsSummary: '' });
    return { building, buildingCount, buildingSince, thinking, thinkingCount, thinkingSince };
  };
  const none = { building: false, buildingCount: 0, buildingSince: null, thinking: false, thinkingCount: 0, thinkingSince: null };
  assert.deepEqual(answer([task('progress', null, { agents: [{ started: early, done: late }] })], [{ state: 'waiting' }]), none);
  for (const kind of ['claude', 'grill', 'reader', 'lander', 'visual']) {
    assert.deepEqual(answer([task('todo', null, { agents: [{ kind, started: late }, { kind, started: early }] })]), { ...none, building: true, buildingCount: 2, buildingSince: early }, `${kind}: two on one task count as two`);
  }
  assert.deepEqual(answer([task('todo', null, { working: true, workingSince: late })], [{ state: 'working', since: early }]), { ...none, thinking: true, thinkingCount: 2, thinkingSince: early });
  assert.deepEqual(answer([task('todo', null, { working: true, workingSince: late })]), { ...none, thinking: true, thinkingCount: 1, thinkingSince: late });
});
