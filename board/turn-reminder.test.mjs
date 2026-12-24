// docs/adr/2026-12-24-0036-a-message-read-and-not-answered-reminds-a-minute-after-the-turn-ends.md
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventLog } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { readInbox } from '../bin/event-lines.mjs';
import { answer } from './messages.mjs';

test('the board reminds of a new ask and a reply read and not answered a minute after the turn ends, and of neither once answered', async (t) => {
  process.env.KICKFLIP_CLAUDE = process.env.KICKFLIP_CODEX = 'true';
  const site = path.join(home, 'site');
  const data = (...parts) => path.join(site, 'data', ...parts);
  fs.mkdirSync(data(), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(data('items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'review' }] }));
  const sessions = path.join(home, '.claude', 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  // The board's clock, min minutes ahead.
  const ahead = (min) => new Date(Date.now() + min * 60000);
  // The session's record: its status, taken min minutes ahead.
  const session = (status, min = 0) => fs.writeFileSync(path.join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's1', status, statusUpdatedAt: ahead(min).getTime() }));
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites: { t: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], owner: { session: 's1' } } } }));
  session('busy');

  let later = 0;
  const board = await startBoard(t, { site, now: () => ahead(later) });
  const post = async (body) => (await (await fetch(`${board.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()).id;
  await post({ kind: 'item-message', key: 't/A1', text: 'A reply' });
  await post({ kind: 'ask', text: 'A new ask' });
  await board.settled();
  await readInbox(site);
  const reminded = () => eventLog(site, 'waits-history.jsonl').filter((e) => e.kind === 'orchestrator-waits').flatMap((e) => e.data.again.map((w) => w.kind)).sort();
  const check = async (min) => {
    later = min;
    board.changed(data('messages.json'));
    board.changed(data('delivered.json'));
    board.changed(data('working.json'));
    await board.settled();
  };

  // The board reads the read before its clock moves on.
  await check(0);
  await check(5);
  assert.deepEqual(reminded(), [], 'nothing while the turn goes on');
  session('idle', 5);
  await check(7);
  assert.deepEqual(reminded(), ['intake', 'reply']);

  const stored = JSON.parse(fs.readFileSync(data('messages.json'), 'utf8')).messages;
  const at = new Date().toISOString();
  await answer(site, [], { at, by: 'reply', only: Object.keys(stored)[0] });
  await answer(site, [], { at, by: 'reply', only: Object.keys(stored)[1] });
  await check(7);
  await check(12);
  assert.deepEqual(reminded(), ['intake', 'reply'], 'answered ones are reminded no more');
});
