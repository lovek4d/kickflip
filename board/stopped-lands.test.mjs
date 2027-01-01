// [A land stops with its caller, and the board says so](../docs/adr/2026-12-11-0930-a-land-stops-with-its-caller-and-the-board-says-so.md)
// A land whose process was killed with its caller leaves its landing marker with a dead pid. The board's pass finds it,
// ends the land's record, writes the fault line, and leaves the verified build to land again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeStoppedLands } from './stopped-lands.mjs';
import { cardName } from './cards.mjs';
import { runningLand } from './land-marker.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const MARKER = new URL('./land-marker.mjs', import.meta.url).href;

function world(t, record) {
  const dir = tempDir('stopped-lands-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  const site = path.join(dir, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'Card', lane: 'progress' }] }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  fs.writeFileSync(path.join(data, 'agents', 'A1.json'), JSON.stringify({ started: '2026-12-11T09:00:00.000Z', kind: 'claude', verified: { at: '2026-12-11T09:30:00.000Z' }, ...record }));
  const thread = () => fs.existsSync(path.join(data, 'threads', 't__A1.jsonl'))
    ? fs.readFileSync(path.join(data, 'threads', 't__A1.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const built = [{ key: 't/A1', lane: 'progress', landing: true, builder: { phase: 'verifying' } }];
  return { site, thread, built, record: () => JSON.parse(fs.readFileSync(path.join(data, 'agents', 'A1.json'), 'utf8')) };
}

// A real lander: a process holding card's landing marker with a child of its own, until killed. → {lander, landing}, landing
// settling once the marker is held.
async function lander(card) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
import { landingAlone } from ${JSON.stringify(MARKER)};
import { spawn } from 'node:child_process';
await landingAlone(${JSON.stringify(card)}, () => new Promise(() => {
  spawn('sleep', ['600'], { stdio: 'ignore' });
  console.log('landing');
}));
`], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  return child;
}

// Kills pid and every process under it by parent pid, as Claude Code stops a background task.
async function killTree(child) {
  const parents = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const tree = [child.pid];
  for (let i = 0; i < tree.length; i++) for (const [pid, parent] of parents) if (parent === tree[i]) tree.push(pid);
  for (const pid of tree) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  await once(child, 'exit');
}

const io = { log() {}, stale() {} };

test("a land killed with its caller's process tree gets a fault line and its stopped record handed back, once", async (t) => {
  const w = world(t, { session: { id: 's', pid: 2 ** 22 + 12345, log: 'x.log', at: '2026-12-11T09:00:00.000Z' } });
  const card = await cardName(w.site, 't/A1');
  const running = await lander(card);
  assert.equal(await closeStoppedLands(w.site, w.built, io), 0, 'a land running is left alone');
  assert.ok(runningLand(card));
  await killTree(running);
  assert.equal(await closeStoppedLands(w.site, w.built, io), 1);
  const fault = w.thread().filter((m) => m.line === 'land-failed');
  assert.equal(fault.length, 1);
  assert.match(fault[0].detail, /^its merge stopped before it finished \(process \d+ is gone\)$/);
  assert.equal(runningLand(card), null);
  assert.ok(w.record().done && w.record().handed_back, 'the verified build waits to land again');
  assert.equal(await closeStoppedLands(w.site, w.built, io), 0, 'one line for one stop');
  assert.equal(w.thread().filter((m) => m.line === 'land-failed').length, 1);
});

test("a land killed under a builder whose session lives leaves the builder's record open", async (t) => {
  const w = world(t, { session: { id: 's', pid: process.pid, log: 'x.log', at: '2026-12-11T09:00:00.000Z' } });
  await killTree(await lander(await cardName(w.site, 't/A1')));
  assert.equal(await closeStoppedLands(w.site, w.built, io), 1);
  assert.equal(w.thread().filter((m) => m.line === 'land-failed').length, 1);
  assert.equal(w.record().done, undefined, 'the builder is still working; it lands again itself');
});

test("a landing marker from before this boot is no land running, though its pid is some process's now", async (t) => {
  const w = world(t, {});
  const card = await cardName(w.site, 't/A1');
  const marker = path.join(os.homedir(), '.claude', 'kickflip', 'landing', encodeURIComponent(card));
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, at: '2000-01-01T00:00:00.000Z' }));
  assert.equal(runningLand(card), null);
});
