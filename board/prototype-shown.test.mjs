// docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md
// A prototype with one option is shown: a thread line links it, the notes name it as the design, it asks nothing and
// never holds the task from going ready. Several options keep their question, pick and rounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard } from './domain.mjs';
import { plannerBrief, readerBrief } from './agent-briefs.mjs';
import { undrawnOn } from './questions.mjs';
import { showPrototype } from './prototypes.mjs';
import { stampEnv } from './actor.mjs';
import { home, at, site, write, read, lines, board, boardWith, wave, question, optionPath, recordPrototype, itemOf } from './board-fixture.mjs';

const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? lines(site('orch', 'data', 'threads', 'w__A1.jsonl')) : []);
const shownLines = () => thread().filter((l) => l.kind === 'prototype');
const notes = () => fs.readFileSync(path.join(at('waves', 'w'), itemOf().plan), 'utf8');
const prototyping = () => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing' }, wave().items[1]] });
async function recordFor(topic, options = ['A:The menu'], card = 'w/A1') {
  const r = await board('prototype', 'add', topic, '--site', 'orch', '--title', `Menu ${topic}`, '--card', card, ...options.flatMap((o) => ['--option', o]));
  assert.equal(r.code, 0, r.err);
  for (const o of options) write(optionPath(topic, o[0]), 'export function render(stage) {}');
}
const show = (...args) => board('prototype', 'show', 'w/A1', '--site', 'orch', ...args);
const built = () => buildBoard({
  now: Date.now(), threads: { 'w/A1': thread() }, working: {}, prs: {}, owner: read(site('orch', 'data', 'owner.json')), events: [],
  files: [{ slug: 'w', agents: {}, itemFile: read(at('waves', 'w', 'wave.json')) }],
}).items.find((i) => i.key === 'w/A1');

test('prototype show links a one-option prototype in the thread and names its file in the notes as the design', async () => {
  prototyping();
  await recordFor('menu');
  const r = await show('--topic', 'menu');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /prototype-menu\.html/);
  const [line] = shownLines();
  assert.deepEqual([line.who, line.text, line.link, line.topic], ['claude', 'Menu menu', 'prototype-menu.html', 'menu']);
  assert.match(notes(), new RegExp(`## Shown prototype \\(.+\\)\\nClaude showed prototype menu, "Menu menu": ${optionPath('menu', 'A').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. It is the design the build follows\\.`));
  // A shown one asks nothing, so it never holds the task from going ready.
  assert.equal(await undrawnOn(site('orch'), 'w/A1'), null);
  assert.equal(built().undrawn, false);
});

test('prototype show refuses several options, an option with no file, another task\'s prototype and an unrecorded topic', async () => {
  prototyping();
  await recordFor('two', ['A:One', 'B:Two']);
  assert.match((await show('--topic', 'two')).err, /prototype two has 2 options; several options go to the owner as a question to pick from/);
  await recordFor('bare');
  fs.rmSync(optionPath('bare', 'A'));
  assert.match((await show('--topic', 'bare')).err, /option A has no file yet; write .*bare\/A\.js/);
  await recordFor('other', ['A:One'], 'w/ENG-1');
  assert.match((await show('--topic', 'other')).err, /prototype other is recorded for w\/ENG-1, not w\/A1/);
  assert.match((await show('--topic', 'nowhere')).err, /no prototype "nowhere" is recorded/);
  assert.deepEqual(shownLines(), []);
});

test('the render check runs on the option before it is shown, and its refusal shows nothing', async () => {
  prototyping();
  await recordFor('menu');
  const checked = [];
  process.env.HOME = home;
  await assert.rejects(showPrototype(site('orch'), 'w/A1', { topic: 'menu' }, async (_, topic) => { checked.push(topic); throw new Error('option A throws'); }), /option A throws/);
  assert.deepEqual([checked, shownLines()], [['menu'], []]);
});

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
test('a second version adds its own line and names the page it replaces, and the first line is left as it was', async () => {
  prototyping();
  await recordFor('menu');
  await recordFor('menu-2');
  assert.equal((await show('--topic', 'menu')).code, 0);
  const first = shownLines()[0];
  for (const page of ['prototype-nowhere.html', 'prototype-menu-2.html']) {
    assert.match((await show('--topic', 'menu-2', '--replaces', page)).err, new RegExp(`--replaces names ${page}, which is no other prototype on w/A1; its other prototypes: prototype-menu\\.html`));
  }
  const again = await show('--topic', 'menu-2', '--replaces', 'prototype-menu.html');
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(shownLines(), [first, { ...shownLines()[1], text: 'Menu menu-2', link: 'prototype-menu-2.html', topic: 'menu-2', replaces: 'prototype-menu.html' }]);
  assert.match(notes(), /Claude showed prototype menu-2, "Menu menu-2": .*menu-2\/A\.js\. It is the design the build follows, in place of prototype menu\./);
  // The viewer's list holds both, oldest first, and the task's own page gains nothing for them.
  const card = built();
  assert.deepEqual(card.prototypes.pages.map((r) => [r.url, r.shown, r.title, r.replaces]), [['prototype-menu.html', true, 'Menu menu', undefined], ['prototype-menu-2.html', true, 'Menu menu-2', 'prototype-menu.html']]);
  assert.equal(card.prototypes.open, false);
  assert.equal(card.action?.kind === 'pick', false);
});

test('two prototypes shown in one run with no flag stay two, neither a version of the other', async () => {
  prototyping();
  await recordFor('menu');
  await recordFor('cart');
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'prototype')).code, 0);
  const planner = stampEnv('planner', { key: 'w/A1', agent: 'main', label: 'Prototype planner' });
  for (const topic of ['menu', 'cart']) assert.equal((await boardWith(['prototype', 'show', 'w/A1', '--site', 'orch', '--topic', topic], planner)).code, 0);
  assert.deepEqual(shownLines().map((l) => [l.link, l.replaces]), [['prototype-menu.html', undefined], ['prototype-cart.html', undefined]]);
});

test('a version may replace a prototype only ever put in a question, named by the page its question links', async () => {
  prototyping();
  await recordFor('two', ['A:One', 'B:Two']);
  await recordFor('menu');
  const r = await show('--topic', 'menu', '--replaces', 'prototype-two.html?q=q1');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual(shownLines().map((l) => l.replaces), ['prototype-two.html']);
  assert.match(notes(), /in place of prototype two\./);
});

test("a prototype planner that showed one, with no question open, leaves the task discussing with no fault line", async () => {
  prototyping();
  await recordFor('menu');
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'prototype')).code, 0);
  const planner = stampEnv('planner', { key: 'w/A1', agent: 'main', label: 'Prototype planner' });
  assert.equal((await boardWith(['prototype', 'show', 'w/A1', '--site', 'orch', '--topic', 'menu'], planner)).code, 0);
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch');
  assert.equal(done.code, 0, done.err);
  assert.deepEqual([itemOf().phase, thread().some((l) => l.line === 'planner-unasked')], ['discussing', false]);
  // One shown before the planner started is not its own: that planner ends with the fault, as it did.
  prototyping();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'prototype')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch')).code, 0);
  assert.deepEqual([itemOf().phase, thread().some((l) => l.line === 'planner-unasked')], ['discussing', true]);
});

test('an ordinary question may link a shown page without ?q=, and it is no round and no pick', async () => {
  prototyping();
  await recordFor('menu');
  const add = (q) => { write(path.join(home, 'q.json'), q); return board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.match((await add(question('q1', { url: 'prototype-menu.html' }))).err, /question q1.url must be prototype-menu.html\?q=q1 so the pill can pick/);
  assert.equal((await show('--topic', 'menu')).code, 0);
  const asked = await add(question('q1', { url: 'prototype-menu.html', context: 'About the prototype.' }));
  assert.deepEqual([asked.code, asked.err], [0, '']);
  const card = built();
  assert.deepEqual(card.prototypes.pages.map((r) => r.url), ['prototype-menu.html']);
  assert.equal(card.action?.kind, 'questions');
  // A question with no url is pointed at the shown page.
  assert.match((await add(question('q2'))).err, /set url to prototype-menu\.html so the sheet links it/);
});

test('several options ask: a question on ?q= is a round, and an open one is the owner\'s to answer', async () => {
  await recordPrototype();
  write(path.join(home, 'q.json'), question('q1', { url: 'prototype-site.html?q=q1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  const card = built();
  assert.deepEqual(card.prototypes.pages.map((r) => [r.n, r.q, r.url]), [[1, 'q1', 'prototype-site.html?q=q1']]);
  assert.equal(card.action?.kind, 'pick');
});

// docs/adr/2026-12-30-2350-a-prototype-is-one-design-unless-the-owner-asks-for-several.md
test("the planner draws one design and shows it, several only where the orchestrator's brief asks; a visual draws no product screens", () => {
  const card = { route: 'orch', tools: false, key: 'w/A1', ref: '#1', title: 'feat: one', notes: 'n.md', repo: '/r', base: 'main', text: '', thread: '', brief: { heading: 'Brief for prototype round 1', text: 'Draw the menu.' } };
  const prototype = plannerBrief({ ...card, kind: 'prototype' });
  assert.match(prototype, /prototype show w\/A1 --topic <topic>/);
  // In the words a sub-agent is briefed with too.
  assert.match(prototype, /Each prototype, whoever draws it, is one design/);
  assert.match(prototype, /several options only where the orchestrator's brief asks for them, whatever the prototype skill says/);
  assert.match(prototype, /the whole design with only the open part differing/);
  assert.match(prototype, /Draw your pick of a choice left open, and name it in what you hand back/);
  assert.doesNotMatch(prototype, /real choice|by default|brief or the code/);
  // docs/adr/2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md
  assert.match(prototype, /The question names the choice, such as "Where should the Scripts button sit\?", with no "lean", and never asks which should be built/);
  assert.match(prototype, /pick one, mix parts of several or only write a note; each option's detail says what its page showed/);
  assert.doesNotMatch(prototype, /\btakes? [A-Z]\b|\b(a|one|each|the|several) takes?\b/);
  const visual = readerBrief({ ...card, agent: 'reader-1', worktree: null, brief: { ...card.brief, report: 'page' } });
  assert.doesNotMatch(visual, /screens of a design/);
  assert.match(visual, /never how the product should look: that is a prototype's/);
});
