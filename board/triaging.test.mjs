// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, home, lines, read, site, write } from './board-fixture.mjs';
import { buildBoard } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { keptAsked } from './ask-from.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { fileAsk } from './store.mjs';

const AT = '2026-12-18T10:00:00.000Z';
const file = () => site('audit', 'data', 'items.json');
const items = () => read(file()).items;
const item = (key) => items().find((it) => `audit/${it.id}` === key);
const ask = (id, data) => ({ id, ts: AT, kind: 'ask', data: { text: `Task ${id}`, ...data } });
const addEvents = (...events) => fs.appendFileSync(site('audit', 'data', 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
// Files ask e on the audit board as its server does. → its card's key
const file1 = (e) => { process.env.HOME = home; addEvents(e); return fileAsk(site('audit'), e.id); };

const HANDOFF = { asked: { by: 'orchestrator', route: 'orch' }, from: { route: 'orch', key: 'w/A1', ref: 'A1' } };
const NIGHTLY = { asked: { by: 'nightly' } };
const routed = (via) => ({ routed: { reason: 'r', via, by: 'Maya', at: AT } });
const NOT_A_PERSON = {
  handoff: HANDOFF, nightly: NIGHTLY, triage: { asked: { by: 'triage', date: '2026-12-18' } }, onboarding: { asked: { by: 'onboarding' } },
  schedule: { asked: { by: 'schedule', schedule: 's1' }, quick: true }, land: { asked: { by: 'land', key: 'audit/A1', ref: 'A1' } },
  builder: { asked: { by: 'builder', key: 'audit/A1', ref: 'A1' } }, planner: { asked: { by: 'planner', key: 'audit/A1', ref: 'A1' } },
  session: routed('handoff'), external: { ...routed('external'), asked: { by: 'external' } },
};
const PERSON = { owner: {}, slack: routed('slack'), hub: routed('hub'), quick: { quick: true } };

test("a person's ask is filed New, anyone else's Triaging, and a research ask goes straight to researching whoever sent it", async () => {
  for (const [id, data] of Object.entries(NOT_A_PERSON)) assert.equal(item(await file1(ask(id, data))).phase, 'triaging', id);
  for (const [id, data] of Object.entries(PERSON)) assert.equal(item(await file1(ask(id, data))).phase, undefined, id);
  assert.equal(item(await file1(ask('research', { ...HANDOFF, request: 'research' }))).phase, 'researching');
});

test('a handoff and a nightly failure are Todo rows naming who filed them, never New, and wait to be sorted; the owner\'s and Slack\'s stay New', () => {
  const asks = { handoff: HANDOFF, nightly: NIGHTLY, owner: {}, slack: routed('slack') };
  const events = Object.entries(asks).map(([id, data]) => ({ ...ask(id, data), reply: null }));
  const built = buildBoard({ now: Date.parse(AT) + 1000, events, working: {}, files: [{ slug: 'w', agents: {}, itemFile: { items: Object.keys(asks).map((id) => ({
    id, title: id, lane: 'todo', from_ask: id, ...(asks[id].asked ? { phase: 'triaging' } : {}) })) } }] });
  const card = (id) => built.items.find((it) => it.id === id);
  const reads = (id) => [card(id).lane, card(id).phase, card(id).isNew, card(id).waits.map((w) => w.kind)];
  assert.deepEqual(reads('handoff'), ['todo', 'triaging', false, ['intake']]);
  assert.deepEqual(reads('nightly'), ['todo', 'triaging', false, ['intake']]);
  assert.deepEqual([card('handoff').ask.by, card('handoff').ask.from.words, card('nightly').ask.by], ["/orch's orchestrator", '/orch · A1', 'Nightly suite']);
  assert.deepEqual([reads('owner'), reads('slack')], [['todo', 'new', true, ['intake']], ['todo', 'new', true, ['intake']]]);
});

test('no planner starts on a Triaging task, whatever brief it owes', () => {
  const card = (phase) => ({ kind: 'work', key: 'w/T-1', lane: 'todo', storedPhase: phase, briefs: [{ kind: 'grill', at: AT, brief: { heading: 'h', text: 't', at: AT } }] });
  assert.deepEqual(briefsDue([card('triaging')]), []);
  assert.deepEqual(briefsDue([card('discussing')]).map((b) => b.kind), ['grill']);
});

test('nothing writes to a Triaging task until item triage sorts it into its phase, and it is never set by hand', async () => {
  const keys = [await file1(ask('handoff', HANDOFF)), await file1(ask('nightly', NIGHTLY))];
  for (const [n, key] of keys.entries()) {
    const refused = await board('thread', key, '--text', 'On it.', '--site', 'audit');
    assert.match(refused.err, /is still Triaging: sort it first with item triage/);
    const phase = ['discussing', 'grilling'][n];
    const r = await board('item', 'triage', key, '--title', 'fix(board): sorted', '--phase', phase, '--site', 'audit');
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(key).phase, Boolean(item(key).sorted_at)], [['backlog', 'grilling'][n], true]);
    assert.match((await board('item', 'triage', key, '--title', 'fix(board): again', '--phase', 'discussing', '--site', 'audit')).err, /is sorted/);
  }
  assert.notEqual((await board('item', 'set', keys[0], '--phase', 'triaging', '--site', 'audit')).code, 0);
});

test('a handoff folded into another task leaves Todo, and that task says so', async () => {
  const key = await file1(ask('handoff', HANDOFF));
  const r = await board('item', 'triage', key, '--fold-into', 'audit/A1', '--site', 'audit');
  assert.equal(r.code, 0, r.err);
  assert.equal(item(key), undefined);
  assert.ok(lines(site('audit', 'data', 'threads', 'audit__A1.jsonl')).some((m) => /Triaged: folded in/.test(m.text)));
});

test("an ask moved to another board keeps that no person sent it, and a person's stays theirs", () => {
  for (const id of ['handoff', 'nightly', 'builder', 'land']) assert.deepEqual(keptAsked(ask(id, NOT_A_PERSON[id]), 'audit'), { asked: { by: 'orchestrator', route: 'audit' } }, id);
  assert.deepEqual(keptAsked(ask('x', NOT_A_PERSON.external), 'audit').asked, { by: 'external' });
  assert.deepEqual(keptAsked(ask('o', {}), 'audit'), {});
});

test("the triaging migration moves each task still in New that no person asked for, and leaves a person's and a sorted one", async () => {
  addEvents(ask('n', NIGHTLY), ask('s', NIGHTLY), ask('d', NIGHTLY), ask('o', {}));
  const card = (id, more = {}) => ({ id, title: id, lane: 'todo', from_ask: id, ...more });
  write(file(), { ...read(file()), items: [card('n'), card('s', { phase: 'grilling' }), card('d', { lane: 'done' }), card('o')] });
  const run = () => MIGRATIONS.find((m) => m.id === 'triaging').run({ site: site('audit') });
  assert.deepEqual(await run(), ['items.json: n from New to Triaging']);
  assert.deepEqual(items().map((it) => it.phase), ['triaging', 'grilling', undefined, undefined]);
  assert.deepEqual(await run(), []);
});
