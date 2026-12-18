// docs/adr/2026-12-18-0800-one-function-writes-a-cards-blockers-and-their-lines.md: every blocker a card gains or loses
// writes its line, whichever way it changed: item set --blocked-by, the owner's pick, a split's close, a New card
// folded away, moved to another board or deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { board, home, site, read, write, lines } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const audit = (...p) => site('audit', ...p);
const itemsFile = () => audit('data', 'items.json');
const item = (id) => read(itemsFile()).items.find((it) => it.id === id);
const thread = (id) => {
  const file = audit('data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
// What a card's thread says about blockers, in order: the line's words and the card it names.
const said = (id) => thread(id).filter((m) => ['blocked-by', 'blocker-removed', 'unblocks', 'blocks-removed'].includes(m.command)).map((m) => [m.text, m.card]);
const cards = (...list) => write(itemsFile(), { ...read(itemsFile()), items: [...read(itemsFile()).items, ...list.map(([id, extra]) => ({ id, title: `feat: ${id}`, ...extra }))] });
const set = (id, blockedBy) => board('item', 'set', `audit/${id}`, '--blocked-by', blockedBy, '--site', 'audit');

test('item set --blocked-by writes a line for each blocker it removes and each it adds, on both cards', async () => {
  cards(['B1'], ['B2'], ['B3'], ['W1']);
  assert.equal((await set('W1', 'B1,B2')).code, 0);
  assert.deepEqual(said('W1'), [['Blocked by', 'audit/B1'], ['Blocked by', 'audit/B2']]);
  assert.deepEqual(said('B1'), [['Unblocks', 'audit/W1']]);
  assert.equal((await set('W1', 'B2')).code, 0);
  assert.deepEqual(said('W1').slice(2), [['Removed blocker', 'audit/B1']]);
  assert.deepEqual(said('B1').slice(1), [['No longer blocks', 'audit/W1']]);
  assert.equal((await set('W1', 'B2,B3')).code, 0);
  assert.deepEqual(said('W1').slice(3), [['Blocked by', 'audit/B3']]);
  assert.deepEqual(said('B3'), [['Unblocks', 'audit/W1']]);
  assert.equal((await set('W1', 'B2,B3')).code, 0);
  assert.equal(said('W1').length, 4, 'the same blockers change nothing');
  assert.deepEqual(item('W1').deps, ['B2', 'B3']);
});

// The Original ask of a New card that blocks the waiter W1: filed from an ask, so it is New until triaged.
const ask = { id: 'a1', ts: '2026-11-09T10:00:00Z', kind: 'ask', data: { text: 'Fix the header' } };
async function newBlocker() {
  fs.appendFileSync(audit('data', 'events.jsonl'), JSON.stringify(ask) + '\n');
  process.env.HOME = home;
  const store = await import('./store.mjs');
  assert.equal(await store.fileAsk(audit(), 'a1'), 'audit/T-1');
  cards(['W1', { deps: ['T-1'] }]);
  return store;
}

test("folding a blocking New card moves its waiters' dep to the card it folded into, with a line on each", async () => {
  await newBlocker();
  cards(['K1']);
  const folded = await board('item', 'relate-ask', 'a1', 'audit/K1', '--summary', 'Same header fix', '--site', 'audit');
  assert.equal(folded.code, 0, folded.err);
  assert.deepEqual(item('W1').deps, ['K1']);
  assert.deepEqual(said('W1'), [['Removed blocker', 'audit/T-1'], ['Blocked by', 'audit/K1']]);
  assert.deepEqual(said('K1'), [['Unblocks', 'audit/W1']]);
  assert.equal(thread('W1').some((m) => m.line === 'unblocked'), false, 'K1 still blocks it');
});

test('deleting a blocking New card takes it off its waiters with a line, and ends the block once nothing else holds it', async () => {
  const store = await newBlocker();
  cards(['K1'], ['W2', { deps: ['T-1', 'K1'] }]);
  assert.equal(await store.dropAskCard(audit(), 'a1'), 'audit/T-1');
  assert.deepEqual([item('W1').deps, item('W2').deps], [undefined, ['K1']]);
  assert.deepEqual(said('W1'), [['Removed blocker', 'audit/T-1']]);
  assert.deepEqual(thread('W1').filter((m) => m.line === 'unblocked').map((m) => m.text), ['Unblocked: no task blocks it now']);
  assert.deepEqual(eventLog(audit()).filter((e) => e.kind === 'card-unblocked').map((e) => e.data.key), ['audit/W1']);
  assert.deepEqual(said('W2'), [['Removed blocker', 'audit/T-1']]);
  assert.equal(thread('W2').some((m) => m.line === 'unblocked'), false, 'K1 still blocks it');
});

// docs/adr/2026-12-18-0800-one-function-writes-a-cards-blockers-and-their-lines.md
test("only board/blockers.mjs writes a card's deps", () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const writes = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'blockers.mjs')) {
    fs.readFileSync(path.join(dir, file), 'utf8').split('\n').forEach((line, n) => {
      if (/\b(item|it|card|waiter|x)\.deps\s*=[^=]|delete\s+\w+\.deps\b/.test(line)) writes.push(`${file}:${n + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(writes, []);
});
