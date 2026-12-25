// [A launch made before its task closed starts nothing](../docs/adr/2026-12-25-1830-a-launch-made-before-its-task-closed-starts-nothing.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, launched, onHome, onOrch, record, site, wave, write } from './board-fixture.mjs';
import { archiveCards, readArchive } from './cards.mjs';

const BEFORE = '2026-11-14T03:00:00.000Z';
const CLOSED = '2026-11-14T04:00:00.000Z';
const AFTER = '2026-11-14T05:00:00.000Z';
const REFUSED = /closed after you were launched, so there is nothing to do: stop here and write nothing/;
const waveFile = () => at('waves', 'w', 'wave.json');
const runFile = (agent) => at('waves', 'w', 'agents', `${agent ? `A1@${agent}` : 'A1'}.json`);
const thread = () => site('orch', 'data', 'threads', 'w__A1.jsonl');
const stored = () => [waveFile(), thread()].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null));

// A1 closed at CLOSED, reopened at AFTER with reopened.
function closed({ reopened = false } = {}) {
  const w = wave();
  delete w.items[0].next;
  Object.assign(w.items[0], { closed_at: CLOSED, ...(reopened ? { lane: 'progress', phase: 'reading', reopened_at: AFTER } : { lane: 'done', phase: 'closed' }) });
  write(waveFile(), w);
}
const session = (stamp) => ({ id: 's1', pid: null, log: null, at: stamp });
const start = (...more) => onOrch('builder', 'start', 'w/A1', ...more);

test('a builder launched before its task closed is told to stop, its run closed and the task left as it was', async (t) => {
  onHome(t);
  for (const launch of [{ dispatched: 'hub' }, { dispatched: 'tap' }, { dispatched: 'session' }, { session: session(BEFORE) }, {}]) {
    closed();
    write(runFile(), { label: 'Builder', kind: 'claude', started: BEFORE, ...launch });
    const before = stored();
    const r = await start('--kind', 'build');
    assert.equal(r.code, 1, JSON.stringify(launch));
    assert.match(r.err, REFUSED);
    assert.deepEqual(stored(), before);
    assert.equal(typeof record().done, 'string');
  }
});

test('every kind of agent is refused the same way', async (t) => {
  onHome(t);
  for (const kind of ['grill', 'prototype', 'visual', 'reader']) {
    closed();
    write(runFile(kind), { label: kind, kind, started: BEFORE, dispatched: 'hub' });
    const r = await start('--kind', kind, '--agent', kind);
    assert.match(r.err, REFUSED, kind);
  }
});

test('a launch from before the close is refused after a reopen too', async (t) => {
  onHome(t);
  closed({ reopened: true });
  write(runFile(), { label: 'Builder', kind: 'claude', started: BEFORE, dispatched: 'hub' });
  assert.match((await start('--kind', 'build')).err, REFUSED);
});

test('a launch made after the close is taken: after a reopen, a resume, or on a Done task on purpose', async (t) => {
  onHome(t);
  closed({ reopened: true });
  write(runFile(), { label: 'Builder', kind: 'claude', started: AFTER, dispatched: 'hub' });
  let r = await start('--kind', 'build');
  assert.equal(r.code, 0, r.err);

  closed({ reopened: true });
  write(runFile(), { label: 'Builder', kind: 'claude', started: BEFORE, session: session(AFTER) });
  r = await start('--kind', 'build');
  assert.equal(r.code, 0, r.err);

  closed();
  write(runFile('reader'), { label: 'Reader', kind: 'reader', started: AFTER, dispatched: 'hub' });
  r = await start('--kind', 'reader', '--agent', 'reader');
  assert.equal(r.code, 0, r.err);
});

test('an agent whose last run ended before the close is judged by its new launch', async (t) => {
  onHome(t);
  closed();
  write(runFile('reader'), { label: 'Reader', kind: 'reader', started: BEFORE, done: BEFORE, session: session(BEFORE) });
  const r = await start('--kind', 'reader', '--agent', 'reader');
  assert.equal(r.code, 0, r.err);
});

test('a check-in refused on an archived task leaves it in the archive', async (t) => {
  onHome(t);
  closed();
  write(runFile(), { label: 'Builder', kind: 'claude', started: BEFORE, dispatched: 'hub' });
  launched('orch', 'w/A1');
  assert.deepEqual(await archiveCards(site('orch'), [{ key: 'w/A1', closed_at: CLOSED }]), ['w/A1']);
  assert.match((await start('--kind', 'build')).err, REFUSED);
  assert.deepEqual((await readArchive(site('orch'))).map((a) => a.key), ['w/A1']);
});
