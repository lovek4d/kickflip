// `item implement <key> --note "<the owner's words>"`: the owner's plain words on a task asking for a build stage it as
// their Implement tap does, once the note quotes a message of theirs there
// ([The owner's build words stage a task](../docs/adr/2026-12-12-0219-the-owners-build-words-stage-a-task.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, site, read, lines } from './board-fixture.mjs';
import { BRIEF_LINE_LIMIT } from './hub-lines.mjs';

const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const item = (key) => read(audit('data', 'items.json')).items.find((i) => `audit/${i.id}` === key);
const threadLines = (key) => lines(audit('data', 'threads', `${key.replace('/', '__')}.jsonl`));
const stored = (key) => JSON.stringify([item(key), fs.existsSync(audit('data', 'threads', `${key.replace('/', '__')}.jsonl`)) ? threadLines(key) : []]);
const cli = async (...args) => {
  const r = await board(...args, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
  return r;
};
const implement = (key, note) => board('item', 'implement', key, '--note', note, '--site', 'audit');
let seq = 0;
const event = (kind, data) => ({ id: `e${++seq}`, ts: new Date().toISOString(), kind, data });
const said = (key, text, data = {}) => auditEvents(event('item-message', { key, text, ...data }));
// A task in discussing, filed from the owner's ask `words` unless a test leaves it in New.
async function task(words = 'Rethink the footer', { phase = 'discussing' } = {}) {
  const ask = event('ask', { text: words });
  auditEvents(ask);
  process.env.HOME = (await import('./board-fixture.mjs')).home;
  const key = await (await import('./store.mjs')).fileAsk(audit(), ask.id);
  if (phase) await cli('item', 'triage', key, '--title', 'fix(board): the footer', '--phase', phase);
  return { key, ask };
}

test('a note quoting the owner\'s message stages the task, with a line carrying it and a record on the task', async () => {
  const { key } = await task();
  said(key, 'Looks right.\nGo ahead and  implement it.');
  await cli('thread', key, '--text', 'Tap Implement.', '--implement');
  const r = await implement(key, 'go ahead and implement it');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /staged on the owner's words/);
  const t = item(key);
  assert.deepEqual([t.phase, t.lane ?? 'todo', t.waits_on_owner], ['staging', 'todo', undefined]);
  const [words, staged] = threadLines(key).filter((m) => m.line === 'implement-words' || m.command === 'staged');
  assert.equal(words.text, 'Implement on your words: “go ahead and implement it”');
  assert.equal(staged.ts, t.staged_at, 'Marked as staged stays the newest, at the moment it staged');
  const record = threadLines(key).find((m) => m.call === 'implement-override');
  assert.deepEqual([record.result, record.inputs.note], ['staged', 'go ahead and implement it']);
  assert.match((await cli('audit', key)).out, /implement-override[^\n]*staged/);
});

test('the note may quote the ask the task came from, its latest edit, or an answer\'s note on the task', async () => {
  const fromAsk = await task('Fix the footer and build it');
  assert.equal((await implement(fromAsk.key, 'build it')).code, 0);

  const edited = await task('Fix the footer');
  auditEvents(event('ask-edited', { id: edited.ask.id, text: 'Fix the footer, then implement' }));
  await board('item', 'set', edited.key, '--title', 'fix(board): the footer', '--site', 'audit');
  assert.equal((await implement(edited.key, 'then implement')).code, 0);

  const answered = await task();
  const file = audit('data', 'owner.json');
  const owner = fs.existsSync(file) ? read(file) : { topics: [], items: [] };
  owner.items.push({ id: 'q-build', topic: `item:${answered.key}`, text: 'Which footer?', state: 'open' });
  fs.writeFileSync(file, JSON.stringify(owner));
  auditEvents(event('owner-answer', { id: 'q-build', note: 'the short one, and build it once it is picked' }));
  const r = await implement(answered.key, 'build it once it is picked');
  assert.deepEqual([r.code, r.err], [0, ''], 'an open question does not refuse it');
});

test('a note that quotes no message the owner wrote on the task is refused and writes nothing', async () => {
  const other = await task('Ship the header now');
  const { key } = await task();
  said(key, 'I would rather not rebuild it yet');
  said(key, 'please build the header', { slack: { by: 'Sam', link: 'https://example.com/m' } });
  said(key, 'implement the whole thing', { who: 'claude' });
  await cli('thread', key, '--text', 'Say start on it and I will.');
  const before = stored(key);
  for (const [note, why] of [
    ['start on it', 'the orchestrator\'s own line'],
    ['Ship the header now', 'another task\'s message'],
    ['please build the header', 'someone else\'s comment'],
    ['implement the whole thing', 'a message claude wrote'],
    ['build it', 'part of a word'],
    ['...', 'no word at all'],
  ]) {
    const r = await implement(key, note);
    assert.match(r.err, /--note must quote words the owner wrote on/, why);
  }
  assert.match((await implement(key, '  ')).err, /--note/);
  assert.match((await board('item', 'implement', key, '--site', 'audit')).err, /--note/);
  assert.equal(stored(key), before);
  assert.equal(item(other.key).phase, 'discussing');
});

test('the owner\'s own message from outside, with no sender named, counts', async () => {
  const { key } = await task();
  said(key, 'ok, build it', { slack: { link: 'https://example.com/m' } });
  assert.equal((await implement(key, 'build it')).code, 0);
});

test('a blocked task stages and keeps its block, and a long note is cut in the line but kept whole in the record', async () => {
  const { key } = await task();
  const words = `build it once the other one lands, ${'and keep the footer short '.repeat(6).trim()}`;
  said(key, words);
  await cli('item', 'set', key, '--blocked-until', 'the other one lands');
  assert.equal((await implement(key, words)).code, 0);
  assert.deepEqual([item(key).phase, item(key).blocked_until], ['staging', 'the other one lands']);
  const line = threadLines(key).find((m) => m.line === 'implement-words');
  assert.ok(line.text.length <= BRIEF_LINE_LIMIT, line.text);
  assert.equal(threadLines(key).find((m) => m.call === 'implement-override').inputs.note, words);
});

test('words the owner wrote before their Cancel no longer stage the task, and newer ones do', async () => {
  const { key } = await task();
  said(key, 'build it');
  auditEvents({ ...event('card-cancel', { key }), ts: new Date(Date.now() + 1000).toISOString() });
  assert.match((await implement(key, 'build it')).err, /--note must quote/);
  auditEvents({ ...event('item-message', { key, text: 'ok, implement it after all' }), ts: new Date(Date.now() + 2000).toISOString() });
  assert.equal((await implement(key, 'implement it after all')).code, 0);
});

test('a task that has had its Implement, or is still in New, is refused', async () => {
  const { key } = await task('Build it');
  assert.equal((await implement(key, 'Build it')).code, 0);
  const staged = stored(key);
  assert.match((await implement(key, 'Build it')).err, /is already staged, so it owes no Implement/);
  assert.equal(stored(key), staged);

  const fresh = await task('Build it', { phase: null });
  assert.match((await implement(fresh.key, 'Build it')).err, /still in New/);
});
