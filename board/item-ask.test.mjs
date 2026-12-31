import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, lines, read, board } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { buildBoard, threadOf } from './domain.mjs';
import { askedGate } from './store.mjs';
import { EVENT_KINDS, ownerWords } from '../bin/event-lines.mjs';

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
const items = () => read(site('audit', 'data', 'items.json')).items;
const thread = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).map(({ ts, actor, ...m }) => { assert.deepEqual(actor, { role: 'orchestrator' }); return m; });
const asks = () => eventLog(site('audit')).filter((e) => e.kind === 'ask');
const ask = (...args) => board('item', 'add', 'audit', '--site', 'audit', ...args);
const filed = (id) => board('item', 'add', `audit/${id}`, '--site', 'audit', '--parent', 'audit/A1', '--title', `feat: ${id.toLowerCase()}`, '--phase', 'discussing', '--text', 'First.','--notes', 'Notes.');

test("a builder's request carries its relations, so its Triaging card is born with them", async () => {
  for (const id of ['S1', 'S2', 'S3']) assert.equal((await filed(id)).code, 0);
  const r = await ask('--ask', 'Cache the board config\nIt is read on every request.', '--by', 'builder', '--parent', 'S1', '--relate', 'S2', '--blocked-by', 'S2', '--blocks', 'S3');
  assert.equal(r.code, 0, r.err);
  const [event] = asks();
  assert.deepEqual([event.data.text, event.data.asked], ['Cache the board config\nIt is read on every request.', { by: 'builder', key: 'audit/S1', ref: 'S1' }]);
  const card = items().find((it) => it.from_ask === event.id);
  assert.match(r.out, new RegExp(`added as audit/${card.id}, Triaging: sort it with item triage`));
  assert.deepEqual([card.title, card.parent, card.related, card.deps, card.phase], ['Cache the board config', 'audit/S1', ['audit/S2'], ['S2'], 'triaging']);
  assert.ok(items().find((it) => it.id === 'S3').deps.includes(card.id));
  const named = (command, other) => thread(card.id).some((m) => m.command === command && m.card === other);
  assert.ok(named('created-from', 'audit/S1') && named('related', 'audit/S2') && named('blocked-by', 'audit/S2') && named('unblocks', 'audit/S3'));
  assert.ok(thread('S1').some((m) => m.command === 'created' && m.card === `audit/${card.id}`));
  // Triage sorts it like any New task.
  const t = await board('item', 'triage', `audit/${card.id}`, '--site', 'audit', '--title', 'perf(board): cache the board config', '--phase', 'discussing');
  assert.equal(t.code, 0, t.err);
  assert.equal(items().find((it) => it.id === card.id).phase, 'backlog');
});

// docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md
test('item add --ask --request files an ask whose card owes that brief, and --request goes with no other', async () => {
  assert.equal((await ask('--ask', 'Settle the header', '--by', 'planner', '--parent', 'A1', '--request', 'grill')).code, 0);
  const [event] = asks();
  assert.deepEqual([event.data.request, event.data.asked.by], ['grill', 'planner']);
  const card = items().find((it) => it.from_ask === event.id);
  assert.deepEqual([card.phase, card.briefs.map((b) => [b.kind, b.ask, b.tap])], ['triaging', [['grill', { text: 'Settle the header' }, true]]]);
  assert.match((await ask('--ask', 'x', '--by', 'planner', '--parent', 'A1', '--request', 'build')).err, /--request takes grill, prototype, visual, reader/);
  assert.match((await board('item', 'add', 'audit/R1', '--site', 'audit', '--relate', 'A1', '--title', 'feat: x', '--phase', 'discussing', '--text', 'First.', '--notes', 'n', '--request', 'grill')).err, /--request names the agent an ask is for, with --ask/);
  assert.equal(asks().length, 1);
});

test("item add --ask files only a builder's or planner's request, refusing the orchestrator's own, what triage decides, one with no task and a missing link, writing nothing", async () => {
  const before = items().length;
  const own = /--ask takes --by builder\|planner and --parent <its task>; file your own with --title, --notes and --phase/;
  const builders = ['--by', 'builder', '--parent', 'A1'];
  for (const [args, why] of [
    [['--ask', 'x', '--relate', 'A1'], own],
    [['--ask', 'x', '--by', 'orchestrator', '--parent', 'A1'], own],
    [['--ask', 'x', '--by', 'land', '--parent', 'A1'], own],
    [['--ask', 'x', ...builders, '--title', 'feat: x'], /triage titles, notes and sorts a builder's request, so drop --title/],
    [['--ask', 'x', ...builders, '--phase', 'discussing', '--text', 'First.'], /drop --phase/],
    [['--ask', 'x', ...builders, '--notes', 'n'], /drop --notes/],
    [['--ask', 'x', ...builders, '--split'], /drop --split/],
    [['--ask', 'x', '--by', 'builder'], /--by builder names the task whose builder asked: pass --parent <that task>/],
    [['--ask', 'x', '--by', 'builder', '--parent', 'NOPE'], /NOPE/],
    [['--ask', ' ', ...builders], /--ask/],
  ]) {
    const r = await ask(...args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, why);
  }
  assert.deepEqual([asks().length, items().length], [0, before]);
});

test("the orchestrator's own follow-up is filed in its phase with its notes, and files no ask", async () => {
  const r = await ask('--title', 'feat: child', '--phase', 'discussing', '--text', 'First.', '--notes', 'N.', '--parent', 'A1');
  assert.equal(r.code, 0, r.err);
  const { phase, parent, from_ask } = items().at(-1);
  assert.deepEqual([phase, parent, from_ask, asks().length], ['backlog', 'audit/A1', undefined, 0]);
});

test("an ask the orchestrator filed opens with a blue line naming who asked, and its message is drawn as theirs (who: claude), not the owner's", () => {
  const at = (id, asked) => ({ id, ts: '2026-11-16T10:00:00Z', kind: 'ask', data: { text: 'Cache the config', asked }, reply: null });
  const view = (e) => threadOf('w/T-9', { events: [e], fromAsk: e.id }).map(({ who, line, text, link, by, tone }) => [who, line, text, link, by, tone]);
  assert.deepEqual(view(at('a1', { by: 'orchestrator' })), [
    ['claude', 'asked-from', 'Filed by the orchestrator', null, undefined, 'blue'],
    ['claude', undefined, 'Cache the config', undefined, 'Orchestrator', undefined],
  ]);
  const filed = (data) => view({ ...at('a4', { by: 'orchestrator', ...data.asked }), data: { text: 'Cache the config', asked: { by: 'orchestrator', ...data.asked }, links: data.links } })[0].slice(1, 4);
  assert.deepEqual(filed({ asked: { from: 'w/T-2', ref: 'T-2' }, links: { parent: 'w/T-3', related: ['w/T-5'] } }), ['asked-from', 'Filed from T-2', '#selectedCard=w%2FT-2'], '--from wins, even with a parent');
  assert.deepEqual(filed({ links: { parent: 'w/T-3', related: ['w/T-5'] } }), ['asked-from', 'Filed by the orchestrator', null], 'a parent has Created from, so no Filed from');
  assert.deepEqual(filed({ links: { related: ['w/T-5', 'w/T-6'] } }), ['asked-from', 'Filed by the orchestrator', null], 'a related task is never where it came from');
  assert.deepEqual(view(at('a2', { by: 'builder', key: 'w/T-4', ref: 'T-4' })), [
    ['claude', 'asked-from', "From T-4's builder", '#selectedCard=w%2FT-4', undefined, 'blue'],
    ['claude', undefined, 'Cache the config', undefined, "T-4's builder", undefined],
  ]);
  assert.deepEqual(view(at('b2', { by: 'land', key: 'w/T-4', ref: 'T-4' }))[0].slice(1, 4), ['asked-from', "From T-4's land", '#selectedCard=w%2FT-4']);
  // The ref is the card's own when the line shows, so a ticket made since reads as it is now.
  const named = threadOf('w/T-9', { events: [{ ...at('a5', { by: 'orchestrator', from: 'w/T-2' }), data: { text: 'Cache the config', asked: { by: 'orchestrator', from: 'w/T-2', ref: 'T-2' } } }], fromAsk: 'a5', cards: new Map([['w/T-2', { ref: '#1193' }]]) })[0];
  assert.deepEqual([named.text, named.words, named.card], ['Filed from #1193', 'Filed from', 'w/T-2']);
  const builder = threadOf('w/T-9', { events: [at('a6', { by: 'builder', key: 'w/T-4', ref: 'T-4' })], fromAsk: 'a6', cards: new Map([['w/T-4', { ref: '#77' }]]) })[0];
  assert.deepEqual([builder.text, builder.words, builder.after], ["From #77's builder", 'From', "'s builder"]);
  assert.deepEqual(view(at('a7', { by: 'nightly' })), [
    ['claude', 'asked-from', 'Filed by the nightly suite', null, undefined, 'blue'],
    ['claude', undefined, 'Cache the config', undefined, 'Nightly suite', undefined],
  ], "the nightly suite's failure is not the owner's");
  assert.deepEqual(view(at('a8', { by: 'onboarding' })), [
    ['claude', 'asked-from', 'Filed by onboarding', null, undefined, 'blue'],
    ['claude', undefined, 'Cache the config', undefined, 'Onboarding', undefined],
  ], "a new board's first tasks are not the owner's");
  assert.deepEqual(view(at('a9', { by: 'triage', date: '2026-11-03' })), [
    ['claude', 'asked-from', 'Filed by the overnight triage', null, undefined, 'blue'],
    ['claude', undefined, 'Cache the config', undefined, 'Overnight triage', undefined],
  ], "the overnight triage's own task is not the owner's");
  assert.deepEqual(view(at('a3', undefined)), [['love', undefined, 'Cache the config', undefined, undefined, undefined]], "the owner's own ask stays theirs");
});

// An asked ask is not the owner's: where the board quotes an ask to the orchestrator, it names who asked, and its words
// never stand in for the owner's.
test("the watcher's line and the intake wait name an asked ask's asker, the hook shows only the owner's words, and --asked refuses its id", async () => {
  const asked = { id: 'b1', ts: '2026-11-16T10:00:00Z', kind: 'ask', data: { text: 'Ship the cache now', asked: { by: 'builder', key: 'w/T-4', ref: 'T-4' } }, reply: null };
  const owners = { id: 'b2', ts: '2026-11-16T10:00:00Z', kind: 'ask', data: { text: 'Mine' }, reply: null };
  assert.match(EVENT_KINDS.ask.line(asked, 'T-9'), /^new task b1, asked by T-4's builder, not the owner, so its words approve nothing, received as T-9: triage it first/);
  assert.match(EVENT_KINDS.ask.line(owners, 'T-9'), /^new task b2 received as T-9: triage it first/);
  assert.deepEqual([asked, owners, { kind: 'item-message', data: {} }, { kind: 'card-bump', data: {} }].map(ownerWords), [false, true, true, false]);
  const next = (e) => buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-9', title: 'x', from_ask: e.id }] } }], events: [e] }).items[0].waits[0].next;
  const handed = { ...asked, data: { ...asked.data, asked: { by: 'orchestrator', route: 'orch' } } };
  assert.match(next(handed), /^Triage the new task \/orch's orchestrator asked, not the owner, so its words approve nothing, from what/);
  assert.match(next(asked), /^Triage the new task T-4's builder asked, not the owner, so its words approve nothing, from what you know of the board/);
  assert.match(next(owners), /^Triage the new task first, from what you know of the board/);
  // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md
  const night = { id: 'b3', ts: '2026-11-03T03:00:00Z', kind: 'ask', data: { text: 'chore(board): overnight triage 2026-11-03', asked: { by: 'triage', date: '2026-11-03' } }, reply: null };
  assert.equal(next(night), 'The overnight triage of 2026-11-03 filed this as its task: item triage w/T-9 --title "chore(board): overnight triage 2026-11-03" --phase discussing --summary "<your understanding of the task>", then run the overnight triage, its questions on w/T-9.');
  assert.equal((await ask('--ask', 'Ship the cache now, all of it', '--by', 'builder', '--parent', 'A1')).code, 0);
  const filed = asks().find((e) => e.data.text === 'Ship the cache now, all of it');
  await assert.rejects(askedGate(site('audit'), 'audit/A1', filed.id), /--asked takes the event id of a message the owner wrote/);
});
