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
    assert.equal(actionNeeded([task('review', kind)], held()), asks ? 0 : 1, kind);
  }
  const script = task('todo', ACTION_KIND.script, { questions: { state: 'open', open: 3 } });
  assert.equal(actionNeeded([script], held()), 1, 'a task with open questions beside its action counts once');
});

test('Action needed leaves out a Done task and one still in the New strip, and adds the held reviews', () => {
  const items = [task('done', ACTION_KIND.script), task('todo', ACTION_KIND.close, { isNew: true }), task('progress', ACTION_KIND.stalled), task('progress', null)];
  assert.equal(actionNeeded(items, held()), 1);
  assert.equal(actionNeeded(items, held('needs', 'reviewing', 'posted', 'needs')), 3);
});

test("the needs answer's lanes leave out a task still in the New strip, as the lanes' headers do", () => {
  const items = [task('todo', null, { isNew: true }), task('todo', null), task('review', null), task('done', null)];
  assert.deepEqual(needsAnswer({ items, boardAsks: [], needs: [], actionNeeded: 0, needsSummary: '' }).lanes, { review: 1, progress: 0, todo: 1 });
});

// [A board's row says only working, thinking or idle](../docs/adr/2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md)
test("the needs answer says any agent's open record is building, and a task or another board's question reading thinking… is thinking, each from the first", () => {
  const [early, late] = ['2026-12-21T10:00:00Z', '2026-12-21T10:05:00Z'];
  const answer = (items, boardAsks = []) => {
    const { building, buildingSince, thinking, thinkingSince } = needsAnswer({ items, boardAsks, needs: [], actionNeeded: 0, needsSummary: '' });
    return { building, buildingSince, thinking, thinkingSince };
  };
  const none = { building: false, buildingSince: null, thinking: false, thinkingSince: null };
  assert.deepEqual(answer([task('progress', null, { agents: [{ started: early, done: late }] })], [{ state: 'waiting' }]), none);
  for (const kind of ['claude', 'grill', 'reviewer', 'lander', 'visual']) {
    assert.deepEqual(answer([task('todo', null, { agents: [{ kind, started: late }, { kind, started: early }] })]), { ...none, building: true, buildingSince: early }, kind);
  }
  assert.deepEqual(answer([task('todo', null, { working: true, workingSince: late })], [{ state: 'working', since: early }]), { ...none, thinking: true, thinkingSince: early });
  assert.deepEqual(answer([task('todo', null, { working: true, workingSince: late })]), { ...none, thinking: true, thinkingSince: late });
});
