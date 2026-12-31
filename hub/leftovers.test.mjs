// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sweepLeftovers } from './leftovers.mjs';
import { tmpHome } from '../shared/run-dir.mjs';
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
  assert.deepEqual(branches(repo).filter((b) => b.startsWith('me/')), ['me/orch/a1'], 'the branch with the commit stays');
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').split('\n\n').length, 1, 'git lists only the repo itself');
});

test("the sweep keeps the commits a closed task's branch has past its merged PR, and removes one with none", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const merged = {};
  for (const id of ['A1', 'ENG-1']) {
    assert.equal((await onOrch('builder', 'start', `w/${id}`, '--worktree', '--repo', repo)).code, 0);
    commit(tree(id), `${id}.txt`, 'built\n');
    merged[id] = git(tree(id), 'rev-parse', 'HEAD');
  }
  commit(tree('A1'), 'more.txt', 'second round\n');
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  const now = new Date().toISOString();
  write(file, { ...wave, items: wave.items.map((it) => (merged[it.id] ? { ...it, prs: [{ repo: 'o/r', number: 7, merged_at: now, head: merged[it.id] }] } : it)) });
  closeOn('A1', now);
  closeOn('ENG-1', now);
  assert.deepEqual((await sweepLeftovers()).worktrees, [tree('ENG-1')]);
  assert.ok(fs.existsSync(path.join(tree('A1'), 'more.txt')));
});

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
test("the sweep removes the clean worktree of a task gone from the board, and one with work 14 days after its run ended, its branch staying", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  for (const id of ['A1', 'ENG-1']) assert.equal((await onOrch('builder', 'start', `w/${id}`, '--worktree', '--repo', repo)).code, 0);
  commit(tree('A1'), 'work.txt', 'built\n');
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  const record = at('waves', 'w', 'agents', 'A1.json');
  const endedAgo = (days) => write(record, { ...read(record), started: new Date(NOW - 20 * DAY).toISOString(), runs: [{ log: 'a.log', ended: new Date(NOW - days * DAY).toISOString() }] });
  endedAgo(15);
  write(file, 'not an item file');
  assert.deepEqual((await sweepLeftovers()).worktrees, [], "a file that doesn't parse says nothing of which tasks are gone");

  write(file, { ...wave, items: wave.items.filter((it) => !['A1', 'ENG-1'].includes(it.id)) });
  endedAgo(13);
  assert.deepEqual((await sweepLeftovers()).worktrees, [tree('ENG-1')]);
  assert.ok(fs.existsSync(path.join(tree('A1'), 'work.txt')));
  endedAgo(15);
  assert.deepEqual((await sweepLeftovers()).worktrees, [tree('A1')]);
  assert.deepEqual(branches(repo).filter((b) => b.startsWith('me/')), ['me/orch/a1']);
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
test("a file that says whose a worktree is and can't be read leaves every worktree, while old logs and dead temp folders still go, each named", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  closeOn('A1', new Date().toISOString());
  write(path.join(tree('GH-5-home'), 'left.txt'), 'x');
  age(tree('GH-5-home'), 2);
  const oldLog = at('kickflip', 'logs', 'builder-A1-old.log');
  // The pid of a process that has ended.
  const dead = path.join(tmpHome(), `run-${spawnSync(process.execPath, ['-e', '']).pid}-abcdef`);
  for (const file of [at('waves', 'w', 'agents'), at('waves', 'w', 'agents', 'A1.json'), at('waves', 'w', 'wave.json')]) {
    write(oldLog, 'x');
    age(oldLog, 8);
    fs.mkdirSync(dead, { recursive: true });
    const swept = await unreadable(file, () => sweepLeftovers());
    assert.equal(swept.failed.length, 1, file);
    assert.match(swept.failed[0], /can't be read, so the worktrees stay until the hub next starts: EACCES/);
    assert.deepEqual([swept.worktrees, swept.logs, swept.temps], [[], [oldLog], [dead]], file);
    assert.equal(swept.said, `swept logs ${oldLog}; temp folders ${dead}`);
    assert.ok(fs.existsSync(tree('A1')) && fs.existsSync(tree('GH-5-home')), file);
  }
  const swept = await sweepLeftovers();
  assert.deepEqual(swept.worktrees.sort(), [tree('A1'), tree('GH-5-home')]);
  assert.match(swept.said, new RegExp(`^swept worktrees ${swept.worktrees.join(', ')}`));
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

// [A folder with no .git never blocks a worktree](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
test("the sweep leaves an open task's worktree whose repo moved, with its uncommitted work, and names it in the log", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  write(path.join(tree('A1'), 'loose.txt'), 'not committed\n');
  fs.renameSync(repo, `${repo}-moved`);
  age(tree('A1'), 2);
  const swept = await sweepLeftovers();
  assert.deepEqual([swept.worktrees, swept.left, swept.failed], [[], [tree('A1')], []]);
  assert.equal(swept.said, `left ${tree('A1')}: it has a .git, but git lists no worktree there`);
  assert.ok(fs.existsSync(path.join(tree('A1'), 'loose.txt')));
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
  // Each is named by its path, as the hub's and a board's day files share their names.
  assert.deepEqual(swept.logs.filter((file) => file.endsWith('.jsonl')).sort(), [
    path.join(path.dirname(hubAudit()), `audit-${old}.jsonl`), path.join(path.dirname(boardAudit(site('orch'))), `audit-${old}.jsonl`),
    at('kickflip', `auto-restarts-${old}.jsonl`), site('orch', 'data', `events-${old}.jsonl`), site('orch', 'data', `waits-history-${old}.jsonl`),
  ].sort());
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
test("the sweep deletes an old run log, trims each board server's log to its days by the hub's start headers, and deletes a try serve's log past its days unless that serve is up", async (t) => {
  onHome(t);
  boardsManifest();
  const runLog = at('kickflip', 'logs', 'builder-A1-x.log');
  write(runLog, 'x');
  age(runLog, 8);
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
  assert.equal(swept.logs.includes(closed), true);
  assert.equal(swept.logs.includes(runLog), true);
  for (const kept of [recent, recentTimes,upCard, upMain]) assert.equal(fs.existsSync(kept), true);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a board whose try.json can't be read keeps its build logs, named among what failed, while another board's old log goes", async (t) => {
  onHome(t);
  boardsManifest();
  const made = (route) => { const file = site(route, 'data', 'try', 'w__T-3.log'); write(file, 'serve output\n'); age(file, 40); return file; };
  const [up, other] = [made('orch'), made('audit')];
  write(site('orch', 'data', 'try.json'), { cards: { 'w/T-3': { state: 'ready' } } });

  const swept = await unreadable(site('orch', 'data', 'try.json'), () => sweepLeftovers({ now: NOW }));
  assert.deepEqual([up, other].map((file) => fs.existsSync(file)), [true, false]);
  assert.equal(swept.failed.length, 1);
  assert.match(swept.failed[0], /^orch: try\.json can't be read, so .*: EACCES/);
});
