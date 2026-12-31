// docs/adr/2026-12-25-0250-a-filed-task-is-investigated-before-its-start-is-offered.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { CAUSE_FIRST, investigateNext } from './reader-waits.mjs';
import { STAGING_STEP } from './staging-next.mjs';
import { board, home, site, read, lines } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const items = () => read(audit('data', 'items.json')).items;
const found = (id) => items().find((i) => i.id === id);
const thread = (id) => {
  const file = audit('data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const add = (id, ...rest) => board('item', 'add', `audit/${id}`, '--title', 'fix(board): the header jumps', '--site', 'audit', ...rest);
const filed = async (id, parent = 'audit/A1', ...rest) => {
  const r = await add(id, '--parent', parent, '--phase', 'discussing', '--text', 'Came out of it.', ...rest);
  assert.deepEqual([r.code, r.err], [0, '']);
};
// The investigate wait audit/<id> owes, on the board built with agents, the task's by its id.
const investigate = (id, agents = {}) => {
  process.env.HOME = home;
  const b = buildBoard({ now: Date.now(), events: [], files: [{ slug: 'audit', agents, itemFile: read(audit('data', 'items.json')) }], threads: Object.fromEntries(items().map((i) => [`audit/${i.id}`, thread(i.id)])), prs: {}, owner: {} });
  return orchestratorWaits(b).find((w) => w.kind === 'investigate' && w.key === `audit/${id}`);
};

test('a task the orchestrator files owes the investigation a task of the owner\'s does, in the same words', async () => {
  await filed('F1');
  assert.equal(investigate('F1').next, investigateNext({ key: 'audit/F1' }));
  assert.equal(found('F1').waits_on_owner, undefined, 'its first line marks no Start');
});

test('a reply in its thread ends it, and a running reader has it', async () => {
  await filed('F2');
  assert.equal(investigate('F2', { F2: [{ name: 'reader', kind: 'reader', started: new Date().toISOString() }] }).owed, null);
  assert.ok(investigate('F2').owed);
  const r = await board('thread', 'audit/F2', '--text', 'The header is sticky.', '--implement', '--site', 'audit');
  assert.deepEqual([r.code, r.err, investigate('F2')], [0, '', undefined]);
});

test("a planner's brief, whose words the notes hold, ends it", async () => {
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Which phones?');
  for (const [id, kind] of [['K1', 'grill'], ['K2', 'prototype'], ['K3', 'reader']]) {
    await filed(id);
    const r = await board('item', 'brief', `audit/${id}`, '--kind', kind, '--file', draft,'--site', 'audit');
    assert.deepEqual([r.code, r.err, investigate(id)], [0, '', undefined], kind);
  }
});

test('a task with nothing to investigate yet owes none', async () => {
  const none = async (id, ...rest) => {
    const r = await add(id, ...rest);
    assert.deepEqual([r.code, r.err], [0, ''], id);
    assert.equal(investigate(id), undefined, id);
  };
  const parented = ['--parent', 'audit/A1'];
  await none('N4', ...parented, '--phase', 'discussing', '--text', 'Later.', '--blocked-by', 'ENG-1');
  await none('N5', ...parented, '--phase', 'discussing', '--text', 'Later.', '--blocked-until', 'the release ships');
  await none('N6', ...parented, '--blocked-until', 'the release ships');
  fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id: 'sp1', ts: '2026-12-25T01:00:00Z', kind: 'suite-passed', data: { sha: 'abc1234', night: '2026-12-24' } })}\n`);
  await none('N7', '--from-event', 'sp1', '--phase', 'discussing', '--text', 'The release.');
});

test('a split owes one only where its parent\'s is still owed', async () => {
  await filed('P1');
  await filed('S1', 'audit/P1', '--split');
  assert.ok(investigate('S1'), 'nobody has looked into its parent');
  assert.equal((await board('thread', 'audit/P1', '--text', 'Looked: two parts.', '--site', 'audit')).code, 0);
  await filed('S2', 'audit/P1', '--split');
  assert.equal(investigate('S2'), undefined);
});

test('item add --implement is refused and names thread --implement, as is a first line asking for the tap', async () => {
  for (const args of [['--text', 'Words.', '--implement'], ['--text', 'Tap Start to build it.']]) {
    const r = await add('R1', '--parent', 'audit/A1', '--phase', 'discussing', ...args);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /thread <key> --implement/);
    assert.equal(found('R1'), undefined);
  }
});

test('the investigation, the staging step and the instructions say the same sentence on a cause', () => {
  const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'skills', 'kickflip-orchestrator', 'SKILL.md'), 'utf8');
  for (const words of [investigateNext({ key: 'audit/A1' }), STAGING_STEP.next, skill]) assert.ok(words.includes(CAUSE_FIRST), words.slice(0, 60));
});

test('the investigation names reply for a task an ask became, and thread for any other', () => {
  const asked = investigateNext({ key: 'audit/A1', fromAsk: 'a1' });
  const filedOne = investigateNext({ key: 'audit/A1' });
  assert.ok(asked.startsWith('Investigate audit/A1: write its notes (item notes), then reply; a build or fix reply'));
  assert.ok(filedOne.startsWith('Investigate audit/A1: write its notes (item notes), then answer in its thread (thread audit/A1 --text, with --implement when only Start is left); a build or fix reply'));
  assert.equal(filedOne.replace('answer in its thread (thread audit/A1 --text, with --implement when only Start is left)', 'reply'), asked);
});
