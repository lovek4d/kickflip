// [Whatever an agent hands back ends the request it answers](../docs/adr/2026-12-26-1030-whatever-an-agent-hands-back-ends-the-request-it-answers.md)
// An agent briefed to answer the owner's request ends it with whatever it hands back, its kind whatever it is, and one
// that hands back nothing leaves it open and tells the orchestrator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asActor, ORCHESTRATOR } from './actor.mjs';
import { closeGonePlanners, startPlanner, stopPlanner } from './planner-runs.mjs';
import { overduePrototypes } from './prototype-waits.mjs';
import { addPrototype, showPrototype } from './prototypes.mjs';
import { addQuestions, planAgain, resolveQuestion, undrawnOn } from './questions.mjs';
import { writeBrief } from './written-briefs.mjs';
import { builtBoard } from './snapshot.mjs';
import { addVisual, postReport } from './thread-posts.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const KEY = 't/A1';
// Long after any request here was made, so one still waiting is overdue.
const LATER = Date.parse('2099-01-01T00:00:00.000Z');
const REQUEST = { grill: 'grill-more', prototype: 'prototype-request' };
const question = (id, more = {}) => ({ id, topic: `item:${KEY}`, question: `Which ${id}?`, options: [{ id: 'A', label: 'This' }, { id: 'B', label: 'That' }], ...more });

// A board of one task in Todo with the owner's open questions on it.
function world(...questions) {
  const site = tempDir('hand-back-');
  const data = (...p) => path.join(site, 'data', ...p);
  const put = (file, words) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, words); return file; };
  const read = (name) => JSON.parse(fs.readFileSync(data(name), 'utf8'));
  put(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  put(data('items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing' }] }));
  put(data('owner.json'), JSON.stringify({ topics: [], items: questions.map((id) => ({ ...question(id), asked_at: '2026-12-25T09:00:00.000Z' })) }));
  put(data('events.jsonl'), '');
  let taps = 0;
  const w = {
    site, read,
    item: () => read('items.json').items[0],
    asked: (id) => read('owner.json').items.find((q) => q.id === id),
    record: () => read('agents/A1.json'),
    thread: () => fs.readFileSync(data('threads', 't__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    draft: (words, name = 'draft.md') => put(path.join(site, name), words),
    // The owner's tap for an agent of kind, on question on or on the task, as the server records it. → its event's id
    tap: async (kind, on) => {
      const event = { id: `r${++taps}`, ts: new Date().toISOString(), kind: REQUEST[kind], data: { key: KEY, ...(on ? { question: on } : {}) } };
      fs.appendFileSync(data('events.jsonl'), `${JSON.stringify(event)}\n`);
      await planAgain(site, KEY, kind, on ? { question: on } : {}, event.id);
      return event.id;
    },
    // The orchestrator's brief for kind, and the board's start of its agent.
    launch: async (kind) => {
      await asActor(ORCHESTRATOR, () => writeBrief(site, KEY, { kind, file: w.draft('Cover it.') }));
      return startPlanner(site, KEY, kind);
    },
    as: (fn) => asActor({ role: 'planner', run: { key: KEY, agent: 'main', label: 'Planner' } }, fn),
    draw: async (topic, ...options) => {
      const { lines } = await addPrototype(site, { topic, title: `The ${topic}`, card: KEY, options });
      for (const line of lines.filter((l) => l.startsWith('option '))) put(line.replace(/^option \S+ /, ''), 'export function render(stage) {}');
    },
    page: () => w.draft('<!doctype html><title>x</title><p>Drawn.</p>', 'page.html'),
    overdue: async () => overduePrototypes(await builtBoard(site), fs.readFileSync(data('events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), LATER).map((o) => o.request),
    state: async (id) => (await builtBoard(site)).owner.find((q) => q.id === id)?.state,
  };
  return w;
}

const GIVES = {
  'a question': { give: (w) => addQuestions(w.site, question('next')), says: 'Answered with 1 question', link: 'questions.html#next' },
  'a prototype': { give: async (w) => { await w.draw('menu', 'A:The menu'); await showPrototype(w.site, KEY, { topic: 'menu' }); }, says: 'Answered with the prototype "The menu"', link: 'prototype-menu.html' },
  'a page': { give: (w) => addVisual(w.site, KEY, { file: w.page(), title: 'How it folds' }), says: 'Answered with the page "How it folds"', link: 'visuals/A1/how-it-folds.html' },
  'a report': { give: (w) => postReport(w.site, KEY, 'The code settles it.'), says: 'Answered with a report', link: /^notes\.html\?run=.+&report=1$/ },
};
for (const kind of ['grill', 'prototype']) for (const [what, { give, says, link }] of Object.entries(GIVES)) {
  test(`${what} from a ${kind} agent ends the request it was sent for, names it and links it, and nothing is overdue`, async () => {
    const w = world('q0');
    const event = await w.tap(kind, 'q0');
    await w.launch(kind);
    assert.deepEqual(w.record().brief.requests, [{ event, question: 'q0' }], 'the run knows its request');
    assert.equal(await w.state('q0'), 'requested');
    await w.as(() => give(w));
    const { resolved, resolved_link: linked, resolved_by: by } = w.asked('q0');
    assert.equal(resolved, says);
    if (link instanceof RegExp) assert.match(linked, link); else assert.equal(linked, link);
    assert.equal(by.run.agent, 'main');
    await w.as(() => stopPlanner(w.site, KEY, {}));
    assert.deepEqual([await w.overdue(), await undrawnOn(w.site, KEY)], [[], null]);
    assert.equal(w.thread().some((l) => l.line === 'planner-unasked'), false);
    if (what !== 'a question') assert.equal(w.item().phase, 'discussing', 'the task goes back to its conversation');
  });
}

test("of two requests on a task, a run ends only its own", async () => {
  const w = world('q0', 'q1');
  await w.tap('prototype', 'q0');
  await w.launch('prototype');
  const later = await w.tap('prototype', 'q1');
  await w.as(() => GIVES['a prototype'].give(w));
  await w.as(() => stopPlanner(w.site, KEY, {}));
  assert.deepEqual([await w.state('q0'), await w.state('q1')], ['resolved', 'requested']);
  assert.equal((await undrawnOn(w.site, KEY)).id, 'q1');
  assert.deepEqual(w.item().briefs.map((b) => b.requests), [[{ event: later, question: 'q1' }]], 'the other still owes its brief');
});

test('a run of two requests ends the one its round names at once, and the other as it finishes', async () => {
  const w = world('q0', 'q1');
  await w.tap('prototype', 'q0');
  await w.tap('prototype', 'q1');
  await w.launch('prototype');
  await w.draw('two', 'A:This', 'B:That');
  await w.as(() => GIVES['a prototype'].give(w));
  assert.deepEqual([await w.state('q0'), await w.state('q1')], ['requested', 'requested'], 'which one it answers is not said');
  await w.as(() => addQuestions(w.site, question('r1', { url: 'prototype-two.html?q=r1', round_of: 'q1' })));
  assert.deepEqual([w.asked('q1').resolved, w.asked('q1').resolved_link, w.asked('q0').resolved], ['Answered with prototype round 1', 'questions.html#r1', undefined]);
  assert.deepEqual([w.asked('r1').round, w.asked('r1').round_of], [1, 'q1'], 'the question still shows its round');
  await w.as(() => stopPlanner(w.site, KEY, {}));
  assert.equal(w.asked('q0').resolved, 'Answered with the prototype "The menu" and prototype round 1');
});

test('a run with no request hands back and ends nothing', async () => {
  const w = world('q0');
  await w.launch('grill');
  assert.equal(w.record().brief.requests, undefined);
  await w.as(() => GIVES['a report'].give(w));
  assert.equal(w.asked('q0').resolved, undefined);
  await w.as(() => stopPlanner(w.site, KEY, {}));
  assert.equal(w.thread().some((l) => l.line === 'planner-unasked'), false);
});

test("a run that hands back nothing leaves its request open and tells the orchestrator, whose next brief takes it up", async () => {
  const w = world('q0');
  const event = await w.tap('prototype', 'q0');
  await w.launch('prototype');
  await closeGonePlanners(w.site, { alive: () => false, failure: () => null });
  await asActor(ORCHESTRATOR, () => addVisual(w.site, KEY, { file: w.page(), title: 'Mine' }));
  await w.as(() => stopPlanner(w.site, KEY, {}));
  assert.equal(await w.state('q0'), 'requested');
  assert.ok(w.thread().some((l) => l.line === 'planner-unasked'));
  assert.deepEqual(await w.overdue(), [event]);
  await w.launch('prototype');
  assert.deepEqual(w.record().brief.requests, [{ event, question: 'q0' }]);
});

test('a request the owner makes again while its agent runs waits for the next one', async () => {
  const w = world('q0');
  await w.tap('grill', 'q0');
  await w.launch('grill');
  await w.tap('grill', 'q0');
  await w.as(() => GIVES['a report'].give(w));
  assert.equal(await w.state('q0'), 'requested');
});

test("the orchestrator's own post ends no request, and its question resolve does", async () => {
  const w = world('q0');
  await w.tap('grill', 'q0');
  await asActor(ORCHESTRATOR, async () => {
    await addQuestions(w.site, question('own'));
    assert.equal(w.asked('q0').resolved, undefined);
    await resolveQuestion(w.site, 'q0', 'Answered in the thread.');
  });
  assert.equal(w.asked('q0').resolved, 'Answered in the thread.');
});

test('a brief written before requests were stored ends the questions its asks name', async () => {
  const w = world('q0');
  await w.tap('prototype', 'q0');
  await w.launch('prototype');
  const { requests, ...brief } = w.record().brief;
  fs.writeFileSync(path.join(w.site, 'data', 'agents', 'A1.json'), JSON.stringify({ ...w.record(), brief }));
  await w.as(() => GIVES['a prototype'].give(w));
  assert.equal(w.asked('q0').resolved, 'Answered with the prototype "The menu"');
});
