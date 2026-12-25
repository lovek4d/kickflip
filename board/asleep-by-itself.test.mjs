// [One status says how the orchestrator is, in the sidebar too](../docs/adr/2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownSession } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';

test('an idle orchestrator turns asleep on the page and in the sidebar’s answer as its hour passes, with nothing else changing, by the minute’s signal', async (t) => {
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const site = path.join(home, 'site');
  const start = Date.now();
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/cards.json', slug: 'w' });
  write(path.join(site, 'data', 'cards.json'), { items: [] });
  // This process is the session, and its watcher has just exited, which still counts as listening.
  ownSession(home, 's1');
  write(path.join(site, 'data', 'watcher.json'), { pid: process.pid, since: new Date(start).toISOString(), exited_at: new Date(start).toISOString() });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: [process.execPath, path.join(import.meta.dirname, 'server.mjs'), site], owner: { session: 's1', repo: home } } } });
  const transcript = path.join(home, '.claude', 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'), 's1.jsonl');
  write(transcript, {});
  fs.utimesSync(transcript, start / 1000, start / 1000);

  let clock = start + 59 * 60_000;
  const board = await startBoard(t, { site, now: () => new Date(clock) });
  await board.settled();
  const read = async (to) => (await fetch(`${board.base}/${to}`)).json();
  const says = async () => [(await read('api/board')).orchestrator, (await read('_claude/needs')).orchestrator];
  assert.deepEqual(await says(), ['awake', 'awake']);
  const signals = (await fetch(`${board.base}/api/stream`)).body.getReader();
  t.after(() => signals.cancel());
  await signals.read();

  clock = start + 61 * 60_000;
  board.minute();
  await board.settled();
  assert.match(new TextDecoder().decode((await signals.read()).value), /^event: change$/m);
  assert.deepEqual(await says(), ['asleep', 'asleep']);
});
