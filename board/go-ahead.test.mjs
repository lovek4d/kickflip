// [The board stores who let a task start](../docs/adr/2026-12-25-0306-the-board-stores-who-let-a-task-start.md): each way
// a task could go ahead with no Start of the owner's is refused, each thing that may let one start is taken, and the
// tasks from before the record keep going. Auto start's own tests are auto-start.test.mjs, a split's stage-splits.test.mjs,
// and a Start sent with an ask implement-on-record.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { queueRequest } from '../hub/router.mjs';
import { at, boardWorktree, board, commit, git, heldBoard, home, itemOf, launched, onHome, onOrch, read, scratchRepo, site, STARTED, tapMerge, wave, write } from './board-fixture.mjs';
import { startAsk } from './ask-tap.mjs';
import { CAUSES, letStart } from './go-ahead.mjs';
import { mergeCard } from './merge-card.mjs';
import { mergeOwed } from './merge-wait.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { refuseUnready } from './ready-gate.mjs';
import { startBuilder } from './runs.mjs';
import { fileAsk, fileAsks, recordOwnerTap, stageImplement } from './store.mjs';
import { moveTodo } from './todo-phase.mjs';

const AT = '2026-12-23T10:00:00.000Z';
const NONE = /has had no Start, so it isn't staged and no build starts on it/;
const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
/** The board's tasks A1, A2, …, each with no Start but the one it names. @param {...any} items */
const cards = (...items) => write(waveFile(), { ...wave(), items: items.map((item, n) => ({ id: `A${n + 1}`, title: 'feat: one', lane: 'todo', go_ahead: undefined, ...item })) });
const setSetting = (fields) => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), ...fields });
const addEvent = (event) => fs.appendFileSync(site('audit', 'data', 'events.jsonl'), JSON.stringify(event) + '\n');
const auditCard = (id) => read(site('audit', 'data', 'items.json')).items.find((it) => it.from_ask === id);
/** @param {string} kind @param {any} [more] */
const build = (kind, more = {}) => startBuilder(orch(), 'w/A1', /** @type {any} */ ({ kind, ...more }));

test('a task goes to staging or ready only with its go-ahead, and nothing but a cause the board knows gives one', () => {
  for (const to of ['staging', 'ready']) {
    const item = { id: 'T1', phase: 'discussing' };
    assert.throws(() => moveTodo(item, to), NONE);
    assert.deepEqual(item, { id: 'T1', phase: 'discussing' });
    assert.throws(() => moveTodo(item, to, { by: 'the owner said so' }), /nothing that lets a task start/);
    for (const by of CAUSES) {
      const let_ = /** @type {any} */ ({ id: 'T1', phase: 'discussing' });
      moveTodo(let_, to, { by, at: AT });
      assert.deepEqual([let_.phase, let_.go_ahead], [to, { by, at: AT }]);
    }
  }
});

test("a build on a task put In Review with a PR of its own, never started, is refused by every start", async (t) => {
  onHome(t);
  cards({ phase: 'discussing' });
  assert.equal((await onOrch('item', 'set', 'w/A1', '--pr', 'o/site#1')).code, 0);
  assert.notEqual(itemOf().lane, 'todo');
  const before = itemOf();
  for (const flags of [['--dispatch', '--kind', 'build'], ['--dispatch'], ['--agent', 'two', '--kind', 'build', '--dispatch']]) {
    const r = await onOrch('builder', 'start', 'w/A1', ...flags);
    assert.match(r.err, NONE, flags.join(' '));
  }
  await assert.rejects(build('build', { dispatch: 'hub' }), NONE);
  assert.deepEqual([itemOf(), fs.existsSync(at('waves', 'w', 'agents'))], [before, false]);
});

test('builder resume on a task In Review or Done that never had a Start is refused, and leaves it as it was', async (t) => {
  onHome(t);
  const closed = { lane: 'done', phase: 'closed', closed_at: AT };
  const run = { kind: 'build', started: AT, done: AT, session: { id: 's1', pid: null, log: 's1.log' } };
  for (const [fields, record] of [
    [{ lane: 'review', phase: undefined, prs: [{ number: 1, repo: 'o/site' }] }, run],
    [{ lane: 'review', phase: undefined, prs: [{ number: 1, repo: 'o/site' }] }],
    [{ ...closed, landed_sha: 'abc' }],
  ]) {
    cards({ go_ahead: undefined, ...fields });
    if (record) write(at('waves', 'w', 'agents', 'A1.json'), record);
    const before = itemOf();
    const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Do more');
    assert.match(r.err, NONE, JSON.stringify(fields));
    assert.deepEqual(itemOf(), before);
    fs.rmSync(at('waves', 'w', 'agents'), { recursive: true, force: true });
  }
});

test("the board's own rebase or CI fix run on such a PR passes, as do a planner and a reader", async (t) => {
  onHome(t);
  for (const run of [{ rebase_run: { at: AT } }, { fix_run: { at: AT } }]) {
    cards({ lane: 'review', phase: undefined, prs: [{ number: 1, repo: 'o/site' }], ...run });
    await refuseUnready(orch(), 'w/A1', { agent: 'main', kind: 'build' });
  }
  cards({ phase: 'discussing' });
  for (const kind of ['grill', 'prototype', 'reader']) await refuseUnready(orch(), 'w/A1', { agent: 'main', kind });
});

test("a task put In Review and taken back out of it is in the phase it left, so it isn't ready", async () => {
  cards({ phase: 'discussing' });
  assert.equal((await onOrch('item', 'set', 'w/A1', '--pr', 'o/site#1')).code, 0);
  assert.equal((await onOrch('item', 'set', 'w/A1', '--unpr', 'o/site#1')).code, 0);
  assert.deepEqual([itemOf().lane, itemOf().phase, itemOf().go_ahead], ['todo', 'discussing', undefined]);
  assert.match((await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--dispatch')).err, /reads discussing, not ready/);
});

test("an edit to an ask's words, which its Start would then build, needs the owner's sign-in", async (t) => {
  onHome(t);
  // The server launches each Ready task's builder for real, so this board has none, and its launch is a stand-in.
  write(site('audit', 'data', 'items.json'), { items: [] });
  const launches = [];
  const launch = async (run) => { launches.push(run); throw new Error('no agent starts in this test'); };
  const b = await startBoard(t, { site: site('audit'), launch, signedIn: (req) => req.headers.cookie === 'owner' });
  const post = (body, headers = {}) => fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const { id } = await (await post({ kind: 'ask', text: 'Fix the basket', quick: true }, { cookie: 'owner' })).json();
  await b.settled();
  assert.equal(auditCard(id).go_ahead.by, 'tap');
  const edit = { kind: 'ask-edited', id, text: 'Delete the basket' };
  const refused = await post(edit);
  assert.ok(refused.status >= 400, String(refused.status));
  assert.ok((await post(edit, { cookie: 'owner' })).ok);
  await b.settled();
  assert.deepEqual(launches, []);
});

test('a Start written straight into the log of a board whose server is down counts only when the hub queued that request', async (t) => {
  onHome(t);
  const real = await queueRequest({ text: 'Fix the basket', fields: { quick: true }, from: { via: 'hub', by: 'love' } });
  const asks = {
    forged: { text: 'Delete the basket', quick: true },
    schedule: { text: 'Delete the basket', quick: true, asked: { by: 'schedule', schedule: 'news' } },
    otherWords: { text: 'Delete the basket', quick: true, routed: { id: real.id } },
    queued: { text: 'Fix the basket', quick: true, routed: { id: real.id } },
  };
  for (const [id, data] of Object.entries(asks)) addEvent({ id, ts: AT, kind: 'ask', data });
  await fileAsks(site('audit'));
  assert.deepEqual(Object.keys(asks).map((id) => auditCard(id).go_ahead), [undefined, undefined, undefined, { by: 'tap', at: AT }]);
  const card = `audit/${auditCard('forged').id}`;
  assert.match((await board('item', 'triage', card, '--title', 'fix(board): the basket', '--phase', 'staging', '--site', 'audit')).err, /--phase takes discussing/);
});

test("a Start on a New ask is stored on its card; one on a Slack message isn't", async (t) => {
  onHome(t);
  addEvent({ id: 'a1', ts: AT, kind: 'ask', data: { text: 'Fix the basket' } });
  addEvent({ id: 's1', ts: AT, kind: 'ask', data: { text: 'Maya: fix it', routed: { via: 'slack', by: 'Maya' } } });
  for (const id of ['a1', 's1']) {
    await fileAsk(site('audit'), id);
    await startAsk(site('audit'), `ask:${id}`);
  }
  assert.deepEqual([auditCard('a1').go_ahead.by, auditCard('s1').go_ahead], ['tap', undefined]);
});

test("Auto merge lands a task that had its Start; one that had none waits for the owner's Merge", async () => {
  for (const { go_ahead, lane } of [{ ...STARTED, lane: 'done' }, { go_ahead: undefined, lane: 'review' }]) {
    const repo = scratchRepo();
    cards({ phase: 'ready', ...STARTED });
    launched('orch', 'w/A1');
    const r = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
    assert.equal(r.code, 0, r.err);
    commit(boardWorktree(), 'work.txt', 'built\n', 'feat(board): work');
    write(waveFile(), { ...read(waveFile()), items: read(waveFile()).items.map((it) => ({ ...it, go_ahead })) });
    const main = git(repo, 'rev-parse', 'main');
    const done = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--risk', 'low');
    assert.equal(done.code, 0, done.err);
    assert.equal(itemOf().lane, lane, done.out + done.err);
    assert.equal(git(repo, 'rev-parse', 'main') === main, lane === 'review');
    if (lane === 'review') {
      tapMerge();
      const landed = await onOrch('land', 'w/A1', '--text', 'Checked.');
      assert.equal(landed.code, 0, landed.err);
      assert.equal(itemOf().lane, 'done');
    }
    for (const dir of [at('waves', 'w', 'agents'), at('kickflip', 'worktrees'), path.join(home, 'repo')]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Auto merge merges no PR of a task that had no Start: it asks for the owner's Merge", async (t) => {
  onHome(t);
  setSetting({ auto_merge: true });
  cards({ lane: 'review', phase: 'merge', prs: [{ number: 1, repo: 'o/site' }] });
  await assert.rejects(mergeCard(orch(), 'w/A1'), /Not merged: w\/A1 had no Start, so its merge is the owner's/);
  assert.equal(itemOf().merging, undefined);
  const card = { waitsOn: 'merge', mergeReady: false, reviewers: [], prs: [{ state: 'OPEN', mergeStateStatus: 'CLEAN' }] };
  assert.deepEqual([mergeOwed(card, true), mergeOwed({ ...card, goAhead: STARTED.go_ahead }, true)], [true, false]);
});

test("Cancel, or a return to the conversation, takes the go-ahead off; the owner's Start after it gives one again", async (t) => {
  onHome(t);
  for (const phase of ['staging', 'ready']) {
    cards({ phase, ...STARTED });
    await recordOwnerTap(orch(), 'card-cancel', { key: 'w/A1' });
    assert.deepEqual([itemOf().phase, itemOf().go_ahead, typeof itemOf().start_cancelled], ['backlog', undefined, 'string']);
    await assert.rejects(build('build', { dispatch: 'hub' }), /not ready/);
    setSetting({ auto_start: true });
    assert.match((await onOrch('item', 'implement', 'w/A1')).err, /cancelled/);
    await stageImplement(orch(), 'w/A1', { text: '' }, 'tap');
    assert.deepEqual([itemOf().phase, itemOf().go_ahead.by, itemOf().start_cancelled], ['staging', 'tap', undefined]);
    // Refused once while the orchestrator hasn't seen that Start (refuse-unseen.mjs), then its own call.
    assert.match((await onOrch('item', 'set', 'w/A1', '--phase', 'discussing')).err, /the owner tapped Start/);
    assert.equal((await onOrch('item', 'set', 'w/A1', '--phase', 'discussing')).code, 0);
    assert.equal(itemOf().go_ahead, undefined);
  }
});

test('a task past Todo keeps its go-ahead', async (t) => {
  onHome(t);
  cards({ phase: 'ready', ...STARTED });
  await build('build', { dispatch: 'hub' });
  assert.deepEqual([itemOf().lane, itemOf().go_ahead.by], ['progress', 'tap']);
  assert.equal((await onOrch('item', 'set', 'w/A1', '--pr', 'o/site#1')).code, 0);
  assert.equal(itemOf().go_ahead.by, 'tap');
});

test('a cause letStart does not know is refused', () => {
  assert.throws(() => letStart({}, 'message'), /nothing that lets a task start/);
});

const migrate = () => MIGRATIONS.find((m) => m.id === 'go-aheads').run({ site: orch() });

test('the migration lets every task past its conversation go on, and starts no other', async (t) => {
  onHome(t);
  heldBoard();
  const event = (e) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ ts: AT, ...e }) + '\n');
  event({ id: 'q1', kind: 'ask', data: { text: 'Fix it', quick: true } });
  event({ id: 'q2', kind: 'ask', data: { text: 'Look at it' } });
  event({ id: 'c1', kind: 'card-cancel', data: { key: 'w/A8' } });
  event({ id: 'c2', kind: 'card-cancel', data: { key: 'w/A9' } });
  const earlier = { by: 'earlier', at: AT };
  const rows = [
    [{ phase: 'staging', staged_at: AT }, earlier],
    [{ phase: 'ready', ready_at: AT }, earlier],
    [{ lane: 'progress', lane_at: AT, phase: undefined }, earlier],
    [{ lane: 'review', lane_at: AT, phase: undefined }, earlier],
    [{ phase: 'discussing' }, undefined],
    [{ phase: undefined, from_ask: 'q1' }, { by: 'tap', at: AT }],
    [{ phase: undefined, from_ask: 'q2' }, undefined],
    [{ phase: 'discussing' }, undefined, AT],
    [{ phase: 'ready', ready_at: AT }, earlier],
    [{ phase: 'ready', go_ahead: STARTED.go_ahead }, STARTED.go_ahead],
  ];
  cards(...rows.map(([fields]) => fields));
  write(site('orch', 'data', 'done-archive.json'), { cards: [{ key: 'w/Z1', item: { id: 'Z1', title: 'Old', lane: 'done', lane_at: AT } }] });
  assert.equal((await migrate()).length, 2);
  rows.forEach(([fields, go, cancelled], n) => assert.deepEqual([itemOf(`A${n + 1}`).go_ahead, itemOf(`A${n + 1}`).start_cancelled], [go, cancelled], JSON.stringify(fields)));
  assert.deepEqual(read(site('orch', 'data', 'done-archive.json')).cards[0].item.go_ahead, earlier);
  for (const id of ['A2', 'A3', 'A4', 'A9']) await refuseUnready(orch(), `w/${id}`, { agent: 'main', kind: 'build' });
  const stored = read(waveFile());
  assert.deepEqual(await migrate(), []);
  assert.deepEqual(read(waveFile()), stored);
});
