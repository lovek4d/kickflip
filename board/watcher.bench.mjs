// How long the real watcher takes to wake its session for what the owner sends, and how many wakes one send and a burst
// make, with the board's record of each wait written 550 ms after its event as the server does
// (docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md). Run by npm run bench.
// KICKFLIP_BENCH_WATCHER names another checkout's bin/wait-events.mjs to compare with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ownSession } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const WATCHER = process.env.KICKFLIP_BENCH_WATCHER ?? fileURLToPath(new URL('../bin/wait-events.mjs', import.meta.url));
const ROUNDS = 5;
// The session relaunches its watcher once its turn ends.
const TURN = 4000;
const RECORD_AFTER = 550;
const BUDGET = 500;
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Sends `sends` events of kind, `apart` ms between them, to a watcher that has waited a while, longer each round so the
// sends fall at different moments of its 2 s look. → {first: ms from the first send to the first wake, wakes}
async function round(n, { kind, waitKind, sends, apart }) {
  const home = tempDir('watcher-bench-');
  const dir = path.join(home, 'site');
  const data = path.join(dir, 'data');
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const append = (log, e) => fs.appendFileSync(path.join(data, log), JSON.stringify(e) + '\n');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(path.join(data, '.watch-cursor-s1.json'), { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  ownSession(home, 's1');
  const wakes = [];
  let over = false;
  let child;
  const launch = () => {
    child = spawn(process.execPath, [WATCHER, 'shop', 's1'], { env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1' }, stdio: 'ignore' });
    child.on('close', async () => {
      if (over) return;
      wakes.push(Date.now());
      await nap(TURN);
      if (!over) launch();
    });
  };
  launch();
  await nap(2500 + n * 430);
  const sent = Date.now();
  for (let i = 0; i < sends; i++) {
    const ts = new Date().toISOString();
    append('events.jsonl', { id: `e${i}`, kind, ts, data: { key: `w/A${i}`, id: `q${i}`, text: 'Words' } });
    setTimeout(() => append('waits-history.jsonl', { id: `w${i}`, kind: 'orchestrator-waits', ts: new Date().toISOString(), data: { opened: [{ key: `w/A${i}`, ref: `A${i}`, kind: waitKind, since: ts, picked: null }], again: [] } }), RECORD_AFTER);
    if (i < sends - 1) await nap(apart);
  }
  await nap(TURN * 3);
  over = true;
  child.kill();
  return { first: wakes[0] - sent, wakes: wakes.length };
}

for (const [name, sent] of /** @type {const} */ ([
  ['one message', { kind: 'item-message', waitKind: 'reply', sends: 1, apart: 0 }],
  ['one answer tapped', { kind: 'owner-answer', waitKind: 'answer', sends: 1, apart: 0 }],
  ['five answers tapped 0.7 s apart', { kind: 'owner-answer', waitKind: 'answer', sends: 5, apart: 700 }],
])) {
  test(name, async (t) => {
    const rounds = await Promise.all(Array.from({ length: ROUNDS }, (_, n) => round(n, sent)));
    const first = rounds.map((r) => r.first).sort((a, b) => a - b);
    const median = first[ROUNDS >> 1];
    t.diagnostic(`${name}: first wake after ${first.join(', ')} ms (median ${median}); wakes ${rounds.map((r) => r.wakes).join(', ')}`);
    if (median > BUDGET) t.diagnostic(`warning: over the ${BUDGET} ms budget`);
    if (process.env.KICKFLIP_BENCH_WATCHER) return;
    assert.ok(median <= BUDGET * 5, `median ${median} ms`);
  });
}
