// [A quiet run is asked about at 30 minutes, then hourly once left](../docs/adr/2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md)
// `agent leave`: what it stores on the run's record, when it is refused and what it does to the wait.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listBoard } from '../shared/test-helpers.mjs';
import { runCommand } from './commands.mjs';
import { orchestratorWaits } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';

// A time minutes before this one, which a record or a log is stamped with.
const past = (minutes) => new Date(new Date().getTime() - minutes * 60000);
const ago = (minutes) => past(minutes).toISOString();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const logs = path.join(home, '.claude', 'kickflip', 'logs');

// A run whose process is this test's, quiet since minutes ago by its log, unless pid says otherwise.
function run(dir, name, minutes, more = {}) {
  const log = `${path.basename(dir)}-${name}.log`;
  const at = past(minutes);
  write(path.join(logs, log), 'x');
  fs.utimesSync(path.join(logs, log), at, at);
  return { label: 'Builder', kind: 'claude', started: ago(90), session: { id: name, pid: process.pid, log, at: ago(90) }, ...more };
}

// A board whose task A1 is In Progress, each run's record in agents by its file's name.
function site(t, agents) {
  const dir = fs.mkdtempSync(path.join(home, 'leave-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'w' });
  listBoard(dir);
  write(path.join(dir, 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'progress', phase: 'building', go_ahead: { by: 'tap', at: ago(100) } }] });
  write(path.join(dir, 'data', 'owner.json'), { items: [] });
  for (const [name, record] of Object.entries(agents(dir))) write(path.join(dir, 'data', 'agents', `${name}.json`), record);
  return dir;
}
const recordOf = (dir, name) => read(path.join(dir, 'data', 'agents', `${name}.json`));
const stale = async (dir) => orchestratorWaits(await builtBoard(dir)).filter((w) => w.kind === 'stale');
const leave = (dir, agent) => runCommand('agent leave', ['w/A1'], { agent: [agent] }, { site: dir });

test('leaving a quiet build stores when it was last active and when it was left, and its wait ends with no line in the thread', async (t) => {
  const dir = site(t, (d) => ({ A1: run(d, 'main', 40) }));
  const [wait] = await stale(dir);
  assert.match(wait.next, /agent leave w\/A1 --agent main when it still works/);
  const before = new Date().toISOString();
  const said = await leave(dir, 'main');
  assert.match(said[0], /left/);
  const { left, looked_at: looked } = recordOf(dir, 'A1');
  assert.equal(left.silentSince, wait.since);
  assert.ok(left.at >= before && left.at <= new Date().toISOString(), 'left as of the command');
  assert.equal(looked, left.at, 'reading its log was the look at it');
  assert.deepEqual(await stale(dir), []);
  assert.equal((await builtBoard(dir)).items[0].stale, false);
  assert.equal(fs.existsSync(path.join(dir, 'data', 'threads', 'w__A1.jsonl')), false);
  await assert.rejects(leave(dir, 'main'), /isn't quiet/, 'left already');
});

test('leaving a run beside the build leaves the build\'s own wait', async (t) => {
  const beside = (d) => run(d, 'reader-1', 40, { kind: 'reader', label: 'Reader', beside: true });
  const dir = site(t, (d) => ({ A1: run(d, 'main', 40), 'A1@reader-1': beside(d) }));
  assert.equal((await stale(dir)).length, 2);
  await leave(dir, 'reader-1');
  assert.ok(recordOf(dir, 'A1@reader-1').left);
  assert.equal(recordOf(dir, 'A1').left, undefined);
  const [wait, ...more] = await stale(dir);
  assert.deepEqual([more, wait.next.includes('--agent main')], [[], true]);
});

test('a lander is left as the build it is, under main', async (t) => {
  const dir = site(t, (d) => ({ A1: run(d, 'main', 60, { done: ago(50) }), 'A1@lander': run(d, 'lander', 40, { label: 'Lander' }) }));
  await leave(dir, 'main');
  assert.ok(recordOf(dir, 'A1@lander').left);
});

test('leave is refused for a run that isn\'t quiet, is gone or isn\'t running', async (t) => {
  const busy = site(t, (d) => ({ A1: run(d, 'main', 29) }));
  await assert.rejects(leave(busy, 'main'), /isn't quiet/);
  const gone = site(t, (d) => ({ A1: run(d, 'main', 40, { session: { id: 'main', pid: 2 ** 30, log: 'gone.log', at: ago(90) } }) }));
  await assert.rejects(leave(gone, 'main'), /process is gone/);
  const dir = site(t, (d) => ({ A1: run(d, 'main', 40, { done: ago(5) }) }));
  await assert.rejects(leave(dir, 'main'), /no agent main running/);
  await assert.rejects(leave(dir, 'reader-9'), /no agent reader-9 running/);
  for (const of of [busy, gone, dir]) assert.equal(recordOf(of, 'A1').left, undefined);
});
