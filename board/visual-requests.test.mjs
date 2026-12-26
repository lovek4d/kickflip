// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The owner's Visual request waits on the orchestrator until something is shown; what was shown keeps who sent it and
// the requests it answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stampEnv } from './actor.mjs';
import { fileAsk } from './asks.mjs';
import { board, boardWith, home, lines, onHome, read, site, write } from './board-fixture.mjs';
import { moveCard } from './cards.mjs';
import { orchestratorWaits, threadOf } from './domain.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { startBeside } from './planner-runs.mjs';
import { stageImplement } from './questions.mjs';
import { builtBoard } from './snapshot.mjs';
import { stopAgent } from './stop.mjs';
import { askVisual } from './visual-answers.mjs';

const KEY = 'audit/A1';
const TS = '2026-12-25T10:00:00.000Z';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEklEQVR4nGP4z8AAR0DEwMAAAD/bB/kHm9vOAAAAAElFTkSuQmCC', 'base64');
const audit = (...p) => site('audit', ...p);
const a1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'A1');
const put = (fields) => { const file = read(audit('data', 'items.json')); write(audit('data', 'items.json'), { ...file, items: file.items.map((i) => (i.id === 'A1' ? { ...i, title: 'feat(board): one', ...fields } : i)) }); };
const thread = () => { const file = audit('data', 'threads', 'audit__A1.jsonl'); return fs.existsSync(file) ? lines(file) : []; };
const open = () => (a1().visual_requests ?? []).map((r) => r.id);
const waits = async (kind = 'visual') => orchestratorWaits(await builtBoard(audit())).filter((w) => w.key === KEY && w.kind === kind);
const draft = (name, words) => { const file = path.join(home, name); fs.writeFileSync(file, words); return file; };
const picture = () => draft('shot.png', PNG);
const page = (title) => draft('page.html', `<!doctype html><title>${title}</title>`);
const cli = async (...args) => { const r = await board(...args, '--site', 'audit'); assert.equal(r.code, 0, r.err); return r.out; };
const as = (role, agent, ...args) => boardWith([...args, '--site', 'audit'], stampEnv(role, { key: KEY, agent, label: 'Agent' }));
// A1 discussing, with the owner's Visual request e1 on it.
const asked = async (t, fields = { lane: 'todo', phase: 'discussing' }, ask = { text: 'Show the queue' }) => {
  onHome(t);
  put(fields);
  await askVisual(audit(), KEY, 'e1', ask);
};
const pageReader = async () => {
  await cli('item', 'brief', KEY, '--kind', 'reader', '--format', 'page', '--file', draft('brief.md', 'The queue as a flow.'));
  return (await startBeside(audit(), KEY, 'reader')).agent;
};

test('a Visual request waits on the orchestrator, whose Next names each way to show it, in every open lane', async (t) => {
  for (const fields of [{ lane: 'todo', phase: 'discussing' }, { lane: 'progress', phase: 'building' }, { lane: 'review', phase: 'draft' }]) {
    await asked(t, { ...fields, visual_requests: undefined });
    const [wait, ...more] = await waits();
    assert.deepEqual([more, wait.since], [[], a1().visual_requests[0].at], fields.lane);
    assert.match(wait.next, /"Show the queue"/);
    for (const way of [/--image/, /visual add/, /--kind reader --format page/, /prototype/]) assert.match(wait.next, way);
    assert.equal(a1().briefs, undefined, 'no brief is owed');
  }
});

test("a New task's Visual request, with its words and files, waits from its ask on", async (t) => {
  onHome(t);
  const files = [{ path: '/f.png', name: 'f.png' }];
  fs.appendFileSync(audit('data', 'events.jsonl'), JSON.stringify({ id: 'a1', ts: TS, kind: 'ask', data: { text: 'How does a land move?', request: 'visual', files } }) + '\n');
  await fileAsk(audit(), 'a1');
  const filed = read(audit('data', 'items.json')).items.find((i) => i.from_ask === 'a1');
  assert.deepEqual([filed.visual_requests, filed.briefs], [[{ id: 'a1', at: TS, text: 'How does a land move?', files }], undefined]);
});

test('words alone leave a request waiting; an image or a page of the orchestrator answers every open one, and keeps who sent it and which', async (t) => {
  const ways = {
    'an image in the thread': async () => { await cli('thread', KEY, '--text', 'Here.', '--image', picture()); return thread().at(-1); },
    'a page': async () => { await cli('visual', 'add', KEY, '--file', page('The queue'), '--title', 'The queue'); return thread().at(-1); },
    'an image in a reply': async () => {
      fs.appendFileSync(audit('data', 'events.jsonl'), JSON.stringify({ id: 'm1', ts: TS, kind: 'item-message', data: { key: KEY, text: 'And?' } }) + '\n');
      await cli('reply', 'm1', '--text', 'Here.', '--image', picture());
      return read(audit('data', 'replies', 'm1.md.files'))[0];
    },
  };
  for (const [way, show] of Object.entries(ways)) {
    await asked(t);
    await askVisual(audit(), KEY, 'e2', {});
    await cli('thread', KEY, '--text', 'It goes first in, first out.');
    assert.deepEqual([open(), (await waits()).length], [['e1', 'e2'], 1], way);
    const shown = await show();
    assert.deepEqual([shown.visual_requests, shown.actor.role], [['e1', 'e2'], 'orchestrator'], way);
    assert.deepEqual([a1().visual_requests, await waits()], [undefined, []], way);
  }
});

test('a picture nobody asked for keeps who sent it and no request, whichever agent shows it', async (t) => {
  onHome(t);
  await cli('thread', KEY, '--text', 'Here.', '--image', picture());
  await cli('visual', 'add', KEY, '--file', page('The queue'), '--title', 'The queue');
  for (const [role, agent] of [['builder', 'main'], ['planner', 'grill-1'], ['reading', 'reader-1']]) {
    const added = await as(role, agent, 'visual', 'add', KEY, '--file', page('Mine'), '--title', `From ${role}`);
    assert.equal(added.code, 0, added.err);
  }
  assert.deepEqual(thread().map((m) => [m.actor.role, m.visual_requests]), [['orchestrator', undefined], ['orchestrator', undefined], ['builder', undefined], ['planner', undefined], ['reading', undefined]]);
});

test('an agent adds a page only to the task it works on, and one beside a request leaves the request waiting', async (t) => {
  await asked(t);
  const elsewhere = await as('builder', 'main', 'visual', 'add', 'audit/A2', '--file', page('Mine'), '--title', 'Mine');
  assert.equal(elsewhere.code, 1);
  assert.match(elsewhere.err, /visual add takes the task you work on, audit\/A1, not audit\/A2/);
  assert.equal((await as('builder', 'main', 'visual', 'add', KEY, '--file', page('Mine'), '--title', 'Mine')).code, 0);
  assert.deepEqual([open(), thread().at(-1).visual_requests], [['e1'], undefined]);
});

test("a reader briefed to draw a page takes the request, with the owner's words, and its page answers it", async (t) => {
  await asked(t, { lane: 'progress', phase: 'building' });
  const agent = await pageReader();
  const record = read(audit('data', 'agents', `A1@${agent}.json`));
  assert.deepEqual([record.model, record.brief.brief.report, record.brief.ask], ['sonnet', 'page', { text: 'Show the queue' }]);
  assert.deepEqual([open(), await waits()], [['e1'], []], 'it waits on nobody while the reader draws');
  const marks = () => thread().map((l) => l.command).filter(Boolean);
  assert.deepEqual(marks(), [], "the owner's message marks where the reader's run began");
  await askVisual(audit(), KEY, 'e2', { text: 'And the lander' });
  assert.equal((await waits()).length, 1, 'one asked since waits');
  const added = await as('reading', agent, 'visual', 'add', KEY, '--file', page('The queue'), '--title', 'The queue');
  assert.equal(added.code, 0, added.err);
  assert.deepEqual([thread().at(-1).visual_requests, thread().at(-1).actor.run.agent, open()], [['e1'], agent, ['e2']]);
  await cli('builder', 'done', KEY, '--agent', agent);
  assert.match((await waits('run'))[0].next, /^Look at the page the Claude Sonnet reader placed in the thread/);
});

test("a page reader's model is the brief's when it says one, and a markdown reader takes no request", async (t) => {
  await asked(t);
  await cli('item', 'brief', KEY, '--kind', 'reader', '--file', draft('brief.md', 'Read it.'));
  assert.equal((await waits()).length, 1);
  await cli('item', 'brief', KEY, '--kind', 'reader', '--format', 'page', '--model', 'opus', '--file', draft('brief.md', 'Draw it.'));
  assert.deepEqual(a1().briefs.map((b) => [b.brief.model, b.brief.report]), [[undefined, undefined], ['opus', 'page']]);
  assert.equal((await waits()).length, 0);
});

test('a page reader that ends or is stopped with no page leaves the request waiting on the orchestrator again, and no brief owed', async (t) => {
  await asked(t, { lane: 'progress', phase: 'building' });
  const ended = await pageReader();
  await cli('builder', 'done', KEY, '--agent', ended);
  assert.equal((await waits()).length, 1);
  assert.match((await waits('run'))[0].next, /ended without its report: read its log/);
  const stopped = await pageReader();
  assert.equal((await waits()).length, 0);
  await stopAgent(audit(), KEY, { agent: stopped });
  assert.deepEqual([(await waits()).length, open(), a1().briefs], [1, ['e1'], undefined]);
});

test("a request about how the product should look is a prototype's: its brief takes the request over", async (t) => {
  await asked(t);
  await cli('item', 'brief', KEY, '--kind', 'prototype', '--file', draft('brief.md', 'One design.'));
  assert.deepEqual([a1().visual_requests, a1().briefs.map((b) => [b.kind, b.asks])], [undefined, [['prototype', [{ text: 'Show the queue' }]]]]);
  assert.deepEqual(thread().map((l) => l.command).filter(Boolean), [], "the owner's message marks where its run began");
});

test("a staged task asked for a visual is back in its conversation; the owner's Start keeps an open request and Done ends it", async (t) => {
  await asked(t, { lane: 'todo', phase: 'staging', staged_at: TS });
  assert.deepEqual([a1().phase, a1().staged_at], ['backlog', undefined]);
  await stageImplement(audit(), KEY, {}, 'tap');
  assert.deepEqual([a1().phase, open()], ['staging', ['e1']]);
  await moveCard(audit(), KEY, 'done', 'the owner closed it', 'closed');
  assert.deepEqual([a1().lane, open()], ['done', []]);
});

test("a thread with a visual agent's run, page and unplaced line from before draws them", () => {
  const started = '2026-12-01T10:00:00.000Z';
  const page = { ts: '2026-12-01T10:05:00.000Z', who: 'claude', kind: 'visual', text: 'The queue', link: 'visuals/A1/the-queue.html' };
  const unplaced = { ts: '2026-12-01T11:00:00.000Z', who: 'claude', kind: 'hub', line: 'visual-unplaced', text: 'Its visual agent ended without placing its page, so it waits on the orchestrator' };
  const drawn = threadOf(KEY, { lines: [page, unplaced], agents: { 'visual-1': { kind: 'visual', model: 'sonnet', started, done: '2026-12-01T10:06:00.000Z' } } });
  assert.deepEqual(drawn.filter((m) => m.link || m.line).map((m) => m.link ?? m.line), [page.link, 'visual-unplaced']);
  assert.ok(drawn.some((m) => /Sonnet visual/.test(m.text)), 'its run is still called visual');
});

const list = MIGRATIONS.filter((m) => m.id === 'visual-requests');
test("a visual brief owed, written or queued becomes the owner's request, a Done task's goes, and other briefs stay", async (t) => {
  onHome(t);
  const events = [
    { id: 'v0', ts: TS, kind: 'visual-request', data: { key: 'audit/OWED' } },
    { id: 'v1', ts: TS, kind: 'visual-request', data: { key: 'audit/OWED', text: 'Show it' } },
    { id: 'n1', ts: TS, kind: 'ask', data: { text: 'Draw a land', request: 'visual' } },
  ];
  fs.writeFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
  const written = { heading: 'Brief for visual round 1', text: 'The queue as a flow.', at: TS };
  const visual = { kind: 'visual', at: TS };
  const grill = { kind: 'grill', at: TS };
  const own = `brief-${Date.parse(TS)}`;
  const item = (id, fields) => ({ id, title: id, lane: 'todo', phase: 'discussing', ...fields });
  write(audit('data', 'items.json'), { items: [
    item('OWED', { briefs: [grill, { ...visual, tap: true, ask: { text: 'Show it' } }] }),
    item('NEW', { from_ask: 'n1', briefs: [{ ...visual, tap: true, ask: { text: 'Draw a land', files: [{ path: '/f.png' }] } }] }),
    item('WRITTEN', { briefs: [{ ...visual, brief: written }] }),
    item('QUEUED', {}),
    item('DONE', { lane: 'done', phase: 'closed', briefs: [visual] }),
  ] });
  write(audit('data', 'queued-planners.json'), { 'audit/QUEUED#visual': { kind: 'visual', kept: { ...visual, brief: written } }, 'audit/OWED#grill': { kind: 'grill' } });
  const said = [];
  const run = () => runMigrations('board', { site: audit(), list, log: (l) => said.push(l) });
  assert.deepEqual(await run(), ['visual-requests']);
  const now = Object.fromEntries(read(audit('data', 'items.json')).items.map((i) => [i.id, [i.briefs, i.visual_requests]]));
  assert.deepEqual(now, {
    OWED: [[grill], [{ id: 'v1', at: TS, text: 'Show it' }]],
    NEW: [undefined, [{ id: 'n1', at: TS, text: 'Draw a land', files: [{ path: '/f.png' }] }]],
    WRITTEN: [undefined, [{ id: own, at: TS, text: 'The queue as a flow.' }]],
    QUEUED: [undefined, [{ id: own, at: TS, text: 'The queue as a flow.' }]],
    DONE: [undefined, undefined],
  });
  assert.deepEqual(read(audit('data', 'queued-planners.json')), { 'audit/OWED#grill': { kind: 'grill' } });
  assert.equal(said.length, 2);
  assert.deepEqual(await run(), []);
  assert.deepEqual(await list[0].run({ site: audit() }), [], 'and again it finds nothing');
});
