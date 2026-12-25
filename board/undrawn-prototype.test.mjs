// docs/adr/2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md
// Only a prototype the owner asked for that isn't drawn yet keeps a task from going ready: no answer to one does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, board, launched, onHome, read, site, write, question, addEvents } from './board-fixture.mjs';
import { builtBoard } from './snapshot.mjs';
import { pullOf } from './domain.mjs';
import { stageImplement, undrawnOn } from './questions.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const item = () => read(waveFile()).items[0];
const orch = () => site('orch');
const setItem = (fields) => {
  const wave = read(waveFile());
  Object.assign(wave.items[0], fields);
  write(waveFile(), wave);
};

// w/A1 in staging, with notes and a size, and q1, the question of a drawn prototype, on it.
function staged(q = {}) {
  write(at('waves', 'w', 'a1-notes.md'), '# A1\n');
  setItem({ lane: 'todo', next: undefined, phase: 'staging', size: 'small', plan: 'a1-notes.md' });
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [question('q1', { topic: 'item:w/A1', url: 'prototype-old.html?q=q1', ...q })] });
}
const askAgain = () => addEvents({ id: 'r1', ts: '2026-11-01T10:00:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'q1', note: 'Try a darker moon', choice: null } });
const ready = () => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Checked.');
const pulls = async () => pullOf((await builtBoard(orch())).items, { cap: 3 }).pulls;

test('a task whose prototype the owner answered with only a note goes ready and is pulled', async (t) => {
  onHome(t);
  staged({ resolved: 'Answered with a note', resolved_at: '2026-11-01T10:00:01Z' });
  addEvents({ id: 'a1', ts: '2026-11-01T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: null, note: 'Neither: try a darker moon' } });
  const r = await ready();
  assert.equal(r.code, 0, r.err);
  assert.ok((await pulls()).includes('w/A1'));
});

test("readying a task is refused while a prototype the owner asked for isn't drawn, naming the question, and so is a build's start", async (t) => {
  onHome(t);
  staged();
  askAgain();
  const r = await ready();
  assert.equal(r.code, 1);
  assert.match(r.err, /^w\/A1 waits on a prototype the owner asked for on q1 \("Try a darker moon"\), which isn't drawn yet/);
  assert.equal(item().phase, 'staging');
  launched('orch', 'w/A1');
  const start = await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude');
  assert.equal(start.code, 1);
  assert.match(start.err, /^w\/A1 reads prototyping, not ready/);
});

test("the owner's Start skips a prototype asked for and not drawn, so once readied the task is pulled", async (t) => {
  onHome(t);
  staged();
  askAgain();
  await stageImplement(orch(), 'w/A1', {}, 'tap');
  assert.equal(await undrawnOn(orch(), 'w/A1'), null);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, 'Skipped: you tapped Start');
  const r = await ready();
  assert.equal(r.code, 0, r.err);
  assert.ok((await pulls()).includes('w/A1'));
});
