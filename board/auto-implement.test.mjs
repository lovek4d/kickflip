// The Auto implement switch: while the owner has it on, `item implement <key>` with no --quote stages a task the
// orchestrator judges ready ([Auto implement stages any task the orchestrator judges ready](../docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, site, read, write, lines } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const item = (key) => read(audit('data', 'items.json')).items.find((i) => `audit/${i.id}` === key);
const threadFile = (key) => audit('data', 'threads', `${key.replace('/', '__')}.jsonl`);
const threadLines = (key) => (fs.existsSync(threadFile(key)) ? lines(threadFile(key)) : []);
const stored = (key) => JSON.stringify([item(key), threadLines(key)]);
const cli = async (...args) => {
  const r = await board(...args, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
  return r;
};
const implement = (key) => board('item', 'implement', key, '--site', 'audit');
const turn = (on) => write(audit('board.json'), { ...read(audit('board.json')), auto_implement: on });
let seq = 0;
const event = (kind, data, ts = new Date().toISOString()) => ({ id: `ai${++seq}`, ts, kind, data });
async function task(phase = 'discussing') {
  const ask = event('ask', { text: 'Rethink the footer' });
  auditEvents(ask);
  process.env.HOME = (await import('./board-fixture.mjs')).home;
  const key = await (await import('./store.mjs')).fileAsk(audit(), ask.id);
  if (phase) await cli('item', 'triage', key, '--title', 'fix(board): the footer', '--phase', phase);
  return key;
}

test('with Auto implement off, item implement without a quote is refused and writes nothing', async () => {
  const key = await task();
  const before = stored(key);
  const r = await implement(key);
  assert.match(r.err, /Auto implement is off[^\n]*--quote/);
  assert.equal(stored(key), before);
});

test('with Auto implement on, a task is staged, with a line naming the switch and a record on the task', async () => {
  turn(true);
  const key = await task();
  await cli('thread', key, '--text', 'Tap Implement.', '--implement');
  const r = await implement(key);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /staged by Auto implement/);
  const t = item(key);
  assert.deepEqual([t.phase, t.lane ?? 'todo', t.waits_on_owner], ['staging', 'todo', undefined]);
  const [named, staged] = threadLines(key).filter((m) => m.line === 'implement-switch' || m.command === 'staged');
  assert.equal(named.text, 'Implement by Auto implement: the orchestrator judged this task ready');
  assert.equal(staged.ts, t.staged_at, 'Marked as staged stays the newest');
  const record = threadLines(key).find((m) => m.call === 'implement-override');
  assert.deepEqual([record.result, record.inputs], ['staged', { switch: 'implement' }]);
  assert.match((await cli('audit', key)).out, /implement-override[^\n]*staged/);
  assert.match((await implement(key)).err, /is already staged, so it owes no Implement/);
  turn(false);
});

test('a blocked task stages and keeps its block', async () => {
  turn(true);
  const key = await task();
  await cli('item', 'set', key, '--blocked-until', 'the other one lands');
  assert.equal((await implement(key)).code, 0);
  assert.deepEqual([item(key).phase, item(key).blocked_until], ['staging', 'the other one lands']);
  turn(false);
});

test('a task with an open question stays the owner\'s: refused, and nothing written', async () => {
  turn(true);
  const key = await task();
  const file = audit('data', 'owner.json');
  const owner = fs.existsSync(file) ? read(file) : { topics: [], items: [] };
  owner.items.push({ id: 'q-auto', topic: `item:${key}`, text: 'Which footer?', state: 'open' });
  write(file, owner);
  const before = stored(key);
  assert.match((await implement(key)).err, /open question/);
  assert.equal(stored(key), before);
  turn(false);
});

test('the owner\'s Cancel holds against the switch until they write on the task again', async () => {
  turn(true);
  const key = await task();
  auditEvents(event('card-cancel', { key }, '2100-01-01T00:00:00.000Z'));
  const before = stored(key);
  assert.match((await implement(key)).err, /cancelled/);
  assert.equal(stored(key), before);
  auditEvents(event('item-message', { key, text: 'ok, carry on with this' }, '2100-01-02T00:00:00.000Z'));
  assert.equal((await implement(key)).code, 0);
  turn(false);
});

test('the Hub default turns it on for a board that sets no override', async () => {
  const { home } = await import('./board-fixture.mjs');
  const file = `${home}/.claude/kickflip/settings.json`;
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  fs.mkdirSync(`${home}/.claude/kickflip`, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...(before ? JSON.parse(before) : {}), boardDefaults: { auto_implement: true } }));
  const key = await task();
  assert.equal((await implement(key)).code, 0);
  if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
});

test('settings set refuses auto-implement, the owner\'s own switch', async () => {
  const r = await board('settings', 'set', 'auto-implement', 'on', '--site', 'audit');
  assert.match(r.err, /Autonomous switch/);
});
