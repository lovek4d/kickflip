// docs/adr/2026-12-14-0040-an-unpicked-prototype-is-gated-when-a-task-is-readied.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, board, launched, onHome, read, site, write, question, addEvents } from './board-fixture.mjs';
import { builtBoard } from './snapshot.mjs';
import { pullOf } from './domain.mjs';
import { stageImplement, unpickedPrototype } from './questions.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const item = () => read(waveFile()).items[0];
const orch = () => site('orch');
const setItem = (fields) => {
  const wave = read(waveFile());
  Object.assign(wave.items[0], fields);
  write(waveFile(), wave);
};

// w/A1 in discussing, with notes and a size, whose prototype round the owner answered with a note and no take, which
// resolved its question.
function noTakePicked(fields = {}) {
  write(at('waves', 'w', 'a1-notes.md'), '# A1\n');
  setItem({ lane: 'todo', next: undefined, phase: 'discussing', size: 'small', plan: 'a1-notes.md', ...fields });
  const q = question('q1', { topic: 'item:w/A1', url: 'prototype-old.html?q=q1', resolved: 'Answered with a note', resolved_at: '2026-11-01T10:00:01Z' });
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [q] });
  addEvents({ id: 'a1', ts: '2026-11-01T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: null, note: 'Neither: try a darker moon' } });
}
const ready = () => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Checked.');
const pulls = async () => pullOf((await builtBoard(orch())).items, { cap: 3 }).pulls;

test('Implement on a task whose prototype round has no take picked skips the round, so once readied it is pulled', async (t) => {
  onHome(t);
  noTakePicked();
  await stageImplement(orch(), 'w/A1', {});
  assert.equal(await unpickedPrototype(orch(), 'w/A1'), null);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, 'Answered with a note', 'the question keeps its own note');
  const r = await ready();
  assert.equal(r.code, 0, r.err);
  assert.ok((await pulls()).includes('w/A1'));
});

test('readying a task whose prototype round has no take picked is refused, naming the round, and a build start is refused as not ready', async (t) => {
  onHome(t);
  noTakePicked({ phase: 'staging' });
  const r = await ready();
  assert.equal(r.code, 1);
  assert.match(r.err, /^w\/A1 has no take picked: the owner's answer to q1 picks none \("Neither: try a darker moon"\)/);
  assert.equal(item().phase, 'staging');
  launched('orch', 'w/A1');
  const start = await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude');
  assert.equal(start.code, 1);
  assert.match(start.err, /^w\/A1 reads prototyping, not ready/);
});
