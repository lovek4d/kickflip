// [Every file in the logs folder goes past its days but the named ones](../docs/adr/2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { expireLogs } from './log-expiry.mjs';
import { launchRun } from './headless.mjs';
import { at, boardsManifest, onHome, scratchRepo, site, write } from './board-fixture.mjs';
import { logName, MERGE_WORD } from '../shared/run-log.mjs';
import { listBoard, unreadable } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const DAY = 86400_000;
const NOW = Date.now();
const age = (file, days) => { const t = new Date(NOW - days * DAY); fs.utimesSync(file, t, t); };
const logs = () => at('kickflip', 'logs');
// A log of name in the logs folder, last written days ago.
const aged = (name, days) => { const file = path.join(logs(), name); write(file, 'x'); age(file, days); return file; };

test("a file in the logs folder goes 7 days after its last write, a script's log and pid after 30, but for each site's server log, the host-load files, a live run's log and a folder", async (t) => {
  onHome(t);
  boardsManifest();
  const names = {
    old: ['builder-A1-2026-11-01T10-00-00-000Z.log', 'planner-A2-2026-11-01T10-00-00-000Z.log', 'reader-A1-x.log', 'reader-A7-gone.log', 'lander-A1-x.log', 'lander-A1-x.err.log', 'rebase-A1-x.log', 'helper-A1-x.log', 'land-0f8fad5b-d9cb-469f-a165-70867728950e.tap', 'land-7c9e6679-7425-40de-944b-e07fc1f90ae7.log', 'kickflip-update.log', 'kickflip-update-2026-11-01T10-00-00-000Z.log', logName(MERGE_WORD, 'A1', new Date('2026-11-01T10:00:00Z')), 'gone-board.log', 'a-new-kind-of-log.txt'],
    month: ['script-a1.log', 'script-a1.pid'],
    kept: ['builder-A1-new.log', 'builder-A1-edge.log', 'builder-A9-live.log', 'reader-A8-live.log', 'script-x.log', 'script-x.pid', 'orch.log', 'audit.log', 'notes.log', 'host-load.jsonl', 'host-load-2026-11-01.jsonl'],
  };
  for (const name of names.old) aged(name, 7.01);
  for (const name of names.month) aged(name, 30.01);
  aged('builder-A1-new.log', 0);
  aged('builder-A1-edge.log', 6.99);
  for (const name of ['script-x.log', 'script-x.pid']) aged(name, 29.99);
  for (const name of ['builder-A9-live.log', 'reader-A8-live.log', 'orch.log', 'audit.log', 'notes.log', 'host-load.jsonl', 'host-load-2026-11-01.jsonl']) aged(name, 30.01);
  write(path.join(logs(), 'scratch', 'left.txt'), 'x');
  age(path.join(logs(), 'scratch'), 40);
  write(site('orch', 'data', 'headless-builders.json'), { 'w/A9': { pid: process.pid, log: path.join(logs(), 'builder-A9-live.log') } });
  // A planner, reader or helper is tracked only as an open run (run-figures.mjs trackRun); 2 ** 30 is no process.
  write(site('orch', 'data', 'open-runs.json'), { 'reader-A8-live.log': { pid: process.pid }, 'reader-A7-gone.log': { pid: 2 ** 30 } });

  assert.deepEqual((await expireLogs()).sort(), [...names.old, ...names.month].sort());
  assert.deepEqual(fs.readdirSync(logs()).sort(), [...names.kept, 'scratch'].sort());
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("no log goes while the manifest or a board's live runs can't be read", async (t) => {
  onHome(t);
  boardsManifest();
  write(site('audit', 'data', 'open-runs.json'), {});
  const old = aged('builder-A1-x.log', 8);
  const server = aged('orch.log', 8);
  for (const file of [at('kickflip', 'manifest.json'), site('audit', 'data', 'open-runs.json')]) {
    await unreadable(file, () => assert.rejects(expireLogs(), new RegExp(`${path.basename(file)} can't be read, so old logs stay`)));
    assert.ok(fs.existsSync(old) && fs.existsSync(server), file);
  }
});

test('two prunes side by side both finish, each over the files the other is deleting', async (t) => {
  onHome(t);
  boardsManifest();
  for (let i = 0; i < 200; i++) aged(`builder-A${i}-x.log`, 8);
  await Promise.all([expireLogs(), expireLogs()]);
  assert.deepEqual(fs.readdirSync(logs()), []);
});

// A board of one task whose build has a worktree, and a launch of it whose agent is this process. → the launch's answer
async function launchBuild() {
  const dir = tempDir('expiry-');
  const data = (name, value) => write(path.join(dir, 'data', name), value);
  const repo = scratchRepo();
  listBoard(dir, repo);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 't', repo });
  data('events.jsonl', '');
  data('owner.json', { topics: [], items: [] });
  data('items.json', { items: [{ id: 'A1', title: 'feat(board): one', lane: 'progress' }] });
  data('agents/A1.json', { label: 'Builder', kind: 'claude', started: '2026-12-24T10:00:00.000Z', worktree: { path: tempDir('tree-'), branch: 'main', repo } });
  return launchRun(dir, { key: 't/A1', model: 'opus' }, { launch: async ({ log }) => ({ pid: process.pid, sessionId: 's1', log }) });
}

test("a launch deletes a log past its days, and keeps a live run's", async (t) => {
  onHome(t);
  boardsManifest();
  const old = aged('builder-A2-x.log', 8);
  const live = aged('reader-A8-live.log', 8);
  write(site('orch', 'data', 'open-runs.json'), { 'reader-A8-live.log': { pid: process.pid } });

  const launched = await launchBuild();
  assert.equal(launched.sessionId, 's1');
  await launched.expired;
  assert.deepEqual([fs.existsSync(old), fs.existsSync(live)], [false, true]);
});

test('a launch whose prune fails still launches, and says why in the log', async (t) => {
  onHome(t);
  boardsManifest();
  const said = t.mock.method(console, 'error', () => {});
  const old = aged('builder-A2-x.log', 8);
  write(site('audit', 'data', 'open-runs.json'), {});

  await unreadable(site('audit', 'data', 'open-runs.json'), async () => {
    const launched = await launchBuild();
    assert.equal(launched.sessionId, 's1');
    await launched.expired;
  });
  assert.match(said.mock.calls.map((c) => c.arguments[0]).join('\n'), /^expiring old logs: open-runs\.json can't be read/m);
  assert.ok(fs.existsSync(old));
});
