// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// A grill, prototype or reader on a task past Todo runs beside its build on its own record: the task keeps its lane and
// phase, and nothing that reads the build (its close, land, rebase, stop, block or hand-back) takes the planner for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import { closeBuilders, finish, helperName, resume, takeHoldStopped } from './runs.mjs';
import { closeGonePlanners, startBeside, stopPlanner } from './planner-runs.mjs';
import { buildBoard, owesNext, rebasesDue, tapPlan } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { beside } from './agent-kinds.mjs';
import { landRests, waitsToLand } from './land-records.mjs';
import { plannerBrief } from './agent-briefs.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const KINDS = ['grill', 'prototype', 'reader'];
const at = (m) => `2026-12-19T10:${String(m).padStart(2, '0')}:00.000Z`;
const build = { label: 'Builder', kind: 'claude', model: 'opus', started: at(1) };
const planner = (kind, more = {}) => ({ label: 'Builder', kind, model: 'opus', started: at(5), beside: true, ...more });

// A board of one task, its records and its files, in a temporary folder.
function world(item, records = {}) {
  const site = tempDir('beside-');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(data, name), JSON.stringify(value));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'notes.md'), '# Task\n');
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  write('items.json', { items: [{ id: 'A1', title: 'feat: one', size: 'small', plan: 'notes.md', ...item }] });
  write('owner.json', { topics: [], items: [] });
  for (const [name, record] of Object.entries(records)) write(`agents/${name}.json`, record);
  const read = (name) => JSON.parse(fs.readFileSync(path.join(data, name), 'utf8'));
  const file = path.join(site, 'draft.md');
  return { site, data, read, item: () => read('items.json').items[0], record: (name) => read(`agents/${name}.json`),
    records: () => fs.readdirSync(path.join(data, 'agents')).sort(),
    brief: (kind) => { fs.writeFileSync(file, `Cover the ${kind}.`); return store.writeBrief(site, 't/A1', { kind, file }); } };
}

test('each planner requested and briefed past Todo starts on its own record, and the build, the lane and the phase stay', async () => {
  for (const kind of KINDS) for (const [lane, phase] of [['progress', undefined], ['review', 'draft']]) {
    const why = `${kind} in ${lane}`;
    const w = world({ lane, phase, ...(lane === 'review' ? { next: 'Look at it' } : {}) }, { A1: build });
    await store.planAgain(w.site, 't/A1', kind, { text: 'Look at the races' });
    assert.deepEqual([w.item().lane, w.item().phase, w.item().briefs.map((b) => [b.kind, b.tap])], [lane, phase, [[kind, true]]], why);
    await w.brief(kind);
    assert.deepEqual([w.item().lane, w.item().phase], [lane, phase], why);
    const started = await startBeside(w.site, 't/A1', kind);
    assert.match(started.agent, new RegExp(`^${kind}-\\d+$`), why);
    if (kind === 'prototype') assert.deepEqual(started.asks, [{ text: 'Look at the races' }]);
    else assert.equal(started.text, 'Look at the races');
    const record = w.record(`A1@${started.agent}`);
    assert.deepEqual([record.kind, record.beside, record.dispatched, record.brief.brief.text], [kind, true, 'hub', `Cover the ${kind}.`], why);
    // Its own builder start takes the record up and leaves it beside the build.
    await store.startBuilder(w.site, 't/A1', { kind, agent: started.agent });
    assert.equal(w.record(`A1@${started.agent}`).beside, true, why);
    assert.deepEqual(w.record('A1'), build, `${why}: the build's record is untouched`);
    assert.deepEqual([w.item().lane, w.item().phase, w.item().briefs], [lane, phase, undefined], why);
    await w.brief(kind);
    assert.equal(await startBeside(w.site, 't/A1', kind), null, `${why}: one of a kind at a time`);
  }
});

test('a brief on a Done task is refused, and an owner request there says it is Done and records nothing', async () => {
  const w = world({ lane: 'done', phase: 'closed' });
  await store.planAgain(w.site, 't/A1', 'grill', {});
  assert.equal(w.item().briefs, undefined);
  for (const kind of KINDS) await assert.rejects(w.brief(kind), /is done; there is nothing to brief/);
  const card = { ref: '#7', lane: 'done', kind: 'work' };
  for (const kind of ['grill-more', 'prototype-request', 'visual-request']) {
    assert.deepEqual(tapPlan(card, kind, { key: 't/A1', text: 'why?' }), { refuse: { status: 409, words: '#7 is Done, so nothing can run on it. Reopen it to ask for one; nothing changed.' } }, kind);
    assert.equal(tapPlan({ ...card, lane: 'progress' }, kind, { key: 't/A1' })[0].do, 'event', kind);
  }
});

test('a written planner brief is due past Todo beside a build, one of its kind at a time, and in Todo once no other work runs, which only a reader outside Reading is beside', () => {
  const brief = (kind) => ({ kind, at: at(1), brief: { heading: 'h', text: 't', at: at(2) } });
  const card = (key, lane, kind, agents) => ({ key, lane, kind: 'work', agents: agents.map((a) => ({ started: at(1), done: null, ...a })), briefs: [brief(kind)] });
  const items = KINDS.flatMap((kind) => [
    card(`w/${kind}-progress`, 'progress', kind, [{ kind: 'claude' }]), card(`w/${kind}-review`, 'review', kind, []),
    card(`w/${kind}-same`, 'progress', kind, [{ kind: 'claude' }, { kind, beside: true }]), card(`w/${kind}-done`, 'done', kind, []),
    card(`w/${kind}-todo`, 'todo', kind, []), card(`w/${kind}-todo-busy`, 'todo', kind, [{ kind: 'grill' }]),
  ]);
  assert.deepEqual(briefsDue(items).map((d) => d.key), KINDS.flatMap((kind) => [`w/${kind}-progress`, `w/${kind}-review`, `w/${kind}-todo`, ...(kind === 'reader' ? ['w/reader-todo-busy'] : [])]));
});

const built = (item, agents) => buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, now: Date.parse(at(30)),
  files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress', ...item }] } }] }).items[0];

test("the card's builder line stays the build's, and with no build it reads the planner's word", () => {
  const both = built({}, { main: build, 'grill-1': planner('grill') });
  assert.deepEqual([both.lane, both.builder.planner, both.builder.kind], ['progress', false, 'claude']);
  const alone = built({ next: 'Look at it' }, { main: { ...build, done: at(4) }, 'grill-1': planner('grill') });
  assert.deepEqual([alone.lane, alone.builder, alone.planning, alone.beside], ['progress', null, null, [{ since: at(5), words: 'grilling…' }]]);
});

test('an open planner beside the build is no builder: a card left with it alone still owes a Next, and a rebase or a left land goes on', () => {
  const item = { lane: 'progress' };
  assert.equal(owesNext(item, [{ ...build, done: at(4) }, planner('grill')]), true);
  assert.equal(owesNext(item, [build, planner('grill')]), false);
  const verified = { ...build, done: at(4), verified: { at: at(3) } };
  assert.equal(waitsToLand(item, [verified, planner('reader')]), true);
  assert.equal(landRests({ ...item, land: { state: 'verified', since: at(4) } }, [verified, planner('reader')]), true);
  const pr = { state: 'OPEN', mergeable: 'CONFLICTING', repo: 'o/r', headRefOid: 'abc', headRefName: 'b', number: 3 };
  const card = { key: 'w/A1', kind: 'work', lane: 'review', repo: 'o/r', prs: [pr], agents: [planner('grill')] };
  assert.equal(rebasesDue([card], {}, () => 'main').length, 1);
  assert.equal(rebasesDue([{ ...card, agents: [build] }], {}, () => 'main').length, 0);
});

test("a planner's done beside a finished build needs no Next, asks for no phase, and writes no fault line", async () => {
  const w = world({ lane: 'progress' }, { A1: { ...build, done: at(4) }, 'A1@grill-1': planner('grill') });
  await finish(w.site, 't/A1', { agent: 'grill-1' });
  assert.ok(w.record('A1@grill-1').done);
  const back = world({ lane: 'todo', phase: 'discussing' }, { 'A1@grill-1': planner('grill') });
  assert.deepEqual((await stopPlanner(back.site, 't/A1', { agent: 'grill-1' })).lines, []);
});

test('a hand-back leaves the planner running, and the verification after it is not held by it', async () => {
  const w = world({ lane: 'progress' }, { A1: build, 'A1@grill-1': planner('grill') });
  await closeBuilders(w.data, 'A1', false, { handedBack: at(9) });
  assert.deepEqual([w.record('A1').handed_back, w.record('A1@grill-1').done, w.record('A1@grill-1').handed_back], [at(9), undefined, undefined]);
  assert.match((await store.verifiedFinish(w.site, 't/A1')).held, /worktree is gone/);
  await closeBuilders(w.data, 'A1', true);
  assert.ok(w.record('A1@grill-1').done, 'the finished task closes it');
});

test("a Block pauses the planner beside the build, for the board to resume, and the Unblock's restart takes none of it", async () => {
  const brief = { kind: 'grill', at: at(1), brief: { heading: 'Brief for grill round 1', text: 'Cover it.', at: at(2) } };
  const w = world({ lane: 'progress', next: 'x' }, { A1: { ...build, done: at(4) }, 'A1@grill-1': planner('grill', { brief }) });
  await closeBuilders(w.data, 'A1', false, { held: true });
  const { done, pause } = w.record('A1@grill-1');
  assert.deepEqual(pause, { cause: 'held', at: done, paused: done });
  assert.deepEqual(await resume(w.site, 't/A1', { log: () => {} }), { held: false });
  assert.deepEqual([w.item().briefs, w.record('A1@grill-1').pause], [undefined, pause]);
  assert.equal(await takeHoldStopped(w.site, 't/A1'), null);
});

test('a planner beside the build whose process is gone closes under its own name', async () => {
  const w = world({ lane: 'progress' }, { A1: build, 'A1@grill-1': planner('grill', { session: { id: 's', pid: 4242, log: 'x.log', at: at(5) } }) });
  assert.deepEqual(await closeGonePlanners(w.site, { alive: () => false, failure: () => null }), [{ key: 't/A1', kind: 'grill', failed: null }]);
  assert.ok(w.record('A1@grill-1').done);
  assert.deepEqual(w.record('A1'), build);
});

test('beside reads the stored mark or the kind, and no helper takes a planner run its name', () => {
  assert.deepEqual([beside({ kind: 'grill' }), beside({ kind: 'grill', beside: true }), beside({ kind: 'visual' }), beside({ kind: 'claude' })], [false, true, true, false]);
  for (const kind of [...KINDS, 'reader']) assert.throws(() => helperName(`${kind}-1`), /--name takes/);
  assert.equal(helperName('docs-pass'), 'docs-pass');
});

test("a planner's brief beside a build names its record in every command, moves no phase and passes what changes the build to the orchestrator", () => {
  const card = { route: 'shop', tools: false, key: 'w/A1', ref: '#1', title: 'Go', notes: '/n.md', thread: '/t.jsonl', repo: '/r', base: 'main', text: '', brief: { heading: 'h', text: 'Cover it.' } };
  for (const kind of ['grill', 'prototype']) {
    const write = (agent) => plannerBrief({ ...card, kind, agent });
    const own = write(`${kind}-1`);
    for (const command of [`builder start w/A1 --kind ${kind} --agent ${kind}-1`, `builder done w/A1 --agent ${kind}-1`, `builder progress w/A1 --agent ${kind}-1`]) assert.ok(own.includes(command), `${kind}: ${command}`);
    assert.match(own, /The task is past Todo[^\n]*keeps its lane and phase[^\n]*orchestrator[^\n]*builder/);
    assert.doesNotMatch(own, /--phase prototyping|returns the task to discussing|back to discussing|moves the task to prototyping/, kind);
    const main = write('main');
    assert.ok(!main.includes('--agent') && !main.includes('past Todo'), `${kind} in Todo`);
  }
});
