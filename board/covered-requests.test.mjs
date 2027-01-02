// [A request met on another task ends by the orchestrator's word](../docs/adr/2027-01-01-2217-a-request-met-on-another-task-ends-by-the-orchestrators-word.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stampEnv } from './actor.mjs';
import { board, boardWith, lines, onHome, read, site, write } from './board-fixture.mjs';
import { orchestratorWaits } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';

const KEY = 'audit/A1', OTHER = 'audit/A2';
const TS = '2026-12-31T10:00:00.000Z';
const audit = (...p) => site('audit', ...p);
const a1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'A1');
const thread = () => { const file = audit('data', 'threads', 'audit__A1.jsonl'); return fs.existsSync(file) ? lines(file) : []; };
const waits = async () => orchestratorWaits(await builtBoard(audit())).filter((w) => w.key === KEY && ['grill', 'prototype', 'visual', 'brief'].includes(w.kind));
const say = (...args) => board(...args, '--site', 'audit');
const tap = (id, kind, ts = TS) => fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id, ts, kind, data: { key: KEY } })}\n`);
// A1 in its conversation with fields, beside A2 and A3.
const on = (t, fields) => {
  onHome(t);
  const item = (id) => ({ id, title: 'feat(board): one', lane: 'todo', phase: 'discussing', created: TS });
  write(audit('data', 'items.json'), { ...read(audit('data', 'items.json')), items: [{ ...item('A1'), ...fields }, item('A2'), item('A3')] });
};

// Each way a request is held on a task, and the wait it makes.
const HELD = {
  prototype: () => { tap('p1', 'prototype-request'); return {}; },
  grill: () => { tap('g1', 'grill-more'); return {}; },
  visual: () => ({ visual_requests: [{ id: 'v1', at: TS, text: 'Show the queue' }] }),
  brief: () => ({ briefs: [{ kind: 'prototype', at: TS, tap: true, requests: [{ event: 'p2' }] }] }),
};

test('each request names the way to end it on another task, and a line with --covered-by ends it and links the two', async (t) => {
  for (const [kind, hold] of Object.entries(HELD)) {
    on(t, {});
    on(t, hold());
    const open = await waits();
    assert.deepEqual(open.map((w) => w.kind), [kind]);
    assert.ok(open[0].next.endsWith(`thread ${KEY} --text "<where it is>" --covered-by <task>`), open[0].next);
    assert.equal((await say('thread', KEY, '--text', 'It is drawn on the other task.')).code, 0);
    assert.equal((await waits()).length, 1, `${kind}: words alone end nothing`);
    const r = await say('thread', KEY, '--text', 'It is drawn on the other task.', '--covered-by', 'A2');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /the owner's request on A1 ends: A2 meets it, and the two are linked/);
    assert.deepEqual([await waits(), a1().covered.by, a1().related, a1().briefs, a1().visual_requests], [[], OTHER, [OTHER], undefined, undefined], kind);
    fs.writeFileSync(audit('data', 'events.jsonl'), '');
  }
});

test('a reply ends one too, a request made since waits, and what never was asked or is not the orchestrator\'s is refused with nothing posted', async (t) => {
  on(t, {});
  const nothing = await say('thread', KEY, '--text', 'Drawn elsewhere.', '--covered-by', OTHER);
  assert.match(nothing.err, /A1 has no open Grill, Prototype or Visual request for --covered-by to end/);
  tap('p1', 'prototype-request');
  for (const { by, why } of [{ by: KEY, why: /can't be related to itself/ }, { by: 'A2,A3', why: /takes one task/ }, { by: 'A99', why: /A99/ }]) {
    const r = await say('thread', KEY, '--text', 'Drawn elsewhere.', '--covered-by', by);
    assert.deepEqual([r.code, why.test(r.err)], [1, true], r.err);
  }
  const builder = await boardWith(['thread', KEY, '--text', 'Drawn elsewhere.', '--covered-by', OTHER, '--site', 'audit'], stampEnv('builder', { key: KEY, agent: 'main', label: 'Agent' }));
  assert.match(builder.err, /--covered-by is the orchestrator's/);
  assert.deepEqual([thread().filter((m) => m.text === 'Drawn elsewhere.'), a1().covered, (await waits()).length], [[], undefined, 1]);
  const asked = { id: 'm1', ts: TS, kind: 'item-message', data: { key: KEY, text: 'Where is it?' } };
  fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify(asked)}\n`);
  const replied = await say('reply', 'm1', '--text', 'It is drawn on the other task.', '--covered-by', OTHER);
  assert.equal(replied.code, 0, replied.err);
  assert.deepEqual(await waits(), []);
  tap('p2', 'prototype-request', new Date(Date.now() + 1000).toISOString());
  assert.deepEqual((await waits()).map((w) => w.kind), ['prototype']);
});
