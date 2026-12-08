import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerQuestion } from './domain.mjs';
import { home, site, write, read, board, boardWith, question, threadOf } from './board-fixture.mjs';

// docs/adr/2026-12-08-0800-each-question-records-who-asked-it-and-who-resolved-it.md
const PLANNER = { role: 'planner', run: { key: 'w/A1', agent: 'grill', label: 'Grill planner' } };
const stamp = (actor) => ({ KICKFLIP_ACTOR: JSON.stringify(actor) });
const owner = () => read(site('orch', 'data', 'owner.json')).items;
const add = (q, env = {}) => {
  write(path.join(home, 'q.json'), q);
  return boardWith(['question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')], env);
};
const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });

test("a question records who added it from the command's stamp, never from its JSON", async () => {
  assert.equal((await add(on('q1'))).code, 0);
  assert.equal((await add(on('q2'), stamp(PLANNER))).code, 0);
  assert.deepEqual(owner().map((q) => [q.id, q.asked_by]), [['q1', { role: 'orchestrator' }], ['q2', PLANNER]]);
  const forged = await add(on('q3', { asked_by: { role: 'owner' } }));
  assert.equal(forged.code, 1);
  assert.match(forged.err, /asked_by/);
});

test('a resolve records who resolved it, and a question the orchestrator resolves leaves a line in the task thread naming it', async () => {
  assert.equal((await add([on('q1'), on('q2')], stamp(PLANNER))).code, 0);
  const before = threadOf().length;
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Picked A.')).code, 0);
  const [q1, q2] = owner();
  assert.deepEqual([q1.asked_by, q1.resolved_by, q2.resolved_by], [PLANNER, { role: 'orchestrator' }, undefined]);
  const line = threadOf().slice(before).find((m) => m.line === 'question-resolved');
  assert.deepEqual([line.text, line.questions, line.actor], ['Resolved: Keep it?', ['q1'], { role: 'orchestrator' }]);
  // A question already resolved changes nothing, and writes no second line.
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Again.')).code, 0);
  assert.equal(threadOf().filter((m) => m.line === 'question-resolved').length, 1);
});

test("a planner's question add resolves the older question it follows as that planner run", async () => {
  assert.equal((await add(on('old'))).code, 0);
  write(site('orch', 'data', 'owner.json'), { ...read(site('orch', 'data', 'owner.json')), items: owner().map((q) => ({ ...q, resolved: 'Picked A', resolved_at: '2026-10-23T10:00:00Z' })) });
  assert.equal((await add(on('new', { reask_of: 'old' }), stamp(PLANNER))).code, 0);
  const [old, again] = owner();
  assert.deepEqual([old.resolved, old.resolved_by, again.asked_by], ['Asked again as new', PLANNER, PLANNER]);
});

test("a question reads as asked and resolved by its actors' words, and one from before the fields reads none", () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: '?', options: [], asked_by: PLANNER, resolved: 'Picked', resolved_at: '2026-12-08T00:00:00Z', resolved_by: { role: 'owner' } };
  const view = ownerQuestion(q, []);
  assert.deepEqual([view.askedBy, view.resolvedBy], ['grill planner', 'you']);
  const old = ownerQuestion({ id: 'q0', topic: 'site', question: '?', options: [] }, []);
  assert.deepEqual([old.askedBy, old.resolvedBy], [undefined, undefined]);
});
