// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sweepLeftovers } from './leftovers.mjs';
import { logName, MERGE_WORD } from '../shared/run-log.mjs';
import { unreadable } from '../shared/test-helpers.mjs';
import { at, boardsManifest, git, commit, scratchRepo, branches, onOrch, onHome, read, site, write } from '../board/board-fixture.mjs';

const DAY = 86400_000;
const tree = (id) => at('kickflip', 'worktrees', 'orch', id);
const closeOn = (id, closedAt) => {
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: wave.items.map((it) => (it.id === id ? { ...it, lane: 'done', lane_at: closedAt, closed_at: closedAt } : it)) });
};
const NOW = Date.now();
const age = (file, days) => { const t = new Date(NOW - days * DAY); fs.utimesSync(file, t, t); };

test("the sweep removes a closed task's clean worktree, and one holding unlanded work 14 days after its close, and leaves an open task's", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await onOrch('builder', 'start', 'w/ENG-1', '--worktree', '--repo', repo)).code, 0);
  commit(tree('A1'), 'work.txt', 'built\n');
  closeOn('A1', new Date(Date.now() - 13 * DAY).toISOString());

  let swept = await sweepLeftovers();
  assert.deepEqual(swept.worktrees, []);
  assert.ok(fs.existsSync(tree('A1')), 'unlanded work stays until 14 days after the close');
  assert.ok(fs.existsSync(tree('ENG-1')));

  closeOn('A1', new Date(Date.now() - 15 * DAY).toISOString());
  closeOn('ENG-1', new Date().toISOString());
  swept = await sweepLeftovers();
  assert.deepEqual(swept.worktrees.sort(), [tree('A1'), tree('ENG-1')]);
  assert.equal(fs.existsSync(tree('A1')), false);
  assert.equal(fs.existsSync(tree('ENG-1')), false);
  assert.deepEqual(branches(repo).filter((b) => b.startsWith('me/')), []);
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').split('\n\n').length, 1, 'git lists only the repo itself');
});

// [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)
test("the sweep removes the worktree a closed task had in another repo, and leaves an open task's", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const dir = tree('A1-o-site');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'feat', dir, 'main');
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: wave.items.map((it) => (it.id === 'A1' ? { ...it, repo_worktrees: [{ path: dir, branch: 'feat', repo, base: 'main' }] } : it)) });
  const stale = new Date(Date.now() - 2 * DAY);
  fs.utimesSync(dir, stale, stale);
  assert.deepEqual((await sweepLeftovers()).worktrees, []);
  closeOn('A1', new Date().toISOString());
  assert.deepEqual((await sweepLeftovers()).worktrees, [dir]);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("the sweep removes nothing while a file that says whose a worktree is can't be read, and the next one does", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  closeOn('A1', new Date().toISOString());
  write(path.join(tree('GH-5-home'), 'left.txt'), 'x');
  age(tree('GH-5-home'), 2);
  for (const file of [at('waves', 'w', 'agents'), at('waves', 'w', 'agents', 'A1.json'), at('waves', 'w', 'wave.json')]) {
    await unreadable(file, () => assert.rejects(sweepLeftovers(), /can't be read, so the sweep waits for its next run: EACCES/));
    assert.ok(fs.existsSync(tree('A1')) && fs.existsSync(tree('GH-5-home')), file);
  }
  assert.deepEqual((await sweepLeftovers()).worktrees.sort(), [tree('A1'), tree('GH-5-home')]);
});

test("the sweep removes an archived task's worktree, a folder git no longer lists once it is a day old, and leaves a worktree no task's record names", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  const item = wave.items.find((it) => it.id === 'A1');
  write(file, { ...wave, items: wave.items.filter((it) => it !== item) });
  const closedAt = new Date().toISOString();
  write(at('kickflip', 'sites', 'orch', 'data', 'done-archive.json'), { cards: [{ key: 'w/A1', file: 'w', archived_at: closedAt, closed_at: closedAt, item: { ...item, lane: 'done', closed_at: closedAt } }] });
  write(path.join(tree('GH-5-home'), 'left.txt'), 'x');
  age(tree('GH-5-home'), 2);
  write(path.join(tree('T-6'), 'new.txt'), 'x');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'unnamed', tree('orch-prototypes'), 'main');

  const swept = await sweepLeftovers();
  assert.deepEqual(swept.worktrees.sort(), [tree('A1'), tree('GH-5-home')]);
  assert.ok(fs.existsSync(tree('T-6')), 'a folder made in the last day may be a worktree being added');
  assert.ok(fs.existsSync(tree('orch-prototypes')));
});

test("the sweep deletes agent logs, Merge taps' logs, land logs and taps and each update's log untouched for 7 days,script logs and pids for 30, and leaves newer ones, a live run's and every other log", async (t) => {
  onHome(t);
  const logs = at('kickflip', 'logs');
  boardsManifest();
  const names = {
    old: ['builder-A1-2026-11-01T10-00-00-000Z.log', 'planner-A2-2026-11-01T10-00-00-000Z.log', 'visual-A1-x.log', 'reviewer-A1-x.log', 'lander-A1-x.log', 'helper-A1-x.log', 'rebase-A1-x.log', 'land-0f8fad5b-d9cb-469f-a165-70867728950e.tap', 'land-7c9e6679-7425-40de-944b-e07fc1f90ae7.log', 'kickflip-update.log', 'kickflip-update-2026-11-01T10-00-00-000Z.log', 'reader-A1-x.log', 'reader-A7-gone.log', 'skill-A1-x.log', 'intake-E1-x.log', logName(MERGE_WORD, 'A1', new Date('2026-11-01T10:00:00Z'))],
    month: ['script-a1.log', 'script-a1.pid'],
    kept: ['kickflip-update-2026-12-01T10-00-00-000Z.log', 'kickflip-update-edge.log', 'builder-A1-new.log', 'builder-A1-edge.log', 'land-6fa459ea-ee8a-3ca4-894e-db77e160355e.tap', 'builder-A9-live.log', 'reader-A8-live.log', 'script-x.log', 'script-x.pid', 'orch.log', 'host-load-2026-11-01.jsonl', 'merge-A1-new.log'],
  };
  for (const name of [...names.old, ...names.month, ...names.kept]) write(path.join(logs, name), 'x');
  for (const name of names.old) age(path.join(logs, name), 7.01);
  for (const name of names.month) age(path.join(logs, name), 30.01);
  for (const name of ['builder-A1-edge.log', 'kickflip-update-edge.log']) age(path.join(logs, name), 6.99);
  for (const name of ['script-x.log', 'script-x.pid']) age(path.join(logs, name), 29.99);
  for (const name of ['builder-A9-live.log', 'reader-A8-live.log', 'orch.log', 'host-load-2026-11-01.jsonl']) age(path.join(logs, name), 30.01);
  write(site('orch', 'data', 'headless-builders.json'), { 'w/A9': { pid: process.pid, log: path.join(logs, 'builder-A9-live.log') } });
  // A planner, reader or helper is tracked only as an open run (board/run-figures.mjs trackRun); 2 ** 30 is no process.
  write(site('orch', 'data', 'open-runs.json'), { 'reader-A8-live.log': { pid: process.pid }, 'reader-A7-gone.log': { pid: 2 ** 30 } });
  await unreadable(site('orch', 'data', 'open-runs.json'), () => assert.rejects(sweepLeftovers(), /open-runs\.json can't be read/));
  assert.ok(fs.existsSync(path.join(logs, 'reader-A8-live.log')));

  const swept = await sweepLeftovers();
  assert.deepEqual(swept.logs.sort(), [...names.old, ...names.month].sort());
  assert.deepEqual(fs.readdirSync(logs).sort(), names.kept.sort());
});

test('the sweep leaves the staging folder, whose cut-off builds the next build clears', async (t) => {
  onHome(t);
  const staged = at('kickflip', 'worktrees', '.staging', '00000000-0000-4000-8000-000000000000');
  write(path.join(staged, 'card.json'), { id: 'A1', pid: process.pid });
  age(at('kickflip', 'worktrees', '.staging'), 2);
  const swept = await sweepLeftovers();
  assert.deepEqual(swept.worktrees, []);
  assert.ok(fs.existsSync(staged));
});

// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md
test('the sweep removes the peer outbox the asks between hubs left', async (t) => {
  onHome(t);
  const outbox = at('kickflip', 'peer-outbox.json');
  write(outbox, [{ id: 'o1', hub: 'macb', what: 'ask', body: {}, at: '2026-11-20T10:00:00.000Z', queued: 'macb is offline' }]);
  await sweepLeftovers();
  assert.equal(fs.existsSync(outbox), false);
});

// docs/adr/2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md
test("the sweep deletes the hub's and each board's line log days past 30, its event log and waits records among them, and trims hub.log to 30 days", async (t) => {
  onHome(t);
  boardsManifest();
  const { appendDayLine, localDay } = await import('../shared/retention.mjs');
  const { audit, hubAudit, boardAudit } = await import('../shared/audit.mjs');
  const { logRestart } = await import('./auto-restarts.mjs');
  const ago = (days) => new Date(NOW - days * DAY);
  const events = site('orch', 'data', 'events.jsonl');
  const waits = site('orch', 'data', 'waits-history.jsonl');
  for (const days of [31, 29]) {
    appendDayLine(events, { kind: 'ask' }, { now: ago(days) });
    appendDayLine(waits, { kind: 'orchestrator-waits' }, { now: ago(days) });
    audit(hubAudit(), { call: 'usage-pause', result: 'paused', reason: `${days}`, inputs: {} }, { now: ago(days) });
    audit(boardAudit(site('orch')), { call: 'pull', result: 'started', reason: `${days}`, inputs: {} }, { now: ago(days) });
    logRestart({ board: 'orch', what: 'session', why: 'not listening', outcome: 'restarted' }, { now: ago(days) });
  }
  // A setting's change is kept for good (shared/setting-audit.mjs), alone in its day's file.
  const changed = { at: ago(50).toISOString(), call: 'setting', setting: 'prs', new: true, actor: { role: 'owner' } };
  for (const base of [hubAudit(), boardAudit(site('audit'))]) {
    appendDayLine(base, changed, { now: ago(50) });
    audit(base, { call: 'pull', result: 'started', reason: 'old', inputs: {} }, { now: ago(50) });
  }
  // The page's jumps, slow taps and freezes (jank.mjs) are kept for good.
  const jank = at('kickflip', 'jank.jsonl');
  appendDayLine(jank, { kind: 'jump' }, { now: ago(400) });
  const hubLog = at('kickflip', 'hub.log');
  write(hubLog, `${ago(31).toISOString()} hub on\nbuild /orch main: started\n${ago(29).toISOString()} hub on\n`);
  // An event log of one file the board's server has yet to split by day stays whole for it.
  write(site('shop', 'data', 'events.jsonl'), '{"kind":"ask"}\n');
  fs.utimesSync(site('shop', 'data', 'events.jsonl'), ago(40), ago(40));

  const swept = await sweepLeftovers({ now: NOW });
  const old = localDay(ago(31));
  assert.deepEqual(swept.logs.filter((name) => name.endsWith('.jsonl')).sort(), [`audit-${old}.jsonl`, `audit-${old}.jsonl`, `auto-restarts-${old}.jsonl`, `events-${old}.jsonl`, `waits-history-${old}.jsonl`]);
  assert.equal(fs.existsSync(site('shop', 'data', 'events.jsonl')), true);
  assert.equal(fs.existsSync(at('kickflip', `jank-${localDay(ago(400))}.jsonl`)), true);
  for (const base of [hubAudit(), boardAudit(site('audit'))]) {
    const kept = base.replace(/\.jsonl$/, `-${localDay(ago(50))}.jsonl`);
    assert.equal(fs.readFileSync(kept, 'utf8'), JSON.stringify(changed) + '\n');
    fs.rmSync(kept);
  }
  for (const base of [hubAudit(), boardAudit(site('orch')), events, waits, at('kickflip', 'auto-restarts.jsonl')]) {
    assert.deepEqual(fs.readdirSync(path.dirname(base)).filter((n) => n.startsWith(path.basename(base, '.jsonl') + '-')), [`${path.basename(base, '.jsonl')}-${localDay(ago(29))}.jsonl`]);
  }
  assert.equal(fs.readFileSync(hubLog, 'utf8'), `${ago(29).toISOString()} hub on\n`);
});

// docs/adr/2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md
test("the sweep trims each board server's log to its days by the hub's start headers, and deletes a try serve's log past its days unless that serve is up", async (t) => {
  onHome(t);
  boardsManifest();
  const ago = (days) => new Date(NOW - days * DAY);
  const header = (days) => `\n--- ${ago(days).toISOString()} hub starting: node server.mjs (port 1)\n`;
  const serverLog = at('kickflip', 'logs', 'orch.log');
  write(serverLog, `${header(31)}old output\n${header(29)}site on http://127.0.0.1:1/\nmore output\n`);
  const tryDir = site('orch', 'data', 'try');
  const made = (name) => { const file = path.join(tryDir, name); write(file, 'serve output\n'); age(file, 40); return file; };
  const closed = made('orch__T-1.log');
  // Written before the log's last output, so only the log's own age counts.
  const [closedTimes, recentTimes] = [made('orch__T-1.times'), made('orch__T-2.times')];
  const recent = made('orch__T-2.log');
  age(recent, 5);
  const upCard = made('orch__T-3.log');
  const upMain = made('main.log');
  write(site('orch', 'data', 'try.json'), { cards: { 'orch/T-3': { state: 'ready' }, 'orch/T-1': { state: 'failed' } }, main: { state: 'running' } });

  const swept = await sweepLeftovers({ now: NOW });
  assert.equal(fs.readFileSync(serverLog, 'utf8'), `${header(29).slice(1)}site on http://127.0.0.1:1/\nmore output\n`);
  assert.deepEqual([closed, closedTimes].map((file) => fs.existsSync(file)), [false, false]);
  assert.equal(swept.logs.includes('orch__T-1.log'), true);
  for (const kept of [recent, recentTimes,upCard, upMain]) assert.equal(fs.existsSync(kept), true);
});
