// [A quiet run is asked about at 30 minutes, then hourly once left](../docs/adr/2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard, footerOf, orchestratorWaits } from './domain.mjs';
import { openSessions } from './snapshot.mjs';

const base = Date.parse('2026-12-24T10:00:00.000Z');
const ms = (min) => base + min * 60000;
const iso = (min) => new Date(ms(min)).toISOString();

// Task w/A1 at minute min, its runs started at 0. → {it, waits: [kind, since], next}
/** @param {number} min @param {any} agents @param {any} [snapshot] */
const look = (min, agents, { item = {}, thread = [], ...more } = {}) => {
  const built = buildBoard({ now: ms(min), owner: {}, events: [], working: {}, delivered: {}, threads: { 'w/A1': thread }, ...more,
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', created: iso(-60), lane: 'progress', phase: 'ready', ...item }] } }] });
  const waits = orchestratorWaits(built).filter((w) => w.kind === 'stale');
  return { it: built.items[0], waits: waits.map((w) => w.since), next: waits[0]?.next };
};
const run = (kind, log = `${kind}.log`) => ({ kind, started: iso(0), session: { id: log, pid: 7, log } });
const session = (movedAt, gone = false) => ({ movedAt: movedAt === null ? null : ms(movedAt), gone });
const grilling = { lane: 'todo', phase: 'discussing' };
const LIVE = { 'w/A1': true };
// A run the orchestrator left (agent leave) at minute at, last active at minute silentSince.
const left = (at, silentSince) => ({ left: { at: iso(at), silentSince: iso(silentSince) } });

test('a planner whose log moves is no wait however long since its last line, and one quiet for 30 minutes is', () => {
  const grill = { grill: run('grill') };
  const at40 = (movedAt) => look(40, grill, { item: grilling, sessions: { 'grill.log': session(movedAt) } });
  assert.deepEqual([at40(11).waits, at40(11).it.stale], [[], false]);
  assert.deepEqual([at40(10).waits, at40(10).it.stale], [[iso(10)], true]);
  assert.ok(footerOf(at40(10).it).some((f) => f.kind === 'stale'));
  assert.match(at40(10).next, /shows no activity for 30 minutes: read its log first, and leave it with agent leave w\/A1 --agent grill when it still works; when it is stuck, agent stop w\/A1 --agent grill$/);
});

test('a planner whose process is gone is stale at once', () => {
  const { waits, next } = look(1, { grill: run('grill') }, { item: grilling, sessions: { 'grill.log': session(1, true) } });
  assert.equal(waits.length, 1);
  assert.match(next, /process is gone: read its log/);
});

test('a build is stale 30 minutes from the newest of its line, its log and its transcript, its process alive or not', () => {
  const main = { main: { ...run('claude', 'b.log'), worktree: { path: '/w/A1' } } };
  for (const alive of [LIVE, {}]) {
    const at = (min, more) => look(min, main, { alive, ...more });
    assert.deepEqual(at(29).waits, []);
    assert.deepEqual(at(30).waits, [iso(0)]);
    const moved = { thread: [{ ts: iso(3), who: 'claude', kind: 'status', text: 'Building: x' }], sessions: { 'b.log': session(5) }, moved: { '/w/A1': ms(8) } };
    assert.deepEqual([at(37.5, moved).waits, at(38, moved).waits], [[], [iso(8)]], 'the transcript');
    assert.deepEqual([at(34, { ...moved, moved: {} }).waits, at(35, { ...moved, moved: {} }).waits], [[], [iso(5)]], 'the log');
    assert.deepEqual([at(32, { thread: moved.thread }).waits, at(33, { thread: moved.thread }).waits], [[], [iso(3)]], 'the line');
  }
  const { next, it } = look(30, main, { alive: LIVE });
  assert.match(next, /its process still runs: read its log first, and leave it with agent leave w\/A1 --agent main when it still works; when it is stuck, agent stop w\/A1 --agent main, then/);
  assert.equal(it.stale, true);
  assert.deepEqual(look(1, main, { alive: { 'w/A1': false } }).waits, [iso(0)], 'a gone one at once');
  assert.match(look(30, main).next, /agent leave w\/A1 --agent main when it still works/, 'one the board tracks no process of');
});

test('a build whose process is gone that the board is yet to launch again waits 10 minutes', () => {
  const main = { main: run('claude', 'b.log') };
  const at = (min) => look(min, main, { sessions: { 'b.log': session(0, true) } });
  assert.deepEqual([at(9).waits, at(10).waits], [[], [iso(0)]]);
});

test('a run left be is asked about an hour later, and 30 minutes after it next goes quiet', () => {
  const main = { main: { ...run('claude', 'b.log'), ...left(31, 0) } };
  const at = (min, more) => look(min, main, { alive: LIVE, ...more });
  assert.deepEqual([at(31).waits, at(31).it.stale], [[], false]);
  assert.deepEqual([at(90).waits, at(91).waits], [[], [iso(0)]], '59 and 60 minutes after it was left');
  const moved = { sessions: { 'b.log': session(40) } };
  assert.deepEqual([at(69, moved).waits, at(70, moved).waits], [[], [iso(40)]]);
});

test('a run left be whose process is gone is stale at once', () => {
  const main = { main: { ...run('claude', 'b.log'), ...left(31, 0) } };
  assert.deepEqual(look(32, main, { alive: { 'w/A1': false } }).waits, [iso(0)]);
  assert.deepEqual(look(32, main, { sessions: { 'b.log': session(0, true) } }).waits, [iso(0)], 'before the board has said');
  const grill = { grill: { ...run('grill'), ...left(31, 0) } };
  assert.equal(look(32, grill, { item: grilling, sessions: { 'grill.log': session(0, true) } }).waits.length, 1);
});

test('leaving one run of a task leaves the others to raise their own waits', () => {
  const side = { ...run('reader', 'side.log'), beside: true };
  const main = run('claude', 'b.log');
  const at = (agents) => look(40, agents, { alive: LIVE, sessions: { 'b.log': session(0), 'side.log': session(5) } }).waits;
  assert.deepEqual(at({ main: { ...main, ...left(31, 0) }, 'reader-1': side }), [iso(5)]);
  assert.deepEqual(at({ main, 'reader-1': { ...side, ...left(35, 5) } }), [iso(0)]);
});

test("a run whose command is in the host's line is not quiet, and its count starts as the command ends", () => {
  const main = { main: run('claude', 'b.log') };
  assert.deepEqual(look(40, main, { alive: LIVE, inLine: LIVE }).waits, []);
  const thread = [{ ts: iso(40), who: 'claude', kind: 'status', live: true, text: 'Building: its command ended' }];
  assert.deepEqual(look(69, main, { alive: LIVE, thread }).waits, []);
  assert.deepEqual(look(70, main, { alive: LIVE, thread }).waits, [iso(40)]);
});

test('a build paused, held or waiting on its ask is not quiet, and its count starts as that ends', () => {
  const main = (more) => ({ main: { ...run('claude', 'b.log'), ...more } });
  assert.deepEqual(look(40, main({ pause: { cause: 'usage', words: 'usage limit', at: iso(1), paused: iso(2) } }), { alive: LIVE }).waits, []);
  assert.deepEqual(look(40, main(), { alive: { 'w/A1': 'held' } }).waits, []);
  const resumed = [{ ts: iso(40), who: 'claude', kind: 'hub', line: 'resumed', text: 'Resumed' }];
  assert.deepEqual([look(69, main(), { alive: LIVE, thread: resumed }).waits, look(70, main(), { alive: LIVE, thread: resumed }).waits], [[], [iso(40)]]);

  const ask = { ts: iso(1), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'x1', agent: 'main', text: 'Which?' };
  const answer = { ts: iso(40), who: 'claude', kind: 'builder-answer', ask: 'x1', text: 'This one' };
  assert.deepEqual(look(39, main(), { alive: LIVE, thread: [ask] }).waits, []);
  assert.deepEqual([look(69, main(), { alive: LIVE, thread: [ask, answer] }).waits, look(70, main(), { alive: LIVE, thread: [ask, answer] }).waits], [[], [iso(40)]]);
});

test("a visual agent, a skill and a reader beside a task's work are each judged by their own log", () => {
  const main = run('claude', 'b.log');
  for (const [kind, name] of [['visual', 'visual-v1'], ['reader', 'reader-1']]) {
    const agents = { main, [name]: { ...run(kind, 'side.log'), beside: true, brief: { skill: 'audit' } } };
    const at50 = (side) => look(50, agents, { alive: LIVE, sessions: { 'b.log': session(49), 'side.log': side } });
    assert.deepEqual([at50(session(21)).waits, at50(session(21)).it.stale], [[], false], kind);
    assert.deepEqual([at50(session(20)).waits, at50(session(20)).it.stale], [[iso(20)], true], kind);
    assert.deepEqual(at50(session(49, true)).waits, [iso(49)], `${kind}, its process gone`);
  }
});

test("a lander's log is its land's", () => {
  const agents = { lander: { kind: 'claude', started: iso(0) } };
  const at40 = (movedAt) => look(40, agents, { alive: LIVE, landers: { 'w/A1': { log: '/logs/land.log', pid: 7, alive: true } }, sessions: { 'land.log': session(movedAt) } }).it.builder;
  assert.deepEqual([at40(11).stale, at40(10).stale], [false, true]);
});

test('the snapshot reads when each open run\'s log last moved and whether its process is gone', () => {
  const logs = path.join(home, '.claude', 'kickflip', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  for (const name of ['a.log', 'land.log']) {
    fs.writeFileSync(path.join(logs, name), 'x');
    fs.utimesSync(path.join(logs, name), new Date(ms(3)), new Date(ms(3)));
  }
  const files = [{ slug: 'w', agents: { A1: {
    main: { kind: 'claude', started: iso(0), session: { id: 's1', pid: process.pid, log: path.join(logs, 'a.log') } },
    grill: { kind: 'grill', started: iso(0), session: { id: 's2', pid: 2 ** 30, log: path.join(logs, 'none.log') } },
    old: { kind: 'grill', started: iso(-9), done: iso(-1), session: { id: 's3', pid: 1, log: path.join(logs, 'old.log') } },
  } } }];
  assert.deepEqual(openSessions(files, { 'w/A2': { log: path.join(logs, 'land.log'), pid: null }, 'w/A3': {} }, home), {
    'a.log': { movedAt: ms(3), gone: false }, 'none.log': { movedAt: null, gone: true }, 'land.log': { movedAt: ms(3), gone: false },
  });
});
