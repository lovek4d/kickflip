// builder resume on a Done task, or one reopened that nothing has built since, starts a new build for the rework
// ([A reopened task whose work restarts goes straight to In Progress](../docs/adr/2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { movesOf } from './domain.mjs';
import * as store from './store.mjs';
import { cardPR } from './card-pr.mjs';
import { addEvents, itemOf, landedA1, onHome, onOrch, question, read, record, scratchRepo, site, threadOf, at, write } from './board-fixture.mjs';
import { stopBuild } from './stop.mjs';
import { lockWaits, withFileLock } from '../hub/locks.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };
const settledIn = async (lane) => {
  const card = await store.shownCard(site('orch'), 'w/A1');
  assert.equal(card.lane, lane);
  assert.deepEqual(movesOf({ items: [card] }).filter((m) => m.to !== lane), [], 'no settle moves it back');
};

// Stops A1's new build once its record is written and before the resume that started it goes on: the start resolves the
// card's answered question there, and waits for the lock on the questions file, held here.
async function stopAsItReopens() {
  const questions = site('orch', 'data', 'owner.json');
  write(questions, { topics: [], items: [question('q1')] });
  addEvents({ id: 'e2', ts: new Date().toISOString(), kind: 'owner-answer', data: { id: 'q1', choice: 'A' } });
  const was = record().started;
  let release;
  const held = withFileLock(questions, () => new Promise((r) => { release = r; }), { heartbeat: true });
  const waiting = new Promise((resolve) => {
    const waited = (file) => { if (file === questions && record().started !== was) { lockWaits.off('wait', waited); resolve(undefined); } };
    lockWaits.on('wait', waited);
  });
  const resumed = store.builderResume(site('orch'), 'w/A1', 'Rename the flag');
  try {
    await Promise.race([waiting, resumed.then(() => assert.fail('the resume never waited for the questions file'))]);
    await stopBuild(site('orch'), 'w/A1');
  } finally { release(); }
  await Promise.all([held, resumed]);
}

for (const from of ['done', 'review']) {
  test(`a stop as a task reopened from ${from} gets its new build leaves it in Todo with the refusal`, async (t) => {
    onHome(t);
    await landedA1();
    if (from === 'review') {
      await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
      await settledIn('review');
    }
    await stopAsItReopens();
    assert.equal(itemOf().lane, 'todo');
    assert.ok(record().done, 'its record is closed');
    assert.equal(threadOf().filter((m) => m.line).at(-1).line, 'build-refused');
    assert.equal(fs.existsSync(site('orch', 'data', 'headless-builders.json')), false, 'nothing is left to launch');
    assert.equal(itemOf().rework_run.text, 'Rename the flag', 'the next start still has the words');
  });
}

test('a finish after a rework pushes to no PR that already merged', async (t) => {
  onHome(t);
  scratchRepo();
  setA1({ prs: [{ number: 7, merged_at: new Date().toISOString() }] });
  write(waveFile(), { ...read(waveFile()), repo: 'o/r' });
  assert.equal(await cardPR(site('orch'), 'w/A1'), null);
  setA1({ prs: [{ number: 7, merged_at: new Date().toISOString() }, { number: 9 }] });
  assert.equal(await cardPR(site('orch'), 'w/A1'), 9);
});
