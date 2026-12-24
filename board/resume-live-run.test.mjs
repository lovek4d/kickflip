// A builder resume on a build whose session is up is news to it and leaves no rerun mark, whatever lane its task is in,
// and a mark already stuck on such a build comes off as its builder reads the board
// ([A live run never carries a rerun mark](../docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardWith, home, at, write, read, threadOf, onHome, site, newsOf } from './board-fixture.mjs';
import * as store from './store.mjs';

const STARTED = new Date(Date.now() - 7_200_000).toISOString();
// Marked longer ago than domain.mjs RESUME_GRACE, so an untaken mark waits on the orchestrator.
const MARKED = new Date(Date.now() - 3_600_000).toISOString();
const GONE = 2 ** 22 + 12345;
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const setA1 = (fields) => { const file = at('waves', 'w', 'wave.json'); const w = read(file); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(file, w); };
// The task's open build record, its session's process pid, by default one that lives: this test's own.
function open({ pid = process.pid, ...more } = {}) {
  const tree = { path: path.join(home, 'tree'), branch: 'A1', repo: path.join(home, 'repo') };
  fs.mkdirSync(tree.path, { recursive: true });
  write(recordFile(), { started: STARTED, kind: 'claude', model: 'opus', worktree: tree, session: { id: 's1', pid, log: 's1.log', at: STARTED }, ...more });
}
const rebasing = (more) => {
  setA1({ lane: 'review', phase: null, prs: [{ number: 100 }], rebase_run: { pr: 100, base: 'main', conflict: 'a@b', at: STARTED } });
  open({ label: 'Rebase', ...more });
};
const resume = (words) => store.builderResume(site('orch'), 'w/A1', words);
const resumingWaits = async () => (await store.shownCard(site('orch'), 'w/A1')).waits.filter((w) => w.kind === 'resuming');
const reads = () => boardWith(['--site', 'orch', 'builder', 'call', 'w/A1', 'Kept the sheet']);

test('builder resume on an In Review task whose run is live reaches that run as news, with no mark and no resuming wait', async (t) => {
  onHome(t);
  rebasing();
  assert.deepEqual(await resume('Rebase onto the new main'), { running: true });
  assert.equal(record().rerun, undefined);
  assert.equal(threadOf().at(-1).text, 'Passed to the builder: Rebase onto the new main');
  assert.deepEqual(await resume('Keep both sides'), { running: true });

  const r = await reads();
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /the orchestrator wrote: Rebase onto the new main$/m);
  assert.match(r.out, /the orchestrator wrote: Keep both sides$/m);
  assert.deepEqual([record().session.pid, record().done, record().rerun, newsOf(record())], [process.pid, undefined, undefined, []]);
  assert.deepEqual(await resumingWaits(), []);
});

test('builder resume while the board launches the build reaches the launched run as news, with no mark', async (t) => {
  onHome(t);
  setA1({ lane: 'progress', phase: 'building' });
  // The record is open and still names the last run's process: the launch holds its claim, its own process not recorded yet.
  open({ pid: GONE });
  const claims = path.join(site('orch'), 'data', 'launches');
  fs.mkdirSync(claims, { recursive: true });
  fs.writeFileSync(path.join(claims, encodeURIComponent('w/A1~main')), JSON.stringify({ owner: process.pid }));
  assert.deepEqual(await resume('And blue'), { running: true });
  assert.deepEqual([record().rerun, newsOf(record())], [undefined, [['orchestrator', 'And blue']]]);
});

test("an In Review task's open build whose process is gone is still marked for the board to resume", async (t) => {
  onHome(t);
  rebasing({ pid: GONE });
  assert.deepEqual(await resume('Rename the button'), { running: false });
  assert.equal(record().rerun.text, 'Rename the button');
});

test("a mark stuck on a live run comes off at its builder's next command, and its resuming wait ends", async (t) => {
  onHome(t);
  rebasing({ rerun: { at: MARKED, from: 'orchestrator', text: 'Rebase it', pr: 100 } });
  assert.equal((await resumingWaits()).length, 1);
  const r = await reads();
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /New on/, 'its words were read before');
  assert.equal(record().rerun, undefined);
  assert.deepEqual(await resumingWaits(), []);
});
