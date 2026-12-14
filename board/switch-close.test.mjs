// `item set <key> --done --text "<why>"` while the Close switch is on: the orchestrator marks a task Done on its own
// ([The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, boardWith, home, lines, read, site, write } from './board-fixture.mjs';
import { stampEnv } from './actor.mjs';

const audit = (...p) => site('audit', ...p);
const item = (key) => read(audit('data', 'items.json')).items.find((i) => `audit/${i.id}` === key);
const threadFileOf = (key) => audit('data', 'threads', `${key.replace('/', '__')}.jsonl`);
const threadLines = (key) => lines(threadFileOf(key));
const stored = (key) => JSON.stringify([item(key), fs.existsSync(threadFileOf(key)) ? threadLines(key) : []]);
const cli = async (...args) => {
  const r = await board(...args, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
  return r;
};
let seq = 0;
const switchOn = () => write(audit('board.json'), { ...read(audit('board.json')), auto_close: true });
// A task in discussing, filed from the owner's ask: an ask no build ran on.
async function task(words = 'Rethink the footer') {
  const id = `e${++seq}`;
  fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id, ts: new Date().toISOString(), kind: 'ask', data: { text: words } })}\n`);
  process.env.HOME = home;
  const key = await (await import('./store.mjs')).fileAsk(audit(), id);
  await cli('item', 'triage', key, '--title', 'fix(board): the footer', '--phase', 'discussing');
  return key;
}
const done = (key, ...flags) => board('item', 'set', key, '--done', ...flags, '--site', 'audit');
// code: 1 a refusal, 2 a usage error.
const refused = async (key, args, words, code = 1) => {
  const before = stored(key);
  const r = await done(key, ...args);
  assert.equal(r.code, code, r.out);
  assert.match(r.err, words);
  assert.equal(stored(key), before, 'a refusal writes nothing');
};

test('with the Close switch off, --done is refused, saying the switch is off', async () => {
  const key = await task();
  await refused(key, ['--text', 'Answered.'], /Close switch is off[^\n]*reply [^\n]*--close/);
  write(site('audit', 'board.json'), { ...read(audit('board.json')), auto_close: false });
  fs.mkdirSync(`${home}/.claude/kickflip`, { recursive: true });
  write(`${home}/.claude/kickflip/settings.json`, { boardDefaults: { auto_close: true } });
  await refused(key, ['--text', 'Answered.'], /Close switch is off/);
});

test('with the switch on, --done closes the task with its closing words, a line naming the switch and a record', async () => {
  const key = await task();
  switchOn();
  const r = await done(key, '--text', 'The footer stays as it is.');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /done/);
  assert.equal(item(key).lane, 'done');
  const said = threadLines(key);
  const words = said.findIndex((m) => m.text === 'The footer stays as it is.');
  const switched = said.findIndex((m) => m.line === 'switch-closed');
  assert.ok(words >= 0 && switched > words, 'the closing words, then the line naming the switch');
  assert.equal(said[switched].text, 'Marked Done with the Close switch on');
  const record = said.find((m) => m.call === 'close-on-switch');
  assert.deepEqual([record.result, record.reason, record.inputs, record.actor], ['closed', 'The footer stays as it is.', { switch: 'close' }, { role: 'orchestrator' }]);
  assert.match((await cli('audit', key)).out, /close-on-switch[^\n]*closed/);
});

test('the hub default turns the switch on for a board with no override', async () => {
  const key = await task();
  write(`${home}/.claude/kickflip/settings.json`, { boardDefaults: { auto_close: true } });
  assert.equal((await done(key, '--text', 'Answered.')).code, 0);
  assert.equal(item(key).lane, 'done');
});

test('--done takes a closing line and nothing else, and is the orchestrator\'s alone', async () => {
  const key = await task();
  switchOn();
  await refused(key, [], /--done needs --text/);
  await refused(key, ['--text', 'Done.', '--title', 'fix(board): other'], /--done takes only --text/, 2);
  const stamp = stampEnv('planner', { key, agent: 'grill', label: 'Grill planner' });
  const before = stored(key);
  const r = await boardWith(['item', 'set', key, '--done', '--text', 'Done.', '--site', 'audit'], stamp);
  assert.equal(r.code, 1);
  assert.match(r.err, /only the orchestrator/);
  assert.equal(stored(key), before);
});

test('a task the owner holds open is refused: reopened, an open question, or a step of theirs', async () => {
  const reopened = await task();
  switchOn();
  await done(reopened, '--text', 'Answered.');
  process.env.HOME = home;
  await (await import('./store.mjs')).recordOwnerTap(audit(), 'card-reopen', { key: reopened });
  await refused(reopened, ['--text', 'Again.'], /reopened[^\n]*owner's Done/);

  const asked = await task('Which footer?');
  const file = audit('data', 'owner.json');
  const owner = fs.existsSync(file) ? read(file) : { topics: [], items: [] };
  owner.items.push({ id: 'q-footer', topic: `item:${asked}`, text: 'Which footer?', state: 'open' });
  write(file, owner);
  await refused(asked, ['--text', 'Done.'], /open question q-footer/);

  const step = await task('Ship it');
  const items = read(audit('data', 'items.json'));
  items.items.find((i) => `audit/${i.id}` === step).owner_step = 'Restart the server';
  write(audit('data', 'items.json'), items);
  await refused(step, ['--text', 'Done.'], /waits on the owner's step "Restart the server"/);
});

test('a task already Done, or with an agent still running on it, is refused', async () => {
  const twice = await task();
  switchOn();
  await done(twice, '--text', 'Answered.');
  await refused(twice, ['--text', 'Answered again.'], /already Done/);

  const running = await task();
  const id = running.split('/')[1];
  write(audit('data', 'agents', `${id}.json`), { started: new Date().toISOString(), kind: 'build' });
  await refused(running, ['--text', 'Done.'], /agent still runs on it/);
});

test('the board\'s settings command cannot turn the switch on', async () => {
  const r = await board('settings', 'set', 'auto-close', 'on', '--site', 'audit');
  assert.equal(r.code, 1);
  assert.match(r.err, /Autonomous switch/);
});
