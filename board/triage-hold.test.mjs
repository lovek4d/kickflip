import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pullOf, triageWaitOf } from './domain.mjs';

// docs/adr/2026-11-06-1634-an-unanswered-triage-holds-only-its-cards-until-quiet-hours-end.md
test('the pull skips the cards a triage holds and takes the next ready one', () => {
  const items = [1, 2].map((n) => ({ key: `w/R${n}`, title: `feat: ready ${n}`, kind: 'work', lane: 'todo', ready: true, buildable: true, phase: 'ready', agents: [] }));
  assert.deepEqual(pullOf(items, { cap: 1 }).pulls, ['w/R1']);
  assert.deepEqual(pullOf(items, { cap: 1, hold: ['w/R1'] }).pulls, ['w/R2']);
});

test('an unanswered overnight triage is an orchestrator wait naming the reply command', () => {
  const event = { id: 'tt1', ts: '2026-11-06T13:17:00.000Z', data: { date: '2026-11-06', cards: ['w/A1', 'w/A2'] } };
  const w = triageWaitOf(event);
  assert.deepEqual({ kind: w.kind, ref: w.ref, key: w.key, since: w.since, picked: w.picked }, { kind: 'triage', ref: '2026-11-06', key: 'tt1', since: event.ts, picked: null });
  assert.match(w.next, /reply tt1/);
  assert.equal(triageWaitOf(event, '2026-11-06T14:00:00.000Z').picked, '2026-11-06T14:00:00.000Z');
});

// docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md
// docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md: its steps name the night's task, where its questions go.
test("an overnight triage's wait gives its steps on the night's task, and the description check only when the event asks for it", () => {
  const event = { id: 'tt1', ts: '2026-11-06T13:17:00.000Z', data: { date: '2026-11-06', task: 'w/T-9', cards: ['w/A1', 'w/A2'] } };
  const next = triageWaitOf(event).next;
  assert.match(next, /^Run the overnight triage on w\/T-9: merge questions across its tasks that ask the same thing \(question move <id>,<id> --to <the task built first> --block <the others, in build order>\)/);
  assert.match(next, /where the owner's earlier answer on another task settles one, question add it again with suggested and question resolve the old one --note "Replaced by <new id>", never acting on it yourself/);
  assert.match(next, /read Todo and stale reviews against each other and merged work: link related tasks, merge a clear duplicate into the newer, and ask one question per doubt on item:w\/T-9, all in one question add/);
  assert.match(next, /then reply: board\.mjs reply tt1$/);
  assert.doesNotMatch(next, /description/);
  const described = triageWaitOf({ ...event, data: { date: '2026-11-06', task: 'w/T-9', description: true } }).next;
  assert.match(described, /the board's description is due: board\.mjs description checked when it still says what the board is for, else item add "chore\(board\): update \/<route>'s description" with one question, Keep current or Use this \(your text, 240 characters at most\); then reply: board\.mjs reply tt1$/);
});
