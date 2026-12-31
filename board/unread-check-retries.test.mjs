// [A check a failed read stopped runs again at the next minute](../docs/adr/2026-12-23-1815-a-check-a-failed-read-stopped-runs-again-at-the-next-minute.md):
// with no other change on the board, the minute's check brings it back.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startBoard } from '../shared/start-board.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
let n = 0;
// A board over items, in process. change(items) writes them, lets the checks that change brings run while the item file
// can't be read, and reads the page once it can again, so the minute's check finds no change of its own to signal.
async function board(t, items) {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  const site = path.join(home, `site-${n}`);
  const repo = path.join(home, `repo-${n++}`);
  const data = (...p) => path.join(site, 'data', ...p);
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '--quiet', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', owner: { repo } } } });
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items });
  write(data('owner.json'), { items: [] });
  const launched = [];
  const launch = async ({ log, prompt, onSpawn }) => {
    launched.push(prompt);
    onSpawn(process.pid);
    return { pid: process.pid, sessionId: `s${launched.length}`, log };
  };
  const b = await startBoard(t, { site, launch });
  await b.settled();
  return {
    data, launched,
    change: async (next) => {
      write(data('items.json'), { items: next });
      await unreadable(data('items.json'), async () => { b.changed(data('items.json')); await b.settled(); });
      // The page's build is kept until something is posted: a post meant for another board drops it, writing nothing.
      assert.equal((await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'x-kickflip-board': '%2Felsewhere' }, body: '{}' })).status, 421);
      assert.equal((await fetch(`${b.base}/api/board`)).status, 200);
      await b.settled();
    },
    minute: async () => { b.minute(); await b.settled(); },
  };
}

test("an Auto check whose read of the items failed once launches what was due at the next minute's check", async (t) => {
  const task = { id: 'G1', title: 'feat: one', lane: 'todo', phase: 'discussing' };
  const b = await board(t, [task]);
  const at = '2026-12-01T10:00:00.000Z';
  await b.change([{ ...task, briefs: [{ kind: 'grill', at, brief: { text: 'Do the grill.', at } }] }]);
  assert.equal(b.launched.length, 0);
  await b.minute();
  assert.equal(b.launched.length, 1);
  assert.match(b.launched[0], /Do the grill\./);
  await b.minute();
  assert.equal(b.launched.length, 1);
});

test("a new ask whose filing met a file that couldn't be read is filed at the next minute's check, once", async (t) => {
  const b = await board(t, []);
  write(b.data('events.jsonl'), { id: 'e1', ts: '2026-12-01T10:00:00.000Z', kind: 'ask', data: { text: 'Fix the thing' } });
  const filed = () => read(b.data('items.json')).items.filter((i) => i.from_ask === 'e1').length;
  await b.change([]);
  assert.equal(filed(), 0);
  await b.minute();
  assert.equal(filed(), 1);
  await b.minute();
  assert.equal(filed(), 1);
});

test("read marks and drafts a failed read stopped are brought up to date at the next minute's check", async (t) => {
  const task = (id) => ({ id, title: `feat: ${id}`, lane: 'todo' });
  const b = await board(t, [task('G1')]);
  const marked = () => Object.keys(read(b.data('read.json')).cards).map((key) => key.split('/')[1]);
  const [key] = Object.keys(read(b.data('read.json')).cards);
  write(b.data('drafts.json'), { drafts: { [`item:${key}`]: { text: 'half a reply', files: [], at: '2026-12-01T10:00:00.000Z' } } });
  await b.change([task('G2')]);
  assert.deepEqual(marked(), ['G1']);
  assert.equal(Object.keys(read(b.data('drafts.json')).drafts).length, 1);
  await b.minute();
  assert.deepEqual(marked(), ['G2']);
  assert.deepEqual(read(b.data('drafts.json')).drafts, {});
});

test("a Done archive a failed read stopped moves what is due at the next minute's check", async (t) => {
  const done = (i) => ({ id: `D${i}`, title: `feat: ${i}`, lane: 'done', closed_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() });
  const kept = Array.from({ length: 100 }, (_, i) => done(i + 1));
  const b = await board(t, kept);
  await b.change([done(0), ...kept]);
  assert.equal(read(b.data('items.json')).items.length, 101);
  await b.minute();
  assert.equal(read(b.data('items.json')).items.length, 100);
});
