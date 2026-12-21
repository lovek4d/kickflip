// `item implement <key> --quote <event id>`: the owner's plain words on a task asking for a build stage it as their
// Implement tap does, once the id names a message of theirs there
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
const implement = (key, id) => board('item', 'implement', key, '--quote', id, '--site', 'audit');
let seq = 0;
const event = (kind, data, later = 0) => ({ id: `e${++seq}`, ts: new Date(Date.now() + later).toISOString(), kind, data });
// Each writes its event and → its id.
const wrote = (kind, data, later) => { const e = event(kind, data, later); auditEvents(e); return e.id; };
const said = (key, text, data = {}, later = 0) => wrote('item-message', { key, text, ...data }, later);
// A task in discussing, filed from the owner's ask `words` unless a test leaves it in New.
async function task(words = 'Rethink the footer', { phase = 'discussing' } = {}) {
  const ask = wrote('ask', { text: words });
  process.env.HOME = (await import('./board-fixture.mjs')).home;
  const key = await (await import('./store.mjs')).fileAsk(audit(), ask);
  if (phase) await cli('item', 'triage', key, '--title', 'fix(board): the footer', '--phase', phase);
  return { key, ask };
}

test("the owner's message stages the task, with a line carrying its words and a record on the task", async () => {
  const { key } = await task();
  const id = said(key, 'Looks right.\nGo ahead and  implement it.');
  await cli('thread', key, '--text', 'Tap Implement.', '--implement');
  const r = await implement(key, id);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /staged on the owner's words/);
  const t = item(key);
  assert.deepEqual([t.phase, t.lane ?? 'todo', t.waits_on_owner], ['staging', 'todo', undefined]);
  const [words, staged] = threadLines(key).filter((m) => m.line === 'implement-words' || m.command === 'staged');
  assert.equal(words.text, 'Implement on your words: “Looks right. Go ahead and implement it.”');
  assert.equal(staged.ts, t.staged_at, 'Marked as staged stays the newest, at the moment it staged');
  const record = threadLines(key).find((m) => m.call === 'implement-override');
  assert.deepEqual([record.result, record.inputs], ['staged', { message: id, words: 'Looks right.\nGo ahead and  implement it.' }]);
  assert.match((await cli('audit', key)).out, /implement-override[^\n]*staged/);
});

test("the message may be the ask the task came from, its latest edit, or an answer's note on the task", async () => {
  const fromAsk = await task('Fix the footer and build it');
  assert.equal((await implement(fromAsk.key, fromAsk.ask)).code, 0);

  const edited = await task('Fix the footer');
  const edit = wrote('ask-edited', { id: edited.ask, text: 'Fix the footer, then implement' });
  await board('item', 'set', edited.key, '--title', 'fix(board): the footer', '--site', 'audit');
  assert.equal((await implement(edited.key, edit)).code, 0);
  assert.deepEqual(threadLines(edited.key).find((m) => m.call === 'implement-override').inputs, { message: edited.ask, words: 'Fix the footer, then implement' });

  const answered = await task();
  const file = audit('data', 'owner.json');
  const owner = fs.existsSync(file) ? read(file) : { topics: [], items: [] };
  owner.items.push({ id: 'q-build', topic: `item:${answered.key}`, text: 'Which footer?', state: 'open' });
  fs.writeFileSync(file, JSON.stringify(owner));
  const r = await implement(answered.key, wrote('owner-answer', { id: 'q-build', note: 'the short one, and build it once it is picked' }));
  assert.deepEqual([r.code, r.err], [0, ''], 'an open question does not refuse it');
});

test('an id that names no message the owner wrote on the task is refused and writes nothing, whatever the message says', async () => {
  const other = await task('Ship the header now');
  const { key } = await task();
  const words = 'Go ahead and implement it';
  said(key, words);
  const before = stored(key);
  for (const [id, why] of [
    [said(key, words, { slack: { by: 'Sam', link: 'https://example.com/m' } }), "someone else's comment"],
    [said(key, words, { who: 'claude' }), 'a message claude wrote'],
    [words, "the owner's words themselves"],
  ]) assert.match((await implement(key, id)).err, /--quote takes the event id of a message the owner wrote/, why);
  assert.match((await implement(key, '')).err, /--quote/);
  assert.match((await implement(key, other.ask)).err, /--quote e\d+ must name a message the owner wrote on/, "another task's message");
  assert.match((await board('item', 'implement', key, '--note', words, '--site', 'audit')).err, /--note/);
  assert.equal(stored(key), before);
  assert.equal(item(other.key).phase, 'discussing');
});

test('the owner\'s own message from outside, with no sender named, counts', async () => {
  const { key } = await task();
  assert.equal((await implement(key, said(key, 'ok, build it', { slack: { link: 'https://example.com/m' } }))).code, 0);
});

test('a blocked task stages and keeps its block, and a long message is cut in the line but kept whole in the record', async () => {
  const { key } = await task();
  const words = `build it once the other one lands, ${'and keep the footer short '.repeat(6).trim()}`;
  const id = said(key, words);
  await cli('item', 'set', key, '--blocked-until', 'the other one lands');
  assert.equal((await implement(key, id)).code, 0);
  assert.deepEqual([item(key).phase, item(key).blocked_until], ['staging', 'the other one lands']);
  const line = threadLines(key).find((m) => m.line === 'implement-words');
  assert.ok(line.text.length <= BRIEF_LINE_LIMIT, line.text);
  assert.equal(threadLines(key).find((m) => m.call === 'implement-override').inputs.words, words);
});

test('a message the owner wrote before their Cancel no longer stages the task, and a newer one does', async () => {
  const { key } = await task();
  const early = said(key, 'build it');
  wrote('card-cancel', { key }, 1000);
  assert.match((await implement(key, early)).err, /must name a message the owner wrote on [^\n]*after any Cancel/);
  assert.equal((await implement(key, said(key, 'build it', {}, 2000))).code, 0);
});

test('a task that has had its Implement, or is still in New, is refused', async () => {
  const { key, ask } = await task('Build it');
  assert.equal((await implement(key, ask)).code, 0);
  const staged = stored(key);
  assert.match((await implement(key, ask)).err, /is already staged, so it owes no Implement/);
  assert.equal(stored(key), staged);

  const fresh = await task('Build it', { phase: null });
  assert.match((await implement(fresh.key, fresh.ask)).err, /still in New/);
});
