// A task's close ends the script offer still waiting on its Run, so a Done task never reads Action needed
// (docs/adr/2026-12-24-1800-a-tasks-close-ends-its-waiting-script.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardWith, closeCard, onHome, at, site, write, wave, lines, itemOf, threadOf } from './board-fixture.mjs';
import { eventLog, listBoard } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import * as store from './store.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { archiveCards, moveCard, readArchive } from './cards.mjs';
import { scriptStateOf } from './domain.mjs';
import { readScriptOffer, recordScriptResult } from './script-offers.mjs';

const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
const waveFile = () => at('waves', 'w', 'wave.json');
const events = () => eventLog(site('orch'));
const NOT_RUN = /its script wasn't run/;

async function world(t) {
  onHome(t);
  write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const file = at('script.sh');
  fs.writeFileSync(file, 'echo hi\n');
  const offer = async (text = 'Run this.') => {
    await store.appendMessage(site('orch'), 'w/A1', { text, script: file });
    return threadOf().filter((l) => l.script).at(-1).script;
  };
  const stateOf = async (s) => (await readScriptOffer(site('orch'), 'w/A1', s.id)).state;
  return { offer, stateOf };
}

test("the orchestrator's close ends the waiting script, naming the task, with no decline; a later offer waits", async (t) => {
  const w = await world(t);
  const first = await w.offer();
  assert.equal(await w.stateOf(first), 'waiting');

  const r = await closeCard('orch', 'w/A1', { text: 'Done.' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: its script wasn't run/m);
  assert.equal(await w.stateOf(first), 'closed');
  assert.deepEqual(events().filter((e) => e.kind === 'script-decline'), []);
  assert.ok(!threadOf().some((l) => l.command === 'script-declined'));

  const again = await w.offer('Again.');
  assert.equal(await w.stateOf(again), 'waiting');
});

test("the owner's own Done ends the script with no line about it", async (t) => {
  const w = await world(t);
  const s = await w.offer();
  const { lines: said } = await store.setItem(site('orch'), 'w/A1', { done: true, force: true, ownerDone: true, ownerClosed: true, text: 'Done.' });
  assert.doesNotMatch(said.join('\n'), NOT_RUN);
  assert.equal(await w.stateOf(s), 'closed');
});

test("the owner's Done ends the script before the board has stored the close", async (t) => {
  const w = await world(t);
  const s = await w.offer();
  await appendEvent({ dir: site('orch') }, 'card-done', { key: 'w/A1' });
  assert.equal(itemOf().lane, 'progress');
  assert.equal(await w.stateOf(s), 'closed');
});

test('a script offered in the same millisecond as the close is ended, and one offered after it waits', () => {
  const at = '2026-12-24T18:00:00.000Z';
  const stateAt = (ts) => scriptStateOf({ id: 's1' }, [], [{ ts, script: { id: 's1' } }], at).state;
  assert.equal(stateAt(at), 'closed');
  assert.equal(stateAt('2026-12-24T18:00:00.001Z'), 'waiting');
});

test('a reopened task keeps its old script ended',async (t) => {
  const w = await world(t);
  const s = await w.offer();
  assert.equal((await closeCard('orch', 'w/A1', { text: 'Done.' })).code, 0);
  await moveCard(site('orch'), 'w/A1', 'review', 'reopened');
  assert.equal(typeof itemOf().reopened_at, 'string');
  assert.equal(await w.stateOf(s), 'closed');
});

test('a script running as its task closes goes on and reports its result', async (t) => {
  const w = await world(t);
  const s = await w.offer();
  await appendEvent({ dir: site('orch') }, 'script-run', { key: 'w/A1', id: s.id });
  const r = await closeCard('orch', 'w/A1', { text: 'Done.' });
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, NOT_RUN);
  assert.equal(await w.stateOf(s), 'running');
  await recordScriptResult(site('orch'), 'w/A1', s.id, { exit: 0, output: 'hi\n' });
  assert.equal(await w.stateOf(s), 'finished');
});

test("an archived task's script reads ended, and the read leaves it in the archive", async (t) => {
  const w = await world(t);
  const s = await w.offer();
  assert.equal((await closeCard('orch', 'w/A1', { text: 'Done.' })).code, 0);
  await archiveCards(site('orch'), [{ key: 'w/A1', closed_at: itemOf().closed_at }]);
  assert.equal(await w.stateOf(s), 'closed');
  assert.deepEqual((await readArchive(site('orch'))).map((a) => a.key), ['w/A1']);
});

test("a Run or Decline tapped on an ended script is refused and runs nothing", async (t) => {
  const w = await world(t);
  const s = await w.offer();
  assert.equal((await closeCard('orch', 'w/A1', { text: 'Done.' })).code, 0);
  listBoard(site('orch'));
  const started = [];
  const { base } = await startBoard(t, { site: site('orch'), startScript: (...args) => { started.push(args); } });
  for (const kind of ['script-run', 'script-decline']) {
    const res = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, key: 'w/A1', id: s.id, sha: s.sha }) });
    assert.equal(res.status, 400, kind);
    assert.match((await res.json()).error, /closed/);
  }
  assert.deepEqual(started, []);
  assert.deepEqual(events().filter((e) => e.kind.startsWith('script-')), []);
  const drawn = (await (await fetch(`${base}/api/thread?key=w/A1`)).json()).filter((m) => m.script);
  assert.deepEqual(drawn.map((m) => [m.script.state, m.script.body]), [['closed', 'echo hi\n']]);
});
