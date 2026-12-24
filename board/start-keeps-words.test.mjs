// Words waiting on a build's record reach the run a builder start opens over it
// ([A builder start keeps the words waiting for its run](../docs/adr/2026-12-22-0445-a-builder-start-keeps-the-words-waiting-for-its-run.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardWith, home, at, write, read, onHome, site, newsOf } from './board-fixture.mjs';
import * as store from './store.mjs';

const STARTED = new Date(Date.now() - 60_000).toISOString();
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const setA1 = (fields) => { const file = at('waves', 'w', 'wave.json'); const w = read(file); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(file, w); };
// The record the board's pull opened for a build it launched, whose builder has not run builder start yet.
function launched(more = {}) {
  setA1({ lane: 'progress', phase: 'building', title: 'fix(board): keep words' });
  const tree = { path: path.join(home, 'tree'), branch: 'A1', repo: path.join(home, 'repo') };
  fs.mkdirSync(tree.path, { recursive: true });
  write(recordFile(), { label: 'Builder', started: STARTED, kind: 'claude', model: 'opus', dispatched: 'hub', worktree: tree, session: { id: 's1', pid: process.pid, log: 's1.log', at: STARTED }, ...more });
}
const start = () => boardWith(['--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build']);
const WORDS = /^New on w\/A1 while you build: the orchestrator wrote: Use the blue$/m;

test('words passed between the launch and builder start are printed by the start', async (t) => {
  onHome(t);
  launched();
  assert.deepEqual(await store.builderResume(site('orch'), 'w/A1', 'Use the blue'), { running: true });

  const r = await start();
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, WORDS);
  assert.deepEqual(newsOf(record()), [], 'delivered once');
});

test("a dispatch over a marked build keeps its words for the run's builder start", async (t) => {
  onHome(t);
  launched({ dispatched: undefined, done: STARTED, handed_back: true });
  assert.deepEqual(await store.builderResume(site('orch'), 'w/A1', 'Use the blue'), { running: false });

  await store.startBuilder(site('orch'), 'w/A1', { kind: 'build', dispatch: 'hub' });
  assert.deepEqual([record().rerun, newsOf(record())], [undefined, [['orchestrator', 'Use the blue']]]);
  assert.deepEqual(newsOf(read(recordFile().replace('A1.json', `A1@past-${Date.parse(STARTED)}.json`))), [], "the finished run's own notes hold none it never read");
  const r = await start();
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, WORDS);
});
