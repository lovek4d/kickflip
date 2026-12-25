// The Auto start switch: while the owner has it on, `item implement <key>` stages a task the orchestrator judges ready;
// off, only the owner's tap starts one ([With Auto start off, only the owner's tap starts a task](../docs/adr/2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, site, read, write, lines } from './board-fixture.mjs';
import { recordOwnerTap, stageImplement } from './store.mjs';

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
const turn = (on) => write(audit('board.json'), { ...read(audit('board.json')), auto_start: on });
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

test("with Auto start off, item implement is refused whatever the owner wrote, writes nothing, and names the line that asks for their tap", async () => {
  const key = await task();
  const said = event('item-message', { key, text: 'Go ahead and build it' });
  auditEvents(said);
  const before = stored(key);
  const r = await implement(key);
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`Auto start is off[^\\n]*only the owner's tap starts[^\\n]*thread ${key} --text "[^"]+" --implement`));
  assert.match((await board('item', 'implement', key, '--quote', said.id, '--site', 'audit')).err, /--quote/, 'no flag takes their words');
  assert.equal(stored(key), before);
  await cli('thread', key, '--text', 'It is ready to build. Tap Start.', '--implement');
  assert.equal(item(key).waits_on_owner.on, 'implement');
});

test("a release filed from the night's event waits for the owner's Start with Auto start off, and starts and goes ready with it on", async () => {
  const passed = event('suite-passed', { sha: 'abc1234', night: '2026-12-24' });
  auditEvents(passed);
  const { out } = await cli('item', 'add', 'audit', '--phase', 'discussing', '--title', 'chore(release): 0.33.2', '--notes', 'Release the next patch.', '--text', 'The nightly tests passed.', '--from-event', passed.id);
  const key = `audit/${out.match(/T-\d+/)[0]}`;
  assert.equal(item(key).from_event, passed.id);
  const before = stored(key);
  assert.match((await implement(key)).err, /Auto start is off[^\n]*--implement/);
  assert.equal(stored(key), before);
  turn(true);
  await cli('item', 'implement', key);
  await cli('item', 'set', key, '--phase', 'ready', '--size', 'small', '--text', 'The nightly tests passed on main');
  assert.equal(item(key).phase, 'ready');
  turn(false);
});

test('a task already staged, or still in New, is refused', async () => {
  turn(true);
  const key = await task();
  await cli('item', 'implement', key);
  const staged = stored(key);
  assert.match((await implement(key)).err, /is already staged, so it owes no Start/);
  assert.equal(stored(key), staged);
  assert.match((await implement(await task(null))).err, /still in New/);
  turn(false);
});

test('a thread line from when the owner\'s words started a task still draws them', async () => {
  const { hubText } = await import('./hub-lines.mjs');
  assert.equal(hubText('implement-words', { words: 'Looks right.\nGo ahead' }), 'Start on your words: “Looks right.\nGo ahead”');
});

test('with Auto start on, a task is staged, with a line naming the switch and a record on the task', async () => {
  turn(true);
  const key = await task();
  await cli('thread', key, '--text', 'Tap Start.', '--implement');
  const r = await implement(key);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /staged by Auto start/);
  const t = item(key);
  assert.deepEqual([t.phase, t.lane ?? 'todo', t.waits_on_owner, t.go_ahead], ['staging', 'todo', undefined, { by: 'switch', at: t.staged_at }]);
  const [named, staged] = threadLines(key).filter((m) => m.line === 'implement-switch' || m.command === 'staged');
  assert.equal(named.text, 'Start by Auto start: the orchestrator judged this task ready');
  assert.equal(staged.ts, t.staged_at, 'Marked as staged stays the newest');
  const record = threadLines(key).find((m) => m.call === 'implement-override');
  assert.deepEqual([record.result, record.inputs], ['staged', { switch: 'start' }]);
  assert.match((await cli('audit', key)).out, /implement-override[^\n]*staged/);
  assert.match((await implement(key)).err, /is already staged, so it owes no Start/);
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

test("the owner's Cancel holds against the switch, whatever is written on the task, until their own Start", async () => {
  turn(true);
  const key = await task();
  assert.equal((await implement(key)).code, 0);
  await recordOwnerTap(audit(), 'card-cancel', { key });
  assert.deepEqual([item(key).go_ahead, typeof item(key).start_cancelled], [undefined, 'string']);
  auditEvents(event('item-message', { key, text: 'ok, carry on with this' }));
  const before = stored(key);
  assert.match((await implement(key)).err, /cancelled/);
  assert.equal(stored(key), before);
  await stageImplement(audit(), key, { text: '' }, 'tap');
  assert.deepEqual([item(key).phase, item(key).go_ahead.by, item(key).start_cancelled], ['staging', 'tap', undefined]);
  turn(false);
});

test('the Hub default turns it on for a board that sets no override', async () => {
  const { home } = await import('./board-fixture.mjs');
  const file = `${home}/.claude/kickflip/settings.json`;
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  fs.mkdirSync(`${home}/.claude/kickflip`, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...(before ? JSON.parse(before) : {}), boardDefaults: { auto_start: true } }));
  const key = await task();
  assert.equal((await implement(key)).code, 0);
  if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
});

test('settings set refuses auto-start, the owner\'s own switch', async () => {
  const r = await board('settings', 'set', 'auto-start', 'on', '--site', 'audit');
  assert.match(r.err, /Autonomous switch/);
});
