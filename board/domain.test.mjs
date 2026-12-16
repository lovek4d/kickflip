import { test } from 'node:test';
import { pauseReason, pauseReasonFor } from '../shared/usage-gate.mjs';
import assert from 'node:assert/strict';
import { waitsAgainLine } from '../bin/event-lines.mjs';
import { ACTION_KIND, BUTTON, resolvedByOf, byBump, bumpIn, needsOrchestrator } from './domain.mjs';
import { queuedPlannerKey, queuedPlannerCard } from './agent-kinds.mjs';
import { footerOf, REQUEST_KINDS, REQUEST_REWAKE_AFTER, buildBoard, stateEntries, withHub, threadOf, COMMANDS, COMMAND_TONES, ownerQuestion, noTakePicked, needsAnswer, ownerActions, pullOf, rebasesDue, launchesDue, todoOf, triageOf, owesNext, briefsDue, NO_NEXT, PROTOTYPE_AGAIN, strictlyIdle, idleStep, idleSummary, pauseWork, orchestratorWaits, waitsStep, stalledStep, owedSince, REWAKE_AFTER, PICKED_REWAKE_AFTER, DAILY_REWAKE_AFTER, waitTone, tapPlan, TAP_KINDS } from './domain.mjs';
import { landStep } from './land-step.mjs';
import { prototypeWaits } from './prototype-waits.mjs';
import { fixesDue } from './ci-fix.mjs';

// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
test("landStep gives a verified card's land one step for every way its lander can end", () => {
  const v = '2026-11-14T03:54:50.052Z';
  const step = (entry, more = {}) => landStep({ verified: v, entry, ...more });
  // Never launched for this verification: the first launch resumes the builder.
  assert.deepEqual(step(undefined), { step: 'launch', fresh: false, relaunched: 0 });
  assert.deepEqual(step({ verified: 'an older one', pid: 7, relaunched: 1, handedBack: true }), { step: 'launch', fresh: false, relaunched: 0 }, 'a new verification starts afresh');
  assert.deepEqual(step(undefined, { held: 'host busy' }), { step: 'held', held: 'host busy', relaunched: 0 });
  // Its lander lives.
  assert.deepEqual(step({ verified: v, pid: 7 }, { alive: true, held: 'host busy' }), { step: 'running', relaunched: 0 });
  // Gone without landing, the first time, however it ended: refused by builder start on a busy host, died partway (its
  // record then handed back again), a resumed builder that never took the land up, or a launch that failed (pid null).
  for (const entry of [{ verified: v, pid: 7 }, { verified: v, pid: null }, { verified: v, pid: 7, resumed: true }]) {
    assert.deepEqual(step(entry), { step: 'launch', fresh: true, relaunched: 1 }, JSON.stringify(entry));
    assert.deepEqual(step(entry, { held: 'host busy' }), { step: 'held', held: 'host busy', relaunched: 0 }, 'held until the host eases, still due');
  }
  // Gone again after its relaunch: a fault, whatever holds; once said (handedBack), it stays one.
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }), { step: 'fault', relaunched: 1 });
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }, { held: 'host busy' }), { step: 'fault', relaunched: 1 });
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1, handedBack: true }), { step: 'fault', relaunched: 1 });
  // A run that ended on the usage limit spends no relaunch.
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }, { limited: true }), { step: 'launch', fresh: true, relaunched: 1 });
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }, { limited: true, held: 'usage paused' }), { step: 'held', held: 'usage paused', relaunched: 1 });
  // A run that ended on the host-busy refusal reads as limited does (runs.mjs readLanders): held, not a fault.
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }, { limited: true, held: 'the host is busy' }), { step: 'held', held: 'the host is busy', relaunched: 1 });
  // A card store.mjs landable skips takes the skip as its step, over a hold: no lander starts while it stands.
  assert.deepEqual(step(undefined, { skip: { step: 'blocked', blocked: 'by #12' }, held: 'host busy' }), { step: 'blocked', blocked: 'by #12', relaunched: 0 });
  assert.deepEqual(step({ verified: v, pid: 7 }, { skip: { step: 'worktree-gone' } }), { step: 'worktree-gone', relaunched: 0 });
  assert.deepEqual(step(undefined, { skip: { step: 'asking' } }), { step: 'asking', relaunched: 0 });
  // A lander already running keeps its step, and a fault stays one.
  assert.deepEqual(step({ verified: v, pid: 7 }, { alive: true, skip: { step: 'blocked', blocked: 'by #12' } }), { step: 'running', relaunched: 0 });
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1 }, { skip: { step: 'worktree-gone' } }), { step: 'fault', relaunched: 1 });
  // A fault ends once the task has a dep: its block is the step.
  assert.deepEqual(step({ verified: v, pid: 8, relaunched: 1, handedBack: true }, { skip: { step: 'blocked', blocked: 'by #12' } }), { step: 'blocked', blocked: 'by #12', relaunched: 1 });
});

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
const HELD_NOW = Date.parse('2026-12-04T06:00:00Z');
const heldBoard = (items, { agents = {}, ...more } = {}) => Object.fromEntries(buildBoard({
  now: HELD_NOW, owner: {}, events: [], threads: {}, working: {},
  hostHold: { cause: 'memory', since: '2026-12-04T05:00:00.000Z', kinds: ['claude', 'codex'] },
  files: [{ slug: 'w', agents, itemFile: { internal: true, items } }], ...more,
}).items.map((i) => [i.id, i.busyHold ?? null]));
const readyItem = (id, more) => ({ id, title: `feat: ${id}`, phase: 'ready', ready_at: '2026-12-04T04:00:00.000Z', ...more });
const progressItem = (id) => ({ id, title: `feat: ${id}`, lane: 'progress' });
const mainRun = (more) => ({ main: { kind: 'claude', started: '2026-12-04T05:30:00.000Z', ...more } });
const words = (cause) => `Held: this Mac is busy (${cause}). Starts when it's normal.`;
// A tracked build whose launch was held (runs.mjs launchState's tracked entry): pid null, never launched.
const unlaunched = (kind = 'claude') => ({ kind, pid: null, relaunched: false, alive: false, limited: false });

test('a ready task whose build a busy host keeps from the pull reads the hold, counted from when it began to wait', () => {
  const held = heldBoard([
    readyItem('A1'),
    readyItem('A2', { ready_at: '2026-12-04T05:40:00.000Z' }),
    readyItem('A3', { phase: 'staging' }),
    readyItem('A4', { blocked_until: 'the release is out' }),
    readyItem('A5'),
  ], { events: [{ id: 'cb', ts: '2026-12-04T05:50:00Z', kind: 'card-bump', data: { key: 'w/A5' } }] });
  assert.deepEqual(held, {
    A1: { words: words('memory'), since: '2026-12-04T05:00:00.000Z' },
    A2: { words: words('memory'), since: '2026-12-04T05:40:00.000Z' },
    A3: null,
    A4: null,
    A5: null,
  });
});

test("a busy host's hold names its cause, load, memory or both, and no hold reads nothing", () => {
  const read = (hostHold) => heldBoard([readyItem('A1')], { hostHold }).A1?.words ?? null;
  const hold = (cause) => ({ cause, since: '2026-12-04T05:00:00.000Z', kinds: ['claude'] });
  assert.deepEqual(['load', 'memory', 'both'].map((c) => read(hold(c))), [words('load'), words('memory'), words('load and memory')]);
  assert.equal(read(null), null);
});

test('a build In Progress waiting on a launch the busy host holds reads the hold, and a running one does not', () => {
  const ids = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];
  const held = heldBoard(ids.map(progressItem), {
    agents: {
      B1: mainRun(),
      B2: mainRun(),
      B3: mainRun({ pause: { cause: 'usage', words: 'usage limit', at: '2026-12-04T05:10:00.000Z', paused: '2026-12-04T05:20:00.000Z' } }),
      B4: mainRun({ pause: { cause: 'usage', words: 'usage limit', at: '2026-12-04T05:10:00.000Z', paused: '2026-12-04T05:20:00.000Z', until: '2026-12-04T09:00:00.000Z' } }),
      B5: mainRun({ done: '2026-12-04T05:40:00.000Z', handed_back: '2026-12-04T05:40:00.000Z', rerun: { at: '2026-12-04T05:45:00.000Z', from: 'orchestrator', text: 'Again.' } }),
      B6: mainRun({ kind: 'codex' }),
      B7: mainRun({ stopped: { at: '2026-12-04T05:40:00.000Z', run: 'build' } }),
    },
    launch: { tracked: { 'w/B1': unlaunched(), 'w/B6': unlaunched('codex'), 'w/B7': unlaunched() } },
    hostHold: { cause: 'load', since: '2026-12-04T05:00:00.000Z', kinds: ['claude'] },
  });
  assert.deepEqual(held, {
    B1: { words: words('load'), since: '2026-12-04T05:30:00.000Z' },
    B2: null,
    B3: { words: words('load'), since: '2026-12-04T05:20:00.000Z' },
    B4: null,
    B5: { words: words('load'), since: '2026-12-04T05:45:00.000Z' },
    B6: null,
    B7: null,
  });
});

// docs/adr/2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md
test('every launch due reads the hold on its card exactly when only the busy host holds it', () => {
  const at = (m) => `2026-12-04T05:${String(m).padStart(2, '0')}:00.000Z`;
  const red = { state: 'OPEN', isDraft: false, checks: { state: 'fail' }, failing: ['unit'], reviews: {}, headRefOid: 'a'.repeat(40), headRefName: 'F1' };
  const conflicting = { state: 'OPEN', isDraft: true, checks: { state: 'pass' }, reviews: {}, mergeable: 'CONFLICTING', headRefOid: 'b'.repeat(40), headRefName: 'C1' };
  const pause = { cause: 'usage', words: 'usage limit', at: at(10), paused: at(20) };
  const items = [
    readyItem('R1'), readyItem('R2'),
    { id: 'F1', title: 'feat: F1', prs: [{ number: 1 }] }, { id: 'C1', title: 'feat: C1', prs: [{ number: 2 }] },
    { id: 'G1', title: 'feat: G1', phase: 'grilling', briefs: [{ kind: 'grill', at: at(1), brief: { heading: 'Brief for grill round 1', text: 'x', at: at(2) } }] },
    { id: 'Q1', title: 'feat: Q1', phase: 'prototyping' },
    ...['P1', 'P2', 'H1', 'L1', 'L2'].map(progressItem), { ...progressItem('S1'), lane_at: at(5) },
  ];
  const agents = {
    P1: mainRun({ pause }),
    P2: mainRun({ done: at(40), handed_back: at(40), rerun: { at: at(45), from: 'orchestrator', text: 'Again.' } }),
    H1: { ...mainRun(), tests: { kind: 'helper', writes: true } },
    L1: mainRun(), L2: mainRun({ kind: 'codex' }),
  };
  const launch = {
    queued: { 'w/Q1#prototype': { kind: 'prototype' } },
    tracked: { 'w/L1': unlaunched(), 'w/L2': unlaunched('codex') },
    stuckBefore: at(30),
  };
  const snapshot = {
    now: HELD_NOW, owner: {}, events: [{ id: 'cb', ts: at(50), kind: 'card-bump', data: { key: 'w/R2' } }], threads: {}, working: {},
    hostHold: { cause: 'memory', since: at(0), kinds: ['claude'] }, launch,
    files: [{ slug: 'w', agents, itemFile: { internal: true, repo: 'o/r', items } }], prs: { 'o/r#1': red, 'o/r#2': conflicting },
  };
  const built = buildBoard(snapshot);
  const due = launchesDue(built.items, { ...launch, now: HELD_NOW });
  assert.deepEqual([...new Set(due.map((d) => d.run))].sort(), ['brief', 'fix', 'helper', 'planner', 'pull', 'rebase', 'relaunch', 'rerun', 'restart', 'resume']);
  const busyOnly = (d) => !d.bumped && !d.planner && snapshot.hostHold.kinds.includes(d.kind);
  const lines = Object.fromEntries(built.items.filter((i) => i.busyHold).map((i) => [i.id, i.busyHold.since]));
  assert.deepEqual(Object.keys(lines).sort(), [...new Set(due.filter(busyOnly).map((d) => d.key.slice(2)))].sort(), 'a line on every held launch, none on one that goes');
  assert.deepEqual(Object.keys(lines).sort(), ['C1', 'F1', 'H1', 'L1', 'P1', 'P2', 'R1', 'S1']);
  assert.deepEqual([lines.R1, lines.P1, lines.P2], [at(0), at(20), at(45)], 'from when its wait began, or the host turned busy if later');
  // The bumped pull, the planners and the Codex launch a Codex pause would still hold read no busy line.
  assert.deepEqual(due.filter((d) => !busyOnly(d)).map((d) => [d.run, d.key]).sort(), [['brief', 'w/G1'], ['planner', 'w/Q1'], ['pull', 'w/R2'], ['relaunch', 'w/L2']]);
});

test('a red fault on a held card wins over the busy hold', () => {
  const agents = { B1: mainRun(), B2: mainRun() };
  const held = heldBoard([progressItem('B1'), progressItem('B2')], {
    agents, launch: { tracked: { 'w/B1': unlaunched(), 'w/B2': unlaunched() } }, loggedOut: { 'w/B1': true },
    threads: { 'w/B2': [{ ts: '2026-12-04T05:35:00.000Z', who: 'claude', kind: 'status', phase: 'landing', test: 'end', failed: 2, text: 'landing: tests', run: '2026-12-04T05:30:00.000Z' }] },
  });
  assert.deepEqual(held, { B1: null, B2: null });
});

test("a verified card's status line and its wait on the orchestrator print its land step", () => {
  const at = '2026-11-14T03:00:00Z';
  const v = '2026-11-14T03:54:50Z';
  const agents = { A1: { main: { kind: 'claude', started: '2026-11-14T02:00:00Z', done: at, handed_back: at, calls: [{ at: '2026-11-14T02:30:00Z', text: 'x' }], verified: { at: v } } } };
  const built = (more) => buildBoard({ now: Date.parse('2026-11-14T06:00:00Z'), owner: {}, events: [], threads: {}, working: {}, ...more,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'progress', next: 'A lander relaunches to land the verified build' }] } }] });
  const read = (more) => {
    const board = built(more);
    const card = board.items[0];
    return { land: card.land?.step, words: card.land?.words, waits: orchestratorWaits(board).map((w) => [w.kind, w.next]) };
  };
  assert.deepEqual(read({}), { land: 'launch', words: 'Lander starting', waits: [['checking', 'The board launches a lander within a minute to land the verified build']] });
  const dead = { 'w/A1': { verified: v, pid: 7, alive: false, limited: false } };
  assert.deepEqual(read({ landers: dead, landHeld: { claude: 'host busy' } }),
    { land: 'held', words: 'Landing held: host busy', waits: [['checking', 'Landing held: host busy; the board launches a lander once that clears']] }, 'the stale "relaunches" Next no longer speaks');
  // docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md: a bumped card reads the bumped holds, which a busy host is not.
  const busy = { claude: 'host busy', bumped: { claude: null } };
  assert.equal(read({ landers: dead, landHeld: busy }).land, 'held');
  assert.equal(read({ landers: dead, landHeld: busy, events: [{ id: 'cb', ts: '2026-11-14T05:00:00Z', kind: 'card-bump', data: { key: 'w/A1' } }] }).land, 'launch', 'the bump passes the busy host');
  assert.deepEqual(read({ landers: { 'w/A1': { ...dead['w/A1'], alive: true } } }).land, 'running');
  const faulted = read({ landers: { 'w/A1': { ...dead['w/A1'], relaunched: 1 } } });
  assert.equal(faulted.land, 'fault');
  assert.equal(faulted.waits[0][0], 'stale', 'a faulted land is a stale wait');
  assert.match(faulted.waits[0][1], /board\.mjs lander w\/A1/);
  // What landable skips reads in both lines, never "Lander starting".
  assert.deepEqual(read({ landSkips: { 'w/A1': { step: 'blocked', blocked: 'by #12' } } }),
    { land: 'blocked', words: 'Landing blocked by #12', waits: [['checking', 'Landing blocked by #12; the board launches a lander once nothing blocks it']] });
  assert.deepEqual(read({ landSkips: { 'w/A1': { step: 'asking' } } }),
    { land: 'asking', words: 'Landing waits on its open question', waits: [['checking', 'Landing waits on its open question; the board launches a lander once it is answered']] });
  const gone = read({ landSkips: { 'w/A1': { step: 'worktree-gone' } } });
  assert.deepEqual([gone.land, gone.words, gone.waits[0][0]], ['worktree-gone', "Lander can't start: its worktree is gone", 'stale']);
  assert.match(gone.waits[0][1], /^Its worktree is gone, so no lander can start/);
  // docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md: a land that stopped before origin had it is the
  // fault, over the step it waits on, until a lander runs.
  const landUnpushed = { 'w/A1': { base: 'main', error: 'no route' } };
  const kept = read({ landUnpushed });
  assert.deepEqual([kept.land, kept.words, kept.waits[0][0]], ['fault', "main didn't reach origin: no route", 'stale']);
  assert.match(kept.waits[0][1], /^main didn't reach origin: no route\. Its next lander pushes and finishes it without testing again\. The board launches a lander/);
  assert.equal(read({ landUnpushed: { 'w/A1': { base: 'main', error: null } } }).words, "main didn't reach origin: its land stopped before the push");
  assert.match(read({ landUnpushed, landSkips: { 'w/A1': { step: 'worktree-gone' } } }).waits[0][1], /restore w\/A1's worktree from its branch/);
  assert.match(read({ landUnpushed, landers: { 'w/A1': { ...dead['w/A1'], relaunched: 1 } } }).waits[0][1], /Its lander exited twice: clear what stops the push, then board\.mjs lander w\/A1/);
  assert.equal(read({ landUnpushed, landers: { 'w/A1': { ...dead['w/A1'], alive: true } } }).land, 'running');
  // Calls still to verify: no land step yet.
  const unverified = buildBoard({ now: Date.parse('2026-11-14T06:00:00Z'), owner: {}, events: [], threads: {}, working: {},
    files: [{ slug: 'w', agents: { A1: { main: { ...agents.A1.main, verified: null } } }, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'progress' }] } }] });
  assert.equal(unverified.items[0].land, null);
});

const greenDraft = { state: 'OPEN', isDraft: true, checks: { state: 'pass' }, reviews: {} };
const runningBuilders = (...ids) => Object.fromEntries(ids.map((id) => [id, { main: { started: '2026-10-23T10:00:00Z' } }]));

function board({ agents = {}, pr = greenDraft, owner = {}, events = [], prSlack = {}, now, held = false, threads = {}, item = {}, fromWaves = true, skipDraft, moved, alive, loggedOut } = {}) {
  return buildBoard({
    now,
    moved,
    alive,
    loggedOut,
    skipDraft,
    prSlack,
    threads,
    fromWaves,
    files: [{
      slug: 'w',
      agents,
      itemFile: {
        repo: 'o/r',
        reviewers: [{ name: 'Ann', github: 'ann' }],
        items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], held, ...item }, { id: 'ENG-1', title: 'Later', created: '2026-10-22T00:00:00Z', parent: 'A1' }],
      },
    }],
    prs: { 'o/r#7': pr },
    owner,
    events,
  });
}

test("a builder's ask and the orchestrator's answer leave the card quiet, and the question it defers waits on the owner with no Action needed", () => {
  const msg = { id: 'e9', ts: '2026-10-23T10:01:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'How is it going?' } };
  const threads = { 'w/A1': [
    { ts: '2026-10-23T10:02:00Z', who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', text: 'Stay orange?' },
    { ts: '2026-10-23T10:03:00Z', who: 'claude', kind: 'builder-answer', ask: 'ask1', text: 'Go quiet.' },
  ] };
  const quiet = board({ pr: null, item: { prs: undefined, lane: 'progress' }, threads, events: [msg], agents: { A1: { main: { kind: 'claude', model: 'opus', started: '2026-10-23T10:00:00Z' } } } });
  const card = quiet.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card.othersAt, card.waitsOn, card.action], [[], 'builder', null]);
  const thread = threadOf('w/A1', { lines: threads['w/A1'], events: [msg] });
  assert.deepEqual(thread.map((m) => [m.kind, m.who, m.ask ?? null, m.state ?? null]), [
    ['item-message', 'love', null, 'waiting'], ['builder-ask', 'Claude Opus builder', 'ask1', null], ['builder-answer', 'claude', 'ask1', null]]);

  // At review: the deferred question waits on the owner from In Progress, with Open questions and no Action needed.
  const owner = { items: [{ id: 'q-ask', topic: 'item:w/A1', ask: 'ask2', question: 'Fold Done?', asked_at: '2026-10-23T11:00:00Z' }] };
  const handedBack = { A1: { main: { kind: 'claude', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z', handed_back: '2026-10-23T10:30:00Z' } } };
  const asked = board({ pr: null, item: { prs: undefined, lane: 'progress' }, agents: handedBack, owner }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([asked.lane, asked.waitsOn, asked.action, asked.next], ['progress', 'owner', null, 'Answer 1 question']);
  assert.deepEqual(asked.questions.askedAt, ['2026-10-23T11:00:00Z']);
  // Any other open question still needs the owner's action.
  const both = board({ pr: null, item: { prs: undefined, lane: 'progress' }, agents: handedBack, owner: { items: [...owner.items, { id: 'q2', topic: 'item:w/A1', question: 'Ship it?', asked_at: '2026-10-23T11:05:00Z' }] } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([both.waitsOn, both.action?.kind, both.questions.askedAt], ['checking', 'questions', ['2026-10-23T11:00:00Z', '2026-10-23T11:05:00Z']]);
});

// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md
test("a message the hub copied from a task's Slack thread draws under its sender's name, with Slack and the reply's link, and waits on the orchestrator", () => {
  const link = 'https://acme.slack.com/archives/D2/p1792801002000100?thread_ts=1792801001.000100&cid=D2';
  const events = [
    { id: 'e1', ts: '2026-10-23T10:01:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Still 500s', sendId: 'slack:D2:1792801002.000100', slack: { by: 'Bob', link } } },
    { id: 'e2', ts: '2026-10-23T10:02:00Z', kind: 'item-message', data: { key: 'w/A1', text: '@kickflip check the logs', sendId: 'slack:D2:1792801003.000100', slack: { link } } },
  ];
  assert.deepEqual(threadOf('w/A1', { events }).map((m) => [m.who, m.by ?? null, m.via, m.link, m.state]), [
    ['love', 'Bob', 'slack', link, 'waiting'], ['love', null, 'slack', link, 'waiting']]);
});

test('manifest github selects PR state and card links ahead of wave repo with a wave fallback', () => {
  const files = [{ slug: 'w', itemFile: { repo: 'old/project', items: [{ id: 'A1', prs: [{ number: 7 }] }, { id: 'F1', parent: 'A1' }] } }];
  const prs = { 'new/project#7': { ...greenDraft, title: 'selected' }, 'old/project#7': { state: 'CLOSED', title: 'legacy' } };
  for (const github of ['new/project', undefined]) {
    const repo = github || 'old/project';
    const built = buildBoard({ github, files, prs });
    assert.deepEqual(built.items.map((item) => item.repo), [repo, repo]);
    const card = built.items.find((item) => item.id === 'A1');
    assert.equal(card.pr.url, `https://github.com/${repo}/pull/7`);
    assert.equal(card.pr.title, github ? 'selected' : 'legacy');
    assert.equal(card.pr.state, github ? 'OPEN' : 'CLOSED');
  }
});

test('a green draft waits on Ready in In Review until a builder works on it', () => {
  const ready = board().items.find((i) => i.key === 'w/A1');
  assert.deepEqual([ready.lane, ready.waitsOn, ready.next, ready.action], ['review', 'ready', 'Review draft PR #7', { kind: 'ready', url: 'https://github.com/o/r/pull/7', label: 'Review draft PR #7' }]);
  assert.deepEqual([resolvedByOf(ready.action)], ['github']);
  const asked = board({ owner: { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Ship it?' }] } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([asked.lane, asked.waitsOn, asked.action.kind, resolvedByOf(asked.action)], ['review', 'ready', 'ready', 'github'], 'open questions come after the draft review');
  assert.equal(asked.questions.open, 1);
  const record = { label: 'Opus builder', started: '2026-10-23T10:00:00Z', progress: 'Record line', progress_at: '2026-10-23T10:06:00Z' };
  const earlier = { ts: '2026-10-23T09:00:00Z', who: 'claude', kind: 'status', text: 'Previous run' };
  const fresh = board({ now: Date.parse(record.started), agents: { A1: { main: record } }, threads: { 'w/A1': [earlier] } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(fresh.builder, { progress: null, words: 'starting', phase: null, at: record.started, kind: null, planner: false, stale: false, silentSince: record.started, alive: null, held: false, stopped: null });
  const lines = [earlier, { ts: '2026-10-23T10:05:00Z', who: 'claude', kind: 'status', text: 'Running tests' }, { ts: '2026-10-23T10:07:00Z', who: 'claude', text: 'Halfway.' }];
  const busy = board({ now: Date.parse('2026-10-23T10:07:00Z'), agents: { A1: { main: record } }, threads: { 'w/A1': lines } });
  const item = busy.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([item.lane, item.waitsOn, item.action], ['progress', 'builder', null]);
  assert.deepEqual(item.builder, { progress: 'Running tests', words: 'Running tests', phase: null, at: '2026-10-23T10:05:00Z', kind: null, planner: false, stale: false, silentSince: '2026-10-23T10:05:00Z', alive: null, held: false, stopped: null });
  const finished = board({ agents: { A1: { main: { label: 'Opus builder', started: '2026-10-23T10:00:00Z', progress: 'Running tests', progress_at: '2026-10-23T10:05:00Z', eta: '2026-10-23T11:00:00Z', done: '2026-10-23T10:30:00Z' } } } });
  const after = finished.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([after.lane, after.waitsOn, after.builder, after.eta], ['review', 'ready', null, null]);
  for (const fromWaves of [true, false]) {
    for (const lane of ['progress', undefined]) {
      for (const agents of [{}, { A2: { main: record } }, { A1: { main: { ...record, done: '2026-10-23T10:30:00Z' } } }]) {
        const idle = board({ fromWaves, item: { lane }, agents });
        const card = idle.items.find((i) => i.key === 'w/A1');
        assert.deepEqual([card.lane, card.waitsOn, card.next, card.action, card.builder], [ready.lane, ready.waitsOn, ready.next, ready.action, null]);
        assert.equal(idle.needs.some((n) => n.kind === 'Tap Ready'), true);
      }
      const running = board({ fromWaves, item: { lane }, agents: { A1: { main: record } } }).items.find((i) => i.key === 'w/A1');
      assert.deepEqual([running.lane, running.waitsOn, running.action], ['progress', 'builder', null]);
    }
  }
});

test('a card waiting on its questions stays in Todo with its action until building starts, a started one keeps its lane with it, and either shows Open questions', () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which take?', options: [{ id: 'A', label: 'One' }], url: 'prototype-x.html?q=q1' };
  const card = (opts) => board({ pr: null, ...opts }).items.find((i) => i.key === 'w/A1');
  const waiting = card({ owner: { items: [q] } });
  assert.deepEqual([waiting.lane, waiting.waitsOn, waiting.next, waiting.bumpable], ['todo', 'owner', 'Prototypes ready: pick a take', true]);
  assert.deepEqual([waiting.action, resolvedByOf(waiting.action)], [{ kind: 'pick', url: 'questions.html#q1', label: 'Prototypes ready: pick a take' }, 'openQuestions']);
  const picked = { id: 'e1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A' }, reply: null };
  const answered = card({ owner: { items: [q] }, events: [picked] });
  assert.deepEqual([answered.lane, answered.action, resolvedByOf(answered.action), answered.buildable], ['todo', null, null, true], 'every question answered: no action left');
  const grilled = card({ owner: { items: [{ ...q, url: 'https://example.com/doc' }] } });
  assert.deepEqual([grilled.lane, grilled.waitsOn, grilled.action], ['todo', 'owner', { kind: 'questions', url: 'questions.html#q1', label: 'Answer 1 question' }]);
  const more = { ...q, id: 'q2', url: null };
  const regrilled = card({ owner: { items: [q, more] }, events: [picked] });
  assert.deepEqual([regrilled.lane, regrilled.waitsOn, regrilled.action?.kind], ['todo', 'owner', 'questions']);
  const building = card({ owner: { items: [q] }, agents: { A1: { main: { label: 'Opus builder', started: '2026-10-23T10:00:00Z' } } } });
  assert.deepEqual([building.lane, building.waitsOn, building.action?.kind], ['progress', 'builder', 'pick']);
  const built = card({ owner: { items: [q] }, agents: { A1: { main: { label: 'Opus builder', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z' } } } });
  assert.deepEqual([built.lane, built.action?.kind], ['progress', 'pick']);
  const held = card({ owner: { items: [q] }, held: true });
  assert.deepEqual([held.lane, held.ownerBlock, held.action?.kind], ['todo', { until: null }, 'pick']);
});

test("a card's install shows until the card is Done, and reads older once the PR's head has moved past the commit it was built from", () => {
  const install = { url: 'itms-services://?action=download-manifest&url=https://m/x/manifest.plist', built_at: '2026-10-29T10:00:00Z', sha: 'abc1234' };
  const card = (opts) => board(opts).items.find((i) => i.key === 'w/A1').install;
  assert.deepEqual(card({ item: { install } }), { url: install.url, label: null, builtAt: '2026-10-29T10:00:00Z', sha: 'abc1234', older: false });
  assert.equal(card({ item: { install }, pr: { ...greenDraft, headRefOid: 'ABC1234def5678' } }).older, false);
  assert.equal(card({ item: { install }, pr: { ...greenDraft, headRefOid: 'fff0000def5678' } }).older, true);
  assert.equal(card({ item: { install: { ...install, sha: undefined } }, pr: { ...greenDraft, headRefOid: 'fff0000' } }).older, false);
  assert.equal(card({ item: { install }, pr: { ...greenDraft, state: 'MERGED' } }), null);
  assert.equal(card({ item: { install, lane: 'done' }, pr: null }), null);
  assert.equal(card(), null);
});

test('a card a builder has built on, or whose stored lane is In Progress, is In Progress, one stored back in Todo only while a build runs; a grill or prototype agent leaves it in Todo', () => {
  const started = { label: 'Opus builder', started: '2026-10-23T10:00:00Z' };
  for (const [lane, unbuilt, built] of [[undefined, 'todo', 'progress'], ['progress', 'progress', 'progress'], ['todo', 'todo', 'todo']]) {
    const card = (record) => board({ pr: null, item: { lane }, agents: record ? { A1: { main: record } } : {} }).items.find((i) => i.key === 'w/A1');
    assert.deepEqual([card(null).lane, card(started).lane, card({ ...started, done: '2026-10-23T10:30:00Z' }).lane], [unbuilt, 'progress', built]);
    assert.equal(card(null).waitsOn, null);
  }
  const card = (record) => board({ pr: null, agents: { A1: { main: record } } }).items.find((i) => i.key === 'w/A1');
  for (const kind of ['build', 'opus', 'codex']) assert.equal(card({ ...started, kind }).lane, 'progress');
  for (const kind of ['grill', 'prototype']) {
    const running = card({ ...started, kind });
    assert.deepEqual([running.lane, running.buildable, running.builder?.kind], ['todo', true, kind]);
    assert.deepEqual([card({ ...started, kind, done: '2026-10-23T10:30:00Z' }).lane], ['todo']);
  }
});

test('a builder carries the phase of its newest status line, none before a phased line or from a line without one', () => {
  const started = '2026-10-23T10:00:00Z';
  const builder = (lines) => board({ now: Date.parse('2026-10-23T10:30:00Z'), agents: { A1: { main: { label: 'Opus builder', started } } }, threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1').builder;
  const status = (ts, text, phase) => ({ ts, who: 'claude', kind: 'status', text, ...(phase ? { phase } : {}) });
  assert.equal(builder([]).phase, null);
  assert.equal(builder([status('2026-10-23T09:00:00Z', 'Checking: last run', 'checking')]).phase, null);
  assert.equal(builder([status('2026-10-23T10:05:00Z', 'Reading: spec', 'reading'), status('2026-10-23T10:10:00Z', 'Checking: the diff', 'checking')]).phase, 'checking');
  assert.equal(builder([status('2026-10-23T10:05:00Z', 'Reading: spec', 'reading'), status('2026-10-23T10:10:00Z', 'Done')]).phase, null);
});

// docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md
test("a card keeps the phase its latest build reached after the build ends, from that build's own phased lines, not a planner's or an earlier build's", () => {
  const status = (ts, text, extra = {}) => ({ ts, who: 'claude', kind: 'status', text, ...extra });
  const card = (agents, lines) => board({ now: Date.parse('2026-10-23T11:00:00Z'), agents: { A1: agents }, threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1');
  const done = { kind: 'claude', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z' };
  const lines = [status('2026-10-23T09:00:00Z', 'Landing: old build', { phase: 'landing' }), status('2026-10-23T10:05:00Z', 'Reading: spec', { phase: 'reading' }),
    status('2026-10-23T10:10:00Z', 'Building: the page', { phase: 'building' }), status('2026-10-23T10:12:00Z', 'Asked two questions'), status('2026-10-23T10:15:00Z', 'Testing: takes', { phase: 'testing', planner: true })];
  assert.equal(card({ main: done }, lines).reachedPhase, 'building');
  assert.equal(card({ main: done }, lines.slice(0, 1)).reachedPhase, null);
  assert.equal(card({ main: { ...done, done: undefined } }, lines).reachedPhase, 'building');
  assert.equal(card({}, lines).reachedPhase, null);
});

test('an install builder exposes its kind and leaves drafts and ready PRs In Review while the install runs', () => {
  const install = { url: 'https://m/app.apk', sha: 'old' };
  const record = { kind: 'install', started: '2026-10-30T10:00:00Z' };
  const card = (pr, records, item = {}) => board({ pr, agents: { A1: records }, item: { install, ...item } }).items.find((i) => i.key === 'w/A1');
  for (const isDraft of [true, false]) {
    const pr = { ...greenDraft, isDraft, headRefOid: 'new' };
    const running = card(pr, { install: record, review: { kind: 'codex', started: '2026-10-30T10:01:00Z' } });
    assert.equal(running.builder.kind, 'install');
    assert.deepEqual([running.lane, running.waitsOn, running.action, running.install.older], ['progress', 'builder', null, true], 'the other agent can change code');
    const alone = card(pr, { install: record });
    assert.deepEqual([alone.lane, alone.waitsOn, alone.action], ['review', 'builder', null]);
    assert.equal(card(pr, { install: record }, { install: null }).builder.kind, 'install');
    assert.equal(card(pr, { install: record, main: { started: '2026-10-30T09:00:00Z', done: '2026-10-30T09:30:00Z', handed_back: '2026-10-30T09:30:00Z' } }).builder.kind, 'install');
    const finished = card(pr, { install: { ...record, done: '2026-10-30T10:10:00Z' } }, { install: { ...install, sha: 'new' } });
    assert.deepEqual([finished.lane, finished.builder, finished.install.older], ['review', null, false]);
  }
  const other = card(greenDraft, { install: { ...record, done: '2026-10-30T10:10:00Z' }, main: { kind: 'opus', started: '2026-10-30T10:01:00Z' } });
  assert.equal(other.builder.kind, 'claude');
});

// docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md
test('only a run that can change its code moves an In Review card to In Progress: an install run or a lander, running or handed back, leaves it there', () => {
  const ready = { ...greenDraft, isDraft: false, reviewDecision: 'REVIEW_REQUIRED' };
  const lane = (records, pr = ready, item = {}) => board({ pr, agents: { A1: records }, item }).items.find((i) => i.key === 'w/A1').lane;
  const built = { kind: 'claude', started: '2026-11-06T09:00:00Z', done: '2026-11-06T09:30:00Z' };
  const at = '2026-11-06T10:00:00Z';
  assert.equal(lane({ main: built }), 'review');
  assert.equal(lane({ main: built, install: { kind: 'install', started: at } }), 'review');
  assert.equal(lane({ main: { kind: 'claude', label: 'Lander', started: at } }), 'review');
  assert.equal(lane({ main: { kind: 'claude', label: 'Lander', started: at, done: '2026-11-06T10:10:00Z', handed_back: '2026-11-06T10:10:00Z', calls: [{ at, text: 'main moved' }] } }), 'review');
  // A fix builder sent back after review changes code.
  assert.equal(lane({ main: { kind: 'claude', started: at } }), 'progress');
  assert.equal(lane({ main: { kind: 'claude', started: at, done: '2026-11-06T10:10:00Z', handed_back: '2026-11-06T10:10:00Z', calls: [{ at, text: 'a call' }] } }), 'progress');
  // A card with no PR or held branch is In Progress while any run works on it.
  assert.equal(lane({ install: { kind: 'install', started: at } }, null, { lane: 'progress' }), 'progress');
  assert.equal(lane({ main: { kind: 'claude', label: 'Lander', started: at } }, null, { lane: 'progress' }), 'progress');
});

// docs/adr/2026-11-13-2030-a-test-run-reports-live-lines-the-thread-does-not-show.md
test('a card whose open run ended on the login error reads its words and flags it, and loses both once the flag clears', () => {
  const agents = { A1: { main: { kind: 'claude', started: '2026-10-30T10:00:00Z' } } };
  const line = { ts: '2026-10-30T10:01:00Z', who: 'claude', kind: 'status', phase: 'building', text: 'Building: 2 test files' };
  const card = (loggedOut) => board({ now: Date.parse('2026-10-30T10:02:00Z'), agents, threads: { 'w/A1': [line] }, loggedOut }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card({ 'w/A1': true }).builder.words, card({ 'w/A1': true }).builder.loggedOut], ['Claude is logged out: tap Reauth on the hub page', true]);
  assert.deepEqual([card({}).builder.words, 'loggedOut' in card({}).builder], ['Building · 2 test files', false]);
});

test('a live status line sets the card line and keeps a running build from reading stale, but the thread does not show it', () => {
  const started = '2026-10-30T10:00:00Z';
  const start = { ts: '2026-10-30T10:01:00Z', who: 'claude', kind: 'status', phase: 'building', text: 'Building: 2 test files' };
  const update = { ts: '2026-10-30T10:08:00Z', who: 'claude', kind: 'status', phase: 'building', live: true, text: 'Building: 5 tests run, 0 failing' };
  const card = board({ now: Date.parse('2026-10-30T10:15:00Z'), agents: { A1: { main: { kind: 'codex', started } } }, threads: { 'w/A1': [start, update] } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card.builder.progress, card.builder.phase, card.builder.stale], ['Building · 5 tests run, 0 failing', 'building', false]);
  const shown = threadOf('w/A1', { lines: [start, update] }).filter((m) => m.kind === 'status').map((m) => m.text);
  assert.deepEqual(shown, [start.text]);
});

test('a builder goes stale after 15 minutes without progress or transcript movement, clears on either or done, and ignores ordinary thread lines', () => {
  const started = '2026-10-30T10:00:00Z';
  const record = { kind: 'codex', started };
  const card = (minutes, lines = [], agent = record, moved) => board({
    now: Date.parse(started) + minutes * 60000,
    agents: { A1: { main: agent } }, threads: { 'w/A1': lines }, moved,
  }).items.find((i) => i.key === 'w/A1');
  for (const minutes of [14, 15, 16]) {
    const builder = card(minutes).builder;
    assert.deepEqual([builder.stale, builder.silentSince, builder.at], [minutes >= 15, started, started]);
  }
  const progress = { ts: '2026-10-30T10:20:00Z', kind: 'status', text: 'Running tests' };
  assert.deepEqual([card(36, [progress]).builder.stale, card(36, [progress]).builder.silentSince], [true, progress.ts]);
  assert.equal(card(34, [progress]).builder.stale, false);
  assert.equal(card(36, [progress, { ts: '2026-10-30T10:30:00Z', who: 'claude', text: 'Checking.' }]).builder.stale, true);
  assert.equal(card(31, [{ ...progress, ts: '2026-10-30T09:59:00Z' }]).builder.silentSince, started);
  assert.equal(card(31, [], { ...record, done: '2026-10-30T10:30:00Z' }).builder, null);
  assert.equal(card(31, [], { kind: 'codex' }).builder, null);
});

test("a headless builder's transcript changing within 15 minutes keeps it from reading Stalled, and an unread transcript falls back to progress lines", () => {
  const worktree = { path: '/w/GH-1' };
  const record = { kind: 'claude', started: '2026-10-30T10:00:00Z', worktree };
  const card = (minutes, moved) => board({ now: Date.parse(record.started) + minutes * 60000, agents: { A1: { main: record } }, moved }).items.find((i) => i.key === 'w/A1').builder;
  const at = (minutes) => Date.parse(record.started) + minutes * 60000;
  assert.deepEqual([card(40, { '/w/GH-1': at(35) }).stale, card(40, { '/w/GH-1': at(35) }).silentSince], [false, new Date(at(35)).toISOString()]);
  assert.equal(card(50, { '/w/GH-1': at(35) }).stale, true);
  assert.equal(card(40, { '/w/GH-1': at(1) }).stale, true);
  assert.equal(card(40, {}).stale, true);
  assert.equal(card(40, undefined).stale, true);
  assert.equal(card(40, { '/w/other': at(39) }).stale, true);
});

test("a card lists each agent oldest first, its line is the newest status line since a running agent started, and it shows the latest ETA", () => {
  const agents = { A1: {
    main: { label: 'Opus builder', kind: 'opus', started: '2026-10-23T10:00:00Z' },
    bench: { kind: 'codex', started: '2026-10-23T10:02:00Z', eta: '2026-10-23T16:30:00Z' },
    lint: { kind: 'sonnet', started: '2026-10-23T10:03:00Z', eta: '2026-10-23T12:00:00Z' },
  } };
  const threads = { 'w/A1': [
    { ts: '2026-10-23T10:01:00Z', who: 'claude', kind: 'status', text: 'Planning' },
    { ts: '2026-10-23T10:04:00Z', who: 'claude', kind: 'status', text: 'Sonnet: Linting' },
    { ts: '2026-10-23T10:09:00Z', who: 'claude', kind: 'status', text: 'Codex: Running benchmarks' },
  ] };
  const item = board({ agents, threads }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(item.agents.map((a) => [a.name, a.kind, a.label]), [['main', 'claude', 'Opus builder'], ['bench', 'codex', null], ['lint', 'claude', null]]);
  assert.deepEqual([item.builder.progress, item.builder.at, item.eta], ['Codex: Running benchmarks', '2026-10-23T10:09:00Z', '2026-10-23T16:30:00Z']);
  const changing = board({ pr: { ...greenDraft, isDraft: false, reviewDecision: 'CHANGES_REQUESTED' }, agents: {} }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([changing.agents, changing.eta], [[], null]);
});

test("a phased status line reads its phase first on the card, and a free-text line from before phases reads as written", () => {
  const agents = { A1: { main: { kind: 'opus', started: '2026-10-23T10:00:00Z' }, bench: { kind: 'codex', started: '2026-10-23T10:01:00Z' } } };
  const progress = (...lines) => board({ agents, threads: { 'w/A1': lines.map((l, i) => ({ ts: `2026-10-23T10:0${i + 2}:00Z`, who: 'claude', kind: 'status', ...l })) } }).items.find((i) => i.key === 'w/A1').builder.progress;
  assert.equal(progress({ phase: 'testing', text: 'Testing: fix for the scroll jump: red first' }), 'Testing · fix for the scroll jump: red first');
  assert.equal(progress({ phase: 'landing', text: 'Codex landing: rebasing on main' }), 'Codex landing · rebasing on main');
  assert.equal(progress({ phase: 'testing', text: 'Testing: x' }, { text: 'Cause: steady() anchored the task' }), 'Cause: steady() anchored the task');
});

test('lanes follow the PR, with a red ready PR in In Review until a fix builder starts, and an open follow-up sits in Todo', () => {
  const lanes = (pr) => Object.fromEntries(board({ pr }).items.map((i) => [i.key, i.lane]));
  assert.deepEqual(lanes({ ...greenDraft, checks: { state: 'pending' } }), { 'w/A1': 'review', 'w/ENG-1': 'todo' });
  assert.equal(lanes({ ...greenDraft, checks: { state: 'fail' } })['w/A1'], 'review');
  assert.equal(lanes({ ...greenDraft, isDraft: false })['w/A1'], 'review');
  assert.equal(lanes({ ...greenDraft, isDraft: false, checks: { state: 'pending' } })['w/A1'], 'review');
  const red = board({ pr: { ...greenDraft, isDraft: false, checks: { state: 'fail' } } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([red.lane, red.waitsOn, red.phase, red.next, red.action], ['review', null, null, 'Fix the failing CI', null]);
  const fixing = board({ pr: { ...greenDraft, isDraft: false, checks: { state: 'fail' } }, agents: runningBuilders('A1') }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([fixing.lane, fixing.waitsOn], ['progress', 'builder'], 'a fix builder takes it to In Progress');
  assert.equal(lanes({ ...greenDraft, state: 'MERGED' })['w/A1'], 'done');
  const done = buildBoard({ fromWaves: false, files: [{ slug: 's', itemFile: { items: [{ id: 'S1', title: 'One', lane: 'done', next: 'Builds after S0' }] } }] }).items[0];
  assert.deepEqual([done.lane, done.next], ['done', null]);
});

// docs/adr/2026-11-05-0200-a-stale-review-and-a-silent-builder-join-the-orchestrator-list.md
test('a review gone stale waits on the orchestrator from the day it crossed seven days, and a thread line picks it up', () => {
  const ready = { ...greenDraft, isDraft: false };
  const sent = { 'o/r#7': { links: { Ann: { ts: '1792800000.000100' } } } };
  const sentAt = '2026-10-24T00:00:00.000Z';
  const staleAt = '2026-10-31T00:00:00.000Z';
  const at = (days) => Date.parse(sentAt) + days * 86400000;
  const waits = (days, threads = {}) => orchestratorWaits(board({ pr: ready, prSlack: sent, now: at(days), threads })).filter((w) => w.key === 'w/A1');
  assert.deepEqual(waits(6), [], 'still in Review');
  const [wait] = waits(8);
  assert.deepEqual([wait.key, wait.kind, wait.since, wait.picked], ['w/A1', 'stale', staleAt, null]);
  assert.match(wait.next, /stale/i);
  // docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md: a stale review re-wakes daily.
  assert.equal(wait.daily, true);
  // A board line, such as the hub's own, answers nothing.
  const hubLine = { 'w/A1': [{ ts: '2026-11-01T00:00:00Z', who: 'claude', kind: 'hub', line: 'ci-passed', text: 'CI passed' }] };
  assert.equal(waits(8, hubLine)[0].owed, staleAt);
});

// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)
test("the orchestrator's thread line on a stale review leaves it with the reviewers GitHub still asks, until another week passes", () => {
  const sent = { 'o/r#7': { links: { Ann: { ts: '1792800000.000100' } } } };
  const at = (days) => Date.parse('2026-10-24T00:00:00.000Z') + days * 86400000;
  const said = { 'w/A1': [{ ts: '2026-11-01T00:00:00Z', who: 'claude', text: 'Approved, but GitHub needs a code owner: pinged dee and core.' }] };
  const requested = { ...greenDraft, isDraft: false, reviewDecision: 'REVIEW_REQUIRED', requested: ['dee', 'core'] };
  const built = (days, pr = requested, threads = said) => { const opts = { pr, prSlack: sent, now: at(days), threads }; return board(opts); };
  const waits = (days, pr = requested, threads = said) => orchestratorWaits(built(days, pr, threads)).filter((w) => w.key === 'w/A1');
  const [answered] = waits(8);
  assert.deepEqual([answered.kind, answered.since, answered.owed, answered.daily], ['stale', '2026-11-01T00:00:00Z', null, undefined]);
  assert.equal(answered.next, 'Waiting on dee, core; back to you 2026-11-08 if it is still in review');
  assert.equal(waitTone(answered, at(8)), 'grey', 'no longer red');
  assert.equal(needsOrchestrator(answered), false, 'it wakes nobody');
  assert.equal(built(8).items[0].stale, true, 'the card still reads stale');
  // With no review asked of anyone on GitHub, the card's reviewers who haven't approved.
  assert.match(waits(8, { ...requested, requested: [] })[0].next, /^Waiting on Ann;/);
  // A week after the line, it is the orchestrator's again, until its next line.
  const [back] = waits(16);
  assert.deepEqual([back.since, back.owed, back.daily], ['2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z', true]);
  assert.match(back.next, /went stale/);
  const again = { 'w/A1': [...said['w/A1'], { ts: '2026-11-09T00:00:00Z', who: 'claude', text: 'Still waiting on core.' }] };
  assert.deepEqual([waits(16, requested, again)[0].owed, waits(16, requested, again)[0].next], [null, 'Waiting on dee, core; back to you 2026-11-16 if it is still in review']);
});

test("a card reads each reviewer's latest review, commented too, and every other GitHub login that approved, asked for changes or commented", () => {
  const reviews = { ann: 'COMMENTED', 'chatgpt-codex-connector': 'COMMENTED', bea: 'APPROVED', cy: 'CHANGES_REQUESTED', dee: 'DISMISSED', eve: 'PENDING' };
  const card = board({ pr: { ...greenDraft, isDraft: false, reviews } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(card.review, { Ann: { state: 'commented', since: null, github: 'ann' } });
  assert.deepEqual(card.otherReviews, [{ github: 'chatgpt-codex-connector', state: 'commented' }, { github: 'bea', state: 'approved' }, { github: 'cy', state: 'changes' }]);
  assert.deepEqual(board({ pr: { ...greenDraft, reviews: { ann: 'APPROVED' } } }).items.find((i) => i.key === 'w/A1').otherReviews, []);
});

test('a review waits with its age, and reads stale in In Review after a week', () => {
  const ready = { ...greenDraft, isDraft: false };
  const sent = { 'o/r#7': { links: { Ann: { ts: '1792800000.000100' } } } };
  const sentAt = '2026-10-24T00:00:00.000Z';
  const at = (days) => Date.parse(sentAt) + days * 86400000;
  const item = (days) => board({ pr: ready, prSlack: sent, now: at(days) }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(item(2).review, { Ann: { state: 'sent', since: sentAt, github: 'ann' } });
  assert.deepEqual([item(2).lane, item(2).stale], ['review', false]);
  assert.deepEqual([item(8).lane, item(8).stale], ['review', true]);
  assert.equal(item(8).waitsOn, 'reviewers');
  assert.equal(item(8).next, 'Waiting for PR reviewers');
  const approved = board({ pr: { ...ready, reviews: { ann: 'APPROVED' }, reviewDecision: 'APPROVED' }, prSlack: sent, now: at(2) }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(approved.review, { Ann: { state: 'approved', since: null, github: 'ann' } });
  assert.equal(approved.waitsOn, 'merge');
  const fileBoard = buildBoard({
    now: at(8), fromWaves: false, prs: { 'o/r#7': ready }, prSlack: sent,
    files: [{ slug: 'f', itemFile: { repo: 'o/r', reviewers: [{ name: 'Ann', github: 'ann' }], items: [{ id: 'B1', title: 'Two', prs: [{ number: 7 }] }] } }],
  }).items[0];
  assert.deepEqual([fileBoard.lane, fileBoard.stale, fileBoard.review.Ann.since], ['review', true, sentAt]);
  assert.match(approved.next, /^Approved/);
  const steps = buildBoard({
    now: at(2), fromWaves: false, prs: { 'o/r#7': { ...ready, reviewDecision: 'APPROVED' } },
    files: [{ slug: 'f', itemFile: { repo: 'o/r', items: [{ id: 'B1', title: 'Two', prs: [{ number: 7 }], manual_steps: ['Run the backfill'] }] } }],
  }).items[0];
  assert.deepEqual([steps.lane, steps.waitsOn, steps.action, resolvedByOf(steps.action)], ['review', 'merge', { kind: 'steps', url: '#selectedCard=f%2FB1', label: 'Run the manual steps, then merge' }, 'github']);
  const fixing = buildBoard({
    now: at(2), fromWaves: false, prs: { 'o/r#7': ready }, prSlack: sent,
    files: [{ slug: 'f', itemFile: { repo: 'o/r', reviewers: [{ name: 'Ann', github: 'ann' }], items: [{ id: 'B1', title: 'Two', prs: [{ number: 7 }], lane: 'progress', next: 'Reply to Codex' }] } }],
  }).items[0];
  assert.deepEqual([fixing.lane, fixing.waitsOn, fixing.builder, fixing.next], ['review', 'reviewers', null, 'Waiting for PR reviewers']);
  const changing = board({ pr: ready, item: { lane: 'progress' }, agents: runningBuilders('A1') }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([changing.lane, changing.waitsOn, changing.builder.progress, changing.next], ['progress', 'builder', null, null]);
});

test("an answer after a question was resolved reopens it, but a Done card's topic with no open question is resolved", () => {
  const owner = { items: [{ id: 'q1', topic: 'item:w/A1', question: '?', options: [], resolved: 'Kept.', resolved_at: '2026-10-23T10:00:00Z' }] };
  const answer = (ts) => ({ id: 'e' + ts, ts, kind: 'owner-answer', data: { id: 'q1', choice: 'A' }, reply: null });
  assert.equal(board({ owner, events: [answer('2026-10-23T09:00:00Z')] }).owner[0].state, 'resolved');
  const reopened = board({ owner, events: [answer('2026-10-23T11:00:00Z')] });
  assert.equal(reopened.owner[0].state, 'answered');
  assert.equal(reopened.items.find((i) => i.key === 'w/A1').questions.answered, 1);
  const closed = board({ owner, events: [answer('2026-10-23T11:00:00Z')], item: { lane: 'done' } });
  assert.deepEqual([closed.owner[0].state, closed.ownerTopics.find((t) => t.id === 'item:w/A1').state, closed.items.find((i) => i.key === 'w/A1').questions.state], ['answered', 'resolved', 'resolved']);
});

// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
test("a prototype request is its question's input until the round arrives: the question reads requested until a round names it, the topic's round reads making, back, then closed with the take of a pick, with a note or none, or of a confirm already on the board", () => {
  const plain = { id: 'plain', topic: 'item:w/A1', question: 'Where does search sit?', options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Behind an icon' }] };
  const takes = { id: 'takes', topic: 'item:w/A1', question: 'Which take?', url: 'prototype-search.html?q=takes', options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Icon' }], round: 1, round_of: 'plain' };
  const confirm = { id: 'takes-confirm', topic: 'item:w/A1', question: 'Is this it?', url: 'prototype-search.html?q=takes-confirm', options: [{ id: 'B', label: 'Icon' }], round: 1, confirm_of: 'takes' };
  const resolved = (q, note, at) => ({ ...q, resolved: note, resolved_at: at });
  const request = (question, ts, choice) => ({ id: `r-${question}`, ts, kind: 'prototype-request', data: { key: 'w/A1', question, note: 'show it on a phone', ...(choice ? { choice } : {}) }, reply: null });
  const answer = (id, choice, ts, note = '') => ({ id: `a-${id}`, ts, kind: 'owner-answer', data: { id, choice, note }, reply: null });
  const view = (items, events) => {
    const b = board({ owner: { items }, events });
    const t = b.ownerTopics.find((x) => x.id === 'item:w/A1');
    return { states: b.owner.map((q) => [q.id, q.state]), round: t.round, open: t.open, needs: b.needs.filter((l) => l.questions).length };
  };

  assert.deepEqual(view([plain], []), { states: [['plain', 'open']], round: null, open: 1, needs: 1 });
  const asked = plain;
  assert.deepEqual(board({ owner: { items: [asked] }, events: [request('plain', '2026-10-23T10:00:00Z')] }).owner[0].request, { id: 'r-plain', kind: 'prototype-request', ts: '2026-10-23T10:00:00Z', note: 'show it on a phone', choice: null });
  assert.equal(board({ owner: { items: [asked] }, events: [request('plain', '2026-10-23T10:00:00Z', 'B')] }).owner[0].request.choice, 'B');
  assert.deepEqual(view([asked], [request('plain', '2026-10-23T10:00:00Z')]), { states: [['plain', 'requested']], round: { n: 1, state: 'making' }, open: 0, needs: 0 });
  assert.deepEqual(view([asked], [answer('plain', 'A', '2026-10-23T09:00:00Z'), request('plain', '2026-10-23T10:00:00Z')]), { states: [['plain', 'requested']], round: { n: 1, state: 'making' }, open: 0, needs: 0 });
  // A question resolved some other way stays resolved.
  assert.deepEqual(view([resolved(plain, 'Asked in the thread', '2026-10-23T10:00:01Z')], [request('plain', '2026-10-23T10:00:00Z')]).states, [['plain', 'resolved']]);
  const reopened = view([asked], [request('plain', '2026-10-23T10:00:00Z'), answer('plain', 'A', '2026-10-23T11:00:00Z')]);
  assert.deepEqual([reopened.states, reopened.round], [[['plain', 'answered']], null]);

  const back = [resolved(plain, 'Followed by prototype round 1', '2026-10-23T11:00:00Z'), takes];
  assert.deepEqual(view(back, [request('plain', '2026-10-23T10:00:00Z')]),
    { states: [['plain', 'resolved'], ['takes', 'open']], round: { n: 1, state: 'back' }, open: 1, needs: 1 });
  assert.deepEqual(view(back, [answer('takes', 'A', '2026-10-23T12:00:00Z')]).round, { n: 1, state: 'closed', take: 'A' });
  assert.deepEqual(view(back, [answer('takes', null, '2026-10-23T12:00:00Z', 'Neither')]).round, { n: 1, state: 'back' });
  const confirming = [back[0], resolved(takes, 'Followed by Is this it?', '2026-10-23T12:00:01Z'), confirm];
  const picked = [answer('takes', 'B', '2026-10-23T12:00:00Z', 'Bigger icon')];
  assert.deepEqual(view(back, picked), { states: [['plain', 'resolved'], ['takes', 'answered']], round: { n: 1, state: 'closed', take: 'B' }, open: 0, needs: 0 });
  assert.deepEqual(view(confirming, []).round, { n: 1, state: 'back' });
  assert.deepEqual(view(confirming, [...picked, answer('takes-confirm', 'B', '2026-10-23T13:00:00Z')]).round, { n: 1, state: 'closed', take: 'B' });
  assert.deepEqual(view(confirming, [...picked, request('takes-confirm', '2026-10-23T13:00:00Z')]).round, { n: 2, state: 'making' });
  assert.deepEqual(view([{ ...plain, url: 'prototype-search.html?q=plain', resolved: 'Picked A', resolved_at: '2026-10-23T11:00:00Z' }], []).round, null);

  const thread = threadOf('w/A1', { events: [request('plain', '2026-10-23T10:00:00Z')], owner: { items: [plain] } });
  assert.deepEqual(thread.map((m) => [m.kind, m.text, m.status, Boolean(m.request)]), [['prototype-request', 'Question 1 · Where does search sit?\n→ show it on a phone', 'Prototype requested', false]]);
  const leaning = threadOf('w/A1', { events: [request('plain', '2026-10-23T10:00:00Z', 'B')], owner: { items: [plain] } });
  assert.deepEqual(leaning.map((m) => m.text), ['Question 1 · Where does search sit?\n→ B. Behind an icon\n→ show it on a phone']);
});

// docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
test("a question's grill or visual request reads in its card's thread as the question, the pick and the note under Grill or Visual requested, hands the question to the grill (requested; a visual leaves it open), and a question's grill holds the card grilling until it is answered", () => {
  const plain = { id: 'plain', topic: 'item:w/A1', question: 'Where does search sit?', options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Behind an icon' }], asked_at: '2026-10-23T09:00:00Z' };
  const request = (kind, question, ts) => ({ id: `${kind}-${question}`, ts, kind, data: { key: 'w/A1', question, note: 'go deeper on the icon', choice: 'B' }, reply: null });
  const thread = threadOf('w/A1', { events: [request('grill-more', 'plain', '2026-10-23T10:00:00Z'), request('visual-request', 'plain', '2026-10-23T10:01:00Z')], owner: { items: [plain] } });
  const asked = 'Question 1 · Where does search sit?\n→ B. Behind an icon\n→ go deeper on the icon';
  assert.deepEqual(thread.map((m) => [m.kind, m.text, m.status, Boolean(m.request)]), [['grill-more', asked, 'Grill requested', false], ['visual-request', asked, 'Visual requested', false]]);
  const built = (events, items = [plain]) => board({ owner: { items }, events, item: { phase: 'ready' } });
  const b = built([request('grill-more', 'plain', '2026-10-23T10:00:00Z'), request('visual-request', 'plain', '2026-10-23T10:01:00Z')]);
  assert.deepEqual([b.owner.find((q) => q.id === 'plain').state, b.items.find((i) => i.key === 'w/A1').grilling, b.items.find((i) => i.key === 'w/A1').prototyping], ['requested', true, false]);
  const deeper = { ...plain, id: 'deeper', question: 'Which icon?', asked_at: '2026-10-23T10:05:00Z' };
  assert.equal(built([request('grill-more', 'plain', '2026-10-23T10:00:00Z')], [plain, deeper]).items.find((i) => i.key === 'w/A1').grilling, false, 'the grill posted its questions');
});

// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md
test("a card's prototypes are its questions on prototype pages, oldest round first, open while one of them waits on the owner's pick", () => {
  const plain = { id: 'plain', topic: 'item:w/A1', question: 'Where does search sit?', options: [{ id: 'A', label: 'Above' }] };
  const takes = { id: 'takes', topic: 'item:w/A1', question: 'Which take?', url: 'prototype-search.html?q=takes', options: [{ id: 'A', label: 'Above' }, { id: 'B', label: 'Icon' }], round: 1, round_of: 'plain' };
  const confirm = { id: 'takes-confirm', topic: 'item:w/A1', question: 'Is this it?', url: 'prototype-search.html?q=takes-confirm', options: [{ id: 'B', label: 'Icon' }], round: 1, confirm_of: 'takes' };
  const again = { id: 'takes-2', topic: 'item:w/A1', question: 'Which now?', url: 'prototype-search-2.html?q=takes-2', options: [{ id: 'A', label: 'Big' }], round: 2, round_of: 'takes' };
  const resolved = (q, at) => ({ ...q, resolved: 'Followed by the next round', resolved_at: at });
  const answer = (id, choice, ts) => ({ id: `a-${id}`, ts, kind: 'owner-answer', data: { id, choice, note: '' }, reply: null });
  const card = (items, events = []) => board({ owner: { items }, events }).items.find((i) => i.key === 'w/A1').prototypes;

  assert.equal(card([plain]), null);
  assert.equal(board({}).items.find((i) => i.key === 'w/A1').prototypes, null);
  assert.deepEqual(card([resolved(plain, '2026-10-23T11:00:00Z'), takes]),
    { open: true, rounds: [{ n: 1, q: 'takes', url: 'prototype-search.html?q=takes', confirm: false, state: 'open' }] });
  assert.deepEqual(card([resolved(plain, '2026-10-23T11:00:00Z'), takes], [answer('takes', 'B', '2026-10-23T12:00:00Z')]).open, false);
  const later = card([again, resolved(plain, '2026-10-23T11:00:00Z'), resolved(takes, '2026-10-23T12:00:01Z'), resolved(confirm, '2026-10-23T13:00:01Z')]);
  assert.deepEqual(later.rounds.map((r) => [r.n, r.q, r.confirm, r.state]), [[1, 'takes', false, 'resolved'], [1, 'takes-confirm', true, 'resolved'], [2, 'takes-2', false, 'open']]);
  assert.equal(later.open, true);
});

test("an answer to an item's question joins that item's thread", () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', path: '/s/data/uploads/1-shot.png', type: 'image/png', size: 3 };
  const owner = { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Keep it?' }, { id: 'q2', topic: 'site', question: 'Other?' }] };
  const events = [
    { id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id: 'q1', label: 'A. Keep it', note: 'and file one', files: [shot] }, reply: { html: 'Kept.' } },
    { id: 'e3', ts: '2026-10-23T11:05:00Z', kind: 'owner-answer', data: { id: 'q2', label: 'B' }, reply: null },
    { id: 'e1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: '', files: [shot] }, reply: null },
  ];
  const lines = [{ ts: '2026-10-23T09:00:00Z', who: 'claude', text: 'Built.' }];
  const msgs = threadOf('w/A1', { lines, events, owner });
  assert.deepEqual(msgs.map((m) => m.text), ['Built.', '', 'Question 1 · Keep it?\n→ A. Keep it · and file one']);
  assert.deepEqual(msgs.map((m) => m.files), [undefined, [shot], [shot]]);
  assert.deepEqual(msgs[2].reply, { html: 'Kept.' });
});

test('a card without a PR reaches Done by its stored lane', () => {
  const b = buildBoard({
    fromWaves: true,
    files: [
      { slug: 'site', agents: runningBuilders('S2'), itemFile: { internal: true, items: [{ id: 'S1', title: 'Shared script', lane: 'done' }, { id: 'S2', title: 'Uploads', lane: 'progress' }] } },
      { slug: 'w', itemFile: { items: [{ id: 'A1', title: 'One' }] } },
    ],
  });
  const byKey = Object.fromEntries(b.items.map((i) => [i.key, i.lane]));
  assert.deepEqual(byKey, { 'site/S1': 'done', 'site/S2': 'progress', 'w/A1': 'todo' });
});

test("a card pushed to a plain git remote waits In Review on the owner's merge with no action, goes back to In Progress while a builder fixes it, and is Done once merged", () => {
  const pushed = { branch: 'INT-12', at: '2026-11-02T10:00:00Z' };
  const built = (item, agents = {}) => buildBoard({ remote: 'git@gitlab.com:acme/firmware.git', branch: 'trunk', fromWaves: true,
    files: [{ slug: 'fw', agents, itemFile: { internal: true, items: [{ id: 'S12', title: 'OTA retry', branch: 'INT-12', pushed, ...item }] } }] });
  const open = built({});
  assert.deepEqual(open.remote, { host: 'gitlab.com', name: 'gitlab.com/acme/firmware' });
  const card = open.items[0];
  assert.deepEqual([card.lane, card.waitsOn, card.next, card.action, card.pr, card.branch], ['review', 'owner', 'merge INT-12 into trunk', null, null, 'INT-12']);
  assert.deepEqual(card.pushed, { branch: 'INT-12', at: pushed.at, host: 'gitlab.com' });
  assert.deepEqual(open.needs, []);
  const fixing = built({}, runningBuilders('S12')).items[0];
  assert.deepEqual([fixing.lane, fixing.waitsOn], ['progress', 'builder']);
  const merged = built({ lane: 'done' }).items[0];
  assert.deepEqual([merged.lane, merged.next, merged.pushed], ['done', null, null]);
  assert.equal(buildBoard({ github: 'o/r', remote: 'git@gitlab.com:acme/firmware.git', files: [] }).remote, null);
});

test('needs lists each Needs you line: open topics apart from items, then items asking a question or waiting on Ready', () => {
  const owner = {
    topics: [{ id: 'site', title: 'Site' }],
    items: [
      { id: 'q3', topic: 'site', question: 'Answered?' },
      { id: 'q1', topic: 'site', question: 'Open?' },
      { id: 'q2', topic: 'item:w/A1', question: 'Keep it?' },
    ],
  };
  const answered = [{ id: 'e1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q3', choice: 'A' }, reply: null }];
  const lines = (b) => b.needs.map(({ kind, text, url }) => ({ kind, text, url }));
  assert.deepEqual(lines(board({ owner, events: answered })), [
    { kind: 'Question', text: 'A1: One · 1 question · Ready on GitHub', url: '#selectedCard=w%2FA1' },
    { kind: 'Question', text: 'Site · 1 question', url: 'questions.html#q1' },
  ]);
  assert.equal(board({ owner, events: answered }).needsSummary, '2 questions · 1 draft waiting on Ready');
  // docs/adr/2026-11-05-0500-held-only-stops-the-automatic-pull.md: a held card's open question is a Needs you line too.
  assert.deepEqual(lines(board({ owner, events: answered, held: true, item: { prs: undefined } })), [
    { kind: 'Question', text: 'A1: One · 1 question', url: '#selectedCard=w%2FA1' },
    { kind: 'Question', text: 'Site · 1 question', url: 'questions.html#q1' },
  ]);
  assert.deepEqual(lines(board()), [{ kind: 'Tap Ready', text: 'A1: One · Ready on GitHub', url: '#selectedCard=w%2FA1' }]);
  assert.deepEqual(lines(board({ pr: { ...greenDraft, isDraft: false } })), []);
  assert.equal(board({ pr: { ...greenDraft, isDraft: false } }).needsSummary, '');
});

test("needs lists card lines in the board's order, then a topic with no card by its oldest open question", () => {
  const owner = {
    topics: [{ id: 'site', title: 'Site' }],
    items: [
      { id: 'q1', topic: 'site', question: 'Open?', asked_at: '2026-10-23T12:00:00Z' },
      { id: 'q2', topic: 'item:w/A1', question: 'Keep it?', asked_at: '2026-10-23T20:00:00Z' },
    ],
  };
  const names = (b) => b.needs.map((l) => l.text.split(' · ')[0]);
  assert.deepEqual(names(board({ owner, item: { created: '2026-10-23T10:00:00Z' } })), ['A1: One', 'Site'], 'a card line comes before a topic with no card');
  assert.deepEqual(board({ owner, item: { created: '2026-10-23T10:00:00Z' } }).needs.map((l) => l.since), ['2026-10-23T10:00:00Z', '2026-10-23T12:00:00Z']);
  const newer = board({ owner, item: { created: '2026-10-23T13:00:00Z' } });
  assert.deepEqual(names(newer), ['A1: One', 'Site']);
  const pills = (b) => b.ownerTopics.filter((t) => t.open > 0).map((t) => t.id);
  assert.deepEqual(pills(board({ owner, item: { created: '2026-10-23T10:00:00Z' } })), ['item:w/A1', 'site'], "the owner's topics follow Needs you");
  assert.deepEqual(pills(newer), ['item:w/A1', 'site']);
});

test("questions on In Progress cards come first, in the lane's order, then the other cards the same way, and their pills carry progress", () => {
  const card = (id, created, lane) => ({ id, title: id, created, lane, branch: id });
  const q = (id, topic) => ({ id: `q-${id}`, topic: `item:w/${id}`, question: 'Keep it?', asked_at: '2026-10-23T20:00:00Z' });
  const ids = ['P-old', 'P-new', 'T-old', 'T-new'];
  const b = buildBoard({ fromWaves: true, github: 'o/r', files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [
    card('T-old', '2026-10-01T00:00:00Z'), card('P-new', '2026-10-05T00:00:00Z', 'progress'), card('T-new', '2026-10-06T00:00:00Z'), card('P-old', '2026-10-03T00:00:00Z', 'progress')] } }],
  owner: { items: ids.map((id) => q(id)) } });
  const lanes = Object.fromEntries(b.items.map((i) => [i.id, i.lane]));
  assert.deepEqual([lanes['P-old'], lanes['P-new']], ['progress', 'progress']);
  assert.notEqual(lanes['T-old'], 'progress');
  assert.deepEqual(b.needs.map((l) => l.title.split(':')[1].trim()), ['P-old', 'P-new', 'T-old', 'T-new']);
  const pills = b.ownerTopics.filter((t) => t.open > 0);
  assert.deepEqual(pills.map((t) => t.id), ['P-old', 'P-new', 'T-old', 'T-new'].map((id) => `item:w/${id}`));
  assert.deepEqual(pills.map((t) => Boolean(t.progress)), [true, true, false, false]);
});

test("the board session's pending prompts lead Needs you, each a Prompt line carrying its details, and the summary and the hub's needs count them", () => {
  const perm = { id: 'p1', tool: 'Bash', action: 'run npm test', detail: 'npm test', rule: 'Bash(npm test)', questions: null, cwd: '~/r', at: '2026-10-30T10:00:00Z' };
  const ask = { id: 'p2', tool: 'AskUserQuestion', action: null, detail: '', rule: null, cwd: '~/r', at: '2026-10-30T10:01:00Z', questions: [{ question: 'Colour?', options: [{ label: 'Red' }] }, { question: 'Size?', options: [{ label: 'S' }] }] };
  const b = buildBoard({ fromWaves: false, files: [], events: [], prompts: [perm, ask] });
  assert.deepEqual(b.needs.map(({ kind, text, url, prompt }) => [kind, text, url, prompt.id]), [['Prompt', 'Bash: npm test', '', 'p1'], ['Prompt', 'Question: Colour? · Size?', '', 'p2']]);
  assert.equal(b.needsSummary, '2 prompts');
  assert.deepEqual(needsAnswer(b).items, [{ kind: 'Prompt', text: 'Bash: npm test', url: '' }, { kind: 'Prompt', text: 'Question: Colour? · Size?', url: '' }]);
  assert.deepEqual(board({ owner: {}, events: [] }).needs.map((l) => l.kind), ['Tap Ready']);
});

test('the needs answer counts open cards by lane and says when a builder works on one', () => {
  const quiet = needsAnswer(board());
  assert.deepEqual(quiet, {
    items: [{ kind: 'Tap Ready', text: 'A1: One · Ready on GitHub', url: '#selectedCard=w%2FA1' }], working: 0, summary: '1 draft waiting on Ready',
    lanes: { review: 1, progress: 0, todo: 1 }, building: false,
  });
  const started = { label: 'Opus builder', started: '2026-10-23T10:00:00Z' };
  const fixing = needsAnswer(board({ pr: { ...greenDraft, isDraft: false }, agents: { A1: { main: started } } }));
  assert.deepEqual([fixing.lanes, fixing.building], [{ review: 0, progress: 1, todo: 1 }, true]);
  const finished = needsAnswer(board({ agents: { A1: { main: { ...started, done: '2026-10-23T10:30:00Z' } } } }));
  assert.equal(finished.building, false);
  assert.deepEqual(needsAnswer(board({ pr: { ...greenDraft, state: 'MERGED' } })).lanes, { review: 0, progress: 0, todo: 1 });
});

test('a message marked working shows on its thread and card until Claude replies or writes after it, and counts as working', () => {
  const msg = (id, ts, extra = {}) => ({ id, ts, kind: 'item-message', data: { key: 'w/A1', text: id }, reply: null, ...extra });
  const ask = { id: 'a1', ts: '2026-10-23T08:00:00Z', kind: 'ask', data: { text: 'Hi' }, reply: null };
  const working = { m1: '2026-10-23T10:01:00Z', a1: '2026-10-23T08:01:00Z' };
  // The ask is its own card, T-1, which counts its working mark.
  const files = [{ slug: 'w', itemFile: { items: [{ id: 'A1', title: 'One' }, { id: 'T-1', title: 'Hi', from_ask: 'a1' }] } }];
  // The card reads working while it is the orchestrator's topic (topic.test.mjs); its line releases it.
  const topic = { key: 'w/A1', since: '2026-10-23T10:01:00Z' };
  const at = (events, lines = {}, held = topic) => {
    const b = buildBoard({ fromWaves: false, files, events, threads: lines, working, topic: held });
    return { card: b.items.find((i) => i.key === 'w/A1').working, count: b.working, msgs: threadOf('w/A1', { lines: lines['w/A1'] || [], events, working }) };
  };
  const marked = at([ask, msg('m1', '2026-10-23T10:00:00Z'), msg('m2', '2026-10-23T10:05:00Z')]);
  assert.deepEqual(marked.msgs.map(({ text, state }) => [text, state]), [['m1', 'working'], ['m2', 'waiting']]);
  assert.deepEqual([marked.card, marked.count], [true, 2]);
  const status = at([ask, msg('m1', '2026-10-23T10:00:00Z')], { 'w/A1': [{ ts: '2026-10-23T10:03:00Z', who: 'claude', kind: 'status', text: 'Running tests' }] });
  assert.deepEqual(status.msgs.map(({ kind, state }) => [kind, state]), [['item-message', 'working'], ['status', undefined]]);
  assert.equal(status.card, true);
  const later = at([ask, msg('m1', '2026-10-23T10:00:00Z')], { 'w/A1': [{ ts: '2026-10-23T10:03:00Z', who: 'claude', text: 'Done.' }] }, null);
  assert.deepEqual([later.msgs[0].state, later.card, later.count], ['answered', false, 1]);
  const replied = at([{ ...ask, reply: { html: 'Hello' } }, msg('m1', '2026-10-23T10:00:00Z', { reply: { html: 'On it' } })], {}, null);
  assert.deepEqual([replied.msgs[0].state, replied.card, replied.count], ['replied', false, 0]);
  const count = (events, extra = {}) => buildBoard({ fromWaves: false, files, events, working: { ...working, g1: '2026-10-23T10:01:00Z', q1: '2026-10-23T10:01:00Z' }, ...extra }).working;
  assert.equal(count([msg('g1', '2026-10-23T10:00:00Z', { data: { key: 'gone/G1', text: 'g1' } })]), 0);
  assert.equal(count([{ id: 'q1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'gone-q' }, reply: null }]), 0);
  // The ask's card closing after the mark answers it; a close before the mark doesn't.
  assert.equal(count([ask, { id: 'd1', ts: '2026-10-23T09:00:00Z', kind: 'card-done', data: { key: 'w/T-1' } }]), 0);
  assert.equal(count([ask, { id: 'd1', ts: '2026-10-23T07:00:00Z', kind: 'card-done', data: { key: 'w/T-1' } }], { now: Date.parse('2026-10-23T12:00:00Z') }), 1);
  const agents = { main: { label: 'Opus builder', started: '2026-10-23T10:06:00Z', done: '2026-10-23T10:07:00Z' } };
  assert.deepEqual(threadOf('w/A1', { events: [msg('m2', '2026-10-23T10:05:00Z')], agents }).map(({ kind, state }) => [kind, state]), [['item-message', 'waiting'], ['agent', undefined], ['agent', undefined]]);
});

// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// A message picked up reads working when its card's topic reading isn't named (the build's own reading), waiting when
// its card isn't the topic, and working from the topic's since on it.
test('a message marked working reads waiting off the topic, and from when the topic was taken on it', () => {
  const msg = { id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'm1' }, reply: null };
  const working = { m1: '2026-10-23T10:01:00Z' };
  assert.deepEqual(threadOf('w/A1', { events: [msg], working }).map(({ state, since }) => [state, since]), [['working', '2026-10-23T10:01:00Z']]);
  assert.deepEqual(threadOf('w/A1', { events: [msg], working, topic: { since: '2026-10-23T10:02:00Z', background: false } }).map(({ state, since }) => [state, since]), [['working', '2026-10-23T10:02:00Z']]);
  assert.deepEqual(threadOf('w/A1', { events: [msg], working, topic: null }).map(({ state, since }) => [state, since]), [['waiting', undefined]]);
  const answered = threadOf('w/A1', { events: [msg], working, topic: null, clearedAt: '2026-10-23T10:05:00Z' });
  assert.equal(answered[0].state, 'answered');
});

test("withHub reads the topic in the background and its New ask waiting once the session stops listening, and leaves the shared build's pulls alone", () => {
  const ask = { id: 'a1', ts: '2026-10-23T08:00:00Z', kind: 'ask', data: { text: 'Hi' }, reply: null };
  const files = [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'Hi', from_ask: 'a1' }] } }];
  const built = buildBoard({ fromWaves: false, files, events: [ask], working: { a1: '2026-10-23T08:01:00Z' }, topic: { key: 'w/T-1', since: '2026-10-23T08:02:00Z' } });
  const card = (b) => b.items.find((i) => i.key === 'w/T-1');
  assert.deepEqual([card(built).working, card(built).ask.state, card(built).ask.since], [true, 'working', '2026-10-23T08:01:00Z']);
  assert.deepEqual([card(withHub(built, { listen: 'listening' })).working, card(withHub(built, { listen: 'listening' })).ask.state], [true, 'working']);
  for (const listen of ['asleep', 'deaf']) {
    const shown = card(withHub(built, { listen }));
    assert.deepEqual([shown.working, shown.background, shown.ask.state, shown.ask.since], [true, true, 'waiting', undefined], listen);
  }
  assert.equal(card(built).ask.state, 'working', 'the shared build is not changed');
  assert.deepEqual(built.workingOn.map((w) => w.id), ['a1']);
});

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test("withHub reads a new board whose orchestrator is booting as starting: its watcher reads starting and each New ask waits for the orchestrator", () => {
  const ask = (id) => ({ id, ts: '2026-10-23T08:00:00Z', kind: 'ask', data: { text: 'Hi' }, reply: null });
  const files = [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'Hi', from_ask: 'a1' }, { id: 'T-2', title: 'Hi', from_ask: 'a2' }, { id: 'T-3', title: 'Plain' }] } }];
  const built = buildBoard({ fromWaves: false, files, events: [ask('a1'), ask('a2')], working: { a2: '2026-10-23T08:01:00Z' } });
  const shown = withHub(built, { listen: 'starting' });
  assert.equal(shown.checks.watcher, 'starting');
  assert.deepEqual(shown.items.map((i) => [i.id, i.ask?.state ?? null, i.working ?? false]), [['T-1', 'starting', false], ['T-2', 'starting', false], ['T-3', null, false]]);
  assert.equal(withHub(built, { listen: 'deaf' }).checks.watcher, 'stopped');
  assert.equal(withHub(built, { listen: 'deaf' }).items[0].ask.state, 'waiting');
});

// docs/adr/2026-11-12-0200-sorting-a-card-answers-its-own-ask.md
test("a card's own ask reads answered once the card has a phase, so a readied Quick build pulls; the owner's other messages stay working, and a ready card working still pulls", () => {
  const ask = { id: 'a1', ts: '2026-10-23T08:00:00Z', kind: 'ask', data: { text: 'Hi' }, reply: null };
  const msg = { id: 'm1', ts: '2026-10-23T08:30:00Z', kind: 'item-message', data: { key: 'w/T-1', text: 'more' }, reply: null };
  const working = { a1: '2026-10-23T08:01:00Z', m1: '2026-10-23T08:31:00Z' };
  const built = (events, phase, topic = { key: 'w/T-1', since: '2026-10-23T08:31:00Z' }) => buildBoard({ fromWaves: false, events, working, topic, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'feat: hi', from_ask: 'a1', ...(phase ? { phase } : {}) }] } }] });
  const card = (b) => b.items.find((i) => i.key === 'w/T-1');
  const unsorted = built([ask]);
  assert.equal(card(unsorted).working, true, 'a New task keeps working');
  const ready = built([ask], 'ready', null);
  assert.deepEqual([card(ready).working, pullOf(ready.items).pullable.includes('w/T-1')], [false, true]);
  assert.equal(card(built([ask], 'grilling', null)).working, false);
  assert.equal(pullOf(built([ask], 'ready').items).pullable.includes('w/T-1'), true, 'the topic pulls once ready');
  const both = built([ask, msg], 'ready');
  // docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: T-175 sat ready behind a working mark.
  assert.deepEqual([card(both).working, pullOf(both.items).pullable.includes('w/T-1')], [true, true], 'a later message still works, and the ready card pulls');
});

test("a builder's judgment calls follow its lines in the thread, as one entry with its verification, and an agent with none adds nothing", () => {
  const calls = [{ at: '2026-10-23T10:08:00Z', text: 'Question: every agent?' }, { at: '2026-10-23T10:09:00Z', text: 'Kept the old name' }];
  const agents = {
    main: { label: 'Builder', kind: 'claude', model: 'opus', started: '2026-10-23T10:06:00Z', done: '2026-10-23T10:10:00Z', calls, verified: { at: '2026-10-23T10:12:00Z', note: 'Fine.' } },
    fix: { label: 'Builder', kind: 'codex', started: '2026-10-23T10:07:00Z', calls: [{ at: '2026-10-23T10:11:00Z', text: 'Left the cap' }] },
    bench: { label: 'Bench', started: '2026-10-23T10:07:30Z' },
  };
  const lines = [{ ts: '2026-10-23T10:10:30Z', who: 'claude', text: 'Handed back.' }];
  const msgs = threadOf('w/A1', { lines, agents });
  assert.deepEqual(msgs.map((m) => [m.kind ?? m.text, m.ts]), [
    ['agent', '2026-10-23T10:06:00Z'], ['agent', '2026-10-23T10:07:00Z'], ['agent', '2026-10-23T10:07:30Z'],
    ['agent', '2026-10-23T10:10:00Z'], ['calls', '2026-10-23T10:10:00Z'], ['Handed back.', '2026-10-23T10:10:30Z'], ['calls', '2026-10-23T10:11:00Z'],
  ]);
  const [mine, theirs] = msgs.filter((m) => m.kind === 'calls');
  assert.deepEqual([mine.text, mine.calls, mine.verified], ['Claude Opus implementer', ['Question: every agent?', 'Kept the old name'], { at: '2026-10-23T10:12:00Z', note: 'Fine.' }]);
  assert.deepEqual([theirs.calls, theirs.verified], [['Left the cap'], null]);
});

// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
test("a build's summary is a Builder message at its finish, directly above its judgment calls, and shows only once the build is done", () => {
  const main = { label: 'Builder', kind: 'claude', started: '2026-10-23T10:06:00Z', done: '2026-10-23T10:10:00Z', summary: 'Added the footer.', calls: [{ at: '2026-10-23T10:08:00Z', text: 'Kept the old name' }] };
  const shape = (agents) => threadOf('w/A1', { agents }).map((m) => [m.kind, m.who, m.ts]);
  assert.deepEqual(shape({ main }), [
    ['agent', 'claude', '2026-10-23T10:06:00Z'], ['agent', 'claude', '2026-10-23T10:10:00Z'], ['builder-summary', 'builder', '2026-10-23T10:10:00Z'], ['calls', 'claude', '2026-10-23T10:10:00Z'],
  ]);
  assert.equal(threadOf('w/A1', { agents: { main } }).find((m) => m.kind === 'builder-summary').text, 'Added the footer.');
  const { done, ...open } = main;
  assert.ok(!shape({ main: open }).some(([kind]) => kind === 'builder-summary'), 'a reopened build shows no summary until it finishes again');
  assert.deepEqual(shape({ main: { ...main, calls: [] } }).at(-1), ['builder-summary', 'builder', '2026-10-23T10:10:00Z'], 'a build with no calls still ends on its summary');
});

const askAt = (id, ts, extra = {}) => ({ id, ts, kind: 'ask', data: { text: `${id} first line\nmore` }, reply: null, ...extra });
function askBoard(events, { working = {}, items = [{ id: 'A1', title: 'One', lane: 'progress' }], agents = {}, now = Date.parse('2026-10-23T12:00:00Z'), topic = null } = {}) {
  return buildBoard({ fromWaves: false, now, files: [{ slug: 'w', agents, itemFile: { items } }], events, working, topic });
}

test("a task Claude answered with an open question waits in In Review on its Done, its open question still counted, until it is closed", () => {
  const ask = askAt('a1', '2026-10-23T09:00:00Z');
  const owner = { items: [{ id: 'q1', topic: 'item:w/T-1', question: 'Which screen?', options: [{ id: 'A', label: 'Home' }] }] };
  const answer = { id: 'ans', ts: '2026-10-23T09:30:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A' }, reply: null };
  const threads = { 'w/T-1': [{ ts: '2026-10-23T09:10:00Z', who: 'claude', text: 'One question first.' }] };
  const build = (events = []) => buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), threads, owner, events: [ask, ...events],
    files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'a1 first line', from_ask: 'a1', answered_at: '2026-10-23T09:10:00Z' }] } }] });
  const card = (events) => {
    const i = build(events).items.find((x) => x.key === 'w/T-1');
    return [i.lane, i.waitsOn, Boolean(i.isNew), i.action?.kind ?? null];
  };
  assert.deepEqual(card(), ['review', 'owner', false, 'questions']);
  assert.deepEqual(card([answer]), ['review', null, false, null]);
  // docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md: the owner's answer takes the Done back until
  // the orchestrator's close mark offers it again.
  assert.deepEqual(card([{ ...answer, reply: { html: 'Home it is.' } }]), ['review', null, false, null]);
  assert.deepEqual(card([{ id: 'd1', ts: '2026-10-23T09:40:00Z', kind: 'card-done', data: { key: 'w/T-1' } }]), ['done', null, false, null]);
});

test('a new task is a New card in Todo with no action while it waits or works, waits for the owner\'s Done in In Review once Claude answers it, and is Done once closed', () => {
  const asks = [askAt('a1', '2026-10-23T09:00:00Z'), askAt('a2', '2026-10-23T10:00:00Z'), askAt('a3', '2026-10-23T08:00:00Z', { reply: { html: 'Yes.' } }), askAt('a4', '2026-10-23T07:00:00Z')];
  const threads = { 'ask:a4': [{ ts: '2026-10-23T07:30:00Z', who: 'claude', text: 'Answered here.' }, { ts: '2026-10-23T07:40:00Z', who: 'Sam', via: 'slack', text: 'Agreed' }] };
  const items = [{ id: 'A1', title: 'One', lane: 'progress' },
    { id: 'T-1', title: 'a1 first line', from_ask: 'a1' }, { id: 'T-2', title: 'a2 first line', from_ask: 'a2' },
    { id: 'T-3', title: 'a3 first line', from_ask: 'a3', answered_at: '2026-10-23T08:05:00Z' },
    { id: 'T-4', title: 'a4 first line', from_ask: 'a4', answered_at: '2026-10-23T07:30:00Z', lane: 'done', closed_at: '2026-10-23T07:50:00Z' }];
  const b = buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files: [{ slug: 'w', itemFile: { items } }], events: asks, threads, working: { a2: '2026-10-23T10:01:00Z' }, topic: { key: 'w/T-2', since: '2026-10-23T10:01:00Z' } });
  const cards = b.items.filter((i) => i.fromAsk).map((i) => [i.key, i.lane, i.ref, Boolean(i.isNew), i.ask?.state ?? null, i.working, i.action?.kind ?? null]);
  assert.deepEqual(cards, [
    ['w/T-3', 'review', 'T-3', false, null, false, 'close'],
    ['w/T-1', 'todo', 'T-1', true, 'waiting', false, null],
    ['w/T-2', 'todo', 'T-2', true, 'working', true, null],
    ['w/T-4', 'done', 'T-4', false, null, false, null],
  ]);
  assert.equal(b.items.some((i) => i.kind === 'ask'), false);
  assert.deepEqual(b.items.find((i) => i.key === 'w/T-4').othersAt, ['2026-10-23T07:30:00Z']);
  assert.equal(b.working, 1);
  assert.deepEqual(b.needs.map((n) => [n.kind, n.text]), [['Action needed', 'T-3: a3 first line · Tap Done']], "the answered card's Done wait is its one Needs you line");
  const msgs = threadOf('w/T-3', { events: [askAt('a3', '2026-10-23T08:00:00Z', { reply: { html: 'Yes.' } })], fromAsk: 'a3' });
  assert.deepEqual(msgs.map(({ who, text, state, reply }) => [who, text, state, reply]), [['love', 'a3 first line\nmore', 'replied', { html: 'Yes.' }]]);
});

test('Todo lists bumped cards first, the earliest bump on top, then the rest oldest first, so a New ask\'s card sits below the older work', () => {
  const bump = (key, ts) => ({ id: 'b' + ts, ts, kind: 'card-bump', data: { key }, reply: null });
  const asks = [askAt('a1', '2026-10-23T09:00:00Z'), askAt('a2', '2026-10-23T10:00:00Z'), askAt('a3', '2026-10-23T11:00:00Z')];
  const items = [{ id: 'T1', title: 'Planned' }, ...['a1', 'a2', 'a3'].map((id, n) => ({ id: `T-${n + 1}`, title: id, created: '2026-10-23T11:59:00Z', from_ask: id }))];
  const order = (events) => askBoard([...asks, ...events, bump('w/T1', '2026-10-23T11:50:00Z')], { items }).items.filter((i) => i.lane === 'todo').map((i) => i.key);
  assert.deepEqual(order([]), ['w/T1', 'w/T-1', 'w/T-2', 'w/T-3']);
  assert.deepEqual(order([bump('w/T-3', '2026-10-23T11:10:00Z'), bump('w/T-2', '2026-10-23T11:20:00Z')]), ['w/T-3', 'w/T-2', 'w/T1', 'w/T-1']);
  assert.deepEqual(order([bump('w/T-3', '2026-10-23T11:30:00Z'), bump('w/T-2', '2026-10-23T11:20:00Z')]), ['w/T-2', 'w/T-3', 'w/T1', 'w/T-1']);
});

// docs/adr/2026-11-10-1200-an-ask-is-titled-in-place-and-wears-an-ask-badge.md
test("a card filed from an ask takes the ask's place in Todo, by when it was sent", () => {
  const asks = [askAt('a2', '2026-10-23T09:00:00Z'), askAt('a3', '2026-10-23T10:00:00Z')];
  const items = [{ id: 'T1', title: 'Sent between', created: '2026-10-23T09:30:00Z' }, { id: 'F1', title: 'Filed from a2', created: '2026-10-23T11:00:00Z', from_ask: 'a2' },
    { id: 'F2', title: 'Filed from a3', created: '2026-10-23T10:00:01Z', from_ask: 'a3' }];
  const b = buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files: [{ slug: 'w', itemFile: { items } }], events: asks });
  const of = (key) => b.items.find((i) => i.key === key);
  assert.deepEqual([of('w/F1').created, of('w/F1').sortAt], ['2026-10-23T09:00:00Z', '2026-10-23T09:00:00Z']);
  assert.deepEqual(b.items.filter((i) => i.lane === 'todo').map((i) => i.key), ['w/F1', 'w/T1', 'w/F2']);
});

test("an ask that became work or was folded into a card has no row of its own: that card's thread holds it and its thread, a folded one marked Moved, its old links open that card, and one with no card yet is unfiled", () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const ask = askAt('a1', '2026-10-23T09:00:00Z', { data: { text: 'Fix the header', files: [shot] } });
  const items = [{ id: 'A1', title: 'Header spacing', lane: 'progress', from_ask: 'a1' }];
  const b = askBoard([ask, askAt('a2', '2026-10-23T10:00:00Z')], { items, agents: runningBuilders('A1'), working: { a1: '2026-10-23T09:01:00Z' }, topic: { key: 'w/A1', since: '2026-10-23T09:01:00Z' } });
  assert.deepEqual(b.items.map((i) => [i.key, i.lane, i.title, i.working]), [['w/A1', 'progress', 'Header spacing', true]]);
  assert.deepEqual([b.moved, b.unfiled], [{ 'ask:a1': 'w/A1' }, ['a2']]);
  assert.equal(b.working, 1);
  const linked = threadOf('ask:a1', { events: [ask], working: { a1: '2026-10-23T09:01:00Z' }, links: [{ key: 'site/S21', ref: 'INT-21', became: true }, { key: 'w/B5', ref: 'B5', became: false }] });
  assert.deepEqual(linked.map(({ who, kind, text, link, state }) => [who, kind, text, link, state]), [
    ['love', 'ask', 'Fix the header', undefined, 'answered'], ['claude', 'ask-link', 'Became INT-21', '#selectedCard=site%2FS21', undefined], ['claude', 'ask-link', 'Added to B5', '#selectedCard=w%2FB5', undefined],
  ]);
  const folded = askAt('a3', '2026-10-23T09:00:00Z');
  const later = { id: 'm3', ts: '2026-10-23T09:10:00Z', kind: 'item-message', data: { key: 'ask:a3', text: 'And the footer' }, reply: null };
  const related = buildBoard({ fromWaves: false, askLinks: { a3: 'site/S4' }, events: [folded, later], working: { a3: '2026-10-23T09:01:00Z' },
    files: [{ slug: 'site', agents: runningBuilders('S4'), itemFile: { internal: true, items: [{ id: 'S4', title: 'Four', lane: 'progress' }] } }] });
  assert.deepEqual([related.items.map((i) => [i.key, i.lane, i.threadCount]), related.moved, related.unfiled, related.working], [[['site/S4', 'progress', 2]], { 'ask:a3': 'site/S4' }, [], 0]);
  assert.deepEqual(threadOf('ask:a3', { events: [folded, later], links: [{ key: 'site/S4', ref: 'S4', title: 'Four', became: false, folded: true }] })
    .filter((m) => m.kind === 'ask-link').map((m) => [m.text, m.link]), [['Moved to S4', '#selectedCard=site%2FS4']]);
  const movedIn = threadOf('site/S4', { events: [folded, later], moved: ['a3'], lines: [{ ts: '2026-10-23T09:20:00Z', who: 'claude', text: 'Folded in.' }] });
  assert.deepEqual(movedIn.map(({ kind, text, moved, state }) => [kind, text, moved, state]), [['ask', 'a3 first line\nmore', true, 'answered'], ['item-message', 'And the footer', undefined, 'answered'], [undefined, 'Folded in.', undefined, undefined]]);
  const lines = [{ ts: '2026-10-23T09:05:00Z', who: 'claude', text: 'Building it.' }];
  const msgs = threadOf('w/A1', { lines, events: [ask], working: { a1: '2026-10-23T09:01:00Z' }, fromAsk: 'a1' });
  assert.deepEqual(msgs.map(({ who, text, files, state, moved }) => [who, text, files, state, moved]), [['love', 'Fix the header', [shot], 'answered', undefined], ['claude', 'Building it.', undefined, undefined, undefined]]);
});

test("a New card asked whether to move waits on the owner in Todo, then a move drops its card, leaving the ask neither unfiled nor an answer, with a line linking to its card on the other board, where it reads as moved from here", () => {
  const ask = askAt('a1', '2026-10-23T09:00:00Z');
  const owner = { items: [{ id: 'mv', topic: 'item:w/T-1', question: 'Move it?', options: [{ id: 'move', label: 'Move to Audit', recommended: true }, { id: 'keep', label: 'Keep here' }] }] };
  const files = [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'a1 first line', from_ask: 'a1' }] } }];
  const asked = buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files, events: [ask], owner });
  const card = asked.items[0];
  assert.deepEqual([card.key, card.lane, card.isNew, card.action, card.next], ['w/T-1', 'todo', true, { kind: 'questions', url: 'questions.html#mv', label: 'Answer 1 question' }, 'Answer 1 question']);
  assert.deepEqual(asked.needs.map((n) => [n.kind, n.url]), [['Question', '#selectedCard=w%2FT-1']]);
  const answer = { id: 'ans', ts: '2026-10-23T09:30:00Z', kind: 'owner-answer', data: { id: 'mv', choice: 'move' }, reply: null };
  const back = buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files, events: [ask, answer], owner }).items[0];
  assert.deepEqual([back.lane, back.isNew, back.action], ['todo', true, null]);
  // The move drops the unstarted card and writes the ask-moved line in the ask's thread.
  const link = '/audit/#selectedCard=ask%3Ab1';
  const line = { ts: '2026-10-23T09:40:00Z', who: 'claude', kind: 'hub', line: 'ask-moved', text: 'Moved to Audit.', link };
  const moved = buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files: [], events: [ask, answer], owner, threads: { 'ask:a1': [line] } });
  assert.deepEqual([moved.items, moved.unfiled, moved.answers], [[], [], []]);
  assert.deepEqual(threadOf('ask:a1', { events: [ask], lines: [line] }).map(({ who, text, link: l }) => [who, text, l]), [['love', 'a1 first line\nmore', undefined], ['claude', 'Moved to Audit.', link]]);
  const arrived = askAt('b1', '2026-10-23T09:40:00Z', { data: { text: 'Fix the header', from: { route: 'orch', title: 'Orch', id: 'a1' } } });
  const there = buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'Fix the header', from_ask: 'b1' }] } }], events: [arrived] }).items[0];
  assert.deepEqual([there.lane, there.isNew, there.title, there.ask.from], ['todo', true, 'Fix the header', { words: '/orch', link: '/orch/#selectedCard=ask%3Aa1' }]);
  assert.deepEqual(threadOf('w/T-1', { events: [arrived], fromAsk: 'b1' }).map(({ line, text, link }) => [line, text, link]), [['handed-from', 'Handed from /orch', '/orch/#selectedCard=ask%3Aa1'], [undefined, 'Fix the header', undefined]]);
});

test("a handed ask reads as its sending board's orchestrator in the thread and in New, not as the owner's", () => {
  const from = { route: 'paddock-web', title: 'Paddock Web', key: 'pad/PAD-3359', ref: 'PAD-3359' };
  const arrived = askAt('b1', '2026-10-23T09:40:00Z', { data: { text: 'fix: checkout 500s', from, asked: { by: 'orchestrator', route: 'paddock-web' } } });
  const msgs = threadOf('w/T-1', { events: [arrived], fromAsk: 'b1' });
  assert.deepEqual(msgs.map(({ who, line, by, asked }) => [who, line, by, asked]), [['claude', 'handed-from', undefined, undefined], ['claude', undefined, "/paddock-web's orchestrator", true]]);
  const card = buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'fix: checkout 500s', from_ask: 'b1' }] } }], events: [arrived] }).items[0];
  assert.deepEqual([card.ask.asked, card.ask.by], [true, "/paddock-web's orchestrator"]);
});

// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
test("a handed ticket's thread opens with a blue line naming its source board and ticket, linked there, and its ask carries the sender's note", () => {
  const from = { route: 'paddock-web', title: 'Paddock Web', key: 'pad/PAD-3359', ref: 'PAD-3359' };
  const arrived = askAt('b1', '2026-10-23T09:40:00Z', { data: { text: 'fix: checkout 500s', from, note: 'Yours: the hub owns checkout' } });
  const msgs = threadOf('w/T-1', { events: [arrived], fromAsk: 'b1' });
  const link = '/paddock-web/#selectedCard=pad%2FPAD-3359';
  assert.deepEqual(msgs.map(({ who, kind, line, text, link: l, ts, note }) => [who, kind, line, text, l, ts, note]), [
    ['claude', 'hub', 'handed-from', 'Handed from /paddock-web · PAD-3359', link, '2026-10-23T09:39:59.999Z', undefined],
    ['love', 'ask', undefined, 'fix: checkout 500s', undefined, '2026-10-23T09:40:00Z', 'Yours: the hub owns checkout'],
  ]);
  assert.equal(msgs[0].mark, 'ask-link');
  const card = buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'fix: checkout 500s', from_ask: 'b1' }] } }], events: [arrived] }).items[0];
  assert.deepEqual([card.ask.from, card.ask.note], [{ words: '/paddock-web · PAD-3359', link }, 'Yours: the hub owns checkout']);
});

// docs/adr/2026-11-21-1700-a-replys-route-follows-the-message-it-names.md
test("a Slack-filed ask reads as a Slack message from its sender, as a copied Slack reply does", () => {
  const routed = { reason: 'the only board', via: 'slack', by: 'Pete', link: 'https://acme.slack.com/archives/D1/p1', slack: { channel: 'D1', thread_ts: '1.1', ts: '1.1' }, at: '2026-10-23T09:39:59Z' };
  const ask = threadOf('w/T-1', { events: [askAt('s1', '2026-10-23T09:40:00Z', { data: { text: 'Look at my PR', routed } })], fromAsk: 's1' }).find((m) => m.kind === 'ask');
  assert.deepEqual([ask.via, ask.by, ask.link], ['slack', 'Pete', 'https://acme.slack.com/archives/D1/p1']);
});

// docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md
test("a routed ask's thread opens with a blue status line naming where it came from and the router's reason, above the ask", () => {
  const routed = { reason: 'checkout is the shop', via: 'slack', by: 'Maya', link: 'https://slack.com/archives/D1/p1', at: '2026-10-23T09:39:59Z' };
  const arrived = askAt('b1', '2026-10-23T09:40:00Z', { data: { text: 'The checkout 500s', routed } });
  const msgs = threadOf('w/T-1', { events: [arrived], fromAsk: 'b1' });
  assert.deepEqual(msgs.map(({ who, kind, line, text, link, ts }) => [who, kind, line, text, link, ts]), [
    ['claude', 'hub', 'ask-routed', 'Routed here from Slack: checkout is the shop', 'https://slack.com/archives/D1/p1', '2026-10-23T09:39:59Z'],
    ['love', 'ask', undefined, 'The checkout 500s', undefined, '2026-10-23T09:40:00Z'],
  ]);
  assert.equal(msgs[0].mark, 'ask-link');
  assert.equal(threadOf('w/T-1', { events: [askAt('b2', '2026-10-23T09:40:00Z')], fromAsk: 'b2' }).length, 1, 'an ask the router never saw has no routed line');
  const handed = askAt('b3', '2026-10-23T09:41:00Z', { data: { text: 'Retry checkout', routed: { reason: 'checkout fix named this board', via: 'handoff', by: 'checkout fix', at: '2026-10-23T09:40:59Z' } } });
  assert.equal(threadOf('w/T-2', { events: [handed], fromAsk: 'b3' })[0].text, 'Routed here from an external session: checkout fix named this board');
  const typed = askAt('b4', '2026-10-23T09:42:00Z', { data: { text: 'Retry checkout', routed: { reason: 'checkout is the shop', via: 'hub', by: 'love', at: '2026-10-23T09:41:59Z' } } });
  assert.equal(threadOf('w/T-3', { events: [typed], fromAsk: 'b4' })[0].text, 'Routed here from the hub: checkout is the shop');
  // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
  const passed = askAt('b5', '2026-10-23T09:43:00Z', { data: { text: 'Retry checkout', routed: { reason: 'next best', via: 'slack', by: 'Maya', at: '2026-10-23T09:42:59Z', passed: [{ route: 'shop', reason: 'not checkout' }, { route: 'web', reason: 'not this repo' }] } } });
  const [line] = threadOf('w/T-4', { events: [passed], fromAsk: 'b5' });
  assert.deepEqual([line.line, line.text, line.tone], ['ask-passed-on', 'Passed on by /web: not this repo', 'blue'], 'a passed-on ask names the last board that passed and why');
});

// docs/adr/2026-12-15-1500-a-sessions-ask-is-drawn-as-an-external-sessions-message.md
test("an ask a session handed off reads as an External session's message, not the owner's or the orchestrator's", () => {
  const at = '2026-10-23T09:40:00Z';
  const routedAsk = (routed, data = {}) => askAt('s1', at, { data: { text: 'Retry checkout', routed: { reason: 'r', at, ...routed }, ...data } });
  const message = (e) => threadOf('w/T-1', { events: [e], fromAsk: 's1' }).find((m) => m.kind === 'ask');
  const drawn = (e) => { const { who, by, asked } = message(e); return [who, by, asked]; };
  assert.deepEqual(drawn(routedAsk({ via: 'handoff', by: 'checkout fix' })), ['external', 'External session · checkout fix', undefined]);
  assert.deepEqual(drawn(routedAsk({ via: 'handoff', by: 'a session' })), ['external', 'External session', undefined], 'a handoff given no label');
  assert.deepEqual(drawn(routedAsk({ via: 'external', by: 'External session' }, { asked: { by: 'external' } })), ['external', 'External session', undefined]);
  assert.deepEqual(drawn(routedAsk({ via: 'hub', by: 'love' })), ['love', undefined, undefined]);
  assert.deepEqual(drawn(askAt('s1', at, { data: { text: 'Retry checkout' } })), ['love', undefined, undefined], 'an ask the owner typed');
  assert.equal(threadOf('w/T-1', { events: [routedAsk({ via: 'external' }, { asked: { by: 'external' } })], fromAsk: 's1' }).find((m) => m.line === 'ask-routed').text, 'Routed here from an external session: r');
  // A moved ask carries its route with no reason, so it has no routed line.
  const moved = askAt('s1', at, { data: { text: 'Retry checkout', from: { route: 'orch', id: 'e2' }, routed: { via: 'handoff', by: 'checkout fix' } } });
  assert.deepEqual(threadOf('w/T-1', { events: [moved], fromAsk: 's1' }).map((m) => m.line || m.who), ['handed-from', 'external']);
});

test("a session's New ask names External session on its New strip entry, outside the Orchestrator group", () => {
  const at = '2026-10-23T09:40:00Z';
  const ask = askAt('s1', at, { data: { text: 'Retry checkout', routed: { reason: 'r', via: 'handoff', by: 'checkout fix', at } } });
  const card = askBoard([ask], { items: [{ id: 'T-1', title: 'Retry', from_ask: 's1', lane: 'todo' }] }).items.find((i) => i.key === 'w/T-1');
  assert.deepEqual([card.ask.by, card.ask.asked], ['External session · checkout fix', undefined]);
});

test("the owner's reply on a Done ask's card, sent on the card or the ask's old key, waits and works like a work item's thread message, and leaves the card in Done", () => {
  const ask = askAt('a1', '2026-10-23T09:00:00Z', { reply: { html: 'Yes.' } });
  const working = { m1: '2026-10-23T10:01:00Z' };
  const items = [{ id: 'T-1', title: 'a1 first line', from_ask: 'a1', answered_at: '2026-10-23T09:05:00Z', lane: 'done', closed_at: '2026-10-23T09:30:00Z' }];
  for (const key of ['w/T-1', 'ask:a1']) {
    const msg = { id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key, text: 'One more thing' }, reply: null };
    const msgs = threadOf('w/T-1', { events: [ask, msg], working, fromAsk: 'a1' });
    assert.deepEqual(msgs.map(({ eventId, state }) => [eventId, state]), [['a1', 'replied'], ['m1', 'working']]);
    const b = askBoard([ask, msg], { working, items, topic: { key: 'w/T-1', since: working.m1 } });
    const item = b.items.find((i) => i.key === 'w/T-1');
    assert.deepEqual([item.lane, item.reopened, item.working, item.threadCount, b.working], ['done', false, true, 2, 1]);
  }
});

test("the board lists the cards Claude answered before they were sorted, newest Claude line first, leaving out New, sorted and folded asks' cards", () => {
  const events = [
    askAt('a1', '2026-10-23T08:00:00Z', { reply: { html: 'No.', at: '2026-10-23T08:10:00Z' } }),
    askAt('a2', '2026-10-23T09:00:00Z'),
    askAt('a3', '2026-10-23T09:30:00Z', { reply: { html: 'Building it.', at: '2026-10-23T09:40:00Z' } }),
    askAt('a4', '2026-10-23T10:00:00Z', { reply: { html: 'On it.', at: '2026-10-23T10:05:00Z' } }),
    askAt('a5', '2026-10-23T10:30:00Z'),
  ];
  const threads = {
    'ask:a1': [{ ts: '2026-10-23T11:20:00Z', who: 'claude', text: 'More on that.' }, { ts: '2026-10-23T11:30:00Z', who: 'claude', kind: 'status', text: 'Checking' }],
    'w/T-5': [{ ts: '2026-10-23T10:40:00Z', who: 'claude', text: 'Yes, it is.' }],
  };
  const b = buildBoard({
    fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), events, threads, askLinks: { a4: 'w/A1' },
    files: [{ slug: 'w', itemFile: { items: [{ id: 'A1', title: 'One', lane: 'progress' },
      { id: 'T-1', title: 'a1 first line', from_ask: 'a1', answered_at: '2026-10-23T08:10:00Z' }, { id: 'T-2', title: 'a2 first line', from_ask: 'a2' },
      { id: 'A2', title: 'Two', lane: 'progress', from_ask: 'a3', phase: 'grilling' }, { id: 'T-5', title: 'a5 first line', from_ask: 'a5', answered_at: '2026-10-23T10:40:00Z' }] } }],
  });
  assert.deepEqual(b.answers, [
    { key: 'w/T-1', id: 'T-1', text: 'a1 first line', at: '2026-10-23T11:20:00Z' },
    { key: 'w/T-5', id: 'T-5', text: 'a5 first line', at: '2026-10-23T10:40:00Z' },
  ]);
});

test("with auto-merge off an approved, green, clean PR waits on the owner's Merge, reads merging until Claude writes after it, and with it on waits on monitor", () => {
  const clean = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const card = ({ pr = clean, autoMerge, events = [], threads = {}, item = {} } = {}) => buildBoard({
    fromWaves: false, autoMerge, events, threads, prs: { 'o/r#7': pr },
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], ...item }] } }],
  });
  const off = card();
  const it = off.items[0];
  assert.deepEqual([it.lane, it.waitsOn, it.merging, it.next, it.action, resolvedByOf(it.action)], ['review', 'merge', false, 'Approved and green: tap Merge', { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }, 'merge']);
  assert.deepEqual(needsAnswer(off).items, [{ kind: 'Action needed', text: 'A1: One · Merge', url: '#selectedCard=w%2FA1' }]);
  for (const pr of [{ ...clean, mergeStateStatus: 'BLOCKED' }, { ...clean, checks: { state: 'pending' } }, { ...clean, reviewDecision: 'REVIEW_REQUIRED' }]) {
    assert.equal(card({ pr }).items[0].action, null, JSON.stringify(pr));
  }
  assert.equal(card({ pr: { ...clean, mergeStateStatus: 'BLOCKED' } }).items[0].next, 'Approved, Merge shows once CI and the merge state allow');
  assert.equal(card({ item: { held: true, prs: undefined } }).items[0].action, null);
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: In Review the
  // owner's block still reads, and holds the Merge.
  const inReview = card({ item: { held: true, pick_up_at: '2026-11-05T17:00:00.000Z' } }).items[0];
  assert.deepEqual([inReview.lane, inReview.ownerBlock, inReview.blocked, inReview.action?.kind === 'merge'], ['review', { until: '2026-11-05T17:00:00.000Z' }, true, false]);
  const doneHeld = card({ item: { held: true, lane: 'done', prs: undefined } }).items[0];
  assert.deepEqual([doneHeld.lane, doneHeld.ownerBlock], ['done', null]);
  assert.equal(card({ item: { manual_steps: ['Run the backfill'] } }).items[0].action.kind, 'steps');

  const tapped = [{ id: 'm1', ts: '2026-10-29T10:00:00Z', kind: 'card-merge', data: { key: 'w/A1' } }];
  const merging = card({ events: tapped, threads: { 'w/A1': [{ ts: '2026-10-29T10:01:00Z', who: 'claude', kind: 'status', text: 'Merging' }] } }).items[0];
  assert.deepEqual([merging.lane, merging.merging, merging.action, merging.next, resolvedByOf(merging.action)], ['review', true, null, 'Merging', null]);
  const declined = card({ events: tapped, threads: { 'w/A1': [{ ts: '2026-10-29T10:02:00Z', who: 'claude', text: 'Not merged: a commit after the approval changes behaviour' }] } }).items[0];
  assert.deepEqual([declined.merging, declined.action?.kind], [false, 'merge']);
  const merged = card({ events: tapped, pr: { ...clean, state: 'MERGED' } }).items[0];
  assert.deepEqual([merged.lane, merged.merging, merged.action], ['done', false, null]);

  const on = card({ autoMerge: true }).items[0];
  assert.deepEqual([on.lane, on.waitsOn, on.merging, on.action, on.next], ['review', 'merge', false, null, 'Approved, merges once CI and the merge state allow']);
  assert.equal(card({ autoMerge: true, item: { manual_steps: ['Run the backfill'] } }).items[0].action.kind, 'steps');
});

// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
test("a ready PR on a card no reviewer is on waits on the merge with no approval: Merge once green and clean, or Auto-merge's; a reviewer on the board waits for their approval", () => {
  const ready = { state: 'OPEN', isDraft: false, reviewDecision: null, mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const card = ({ pr = ready, autoMerge, reviewers } = {}) => buildBoard({
    fromWaves: false, autoMerge, reviewers, prs: { 'o/r#7': pr },
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }] }] } }],
  }).items[0];
  const off = card();
  assert.deepEqual([off.lane, off.waitsOn, off.next, off.action], ['review', 'merge', 'Ready and green: tap Merge', { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }]);
  const pending = card({ pr: { ...ready, checks: { state: 'pending' } } });
  assert.deepEqual([pending.waitsOn, pending.next, pending.action], ['merge', 'Ready, Merge shows once CI and the merge state allow', null]);
  assert.equal(card({ pr: { ...ready, reviewDecision: 'CHANGES_REQUESTED' } }).action, null);
  const auto = card({ autoMerge: true });
  assert.deepEqual([auto.waitsOn, auto.next, auto.action], ['merge', 'Ready, merges once CI and the merge state allow', null]);
  const reviewed = card({ reviewers: [{ name: 'Ann', github: 'ann' }] });
  assert.deepEqual([reviewed.waitsOn, reviewed.next, reviewed.action], ['reviewers', 'Waiting for PR reviewers', null]);
});

// The board records a merge on the card (merged_at), and the hub's read of the PR can still say open after it.
test('a reopened card whose PRs have all merged offers no Merge and no merge Next, blocked or not; one PR still open keeps its Merge', () => {
  const at = (m) => `2026-12-07T10:${String(m).padStart(2, '0')}:00.000Z`;
  const open = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const back = { lane: 'review', lane_at: at(5), closed_at: at(1), reopened_at: at(5) };
  const card = (item, prs) => buildBoard({
    fromWaves: true, branch: 'trunk', prs,
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', ...back, ...item }, { id: 'B2', title: 'Two' }] } }],
  }).items.find((i) => i.id === 'A1');
  const prs = [{ number: 7, merged_at: at(1) }, { number: 8, merged_at: at(2) }];
  const reads = { github: { 'o/r#7': { ...open, state: 'MERGED', mergedAt: at(1) }, 'o/r#8': { ...open, state: 'MERGED', mergedAt: at(2) } }, stale: { 'o/r#7': open, 'o/r#8': open }, none: {} };
  for (const [read, ghs] of Object.entries(reads)) {
    for (const item of [{ prs }, { prs, deps: ['B2'] }, { prs, blocked_until: 'the API ships' }]) {
      const it = card(item, ghs);
      const was = `${read} ${JSON.stringify(item)}`;
      assert.deepEqual([it.lane, it.mergeBlocked], ['review', null], was);
      assert.notEqual(it.waitsOn, 'merge', was);
      assert.notEqual(it.action?.kind, 'merge', was);
      assert.doesNotMatch(String(it.next ?? ''), /merge/i, was);
    }
  }
  const oneOpen = card({ prs: [{ number: 7, merged_at: at(1) }, { number: 8 }] }, { 'o/r#7': open, 'o/r#8': open });
  assert.deepEqual([oneOpen.waitsOn, oneOpen.action?.kind], ['merge', 'merge']);
});

// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md
test('a blocked card waiting on its Merge stays In Review with no Action needed, its Merge disabled and naming what blocks it', () => {
  const clean = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const card = (item, { autoMerge } = {}) => buildBoard({
    fromWaves: true, autoMerge, branch: 'trunk', prs: { 'o/r#7': clean },
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', ...item }, { id: 'B2', title: 'Two' }] } }],
  }).items.find((i) => i.id === 'A1');
  const byDep = card({ prs: [{ number: 7 }], deps: ['B2'] });
  assert.deepEqual([byDep.lane, byDep.waitsOn, byDep.action, byDep.mergeBlocked, byDep.next], ['review', 'merge', null, 'Blocked by B2', 'Merges once unblocked']);
  const held = card({ branch: 'A1', merge_ready: { branch: 'A1', at: '2026-11-04T10:00:00Z' }, deps: ['B2'], blocked_until: 'the API ships' }, { autoMerge: true });
  assert.deepEqual([held.lane, held.action, held.mergeBlocked], ['review', null, 'Blocked by B2 and until the API ships']);
  const free = card({ prs: [{ number: 7 }] });
  assert.deepEqual([free.action?.kind, free.mergeBlocked], ['merge', null]);
});

test("a verified branch held for the owner's Merge waits In Review on it with Merge, Auto-merge on or not, reads merging from the tap until Claude writes, and is Done once it lands", () => {
  const heldAt = '2026-11-04T10:00:00Z';
  const card = ({ item = {}, autoMerge, threads = {}, agents = {} } = {}) => buildBoard({
    fromWaves: true, autoMerge, threads, branch: 'trunk',
    files: [{ slug: 'w', agents, itemFile: { items: [{ id: 'A1', title: 'One', branch: 'A1', merge_ready: { branch: 'A1', at: heldAt }, ...item }] } }],
  }).items[0];
  for (const autoMerge of [false, true]) {
    const it = card({ autoMerge });
    assert.deepEqual([it.lane, it.waitsOn, it.next, it.action, resolvedByOf(it.action), it.pr], ['review', 'merge', 'Verified: tap Merge to land it on trunk', { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }, 'merge', null]);
    assert.deepEqual(it.mergeReady, { branch: 'A1', at: heldAt, base: 'trunk' });
  }
  assert.equal(card({ item: { manual_steps: ['Run the backfill'] } }).action.kind, 'merge');
  const tapped = { branch: 'A1', at: heldAt, tapped: '2026-11-04T11:00:00Z' };
  const merging = card({ item: { merge_ready: tapped } });
  assert.deepEqual([merging.merging, merging.action, merging.next], [true, null, 'Merging']);
  const queued = card({ item: { merge_ready: tapped }, threads: { 'w/A1': [{ ts: '2026-11-04T11:00:30Z', who: 'claude', kind: 'hub', line: 'land-waiting', text: 'Waiting for #210 to land', pid: process.pid }] } });
  assert.deepEqual([queued.merging, queued.action, queued.next], [true, null, 'Merging · waiting for #210 to land']);
  const refused = card({ item: { merge_ready: tapped }, threads: { 'w/A1': [{ ts: '2026-11-04T11:01:00Z', who: 'claude', kind: 'hub', line: 'land-failed', text: 'Not merged: main moved' }] } });
  assert.deepEqual([refused.merging, refused.action?.kind], [false, 'merge']);
  const handedOff = card({ item: { merge_ready: tapped }, threads: { 'w/A1': [
    { ts: '2026-11-04T11:01:00Z', who: 'claude', kind: 'hub', line: 'lander-handoff', text: 'Not merged yet: rebase conflicts' },
  ] } });
  assert.deepEqual([handedOff.merging, handedOff.action], [true, null]);
  // docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md: the lander stays In Review; a
  // builder changing the branch's code moves it.
  const landing = card({ item: { merge_ready: tapped }, agents: { A1: { main: { kind: 'claude', label: 'Lander', started: '2026-11-04T11:02:00Z' } } } });
  assert.deepEqual([landing.lane, landing.waitsOn, landing.action], ['review', 'builder', null]);
  const fixing = card({ item: { merge_ready: tapped }, agents: runningBuilders('A1') });
  assert.deepEqual([fixing.lane, fixing.waitsOn, fixing.action], ['progress', 'builder', null]);
  const done = card({ item: { lane: 'done' } });
  assert.deepEqual([done.lane, done.mergeReady, done.action], ['done', null, null]);
});

test("a merge-ready card keeps its place in In Review through a Merge tap, a Waiting line, a lander and a thread message", () => {
  const held = (id, arrived) => ({ id, title: id, branch: id, created: arrived, review_since: arrived, merge_ready: { branch: id, at: '2026-11-04T20:00:00Z' } });
  const build = (a = {}, threads = {}, agents = {}) => buildBoard({
    fromWaves: true, branch: 'trunk', threads, now: Date.parse('2026-11-05T00:00:00Z'),
    files: [{ slug: 'w', agents, itemFile: { items: [{ ...held('A', '2026-11-04T08:00:00.000Z'), ...a }, held('B', '2026-11-04T09:00:00.000Z')] } }],
  });
  const order = (b) => b.items.map((i) => i.id);
  const before = build();
  assert.deepEqual(order(before), ['A', 'B']);
  const after = build(
    { merge_ready: { branch: 'A', at: '2026-11-04T22:00:00Z', tapped: '2026-11-04T22:30:00Z' } },
    { 'w/A': [
      { ts: '2026-11-04T22:30:10Z', who: 'claude', kind: 'hub', line: 'land-waiting', text: 'Waiting for #210 to land' },
      { ts: '2026-11-04T23:00:00Z', who: 'owner', text: 'one more thing' },
    ] },
    { lander: { kind: 'lander', started: '2026-11-04T23:10:00Z' } },
  );
  assert.deepEqual(order(after), ['A', 'B']);
  const times = (b) => { const a = b.items.find((i) => i.id === 'A'); return [a.sortAt, a.laneSince]; };
  assert.deepEqual(times(after), times(before));
  assert.deepEqual(times(after), ['2026-11-04T08:00:00.000Z', '2026-11-04T08:00:00.000Z']);
});

test("an unstarted Todo card that waits on nothing from the owner can Build, a blocked one too, which the idle pull skips", () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which way?', options: [{ id: 'A', label: 'One' }] };
  const card = ({ item = {}, events = [], threads = {}, owner = {}, agents = {}, dep } = {}) => buildBoard({
    fromWaves: false, events, threads, owner, prs: {},
    files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', ...item }, ...(dep ? [{ id: 'A2', title: 'Two', status: dep }] : []), { id: 'ENG-1', title: 'Later', created: '2026-10-22T00:00:00Z', parent: 'A1' }] } }],
  });
  const one = (b) => b.items.find((i) => i.id === 'A1');
  const fresh = card();
  assert.deepEqual([one(fresh).lane, one(fresh).buildable, one(fresh).action, one(fresh).refusal], ['todo', true, null, null]);
  // A follow-up builds like any card (docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md).
  assert.equal(fresh.items.find((i) => i.id === 'ENG-1').buildable, true);
  assert.deepEqual(needsAnswer(fresh).items, []);
  const blocked = card({ item: { deps: ['A2'] }, dep: 'building' });
  assert.equal(one(blocked).buildable, true);
  assert.equal(pullOf(blocked.items).pullable.includes('w/A1'), false);
  assert.equal(one(card({ item: { deps: ['A2'] }, dep: 'done' })).buildable, true);
  const asking = one(card({ owner: { items: [q] } }));
  assert.deepEqual([asking.lane, asking.action.kind, asking.buildable], ['todo', 'questions', false]);
  assert.equal(one(card({ item: { held: true } })).buildable, true);
  assert.equal(one(card({ agents: runningBuilders('A1') })).buildable, false);
  assert.equal(one(card({ item: { lane: 'done' } })).buildable, false);

  // A prototype answer with no take picked leaves the card unready to build and prototyping again; a pick, note or not, makes it ready (docs/adr/2026-11-03-1646-a-prototype-answer-with-no-pick-prototypes-again.md).
  const takes = { id: 'p1', topic: 'item:w/A1', question: 'Which take?', url: 'prototype-x.html?q=p1', options: [{ id: 'A', label: 'One' }, { id: 'B', label: 'Two' }] };
  const answer = (n, choice, note) => ({ id: `a${n}`, ts: `2026-10-23T10:0${n}:00Z`, kind: 'owner-answer', data: { id: 'p1', choice, note }, reply: null });
  const unpicked = card({ owner: { items: [takes] }, events: [answer(1, 'A', ''), answer(2, null, 'Neither: try a darker moon')] });
  assert.deepEqual([one(unpicked).lane, one(unpicked).next, one(unpicked).action, one(unpicked).phase], ['todo', PROTOTYPE_AGAIN, null, 'prototyping']);
  // Its phase keeps the pull off it even where the stored one reads ready.
  assert.equal(one(card({ item: { phase: 'ready' }, owner: { items: [takes] }, events: [answer(2, null, 'Neither')] })).phase, 'prototyping');
  const picked = card({ owner: { items: [takes] }, events: [answer(2, null, 'Neither'), answer(3, 'B', 'but with the moon on the left')] });
  assert.deepEqual([one(picked).buildable, one(picked).next, one(picked).phase], [true, null, 'new']);
  // A prototype request on any of the card's questions is its newest input the same way, until the next round's pick
  // (docs/adr/2026-11-03-1803-a-question-asked-for-a-prototype-is-resolved.md).
  const plain = { id: 'q0', topic: 'item:w/A1', question: 'Where?', options: [{ id: 'A', label: 'Top' }], resolved: 'Prototype requested', resolved_at: '2026-10-23T10:04:01Z' };
  const request = { id: 'r4', ts: '2026-10-23T10:04:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'q0', note: 'on a phone', choice: 'A' }, reply: null };
  const asked = card({ owner: { items: [plain, takes] }, events: [answer(3, 'B', ''), request] });
  assert.deepEqual([one(asked).next, one(asked).phase], [PROTOTYPE_AGAIN, 'prototyping']);
  // The request's round is a question naming q0 in round_of, so its pick settles q0's chain.
  const round = { ...takes, round_of: 'q0', round: 1 };
  const next = card({ owner: { items: [plain, round] }, events: [request, answer(5, 'B', '')] });
  assert.deepEqual([one(next).buildable, one(next).phase], [true, 'new']);
});

// docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md
test("noTakePicked reads each prototype question's chain of rounds on its own: a pick on one topic leaves another topic's no-pick unpicked", () => {
  const proto = (id, topic, more = {}) => ({ id, topic: 'item:w/A1', question: `${topic}?`, url: `prototype-${topic}.html?q=${id}`, options: [{ id: 'A', label: 'One' }, { id: 'B', label: 'Two' }], ...more });
  const answer = (n, id, choice, note = '') => ({ id: `a${n}`, ts: `2026-11-14T10:0${n}:00Z`, kind: 'owner-answer', data: { id, choice, note } });
  const unpicked = (items, events, requests = []) => noTakePicked(items.map((q) => ownerQuestion(q, events, requests)), 'w/A1');
  const footer = proto('foot', 'foot'), header = proto('head', 'head'), header2 = proto('head-2', 'head-2', { round_of: 'head', round: 2 });
  // The footer's no-pick is older than the header's pick, yet the footer's chain is still unpicked.
  assert.deepEqual(unpicked([footer, header], [answer(1, 'foot', null, 'Neither:  try   bolder'), answer(2, 'head', 'B')]), { id: 'foot', note: 'Neither: try bolder' });
  assert.equal(unpicked([footer, header], [answer(1, 'foot', null, 'Neither'), answer(2, 'head', 'B'), answer(3, 'foot', 'A')]), null);
  // A chain's newest input is its newest round's: the header's next round picked B, so only the footer is left.
  assert.equal(unpicked([header, header2], [answer(1, 'head', null, 'Neither'), answer(2, 'head-2', 'B')]), null);
  assert.deepEqual(unpicked([footer, header, header2], [answer(1, 'head', null, 'Neither'), answer(2, 'foot', null, 'Bolder'), answer(3, 'head-2', 'B')]), { id: 'foot', note: 'Bolder' });
  // With several chains unpicked, the newest input names the one returned.
  assert.deepEqual(unpicked([footer, header], [answer(1, 'foot', null, 'Bolder'), answer(2, 'head', null, 'Lower')]), { id: 'head', note: 'Lower' });
  // A prototype request on a plain question is that question's chain.
  const plain = { id: 'where', topic: 'item:w/A1', question: 'Where?', options: [{ id: 'A', label: 'Top' }] };
  const request = { id: 'r4', ts: '2026-11-14T10:04:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'where', note: 'on a phone' } };
  assert.deepEqual(unpicked([plain, header], [answer(5, 'head', 'A')], [request]), { id: 'where', note: 'on a phone' });
});

// docs/adr/2026-11-15-0110-an-implement-tap-stops-the-card-s-planners-and-stages-it.md
test("a question skipped by an Implement tap ends its prototype chain, so the card is buildable, until a request after the tap prototypes again", () => {
  const proto = (id, more = {}) => ({ id, topic: 'item:w/A1', question: 'Sheet?', url: `prototype-sheet.html?q=${id}`, options: [{ id: 'A', label: 'One' }, { id: 'B', label: 'Two' }], ...more });
  const request = (ts) => ({ id: `r${ts}`, ts, kind: 'prototype-request', data: { key: 'w/A1', question: 'sheet', note: 'again' } });
  const skip = { resolved: 'Skipped: you tapped Implement', resolved_at: '2026-11-14T22:55:00Z' };
  const unpicked = (items, requests) => noTakePicked(items.map((q) => ownerQuestion(q, [], requests)), 'w/A1');
  // T-154's case: round 1 has the owner's request for another round; round 2's question was skipped by the tap.
  const round1 = proto('sheet', { resolved: 'Prototype requested', resolved_at: '2026-11-14T22:00:00Z' });
  const round2 = proto('sheet-2', { round_of: 'sheet', round: 2 });
  assert.equal(unpicked([round1, { ...round2 }], [request('2026-11-14T22:00:00Z')]).id, 'sheet');
  assert.equal(unpicked([round1, { ...round2, ...skip }], [request('2026-11-14T22:00:00Z')]), null);
  // A request still waiting for its round, skipped on the question that carries it.
  assert.equal(unpicked([{ ...proto('sheet'), ...skip }], [request('2026-11-14T22:00:00Z')]), null);
  // A request made after the tap is the chain's newest input again.
  assert.equal(unpicked([{ ...proto('sheet'), ...skip }], [request('2026-11-14T23:00:00Z')]).id, 'sheet');
  // A no-pick answer before the tap, on a question the tap skipped.
  const neither = { id: 'a1', ts: '2026-11-14T22:30:00Z', kind: 'owner-answer', data: { id: 'sheet', choice: null, note: 'Neither' } };
  assert.equal(noTakePicked([ownerQuestion(proto('sheet'), [neither])], 'w/A1').id, 'sheet');
  assert.equal(noTakePicked([ownerQuestion({ ...proto('sheet'), ...skip }, [neither])], 'w/A1'), null);
});

// docs/adr/2026-12-04-0200-a-moot-note-ends-a-prototype-round-unpicked.md
test("a prototype question closed as moot ends its chain and reads its round settled: the topic is resolved with nothing open, until an input after the close prototypes again", () => {
  const proto = (id, more = {}) => ({ id, topic: 'item:w/A1', question: 'Sheet?', url: `prototype-sheet.html?q=${id}`, options: [{ id: 'A', label: 'One' }, { id: 'B', label: 'Two' }], ...more });
  const round1 = proto('sheet', { resolved: 'Answered with a note', resolved_at: '2026-12-04T08:00:01Z' });
  const round2 = proto('sheet-2', { round_of: 'sheet', round: 2 });
  const moot = { resolved: 'Moot: you chose another shape.', resolved_at: '2026-12-04T09:00:00Z', moot_at: '2026-12-04T09:00:00Z' };
  const neither = { id: 'a1', ts: '2026-12-04T08:00:00Z', kind: 'owner-answer', data: { id: 'sheet', choice: null, note: 'Neither' } };
  const unpicked = (items, requests = []) => noTakePicked(items.map((q) => ownerQuestion(q, [neither], requests)), 'w/A1');
  assert.equal(unpicked([round1, round2]).id, 'sheet');
  assert.equal(unpicked([round1, { ...round2, ...moot }]), null);
  const later = { id: 'r1', ts: '2026-12-04T10:00:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'sheet-2', note: 'again' } };
  assert.equal(unpicked([round1, { ...round2, ...moot }], [later]).id, 'sheet-2');
  // The input stays the chain's newest once its question is resolved again.
  assert.equal(unpicked([round1, { ...round2, ...moot, resolved: 'Answered with a note', resolved_at: '2026-12-04T10:00:01Z' }], [later]).id, 'sheet-2');
  const topic = buildBoard({ fromWaves: false, events: [neither], threads: {}, prs: {}, now: Date.parse('2026-12-04T10:00:00Z'), owner: { items: [round1, { ...round2, ...moot }] },
    files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One' }] } }] }).ownerTopics.find((t) => t.id === 'item:w/A1');
  assert.deepEqual([topic.state, topic.open, topic.round], ['resolved', 0, null]);
});

test("a Build the board started is In Progress reading starting until its builder's first status line, and a refused one stays in Todo with its reason while that is the card's newest line", () => {
  const card = ({ item = {}, threads = {}, agents = {} } = {}) => buildBoard({
    fromWaves: false, events: [], threads, owner: {}, prs: {}, now: Date.parse('2026-10-29T10:05:00Z'),
    files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', ...item }] } }],
  }).items[0];
  const tapped = { A1: { main: { label: 'Opus builder', kind: 'opus', started: '2026-10-29T10:00:00Z', dispatched: 'tap' } } };
  const starting = card({ item: { lane: 'progress' }, agents: tapped });
  assert.deepEqual([starting.lane, starting.buildable, starting.builder.progress, starting.builder.at], ['progress', false, null, '2026-10-29T10:00:00Z']);
  assert.equal('waiting' in starting.builder, false);
  const line = { ts: '2026-10-29T10:01:00Z', who: 'claude', kind: 'status', phase: 'reading', text: 'Reading: the notes' };
  const going = card({ item: { lane: 'progress' }, agents: tapped, threads: { 'w/A1': [line] } });
  assert.equal(going.builder.progress, 'Reading · the notes');
  // A tap-opened main record and an agent started under another name read the same: starting, then the first line.
  const other = { A1: { ...tapped.A1, codex: { kind: 'codex', started: '2026-10-29T10:02:00Z' } } };
  assert.equal(card({ item: { lane: 'progress' }, agents: other }).builder.progress, null);

  const refused = { ts: '2026-10-29T10:00:00Z', who: 'claude', kind: 'hub', line: 'build-refused', text: "Couldn't start the build: it's held. Resume it, then tap Build." };
  const held = card({ item: { held: true }, threads: { 'w/A1': [refused] } });
  assert.deepEqual([held.lane, held.refusal], ['todo', refused.text]);
  const after = card({ threads: { 'w/A1': [refused, { ts: '2026-10-29T10:03:00Z', who: 'love', text: 'Resumed.' }] } });
  assert.deepEqual([after.lane, after.refusal, after.buildable], ['todo', null, true]);
  const status = card({ threads: { 'w/A1': [refused, { ...line, ts: '2026-10-29T10:03:00Z' }] } });
  assert.equal(status.refusal, refused.text);
  assert.equal(card({ item: { lane: 'progress' }, agents: tapped, threads: { 'w/A1': [refused] } }).refusal, null);
});

test("a card-done moves a card to Done and unblocks dependents at once, unless the card moved lanes after it, and an owner message or question after it leaves it in Done until the owner's Reopen, a merged card too", () => {
  const close = (key, ts) => ({ id: 'c' + ts, ts, kind: 'card-done', data: { key }, reply: null });
  const doneAt = '2026-10-23T11:20:00Z';
  const items = [
    { id: 'A1', title: 'One', lane: 'progress' },
    { id: 'A2', title: 'Two', lane: 'progress', lane_at: doneAt },
    { id: 'A3', title: 'Three' },
    { id: 'A4', title: 'Four', lane: 'done', lane_at: doneAt, closed_at: doneAt },
    { id: 'A5', title: 'Five', deps: ['A1'] },
    { id: 'A6', title: 'Six', deps: ['A4'] },
    { id: 'A7', title: 'Seven', lane: 'done', lane_at: doneAt, closed_at: doneAt, prs: [{ repo: 'o/r', number: 9, merged_at: doneAt }] },
    { id: 'A8', title: 'Eight', lane: 'done', lane_at: doneAt, closed_at: doneAt },
  ];
  const events = [close('w/A1', '2026-10-23T11:00:00Z'), close('w/A2', '2026-10-23T11:10:00Z'), close('w/A4', '2026-10-23T11:10:00Z')];
  const snapshot = { fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files: [{ slug: 'w', agents: runningBuilders('A1', 'A2'), itemFile: { items } }] };
  assert.deepEqual(buildBoard(snapshot).items.find((i) => i.id === 'A5').blockedBy, [{ key: 'w/A1', ref: 'A1', lane: 'progress' }]);
  const b = buildBoard({ ...snapshot, events });
  const cards = Object.fromEntries(b.items.map((i) => [i.id, [i.lane, i.finishable]]));
  assert.deepEqual(cards, {
    A1: ['done', false], A2: ['progress', true], A3: ['todo', true], A4: ['done', false], A5: ['todo', true], A6: ['todo', true], A7: ['done', false], A8: ['done', false],
  });
  const closed = b.items.find((i) => i.id === 'A1');
  assert.deepEqual([closed.closedAt, closed.action, closed.next, closed.holdable], ['2026-10-23T11:00:00Z', null, null, false]);
  assert.equal(b.items.find((i) => i.id === 'A2').storedLane, 'progress');
  assert.deepEqual(b.items.find((i) => i.id === 'A5').blockedBy, []);

  const msg = (key, ts) => ({ id: `m-${key}-${ts}`, ts, kind: 'item-message', data: { key, text: 'One more thing' }, reply: null });
  const said = { ...snapshot, events: [...events, msg('w/A4', '2026-10-23T11:15:00Z'), msg('w/A4', '2026-10-23T11:30:00Z'), msg('w/A7', '2026-10-23T11:30:00Z')],
    owner: { items: [{ id: 'q1', topic: 'item:w/A8', question: 'Which?', options: [{ id: 'a', label: 'A' }], asked_at: '2026-10-23T11:30:00Z' }] } };
  const card = (s, id) => buildBoard(s).items.find((i) => i.id === id);
  // docs/adr/2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md: a message stays a
  // message, answered from Done, which the thread reads as a reply waiting.
  for (const id of ['A4', 'A7']) {
    const stays = card(said, id);
    assert.deepEqual([stays.lane, stays.reopened, stays.waits[0]?.kind, stays.closedAt], ['done', false, 'reply', doneAt], id);
  }
  assert.deepEqual(card({ ...said, threads: { 'w/A4': [{ ts: '2026-10-23T11:40:00Z', who: 'claude', text: 'Done that.' }] } }, 'A4').waits, []);
  // Only the Reopen, which stores In Review with reopened_at, takes it out of Done.
  const reopen = (s) => ({ ...s, files: [{ ...s.files[0], itemFile: { items: items.map((i) => (['A4', 'A7', 'A8'].includes(i.id) ? { ...i, lane: 'review', lane_at: '2026-10-23T11:12:00Z', reopened_at: '2026-10-23T11:12:00Z' } : i)) } }] });
  const state = (s, id) => (({ lane, waitsOn, closedAt, action, next }) => [lane, waitsOn, closedAt, action?.kind ?? null, next])(card(s, id));
  // docs/adr/2026-11-09-1804-in-progress-means-a-builder-runs.md: the reply waits on the orchestrator in In Review.
  const reopened = reopen(said);
  assert.deepEqual(state(reopened, 'A4'), ['review', null, null, null, 'Your reply waits on the orchestrator']);
  assert.deepEqual(orchestratorWaits(buildBoard(reopened)).filter((w) => w.key === 'w/A4').map((w) => [w.kind, w.since, w.next]), [['reply', '2026-10-23T11:30:00Z', "Act on the owner's reply: answer it in the thread, or act and let the action's line answer it"]]);
  assert.deepEqual(card(said, 'A6').blockedBy, []);
  assert.deepEqual(state(reopened, 'A7'), ['review', null, null, null, 'Your reply waits on the orchestrator']);
  assert.equal(card(reopened, 'A7').reopened, true);
  assert.deepEqual(state(reopened, 'A8'), ['review', null, null, 'questions', null]);
  const answered = reopen({ ...said, threads: { 'w/A4': [{ ts: '2026-10-23T11:40:00Z', who: 'claude', text: 'Done that.' }] } });
  // docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md: the owner's message took the Done back, and
  // the orchestrator's close mark offers it again.
  assert.deepEqual(state(answered, 'A4'), ['review', null, null, null, null]);
  const edit = (s, id, change) => ({ ...s, files: [{ ...s.files[0], itemFile: { items: s.files[0].itemFile.items.map((i) => (i.id === id ? { ...i, ...change } : i)) } }] });
  const closeMark = { waits_on_owner: { on: 'close', at: '2026-10-23T11:41:00Z', phase: 'new', lane: 'review' } };
  const marked = edit(answered, 'A4', closeMark);
  assert.deepEqual(state(marked, 'A4'), ['review', 'owner', null, 'close', 'Tap Done']);
  assert.deepEqual((({ bumpable, action }) => [bumpable, resolvedByOf(action)])(card(marked, 'A4')), [false, 'done']);
  const followUp = (next_at) => ({ ...answered, files: [{ ...answered.files[0], itemFile: { items: answered.files[0].itemFile.items.map((i) => (i.id === 'A4' ? { ...i, next: 'Build the fix', next_at } : i)) } }] });
  assert.deepEqual(state(followUp('2026-10-23T11:35:00Z'), 'A4'), ['review', null, null, null, 'Build the fix'], 'a Next set after the reopen waits in In Review for its builder');
  const building = { ...followUp('2026-10-23T11:35:00Z'), files: [{ ...followUp('2026-10-23T11:35:00Z').files[0], agents: { A4: { main: { started: '2026-10-23T11:45:00Z' } } } }] };
  assert.deepEqual(state(building, 'A4').slice(0, 2), ['progress', 'builder'], 'its builder takes it to In Progress');
  const built = { ...building, files: [{ ...building.files[0], agents: { A4: { main: { started: '2026-10-23T11:45:00Z', done: '2026-10-23T11:55:00Z' } } } }] };
  assert.equal(state(built, 'A4')[0], 'progress', 'and it stays there once that run ends');
  assert.equal(card(followUp('2026-10-23T11:35:00Z'), 'A4').action, null);
  assert.deepEqual(state(edit(marked, 'A4', { next: 'Build the fix', next_at: '2026-10-23T11:05:00Z' }), 'A4'), ['review', 'owner', null, 'close', 'Tap Done'], 'a Next from before the reopen does not');
  // docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md: the Done wait is Action needed, with its Needs you line.
  assert.deepEqual(needsAnswer(buildBoard(marked)).items.filter((l) => l.url === '#selectedCard=w%2FA4').map((l) => l.kind), ['Action needed']);
  assert.deepEqual(state({ ...answered, events: [...answered.events, close('w/A4', '2026-10-23T11:50:00Z')] }, 'A4'), ['done', null, '2026-10-23T11:50:00Z', null, null]);
  const mergedAnswered = edit({ ...reopened, threads: { 'w/A7': [{ ts: '2026-10-23T11:40:00Z', who: 'claude', text: 'Done that.' }] } }, 'A7', closeMark);
  assert.deepEqual(state(mergedAnswered, 'A7'), ['review', 'owner', null, 'close', 'Tap Done']);
  assert.deepEqual(state({ ...mergedAnswered, events: [...mergedAnswered.events, close('w/A7', '2026-10-23T11:50:00Z')] }, 'A7'), ['done', null, '2026-10-23T11:50:00Z', null, null]);
  assert.equal(card({ ...mergedAnswered, events: [...mergedAnswered.events, close('w/A7', '2026-10-23T11:50:00Z')] }, 'A7').pr.status, 'merged');
});

test('a message on a card whose PR merged stays in Done, and only its Reopen takes it out, its PR still reading merged; a Done card whose PR closed unmerged stays Done', () => {
  const msg = (ts) => ({ id: `m-${ts}`, ts, kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null });
  const merged = { ...greenDraft, isDraft: false, state: 'MERGED', mergedAt: '2026-10-23T11:00:00Z' };
  const card = (events, item = {}) => board({ pr: merged, events, item: { lane: 'progress', lane_at: '2026-10-23T10:00:00Z', ...item } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card([msg('2026-10-23T10:30:00Z')]).lane, card([msg('2026-10-23T11:30:00Z')]).lane, card([]).pr.status], ['done', 'done', 'merged']);
  const reopened = card([msg('2026-10-23T11:30:00Z')], { lane: 'review', reopened_at: '2026-10-23T11:20:00Z' });
  assert.deepEqual([reopened.lane, reopened.reopened, reopened.pr.status, reopened.closedAt], ['review', true, 'merged', null]);
  const unlanded = board({ pr: { ...merged, state: 'CLOSED', mergedAt: null }, events: [msg('2026-10-23T11:30:00Z')], item: { lane: 'done', closed_at: '2026-10-23T11:00:00Z' } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([unlanded.lane, unlanded.reopened], ['done', false]);
});

test("a card's PR carries one state: open, draft, merged once GitHub or the PR's merge mark on the card says so, closed, or none before GitHub is read", () => {
  const status = (pr, item = {}) => board({ pr, item }).items.find((i) => i.key === 'w/A1').pr.status;
  assert.deepEqual([
    status({ ...greenDraft, isDraft: false }), status(greenDraft), status({ ...greenDraft, state: 'MERGED' }), status({ ...greenDraft, state: 'CLOSED' }),
    status(null), status(null, { lane: 'done', prs: [{ number: 7, merged_at: '2026-10-23T11:00:00Z' }] }), status(null, { prs: [{ number: 7, merged_at: '2026-10-23T11:00:00Z' }] }),
  ], ['open', 'draft', 'merged', 'closed', null, 'merged', 'merged']);
});

test("a card's PRs across repos each carry their own state and link, and the least-ready one decides its lane, Next and Merge", () => {
  const open = { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' };
  const approved = { ...open, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' };
  const card = (prs, item = {}) => buildBoard({
    fromWaves: false, events: [], owner: {}, prs,
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 6 }, { repo: 'o/site', number: 1 }], ...item }] } }],
  }).items[0];
  const both = card({ 'o/r#6': approved, 'o/site#1': greenDraft });
  assert.deepEqual(both.prs.map((p) => [p.repo, p.number, p.url, p.status]), [
    ['o/r', 6, 'https://github.com/o/r/pull/6', 'open'], ['o/site', 1, 'https://github.com/o/site/pull/1', 'draft'],
  ]);
  assert.deepEqual([both.lane, both.waitsOn, both.pr.number, both.action?.url], ['review', 'ready', 1, 'https://github.com/o/site/pull/1']);
  const reviewing = card({ 'o/r#6': approved, 'o/site#1': open });
  assert.deepEqual([reviewing.lane, reviewing.waitsOn, reviewing.action], ['review', 'reviewers', null]);
  const pending = card({ 'o/r#6': approved, 'o/site#1': { ...approved, checks: { state: 'pending', pending: 1 } } });
  assert.deepEqual([pending.lane, pending.waitsOn, pending.action], ['review', 'merge', null]);
  const ready = card({ 'o/r#6': approved, 'o/site#1': approved });
  assert.deepEqual([ready.lane, ready.waitsOn, ready.action?.kind], ['review', 'merge', 'merge']);
  const half = card({ 'o/r#6': { state: 'MERGED' }, 'o/site#1': approved });
  assert.deepEqual([half.lane, half.prs.map((p) => p.status), half.action?.kind], ['review', ['merged', 'open'], 'merge']);
  const unread = card({ 'o/r#6': { state: 'MERGED' } });
  assert.deepEqual([unread.lane, unread.prs.map((p) => p.status)], ['todo', ['merged', null]]);
  const landed = card({ 'o/r#6': { state: 'CLOSED' }, 'o/site#1': { state: 'MERGED', mergedAt: '2026-11-03T10:00:00Z' } });
  assert.deepEqual([landed.lane, landed.storedLane, landed.pr.status, landed.prs.map((p) => p.status), landed.closedAt], ['done', null, 'merged', ['closed', 'merged'], '2026-11-03T10:00:00Z']);
  const closed = card({ 'o/r#6': { state: 'CLOSED' }, 'o/site#1': { state: 'CLOSED' } });
  assert.deepEqual([closed.lane, closed.pr.status], ['done', 'closed']);
  const older = buildBoard({ fromWaves: false, events: [], owner: {}, prs: { 'o/r#7': greenDraft }, files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }] }] } }] }).items[0];
  assert.deepEqual([older.prs.length, older.pr.number, older.pr.repo, older.waitsOn], [1, 7, 'o/r', 'ready']);
});

test('a withdrawn ask leaves the board', () => {
  const b = askBoard([askAt('a1', '2026-10-23T09:00:00Z'), { id: 'w1', ts: '2026-10-23T09:10:00Z', kind: 'ask-withdrawn', data: { id: 'a1' }, reply: null }]);
  assert.deepEqual(b.items.map((i) => i.key), ['w/A1']);
});

// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md
test('a bumped card tops its lane, the earliest bump first, a held Todo card bumps too, and so does a draft waiting on Ready', () => {
  const bump = (key, ts) => ({ id: 'c' + ts, ts, kind: 'card-bump', data: { key }, reply: null });
  const items = [
    { id: 'A1', title: 'One' },
    { id: 'A2', title: 'Two' },
    { id: 'A3', title: 'Three' },
    { id: 'A4', title: 'Four', held: true },
    { id: 'A5', title: 'Five', lane: 'progress' },
    { id: 'A6', title: 'Six', lane: 'progress' },
  ];
  const cards = (events) => askBoard(events, { items, agents: runningBuilders('A5', 'A6') }).items.filter((i) => i.kind === 'work').map((i) => [i.key, i.lane, i.bumpable, i.bumpedAt]);
  assert.deepEqual(cards([]).map(([key, , bumpable]) => [key, bumpable]), [['w/A5', true], ['w/A6', true], ['w/A1', true], ['w/A2', true], ['w/A3', true], ['w/A4', true]]);
  const at1 = '2026-10-23T11:10:00Z';
  const at2 = '2026-10-23T11:20:00Z';
  assert.deepEqual(cards([bump('w/A1', at1), bump('w/A2', at2), bump('w/A5', at2), bump('w/A4', at2)]), [
    ['w/A5', 'progress', true, at2],
    ['w/A6', 'progress', true, null],
    ['w/A1', 'todo', true, at1],
    ['w/A2', 'todo', true, at2],
    ['w/A4', 'todo', true, at2],
    ['w/A3', 'todo', true, null],
  ]);
  assert.deepEqual(cards([bump('w/A1', at1), bump('w/A2', at2), bump('w/A1', '2026-10-23T11:30:00Z')]).slice(2, 4).map(([key]) => key), ['w/A2', 'w/A1'], 'a bump again goes behind the earlier bumps');
  const draft = buildBoard({ fromWaves: false, prs: { 'o/r#7': greenDraft }, files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'D1', title: 'Draft', prs: [{ number: 7 }] }] } }], events: [bump('w/D1', at1)] }).items[0];
  assert.deepEqual([draft.lane, draft.waitsOn, draft.bumpable, draft.bumpedAt], ['review', 'ready', true, at1]);
});

test('every In Progress card bumps, held or waiting on checking included, and a bump made before the build started stays on the card', () => {
  const bump = (key, ts) => ({ id: 'c' + ts, ts, kind: 'card-bump', data: { key }, reply: null });
  const early = '2026-10-23T09:00:00Z';
  const late = '2026-10-23T11:00:00Z';
  const items = [{ id: 'A1', title: 'Running', lane: 'progress' }, { id: 'A2', title: 'Checking', lane: 'progress' }];
  const handedBack = { main: { started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z', handed_back: '2026-10-23T10:30:00Z' } };
  const b = askBoard([bump('w/A1', early), bump('w/A2', late)], { items, agents: { ...runningBuilders('A1'), A2: handedBack } });
  const card = (id) => b.items.find((i) => i.id === id);
  assert.deepEqual(['A1', 'A2'].map((id) => [card(id).lane, card(id).bumpable, card(id).bumpedAt]), [['progress', true, early], ['progress', true, late]]);
  const again = askBoard([bump('w/A1', early), bump('w/A1', late)], { items, agents: runningBuilders('A1') }).items.find((i) => i.id === 'A1');
  assert.equal(again.bumpedAt, late);
});

// docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md
test("the owner's block reads blocked like a task's or a condition's: ownerBlock carries its until, apart from blockedBy, and the card is neither ready nor pulled", () => {
  const card = (item, more = []) => buildBoard({ fromWaves: false, files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'feat: one', phase: 'ready', ...item }, ...more] } }] }).items.find((i) => i.id === 'A1');
  const free = card({});
  assert.deepEqual([free.blocked, free.ownerBlock, free.ready, 'held' in free, 'heldUntil' in free], [false, null, true, false, false]);
  const blocked = card({ held: true });
  assert.deepEqual([blocked.blocked, blocked.ownerBlock, blocked.blockedBy, blocked.ready], [true, { until: null }, [], false]);
  assert.deepEqual(pullOf([blocked]).pullable, []);
  const until = card({ held: true, pick_up_at: '2026-11-15T15:00:00.000Z' });
  assert.deepEqual([until.blocked, until.ownerBlock], [true, { until: '2026-11-15T15:00:00.000Z' }]);
  const both = card({ held: true, deps: ['A2'] }, [{ id: 'A2', title: 'feat: two' }]);
  assert.deepEqual([both.blocked, both.ownerBlock, both.blockedBy.map((d) => d.key)], [true, { until: null }, ['w/A2']]);
  assert.equal(card({ held: true, lane: 'done' }).ownerBlock, null, 'a Done card is never blocked by its owner');
});

test('a card-hold applies at once unless held_at is newer, and only cards outside Done can be held; a held card ends at the newest hold time', () => {
  const hold = (key, ts, value) => ({ id: 'h' + ts, ts, kind: 'card-hold', data: { key, hold: value }, reply: null });
  const items = [
    { id: 'A1', title: 'One' },
    { id: 'A2', title: 'Two', held: true, held_at: '2026-10-23T11:05:00Z' },
    { id: 'A3', title: 'Three', lane: 'progress', held: true, held_at: '2026-10-23T11:20:00Z' },
    { id: 'A4', title: 'Four', held_at: '2026-10-23T11:20:00Z' },
    { id: 'A5', title: 'Five', lane: 'done' },
  ];
  const events = [hold('w/A1', '2026-10-23T11:00:00Z', true), hold('w/A2', '2026-10-23T11:10:00Z', false), hold('w/A3', '2026-10-23T11:10:00Z', false), hold('w/A4', '2026-10-23T11:10:00Z', true), hold('w/A1', '2026-10-23T10:00:00Z', false)];
  const cards = Object.fromEntries(askBoard(events, { items }).items.filter((i) => i.kind === 'work').map((i) => [i.id, [Boolean(i.ownerBlock), i.holdable]]));
  assert.deepEqual(cards, { A1: [true, true], A2: [false, true], A3: [true, true], A4: [false, true], A5: [false, false] });

  const until = (key, ts, at) => ({ ...hold(key, ts, true), data: { key, hold: true, until: at } });
  const timed = [
    { id: 'T1', title: 'Tapped', held: true, pick_up_at: '2026-11-05T17:00:00.000Z', held_at: '2026-10-23T11:00:00Z' },
    { id: 'T2', title: 'Recorded', held: true, pick_up_at: '2026-11-05T17:00:00.000Z', held_at: '2026-10-23T11:20:00Z' },
    { id: 'T3', title: 'Forever', held: true, pick_up_at: '2026-11-05T17:00:00.000Z', held_at: '2026-10-23T11:00:00Z' },
    { id: 'T4', title: 'Resumed', held: true, pick_up_at: '2026-11-05T17:00:00.000Z', held_at: '2026-10-23T11:00:00Z' },
  ];
  const taps = [until('w/T1', '2026-10-23T11:10:00Z', '2026-11-04T17:00:00.000Z'), until('w/T2', '2026-10-23T11:10:00Z', '2026-11-04T17:00:00.000Z'),
    hold('w/T3', '2026-10-23T11:10:00Z', true), hold('w/T4', '2026-10-23T11:10:00Z', false)];
  const ends = Object.fromEntries(askBoard(taps, { items: timed }).items.map((i) => [i.id, i.ownerBlock]));
  assert.deepEqual(ends, { T1: { until: '2026-11-04T17:00:00.000Z' }, T2: { until: '2026-11-05T17:00:00.000Z' }, T3: { until: null }, T4: null });
});

// docs/adr/2026-11-03-0223-each-lane-has-one-fixed-order.md
test("each lane has one fixed order, each card carrying the time it sorts by: Todo its bumped cards, then oldest made, a card from an ask by when the ask was sent; In Progress and In Review oldest made too; Done most recently closed first", () => {
  const now = Date.parse('2026-11-10T12:00:00Z');
  const at = (d) => `2026-11-${String(d).padStart(2, '0')}T10:00:00Z`;
  const made = (d) => `2026-11-${String(d).padStart(2, '0')}T08:00:00Z`;
  const open = (d) => ({ state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, updatedAt: at(d) });
  const merged = (d) => ({ state: 'MERGED', mergedAt: at(d), updatedAt: at(d) });
  const prs = { 'o/r#1': open(3), 'o/r#2': open(5), 'o/r#3': open(6), 'o/r#4': open(4), 'o/r#5': merged(2), 'o/r#6': merged(7) };
  const sent = (d) => ({ links: { Ann: { ts: String(Date.parse(at(d)) / 1000) } } });
  const prSlack = { 'o/r#1': sent(9), 'o/r#2': sent(8), 'o/r#3': sent(2), 'o/r#4': sent(1) };
  const tapped = '2026-11-09T12:00:00Z';
  const items = [
    { id: 'R1', title: 'r', prs: [{ number: 1 }], created: made(1) }, { id: 'R2', title: 'r', prs: [{ number: 2 }], created: made(2) },
    { id: 'S1', title: 's', prs: [{ number: 3 }], created: made(1) }, { id: 'S2', title: 's', prs: [{ number: 4 }], created: made(2) },
    { id: 'P1', title: 'p', created: made(9) }, { id: 'P2', title: 'p', created: made(1) },
    { id: 'P3', title: 'p', lane: 'progress', lane_at: at(5), created: made(2) },
    { id: 'P4', title: 'p', lane: 'review', lane_at: at(7), closed_at: at(3), reopened_at: at(7), created: made(3) },
    { id: 'T1', title: 't', created: made(8) }, { id: 'T2', title: 't', created: made(4) },
    { id: 'D1', title: 'd', prs: [{ number: 5 }], created: made(9) }, { id: 'D2', title: 'd', prs: [{ number: 6 }], created: made(1) }, { id: 'D3', title: 'd', lane: 'done', lane_at: at(8), closed_at: at(8), created: made(3) },
    { id: 'D4', title: 'd', created: made(1) },
    { id: 'ENG-1', title: 'f', created: at(2), parent: 'T1' }, { id: 'ENG-2', title: 'f', created: at(6), parent: 'T1' },
    // Cards from asks: New ones, and answered ones closed at their answer.
    { id: 'Q1', title: 'one', from_ask: 'a1', created: at(10) }, { id: 'Q2', title: 'two', from_ask: 'a2', created: at(10) },
    { id: 'Q3', title: 'three', from_ask: 'a3', lane: 'done', closed_at: at(9), created: at(9) }, { id: 'Q4', title: 'four', from_ask: 'a4', lane: 'done', closed_at: at(10), created: at(8) },
  ];
  // Neither a card's builds, its moves between lanes nor its latest activity move it: only when it was made.
  const agents = {
    P1: { main: { kind: 'build', started: at(1), progress_at: at(9) }, grill: { kind: 'grill', started: at(9) } },
    P2: { first: { kind: 'build', started: at(2), done: at(3) }, fix: { kind: 'build', started: at(8) } },
    P3: { main: { kind: 'build', started: at(5), done: at(6) } },
  };
  const events = [
    { id: 'a1', ts: at(7), kind: 'ask', data: { text: 'one' }, reply: null },
    { id: 'a2', ts: at(10), kind: 'ask', data: { text: 'two' }, reply: null },
    { id: 'a3', ts: at(9), kind: 'ask', data: { text: 'three' }, reply: { html: 'ok', at: at(9) } },
    { id: 'a4', ts: at(8), kind: 'ask', data: { text: 'four' }, reply: { html: 'ok', at: at(10) } },
    { id: 'm1', ts: at(7), kind: 'item-message', data: { key: 'w/P4', text: 'One more thing' }, reply: null },
    { id: 'c1', ts: tapped, kind: 'card-done', data: { key: 'w/D4' }, reply: null },
  ];
  const built = (more = []) => buildBoard({ now, fromWaves: false, prs, prSlack, events: [...events, ...more], files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', reviewers: [{ name: 'Ann', github: 'ann' }], items } }] });
  const lanesOf = (b) => {
    const lanes = {};
    for (const i of b.items) (lanes[i.lane] ||= []).push(i.key.replace(/^w\//, ''));
    return lanes;
  };
  const b = built();
  assert.deepEqual(lanesOf(b), {
    review: ['R1', 'S1', 'R2', 'S2', 'P4'],
    progress: ['P2', 'P3', 'P1'],
    todo: ['ENG-1', 'T2', 'ENG-2', 'Q1', 'T1', 'Q2'],
    done: ['Q4', 'D4', 'Q3', 'D3', 'D2', 'D1'],
  });
  const sortAt = Object.fromEntries(b.items.map((i) => [i.key.replace(/^w\//, ''), i.sortAt]));
  assert.deepEqual(sortAt, {
    R1: made(1), R2: made(2), S1: made(1), S2: made(2),
    P1: made(9), P2: made(1), P3: made(2), P4: made(3),
    Q1: at(7), Q2: at(10), T1: made(8), T2: made(4), 'ENG-1': at(2), 'ENG-2': at(6),
    Q3: at(9), Q4: at(10), D1: at(2), D2: at(7), D3: at(8), D4: tapped,
  });
  const bumped = built([{ id: 'cb', ts: at(10), kind: 'card-bump', data: { key: 'w/ENG-2' }, reply: null }]);
  assert.deepEqual(lanesOf(bumped).todo, ['ENG-2', 'ENG-1', 'T2', 'Q1', 'T1', 'Q2']);
  const bumpedProgress = built([{ id: 'cb2', ts: at(10), kind: 'card-bump', data: { key: 'w/P1' }, reply: null }]);
  assert.deepEqual(lanesOf(bumpedProgress).progress, ['P1', 'P2', 'P3']);
});

// docs/adr/2026-12-03-2348-open-lanes-list-oldest-made-first.md
test('an older card relaunched, moved or written on later stays above a newer one in In Progress and In Review, each keeping the time its time line shows', () => {
  const at = (h) => `2026-11-20T${String(h).padStart(2, '0')}:00:00Z`;
  const card = (id, lane, made, more = {}) => ({ id, title: id, lane, lane_at: at(made + 1), created: at(made), ...more });
  // Old came into each lane again, and was built again, after New did.
  const items = [
    card('NewBuild', 'progress', 3), card('OldBuild', 'progress', 1, { lane_at: at(9) }),
    card('NewReview', 'review', 4, { branch: 'n', merge_ready: { branch: 'n', at: at(5) }, review_since: at(5) }),
    card('OldReview', 'review', 2, { branch: 'o', merge_ready: { branch: 'o', at: at(10) }, review_since: at(10) }),
  ];
  const agents = { NewBuild: { main: { kind: 'build', started: at(4) } }, OldBuild: { main: { kind: 'build', started: at(9), progress_at: at(11) } } };
  const b = buildBoard({ now: Date.parse(at(12)), fromWaves: false, branch: 'trunk', threads: { 'w/OldReview': [{ ts: at(11), who: 'claude', text: 'Rebased.' }] }, files: [{ slug: 'w', agents, itemFile: { items } }] });
  const lane = (name) => b.items.filter((i) => i.lane === name).map((i) => [i.id, i.sortAt, i.laneSince]);
  // In Progress since its latest build start, In Review since it came into review.
  assert.deepEqual(lane('progress'), [['OldBuild', at(1), at(9)], ['NewBuild', at(3), at(4)]]);
  assert.deepEqual(lane('review'), [['OldReview', at(2), at(10)], ['NewReview', at(4), at(5)]]);
});

test("each card's laneSince is when it came into its lane, which activity after leaves alone", () => {
  const at = (h) => `2026-11-20T${String(h).padStart(2, '0')}:00:00Z`;
  const card = (id, lane, more = {}) => ({ id, title: id, created: at(1), lane, ...more });
  const items = [
    card('Made', 'todo', { lane_at: at(1) }), card('Unplaced', undefined), card('Back', 'todo', { lane_at: at(4) }),
    card('Moved', 'progress', { lane_at: at(3), next: 'Wait' }), card('Built', 'progress', { lane_at: at(3) }),
    card('Closed', 'done', { lane_at: at(6), closed_at: at(5) }), card('NoClose', 'done', { lane_at: at(6) }),
  ];
  const threads = Object.fromEntries(items.map((i) => [`w/${i.id}`, [{ ts: at(9), who: 'claude', text: 'Later.' }]]));
  const agents = { Built: { main: { kind: 'build', started: at(7) } } };
  const b = buildBoard({ now: Date.parse(at(10)), fromWaves: false, threads, files: [{ slug: 'w', agents, itemFile: { items } }] });
  assert.deepEqual(Object.fromEntries(b.items.map((i) => [i.id, [i.lane, i.laneSince]])), {
    Made: ['todo', at(1)], Unplaced: ['todo', at(1)], Back: ['todo', at(4)],
    Moved: ['progress', at(3)], Built: ['progress', at(7)],
    Closed: ['done', at(5)], NoClose: ['done', at(6)],
  });
});

test("a card's ref is its id, and each card lists when Claude or GitHub wrote in its thread, leaving out builder status lines and the owner's answers", () => {
  const owner = { items: [{ id: 'q1', topic: 'item:site/S3', question: 'Keep it?' }, { id: 'q2', topic: 'item:site/S3', question: 'Ship it?', state: 'resolved' }] };
  const threads = { 'site/S3': [
    { ts: '2026-10-23T09:00:00Z', who: 'claude', text: 'Built.' },
    { ts: '2026-10-23T09:05:00Z', who: 'love', text: 'Thanks' },
    { ts: '2026-10-23T09:10:00Z', who: 'Jamie', via: 'github', text: 'Nit' },
    { ts: '2026-10-23T09:12:00Z', who: 'Sam', via: 'slack', text: 'Saw it' },
    { ts: '2026-10-23T09:13:00Z', who: 'love', via: 'slack', text: 'Same' },
    { ts: '2026-10-23T09:15:00Z', who: 'claude', kind: 'status', text: 'Codex: Fixing the nit' },
  ] };
  const events = [{ id: 'm1', ts: '2026-10-23T09:20:00Z', kind: 'item-message', data: { key: 'site/S3', text: 'Fix it' }, reply: { html: 'Fixed.', at: '2026-10-23T09:30:00Z' } },
    { id: 'o1', ts: '2026-10-23T09:40:00Z', kind: 'owner-answer', data: { id: 'q2', choice: 'A', note: 'Ship' }, reply: null }];
  const b = buildBoard({
    fromWaves: false, owner, threads, events,
    files: [
      { slug: 'site', itemFile: { internal: true, items: [{ id: 'S3', title: 'Three' }, { id: 'INT-14', title: 'Fourteen' }] } },
      { slug: 'w', itemFile: { items: [{ id: 'B5', title: 'Five', prs: [{ number: 5 }] }] } },
    ],
  });
  const byKey = Object.fromEntries(b.items.map((i) => [i.key, [i.ref, i.othersAt, i.repo, i.pr]]));
  assert.deepEqual(byKey, {
    'site/S3': ['S3', ['2026-10-23T09:00:00Z', '2026-10-23T09:10:00Z', '2026-10-23T09:30:00Z'], null, null],
    'site/INT-14': ['INT-14', [], null, null],
    'w/B5': ['B5', [], null, null],
  });
  assert.deepEqual(b.needs.map((n) => n.title), ['S3: Three']);
  assert.equal(b.ownerTopics.find((t) => t.id === 'item:site/S3').title, 'S3: Three');
});

test('a card badges only a ticket from its board source, keeps another source\'s id unlinked, and links Linear in its workspace', () => {
  const files = [
    { slug: 'w', itemFile: { internal: true, items: [{ id: 'INT-14', title: 'Hub task' }, { id: 'C4', title: 'Internal', ticket: 'INT-4' },
      { id: 'C5', title: 'Issue', ticket: '#5' }, { id: 'C6', title: 'Linear', ticket: 'ENG-6' }, { id: 'F7', title: 'Follow', ticket: 'INT-7', parent: 'C4' }] } },
    { slug: 'web', itemFile: { items: [{ id: 'P1', title: 'Audit' }] } },
  ];
  const build = (tickets) => buildBoard({ tickets, github: 'owner/repo', files });
  const badges = (board) => Object.fromEntries(board.items.map((i) => [i.id, i.ticket && [i.ticket.id, i.ticket.url]]));
  const own = (id) => [id, null];
  // docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md: with no source, an INT-<n> reads as stored, unlinked.
  assert.deepEqual(badges(build(undefined)), { 'INT-14': null, C4: own('INT-4'), C5: own('#5'), C6: own('ENG-6'), F7: own('INT-7'), P1: null });
  const refs = (board) => Object.fromEntries(board.items.map((i) => [i.id, i.ref]));
  const stored = { 'INT-14': 'INT-14', C4: 'C4', C5: 'C5', C6: 'C6', F7: 'F7', P1: 'P1' };
  assert.deepEqual(refs(build(undefined)), stored);
  assert.deepEqual(refs(build({ source: 'github' })), { ...stored, C5: '#5' });
  assert.deepEqual(refs(build({ source: 'linear', workspace: 'acme', team: 'ENG', project: 'Audit' })), { ...stored, C6: 'ENG-6' });
  assert.deepEqual(badges(build({ source: 'github' })), { 'INT-14': null, C4: own('INT-4'), C5: ['#5', 'https://github.com/owner/repo/issues/5'], C6: own('ENG-6'), F7: own('INT-7'), P1: null });
  const linear = build({ source: 'linear', workspace: 'new-workspace', team: 'ENG', project: 'Audit' });
  assert.deepEqual(badges(linear), { 'INT-14': null, C4: own('INT-4'), C5: own('#5'), C6: ['ENG-6', 'https://linear.app/new-workspace/issue/ENG-6'], F7: own('INT-7'), P1: null });
});

test('a card lists each unfinished dep it is blocked by, a Done one none; one only grilled, prototyped or with a message marked working sits in Todo, one built stays In Progress unless held', () => {
  const items = [
    { id: 'S10', title: 'Ten', lane: 'done' },
    { id: 'S11', title: 'Eleven', lane: 'progress' },
    { id: 'INT-14', title: 'Fourteen' },
    { id: 'INT-15', title: 'Fifteen', lane: 'progress', deps: ['S10', 'S11', 'INT-14'] },
    { id: 'INT-16', title: 'Sixteen', deps: ['S10'] },
    { id: 'INT-17', title: 'Seventeen' },
    { id: 'INT-18', title: 'Grilled', deps: ['S11'] },
    { id: 'INT-19', title: 'Grilled, held', deps: ['S11'], held: true },
    { id: 'INT-20', title: 'Prototyped by an agent' },
    { id: 'INT-27', title: 'Built before', deps: ['S11'] },
    { id: 'INT-28', title: 'Built before, held', held: true },
    { id: 'INT-21', title: 'Landed first', lane: 'done', deps: ['S11'] },
    { id: 'INT-22', title: 'Message worked on', deps: ['S11'] },
    { id: 'INT-23', title: 'Prototyped' },
    { id: 'INT-24', title: 'Message waiting' },
    { id: 'INT-25', title: 'Made from a worked ask', from_ask: 'a1' },
    { id: 'INT-26', title: 'Worked on, held', held: true },
  ];
  const message = (id, key) => ({ id, ts: '2026-10-23T09:00:00Z', kind: 'item-message', data: { key, text: 'Look at this' }, reply: null });
  const events = [message('m22', 'site/INT-22'), message('m24', 'site/INT-24'), message('m26', 'site/INT-26'), { id: 'a1', ts: '2026-10-23T08:00:00Z', kind: 'ask', data: { text: 'Make it' }, reply: null }];
  const working = { m22: '2026-10-23T09:01:00Z', m26: '2026-10-23T09:01:00Z', a1: '2026-10-23T08:01:00Z' };
  const prototypes = [{ topic: 'shape', title: 'Shape', card: 'site/INT-23', takes: [{ key: 'A', label: 'One' }] }];
  const owner = { items: ['INT-18', 'INT-19'].map((id) => ({ id: `q${id}`, topic: `item:site/${id}`, question: '?', options: [], resolved: 'Picked.', resolved_at: '2026-10-23T10:00:00Z' })) };
  const finished = (kind) => ({ main: { label: 'Opus', kind, started: '2026-10-23T09:00:00Z', done: '2026-10-23T09:30:00Z' } });
  const agents = { ...runningBuilders('S11', 'INT-15'), 'INT-20': finished('prototype'), 'INT-27': finished('opus'), 'INT-28': finished('opus') };
  const b = buildBoard({ fromWaves: false, owner, events, working, prototypes, topic: { key: 'site/INT-22', since: '2026-10-23T09:01:00Z' }, files: [{ slug: 'site', agents, itemFile: { internal: true, items } }] });
  const card = (id) => b.items.find((i) => i.id === id);
  assert.deepEqual(card('INT-15').blockedBy, [{ key: 'site/INT-14', ref: 'INT-14', lane: 'todo' }, { key: 'site/S11', ref: 'S11', lane: 'progress' }]);
  assert.equal(card('INT-15').lane, 'progress');
  assert.deepEqual([card('INT-16').blockedBy, card('INT-16').lane], [[], 'todo']);
  assert.deepEqual([card('INT-17').blockedBy, card('S11').lane], [[], 'progress']);
  assert.deepEqual([card('INT-18').blockedBy, card('INT-18').lane], [[{ key: 'site/S11', ref: 'S11', lane: 'progress' }], 'todo']);
  assert.deepEqual([card('INT-19').lane, card('INT-20').lane], ['todo', 'todo']);
  assert.deepEqual([card('INT-27').blockedBy, card('INT-27').lane, card('INT-28').lane], [[{ key: 'site/S11', ref: 'S11', lane: 'progress' }], 'progress', 'todo']);
  assert.deepEqual([card('INT-21').blockedBy, card('INT-21').lane], [[], 'done']);
  assert.deepEqual(['INT-22', 'INT-23', 'INT-24', 'INT-25', 'INT-26'].map((id) => card(id).lane), ['todo', 'todo', 'todo', 'todo', 'todo']);
  assert.deepEqual([card('INT-22').working, card('INT-23').buildable], [true, true]);
  // The idle pull skips a Todo card a session is working on (docs/adr/2026-11-02-1754-an-idle-board-pulls-in-its-top-todo-card.md).
  assert.equal(pullOf(b.items).pullable.includes('site/INT-22'), false);
  assert.equal(pullOf(b.items).pullable.includes('site/INT-23'), false, 'no state: planned, not pulled');
});

test("a checking card sits in In Progress waiting on Claude's check, with no builder line or next step, and still blocks its dependents", () => {
  const record = { main: { label: 'Opus builder', started: '2026-10-23T10:00:00Z', progress: 'Running tests', progress_at: '2026-10-23T10:05:00Z', done: '2026-10-23T10:30:00Z', handed_back: '2026-10-23T10:30:00Z' } };
  const b = buildBoard({ fromWaves: false, files: [
    { slug: 'site', agents: { S1: record }, itemFile: { internal: true, items: [
      { id: 'S1', title: 'One', lane: 'progress', next: 'Verify it' },
      { id: 'S2', title: 'Two', deps: ['S1'] },
    ] } },
    { slug: 'w', agents: { A1: record, A2: record }, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'Draft', lane: 'progress', prs: [{ number: 7 }] }, { id: 'A2', title: 'No PR', lane: 'progress' }] } },
  ], prs: { 'o/r#7': greenDraft } });
  const card = (key) => b.items.find((i) => i.key === key);
  const one = card('site/S1');
  assert.deepEqual([one.lane, one.waitsOn, one.builder, one.next, one.bumpable], ['progress', 'checking', null, null, true]);
  assert.deepEqual(card('site/S2').blockedBy, [{ key: 'site/S1', ref: 'S1', lane: 'progress' }]);
  assert.deepEqual([card('w/A1').lane, card('w/A1').waitsOn, card('w/A2').lane], ['progress', 'checking', 'progress']);
});

test('an edited ask, or a thread message edited before thread edits went, shows its latest text marked Edited and keeps its files', () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const edit = (id, ts, text, key) => ({ id: 'x' + ts, ts, kind: 'ask-edited', data: { id, text, ...(key ? { key } : {}) }, reply: null });
  const events = [
    askAt('a1', '2026-10-23T09:00:00Z', { data: { text: 'Old title\nmore', files: [shot] } }),
    edit('a1', '2026-10-23T09:05:00Z', 'Newer title\nmore'),
    edit('a1', '2026-10-23T09:06:00Z', 'Newest title\nmore'),
    askAt('a2', '2026-10-23T09:10:00Z', { reply: { html: 'Done.' } }),
    { id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Fix it', files: [shot] }, reply: null },
    edit('m1', '2026-10-23T10:01:00Z', 'Fix it well', 'w/A1'),
  ];
  // The board server retitles a New card on an edit (store.mjs); the card carries the edited ask, which an answered card no longer offers to edit.
  const b = askBoard(events, { items: [{ id: 'A1', title: 'One', lane: 'progress' }, { id: 'T-1', title: 'Newest title', from_ask: 'a1' },
    { id: 'T-2', title: 'a2 first line', from_ask: 'a2', answered_at: '2026-10-23T09:15:00Z' }] });
  const t1 = b.items.find((i) => i.key === 'w/T-1');
  assert.deepEqual([t1.ask.text, t1.ask.edited, t1.ask.canEdit, t1.ask.files], ['Newest title\nmore', true, true, [shot]]);
  assert.equal(b.items.find((i) => i.key === 'w/T-2').ask, null);
  const [m] = threadOf('w/A1', { events });
  assert.deepEqual([m.text, m.edited, m.files], ['Fix it well', true, [shot]]);
  const [ask] = threadOf('ask:a1', { events });
  assert.deepEqual([ask.text, ask.edited, ask.files], ['Newest title\nmore', true, [shot]]);
});

test("files sent with an edit join the message's files, after the ones it was sent with, on the thread and on the New card", () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const more = { name: 'more.pdf', url: 'uploads/2-more.pdf', type: 'application/pdf' };
  const last = { name: 'last.png', url: 'uploads/3-last.png', type: 'image/png' };
  const edit = (id, ts, text, files, key) => ({ id: 'x' + ts, ts, kind: 'ask-edited', data: { id, text, files, ...(key ? { key } : {}) }, reply: null });
  const events = [
    askAt('a1', '2026-10-23T09:00:00Z', { data: { text: 'Fix it', files: [shot] } }),
    edit('a1', '2026-10-23T09:06:00Z', 'Fix it now', [last]),
    edit('a1', '2026-10-23T09:05:00Z', 'Fix it well', [more]),
    { id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Look' }, reply: null },
    edit('m1', '2026-10-23T10:01:00Z', 'Look here', [last], 'w/A1'),
  ];
  const [ask] = threadOf('ask:a1', { events });
  assert.deepEqual([ask.text, ask.files], ['Fix it now', [shot, more, last]]);
  assert.deepEqual(askBoard(events, { items: [{ id: 'T-1', title: 'Fix it now', from_ask: 'a1' }] }).items.find((i) => i.key === 'w/T-1').ask.files, [shot, more, last]);
  assert.deepEqual(threadOf('w/A1', { events })[0].files, [last]);
});

// docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md
test('Done holds every closed work card, however old, with no Older fold, and cards from answered asks sit among them by when they closed', () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const at = (d) => new Date(now - d * 86400000).toISOString();
  const prs = { 'o/r#1': { state: 'MERGED', mergedAt: at(2) }, 'o/r#2': { state: 'MERGED', mergedAt: at(9) }, 'o/r#3': { state: 'MERGED', mergedAt: at(30) } };
  const asked = (id, ask, sent, closed) => ({ id, title: id, from_ask: ask, answered_at: at(closed), lane: 'done', closed_at: at(closed), created: at(sent) });
  const items = [{ id: 'A1', title: 'a', prs: [{ number: 1 }] }, { id: 'A2', title: 'b', prs: [{ number: 2 }] }, { id: 'A3', title: 'c', prs: [{ number: 3 }] }, { id: 'A4', title: 'd' },
    { id: 'ENG-1', title: 'f', lane: 'done', closed_at: at(12), parent: 'A4' }, { id: 'ENG-2', title: 'g', lane: 'done', closed_at: at(1), parent: 'A4' },
    asked('T-1', 'a1', 1, 0.5), asked('T-2', 'a2', 10, 0.2), asked('T-3', 'a3', 3, 2.5)];
  const events = [
    { id: 'a1', ts: at(1), kind: 'ask', data: { text: 'q' }, reply: { html: 'ok', at: at(0.5) } },
    { id: 'a2', ts: at(10), kind: 'ask', data: { text: 'r' }, reply: { html: 'ok', at: at(0.2) } },
    { id: 'a3', ts: at(3), kind: 'ask', data: { text: 's' }, reply: { html: 'ok', at: at(2.5) } },
  ];
  const b = buildBoard({ now, fromWaves: false, prs, events, files: [{ slug: 'w', itemFile: { repo: 'o/r', items } }] });
  assert.deepEqual(b.items.filter((i) => i.lane === 'done').map((i) => i.key), ['w/T-2', 'w/T-1', 'w/ENG-2', 'w/A1', 'w/T-3', 'w/A2', 'w/ENG-1', 'w/A3']);
  assert.deepEqual(b.items.filter((i) => i.fromAsk).map((i) => [i.lane, i.sortAt]), [['done', at(0.2)], ['done', at(0.5)], ['done', at(2.5)]]);
  assert.deepEqual(b.items.map((i) => i.lane).slice(-8), Array(8).fill('done'));
});

test("an item file's Done cards, landed or not, stay in the one newest-first Done list with no fold, and a reopened one goes back to Todo", () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const at = (d) => new Date(now - d * 86400000).toISOString();
  const prs = { 'o/r#1': { state: 'MERGED', mergedAt: at(1) }, 'o/r#2': { state: 'CLOSED', updatedAt: at(3) }, 'o/r#3': { state: 'MERGED', mergedAt: at(20) } };
  const files = (open) => [
    { slug: 'x', itemFile: { repo: 'o/r', items: [{ id: 'X1', title: 'a', prs: [{ number: 1 }] }, { id: 'X2', title: 'b', prs: [{ number: 2 }] }, { id: 'X3', title: 'c', lane: 'done' }, { id: 'X4', title: 'd', prs: [{ number: 3 }] },
      { id: 'ENG-1', title: 'f', lane: 'done', closed_at: at(2), parent: 'X1' }, { id: 'ENG-2', title: 'g', ...(open ? {} : { lane: 'done', closed_at: at(2) }), parent: 'X1' }] } },
    { slug: 'site', itemFile: { internal: true, items: [{ id: 'S1', title: 's', lane: 'done' }] } },
    { slug: 'open', agents: runningBuilders('O2'), itemFile: { items: [{ id: 'O1', title: 'o', lane: 'done' }, { id: 'O2', title: 'p', lane: 'progress' }] } },
    { slug: 'empty', itemFile: { items: [] } },
  ];
  const b = buildBoard({ now, fromWaves: false, prs, files: files(false) });
  assert.deepEqual(b.items.map((i) => [i.key, i.lane]), [
    ['open/O2', 'progress'],
    ['x/X1', 'done'], ['x/ENG-2', 'done'], ['x/ENG-1', 'done'], ['x/X2', 'done'], ['x/X4', 'done'],
    ['x/X3', 'done'], ['open/O1', 'done'], ['site/S1', 'done'],
  ]);
  assert.ok(b.items.every((i) => !('fold' in i)));
  const reopened = buildBoard({ now, fromWaves: false, prs, files: files(true) });
  assert.deepEqual(reopened.items.filter((i) => i.file === 'x').map((i) => [i.key, i.lane]), [
    ['x/ENG-2', 'todo'],
    ['x/X1', 'done'], ['x/ENG-1', 'done'], ['x/X2', 'done'], ['x/X4', 'done'], ['x/X3', 'done'],
  ]);
});

test('the board says when GitHub was last checked, late past twice the interval but never while idle, and whether it is listening', () => {
  const now = Date.parse('2026-10-23T12:00:00Z');
  const checks = (checked, listening) => buildBoard({ now, fromWaves: false, files: [], checked, listen: listening === true ? 'listening' : listening === false ? 'deaf' : listening }).checks;
  const at = (min) => new Date(now - min * 60000).toISOString();
  assert.deepEqual(checks(null, true), { at: null, every: 30, idle: false, late: false, watcher: 'running', claudeAt: null, requested: null });
  assert.deepEqual(checks({ at: at(12), every: 30 }, true), { at: at(12), every: 30, idle: false, late: false, watcher: 'running', claudeAt: null, requested: null });
  assert.deepEqual(checks({ at: at(61), every: 30 }, true), { at: at(61), every: 30, idle: false, late: true, watcher: 'running', claudeAt: null, requested: null });
  assert.deepEqual(checks({ at: at(61), every: 60 }, false), { at: at(61), every: 60, idle: false, late: false, watcher: 'stopped', claudeAt: null, requested: null });
  assert.equal(checks({ at: at(12), every: 30 }, 'asleep').watcher, 'asleep');
  assert.equal(checks({ at: at(12), every: 30 }, 'starting').watcher, 'starting');
  assert.deepEqual(checks({ at: at(300), every: null, idle: true }, true), { at: at(300), every: null, idle: true, late: false, watcher: 'running', claudeAt: null, requested: null });
});

test("the board reads a page's GitHub check request from its event: pending until a check lands at or after it, gave-up five minutes on, and a daily wake's check-github is no request", () => {
  const now = Date.parse('2026-10-23T12:00:00Z');
  const at = (min) => new Date(now - min * 60000).toISOString();
  const ev = (min, data = {}) => ({ id: `e${min}`, ts: at(min), kind: 'check-github', data });
  const requested = (events, checked) => buildBoard({ now, fromWaves: false, files: [], events, checked, listen: 'listening' }).checks.requested;
  assert.equal(requested([], { at: at(3) }), null);
  assert.equal(requested([ev(1, { reason: 'morning' })], { at: at(3) }), null);
  assert.deepEqual(requested([ev(1)], { at: at(3) }), { at: at(1), state: 'pending' });
  assert.deepEqual(requested([ev(1)], null), { at: at(1), state: 'pending' });
  assert.deepEqual(requested([ev(1)], { at: at(0.5) }), { at: at(1), state: 'landed' });
  assert.deepEqual(requested([ev(4), ev(1)], { at: at(3) }), { at: at(1), state: 'pending' }, 'the newest request counts');
  assert.deepEqual(requested([ev(6)], { at: at(10) }), { at: at(6), state: 'gave-up' });
  assert.deepEqual(requested([ev(6)], { at: at(2) }), { at: at(6), state: 'landed' });
  const built = buildBoard({ now, fromWaves: false, files: [], events: [ev(4)], checked: { at: at(10) } });
  assert.equal(withHub(built, { now }).checks.requested.state, 'pending');
  assert.equal(withHub(built, { now: now + 2 * 60000 }).checks.requested.state, 'gave-up', 'the shared build is read later: the five minutes run from the request');
});

test("the board dates Claude's newest write it can see: a reply, a Claude thread line, a working mark, a builder record or a watcher start, not the hub's check", () => {
  const now = Date.parse('2026-10-23T12:00:00Z');
  const at = (min) => new Date(now - min * 60000).toISOString();
  const claudeAt = (extra) => buildBoard({ now, fromWaves: false, checked: { at: at(1) }, watcher: { running: true, since: at(40) }, files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'One' }] } }], ...extra }).checks.claudeAt;
  assert.equal(claudeAt({}), at(40));
  assert.equal(claudeAt({ replyAt: at(30) }), at(30));
  assert.equal(claudeAt({ threads: { 'w/A1': [{ ts: at(20), who: 'claude', text: 'x' }, { ts: at(1), who: 'love', text: 'y' }] } }), at(20));
  assert.equal(claudeAt({ working: { e1: at(10) } }), at(10));
  assert.equal(claudeAt({ files: [{ slug: 'w', agents: { A1: { main: { started: at(5) } } }, itemFile: { items: [{ id: 'A1', title: 'One' }] } }] }), at(5));
  assert.equal(claudeAt({ files: [{ slug: 'w', agents: { A1: { main: { started: at(30), done: at(2) } } }, itemFile: { items: [{ id: 'A1', title: 'One' }] } }] }), at(2));
});

test('try state maps web and app badges using current worktree heads, keeps lanes and installs, and omits Done', () => {
  const files = [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'INT-41', prs: [{ number: 7 }], install: { url: 'https://m/app.apk', sha: 'abcdef1' } }] } }];
  const snapshot = { route: 'orch', files, prs: { 'o/r#7': { ...greenDraft, headRefOid: 'abcdef123' } } };
  assert.equal(buildBoard(snapshot).kind, 'app');
  for (const kind of ['web', 'app']) {
    const current = { sha: 'abcdef1', head: 'abcdef123', ahead: 2, script: true, state: 'ready', https: 8501 };
    const result = buildBoard({ ...snapshot, try: { kind, cards: { 'w/INT-41': current } } });
    const item = result.items[0];
    assert.equal(item.lane, 'review');
    assert.deepEqual(item.try, { kind, state: 'ready', stale: false, sha: 'abcdef1', changes: true, script: true, killed: false, autoBuild: false, hostBusy: false, url: kind === 'web' ? null : 'https://m/app.apk', port: kind === 'web' ? 8501 : null });
    assert.equal(buildBoard({ ...snapshot, autoBuild: true, try: { kind, cards: { 'w/INT-41': current } } }).items[0].try.autoBuild, true);
    assert.equal(buildBoard({ ...snapshot, hostBusy: true, try: { kind, cards: { 'w/INT-41': current } } }).items[0].try.hostBusy, true);
    assert.equal(buildBoard({ ...snapshot, try: { kind, cards: { 'w/INT-41': { sha: 'abcdef1', head: 'abcdef123', ahead: 2, script: true, killed: true } } } }).items[0].try.killed, true);
    assert.equal(item.install.url, 'https://m/app.apk');
    const stale = buildBoard({ ...snapshot, try: { kind, cards: { 'w/INT-41': { ...current, head: 'fedcba1', state: 'running' } } } }).items[0];
    assert.equal(stale.try.stale, true);
    assert.equal(stale.try.state, 'running');
    assert.equal(stale.try.url, kind === 'web' ? null : 'https://m/app.apk');
    assert.equal(stale.try.port, null);
    const done = buildBoard({ ...snapshot, prs: { 'o/r#7': { state: 'MERGED' } }, try: { kind, cards: { 'w/INT-41': current } } }).items[0];
    assert.equal(done.try, undefined);
  }
  assert.equal(buildBoard({ files: [] }).kind, 'web');
});

test('main maps the recorded branch, commit time and short sha to its web or published app URL', () => {
  const run = { slug: 'o/r', branch: 'develop', sha: 'abcdef123456', at: '2026-11-01T00:00:00Z', script: true, state: 'ready', https: 8501 };
  for (const kind of ['web', 'app']) {
    const snapshot = { files: [], route: 'orch', try: { kind, main: run }, main: { install: { url: 'https://m/main.apk' } } };
    assert.deepEqual(buildBoard(snapshot).main, { slug: run.slug, branch: 'develop', sha: 'abcdef1', at: run.at, kind, state: 'ready', url: kind === 'web' ? null : 'https://m/main.apk', port: kind === 'web' ? 8501 : null, serving: null, pull: null, script: '.kickflip/build', log: null });
    assert.equal(buildBoard({ ...snapshot, try: { kind, main: { ...run, target: 'ios' } } }).main.script, '.kickflip/build-ios');
    // docs/adr/2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md
    assert.equal(buildBoard({ ...snapshot, try: { kind, main: { ...run, target: 'ios', saved: 1763390000000 } } }).main.script, 'scripts/build-ios in kickflip');
    // docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: a failing main carries its log's last lines.
    assert.deepEqual(buildBoard({ ...snapshot, mainLog: ['npm ERR!', 'exit 1'], try: { kind, main: { ...run, state: 'failed' } } }).main.log, ['npm ERR!', 'exit 1']);
    assert.deepEqual(buildBoard({ ...snapshot, try: { kind, main: { ...run, state: 'failed' } } }).main.log, []);
    assert.deepEqual(buildBoard({ ...snapshot, try: { kind, main: run, pull: { at: 'now' } } }).main.pull, { running: false, error: null });
    assert.deepEqual(buildBoard({ ...snapshot, try: { kind, main: run, pull: { at: 'now', running: true, error: 'can’t pull: local changes' } } }).main.pull, { running: true, error: 'can’t pull: local changes' });
    assert.equal(buildBoard({ ...snapshot, try: { kind, main: { ...run, script: false } } }).main, null);
    // A web Main rebuilding, or whose new build failed, still serves its old server's commit on its port.
    for (const state of ['running', 'failed']) {
      const overlap = buildBoard({ ...snapshot, try: { kind, main: { ...run, state, https: undefined, serving: { sha: '54837cd0123', at: '2026-10-31T00:00:00Z', https: 8501 } } } }).main;
      assert.deepEqual([overlap.sha, overlap.state, overlap.port, overlap.serving], kind === 'web' ? ['abcdef1', state, 8501, { sha: '54837cd', at: '2026-10-31T00:00:00Z' }] : ['abcdef1', state, null, null]);
    }
  }
  assert.equal(buildBoard({ files: [] }).main, null);
});

test("a card's review is dated from its PR's posted link", () => {
  const prSlack = { 'o/r#7': { links: { Ann: { ts: '1792800000.000100', channel: 'D1', reactions: [] } } } };
  const card = board({ prSlack, pr: { ...greenDraft, isDraft: false }, now: Date.parse('2026-11-01T00:00:00Z') }).items[0];
  assert.deepEqual(card.review.Ann, { state: 'sent', since: '2026-10-24T00:00:00.000Z', github: 'ann' });
  assert.equal(card.inReviewSince, '2026-10-24T00:00:00.000Z');
  assert.deepEqual([card.lane, card.stale], ['review', true]);
  assert.equal(Object.hasOwn(card, 'slack'), false);
  assert.equal(Object.hasOwn(board().itemFiles[0], 'watched'), false);
});

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
test("item files are storage only: a board over ~/.claude/waves builds no band, every card shows once with no wave, and a waves record or wave:<slug> dep left in a file changes nothing", () => {
  const files = [
    { slug: 'plan-a', itemFile: { title: 'Plan A', items: [{ id: 'A1', title: 'One', phase: 'ready' }, { id: 'A2', title: 'Two', deps: ['A1', 'wave:old'] }],
      waves: [{ slug: 'old', title: 'Old', goal: 'G', items: ['A1', 'A2'] }] } },
    { slug: 'plan-b', itemFile: { title: 'Plan B', items: [{ id: 'B1', title: 'Three', deps: ['plan-a/A2'] }] } },
  ];
  const b = buildBoard({ fromWaves: true, now: Date.parse('2026-11-02T12:00:00Z'), events: [], owner: {}, files });
  assert.equal('waveBands' in b, false);
  assert.deepEqual(b.items.filter((i) => i.kind === 'work').map((i) => i.key).sort(), ['plan-a/A1', 'plan-a/A2', 'plan-b/B1']);
  assert.equal(b.items.some((i) => 'wave' in i || 'fileLabel' in i), false);
  // Order comes from deps alone: a dep naming a wave waits on nothing.
  const card = (id) => b.items.find((i) => i.id === id);
  assert.deepEqual([card('A2').blockedBy.map((d) => d.ref), card('B1').blockedBy.map((d) => d.ref)], [['A1'], ['A2']]);
  assert.equal(b.ownerTopics.some((t) => /^(wave|file):/.test(t.id)), false);
});

// docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md
// docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md
test('a card links to its Parent, lists its Children and its Related to cards on both sides, and a blocker lists what it Blocks; a card whose Parent left the board still links to its stored id', () => {
  const itemFile = { items: [
    { id: 'GH-53', title: 'Parent', ticket: '#53', created: '2026-11-01T10:00:00Z', related: ['w/GH-75'] },
    { id: 'GH-93', title: 'Second child', ticket: '#93', parent: 'w/GH-53', deps: ['GH-80'], created: '2026-11-02T10:00:00Z' },
    { id: 'GH-87', title: 'First child', ticket: '#87', parent: 'w/GH-53', lane: 'done', created: '2026-11-02T11:00:00Z' },
    { id: 'GH-80', title: 'Blocker', ticket: '#80' },
    { id: 'GH-75', title: 'Similar', ticket: '#75', related: ['w/GH-93'] },
    { id: 'GH-9', title: 'Orphan', ticket: '#9', parent: 'w/GH-404' },
  ] };
  const b = buildBoard({ fromWaves: false, now: Date.parse('2026-11-03T12:00:00Z'), tickets: { source: 'github' }, files: [{ slug: 'w', itemFile }] });
  const card = (id) => b.items.find((i) => i.id === id);
  const refs = (list) => list.map((l) => l.ref);
  assert.deepEqual(card('GH-93').parent, { key: 'w/GH-53', ref: '#53', lane: 'todo' });
  // Oldest first by creation, not by ref: #93 was made before #87.
  assert.deepEqual(refs(card('GH-53').children), ['#93', '#87']);
  assert.deepEqual(refs(card('GH-53').related), ['#75']);
  assert.deepEqual(refs(card('GH-75').related), ['#53', '#93']);
  assert.deepEqual(refs(card('GH-93').related), ['#75']);
  assert.deepEqual(refs(card('GH-80').blocks), ['#93']);
  assert.deepEqual(refs(card('GH-93').blockedBy), ['#80']);
  assert.deepEqual(card('GH-93').blockers, [{ key: 'w/GH-80', ref: '#80', lane: 'todo' }]);
  // A Parent no longer on the board reads as its stored id.
  assert.deepEqual([card('GH-9').parent, card('GH-53').parent], [{ key: 'w/GH-404', ref: 'GH-404' }, null]);
  assert.equal(b.items.every((i) => i.kind === 'work'), true);
});

// docs/adr/2026-11-03-0237-an-in-progress-card-always-has-a-builder-line-or-a-next.md
test('an In Progress card with nothing building and no next step reads a gap as its Next, never nothing; a builder line, a check or its own Next fills the place', () => {
  const finished = { main: { label: 'Opus builder', kind: 'opus', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z' } };
  const running = { main: { label: 'Opus builder', kind: 'opus', started: '2026-10-23T10:00:00Z' } };
  const card = (item, agents = {}) => board({ pr: null, item: { prs: undefined, ...item }, agents: { A1: agents } }).items.find((i) => i.key === 'w/A1');
  for (const built of [card({}, finished), card({ lane: 'progress' })]) {
    assert.deepEqual([built.lane, built.builder, built.next], ['progress', null, NO_NEXT]);
  }
  assert.deepEqual([card({}, running).next, card({}, running).builder.progress], [null, null]);
  assert.equal(card({ next: 'Land it' }, finished).next, 'Land it');
  assert.equal(card({}, { main: { ...finished.main, handed_back: finished.main.done } }).next, null);
  assert.deepEqual([card({}).lane, card({}).next], ['todo', null]);
});

// docs/adr/2026-11-05-0802-todo-has-no-queue.md
test('Todo has no queue: every Todo card keeps its place, bumped first and the rest oldest first', () => {
  const at = (m) => `2026-11-04T10:${String(m).padStart(2, '0')}:00.000Z`;
  const items = [
    { id: 'A1', title: 'Blocker', lane: 'progress' },
    { id: 'R1', title: 'feat: ready old', phase: 'ready', created: at(1) },
    { id: 'R2', title: 'feat: ready new', phase: 'ready', created: at(2) },
    { id: 'B1', title: 'Blocked', deps: ['A1'], created: at(3) },
    { id: 'T1', title: 'Not ready', created: at(5) },
    { id: 'H1', title: 'Held ready', phase: 'ready', held: true, created: at(6) },
  ];
  const built = ({ events = [] } = {}) => buildBoard({ fromWaves: false, events, now: Date.parse(at(30)),
    files: [{ slug: 'w', agents: runningBuilders('A1'), itemFile: { internal: true, items } }] });
  const lanes = (b) => b.items.filter((i) => i.kind === 'work').map((i) => `${i.id}:${i.lane}`);
  const order = ['A1:progress', 'R1:todo', 'R2:todo', 'B1:todo', 'T1:todo', 'H1:todo'];
  assert.deepEqual(lanes(built()), order);
  assert.equal(built().items.some((i) => 'queued' in i || 'queuedAt' in i), false);

  const bump = (kind, key, m) => ({ id: `${kind}${m}`, ts: at(m), kind, data: { key } });
  assert.deepEqual(lanes(built({ events: [bump('card-bump', 'w/R1', 10)] })).slice(1, 3), ['R1:todo', 'R2:todo'], 'a bump puts its task on top');
  assert.deepEqual(pullOf(built().items).pulls, ['w/R1', 'w/R2'], 'the pull takes the oldest ready task first');
  assert.deepEqual(pullOf(built({ events: [bump('card-bump', 'w/R2', 10)] }).items).pulls, ['w/R2', 'w/R1'], 'and a bump orders the ready tasks');
  assert.deepEqual(pullOf(built({ events: [bump('card-bump', 'w/R2', 10), bump('card-unbump', 'w/R2', 11)] }).items).pulls, ['w/R1', 'w/R2'], 'an unbump returns it to its place by time');
});

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
test('the Ready lane and the pull take the oldest ready card by creation, whenever each was readied, and a bump goes first', () => {
  const at = (m) => `2026-11-04T10:${String(m).padStart(2, '0')}:00.000Z`;
  const items = [
    { id: 'R2', title: 'feat: second', phase: 'ready', created: at(2), ready_at: at(10) },
    { id: 'R1', title: 'feat: first', phase: 'ready', created: at(1), ready_at: at(20) },
    { id: 'R3', title: 'feat: third', phase: 'ready', created: at(3), ready_at: at(5) },
    { id: 'T1', title: 'Not ready', created: at(0) },
  ];
  const built = (events = []) => buildBoard({ fromWaves: false, events, now: Date.parse(at(30)), files: [{ slug: 'w', itemFile: { internal: true, items } }] });
  const ids = (b) => b.items.filter((i) => i.kind === 'work').map((i) => i.id);
  assert.deepEqual(ids(built()), ['T1', 'R1', 'R2', 'R3']);
  assert.deepEqual(pullOf(built().items).queue, ['w/R1', 'w/R2', 'w/R3']);
  const bump = { id: 'b1', ts: at(25), kind: 'card-bump', data: { key: 'w/R3' } };
  assert.deepEqual(pullOf(built([bump]).items).queue, ['w/R3', 'w/R1', 'w/R2']);
});

// docs/adr/2026-11-07-0700-staging-then-ready.md
test('a staging card stays in Todo waiting on the orchestrator, and is neither pulled, an arrival nor a gap; ready cards are pulled on their state alone', () => {
  const at = (m) => `2026-11-07T10:${String(m).padStart(2, '0')}:00.000Z`;
  const items = [
    { id: 'S1', title: 'Staged', phase: 'staging', staged_at: at(1) },
    { id: 'R1', title: 'feat: ready', phase: 'ready', created: at(2) },
  ];
  const b = buildBoard({ fromWaves: false, now: Date.parse(at(30)), files: [{ slug: 'w', itemFile: { internal: true, items } }] });
  const card = (id) => b.items.find((i) => i.id === id);
  assert.deepEqual([card('S1').lane, card('S1').staging, card('S1').ready, card('S1').next, card('S1').stagedAt], ['todo', true, false, null, at(1)]);
  const { next: stagingNext, ...staging } = card('S1').waits[0];
  assert.deepEqual(staging, { kind: 'staging', since: at(1), owed: at(1), picked: null });
  assert.match(stagingNext, /^Judge the staged task against the whole board, .*for a discussed task first fold what was agreed into a Build notes section with item notes; .*then item set --phase ready --size <small\|large> --text "<what you checked>", or --phase grilling or prototyping for another round, or researching for a task with no code to change \(research, benchmarks, audits\), which never goes ready; where its notes answer a split question Split as proposed, file the split instead$/);
  assert.deepEqual([card('R1').staging, card('R1').ready, card('R1').waits], [false, true, []]);
  assert.deepEqual(pullOf(b.items).pullable, ['w/R1']);
  assert.equal('starts' in pullOf(b.items), false);
  assert.equal(owesNext(items[0], []), false);
});

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("briefsDue names each open card's agent due from a written brief: a grill or prototype on a Todo card nothing but a visual runs on, a visual beside anything but another visual, and nothing from an owed brief", () => {
  const at = (m) => `2026-11-12T10:${String(m).padStart(2, '0')}:00.000Z`;
  const briefed = (kind) => ({ kind, at: at(1), brief: { heading: `Brief for ${kind} round 1`, text: 'What to cover', at: at(2) } });
  const card = (key, briefs, more = {}) => ({ key, lane: 'todo', kind: 'work', phase: 'grilling', agents: [], briefs, ...more });
  const running = (kind) => ({ kind, started: at(3), done: null });
  const items = [
    card('w/G1', [briefed('grill')]),
    card('w/P1', [briefed('prototype')], { phase: 'prototyping', agents: [running('visual')] }),
    card('w/O1', [{ kind: 'grill', at: at(1) }]),
    card('w/B1', [briefed('grill')], { agents: [running('grill')] }),
    card('w/B2', [briefed('prototype')], { agents: [running('claude')] }),
    card('w/X1', [briefed('grill')], { lane: 'progress' }),
    card('w/V1', [briefed('visual')], { lane: 'progress', agents: [running('claude')] }),
    card('w/V2', [briefed('visual')], { agents: [running('visual')] }),
    card('w/D1', [briefed('visual')], { lane: 'done' }),
    card('w/S1', [briefed('visual')], { storedPhase: 'staging' }),
    card('w/S2', [briefed('grill')], { storedPhase: 'ready' }),
  ];
  assert.deepEqual(briefsDue(items), [{ key: 'w/G1', kind: 'grill' }, { key: 'w/P1', kind: 'prototype' }, { key: 'w/V1', kind: 'visual' }]);
});

test("a card owing a brief reads the brief's word, blue, and waits on the orchestrator to write it, whatever it asks of the owner; a written one or a drawing visual reads its agent's word", () => {
  const at = (m) => `2026-11-12T10:${String(m).padStart(2, '0')}:00.000Z`;
  const board = (items, agents = {}) => buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, now: Date.parse(at(30)), files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
  const one = (item, agents) => board([{ id: 'A1', title: 'One', lane: 'todo', ...item }], agents ? { A1: agents } : {}).items[0];
  const owed = (kind) => one({ phase: kind === 'visual' ? 'discussing' : `${kind === 'grill' ? 'grill' : 'prototyp'}ing`, briefs: [{ kind, at: at(5), ask: { text: 'Show me' } }] });
  for (const [kind, word, output, name] of [['grill', 'preheating', 'questions', 'grill'], ['prototype', 'planning prototype', 'takes', 'prototype'], ['visual', 'planning visual', 'page', 'visual']]) {
    const it = owed(kind);
    assert.deepEqual([it.briefing, it.planning], [kind, word], kind);
    assert.deepEqual(it.waits[0], { kind: 'brief', since: at(5), owed: at(5), picked: null, next: `Write the ${name} brief: item brief w/A1 --kind ${name} --file <draft.md>, with what the discussion settled, what is still open, what the ${output} should cover and the files that matter${kind === 'prototype' ? '; name each prototype to draw as its own round, and each owner request the task owes (a Prototype tap, a no-pick answer) as a round of its own' : ''}` }, kind);
  }
  assert.equal(owed('grill').builder, null);
  const written = one({ phase: 'grilling', briefs: [{ kind: 'grill', at: at(5), brief: { heading: 'Brief for grill round 1', text: 'x', at: at(6) } }] });
  assert.deepEqual([written.briefing, written.planning, written.waits[0]?.kind], [null, null, undefined]);
  const drawing = one({ phase: 'discussing' }, { 'visual-1': { kind: 'visual', model: 'sonnet', started: at(7) } });
  assert.deepEqual([drawing.planning, drawing.builder], ['generating visual', null]);
  for (const kind of ['grill', 'prototype', 'visual', 'reviewer']) for (const lane of ['progress', 'review']) {
    const it = one({ lane, briefs: [{ kind, at: at(5) }] });
    assert.deepEqual([it.waits[0]?.kind, it.waits[0]?.since], ['brief', at(5)], `${kind} in ${lane}`);
  }
  // A closed, split or folded card owes no brief, even one its record still carries.
  for (const kind of ['grill', 'prototype', 'visual', 'reviewer']) assert.deepEqual(one({ lane: 'done', briefs: [{ kind, at: at(5) }] }).waits, [], `${kind} in done`);
});

test('a card-unbump after a card-bump unbumps the card, and a later bump bumps it again', () => {
  const bump = (kind, ts) => ({ id: `${kind}${ts}`, ts: `2026-11-03T10:0${ts}:00.000Z`, kind, data: { key: 'w/A1' } });
  const bumpedAt = (events) => board({ pr: null, item: { prs: undefined }, events }).items.find((i) => i.key === 'w/A1').bumpedAt;
  assert.equal(bumpedAt([bump('card-bump', 1)]), '2026-11-03T10:01:00.000Z');
  assert.equal(bumpedAt([bump('card-bump', 1), bump('card-unbump', 2)]), null);
  assert.equal(bumpedAt([bump('card-bump', 1), bump('card-unbump', 2), bump('card-bump', 3)]), '2026-11-03T10:03:00.000Z');
});

// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md
test('a bump stays through In Review and ends when the card closes, merged or Done; a reopened card needs a new bump', () => {
  const bump = (m) => ({ id: `b${m}`, ts: `2026-11-03T10:0${m}:00.000Z`, kind: 'card-bump', data: { key: 'w/A1' } });
  const card = (opts) => board(opts).items.find((i) => i.key === 'w/A1');
  const open = card({ pr: { ...greenDraft, isDraft: false }, events: [bump(1)] });
  assert.deepEqual([open.lane, open.bumpable, open.bumpedAt], ['review', true, '2026-11-03T10:01:00.000Z']);
  const merged = card({ pr: { ...greenDraft, isDraft: false, state: 'MERGED', mergedAt: '2026-11-03T10:05:00.000Z' }, events: [bump(1)] });
  assert.deepEqual([merged.lane, merged.bumpable, merged.bumpedAt], ['done', false, null]);
  const done = { pr: null, item: { prs: undefined, lane: 'done', lane_at: '2026-11-03T10:05:00.000Z', closed_at: '2026-11-03T10:05:00.000Z' } };
  assert.equal(card({ ...done, events: [bump(1)] }).bumpedAt, null);
  const back = { pr: null, item: { prs: undefined, lane: 'review', lane_at: '2026-11-03T10:06:00.000Z', closed_at: '2026-11-03T10:05:00.000Z', reopened_at: '2026-11-03T10:06:00.000Z' } };
  const msg = { id: 'm1', ts: '2026-11-03T10:06:30.000Z', kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
  const reopened = card({ ...back, events: [bump(1), msg] });
  assert.deepEqual([reopened.lane, reopened.reopened, reopened.bumpedAt], ['review', true, null], 'a bump from before the close is over');
  assert.equal(card({ ...back, events: [bump(1), msg, bump(7)] }).bumpedAt, '2026-11-03T10:07:00.000Z');
});

// docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md
test('a bumped ready card goes first in the pull but waits for a slot like any other, and bumps no build out', () => {
  const card = (key, more = {}) => ({ key, title: 'feat: task', lane: 'todo', kind: 'work', buildable: true, phase: 'ready', blockedBy: [], questions: null, grilling: false, working: false, held: false, agents: [], bumpedAt: null, ...more });
  const running = card('w/P1', { lane: 'progress', buildable: false, state: null, agents: [{ name: 'main', kind: 'claude', pid: 1, started: '2026-11-06T10:00:00Z', done: null }] });
  const plain = card('w/T1');
  const top = card('w/T2', { bumpedAt: '2026-11-06T11:00:00Z' });
  const full = pullOf([running, plain, top], { cap: 1 });
  assert.deepEqual([full.pulls, full.free], [[], 0], 'a full In Progress starts nothing, bumped or not');
  // docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md: what the board offers the hub's turns.
  assert.deepEqual([full.held, full.queue], [1, ['w/T2', 'w/T1']], 'held counts the slot taken, and the queue lists every card in its order, full or not');
  assert.deepEqual(Object.keys(full).filter((k) => ['bumpOuts', 'pastCap'].includes(k)), [], 'nothing is bumped out');
  assert.deepEqual(pullOf([running, plain, top], { cap: 2 }).pulls, ['w/T2'], 'one free slot takes the bump first');
  assert.deepEqual(pullOf([running, plain, top], { cap: 3 }).pulls, ['w/T2', 'w/T1']);
});

// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md
test("the orchestrator's waits list bumped cards first across lanes, the earliest bump first, each carrying its bump", () => {
  const wait = (key, lane, bumpedAt = null) => ({ key, ref: key, title: key, lane, bumpedAt, waits: [{ kind: 'calls', since: '2026-11-06T10:00:00Z', picked: null, next: 'Verify' }] });
  const items = [wait('w/R1', 'review'), wait('w/P1', 'progress'), wait('w/P2', 'progress', '2026-11-06T09:30:00Z'), wait('w/T1', 'todo', '2026-11-06T09:00:00Z'), { key: 'w/X', waits: [] }];
  const waits = orchestratorWaits({ items });
  assert.deepEqual(waits.map((w) => [w.key, w.bumpedAt]), [['w/T1', '2026-11-06T09:00:00Z'], ['w/P2', '2026-11-06T09:30:00Z'], ['w/P1', null], ['w/R1', null]]);
});

// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
test("the orchestrator's waits run the owner's words, New, Todo, In Progress, In Review, oldest first, limbo last", () => {
  const wait = (key, lane, kind, since) => ({ key, ref: key, title: key, lane, bumpedAt: null, waits: [{ kind, since, picked: null, next: 'Do' }] });
  const items = [
    wait('w/R1', 'review', 'stale', '2026-11-06T08:00:00Z'),
    wait('w/L1', 'todo', 'limbo', '2026-11-06T07:00:00Z'),
    wait('w/P1', 'progress', 'calls', '2026-11-06T09:00:00Z'),
    wait('w/P0', 'progress', 'ask', '2026-11-06T08:30:00Z'),
    wait('w/T1', 'todo', 'staging', '2026-11-06T10:00:00Z'),
    wait('w/N1', 'todo', 'intake', '2026-11-06T11:00:00Z'),
    wait('w/T2', 'todo', 'reply', '2026-11-06T12:00:00Z'),
    wait('w/P2', 'progress', 'answer', '2026-11-06T13:00:00Z'),
  ];
  assert.deepEqual(orchestratorWaits({ items }).map((w) => w.key), ['w/T2', 'w/P2', 'w/N1', 'w/T1', 'w/P0', 'w/P1', 'w/R1', 'w/L1']);
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
test('byBump puts the bumped entries first, the earliest bump first, and keeps the rest in their order', () => {
  const items = [{ key: 'w/A' }, { key: 'w/B', bumpedAt: '2026-11-18T11:00:00.000Z' }, { key: 'w/C' }, { key: 'w/D', bumpedAt: '2026-11-18T10:00:00.000Z' }];
  const bump = bumpIn(items);
  assert.deepEqual(byBump(['w/C', 'w/B', 'w/A', 'w/D'], bump), ['w/D', 'w/B', 'w/C', 'w/A']);
  assert.deepEqual(byBump([{ key: 'w/A', n: 1 }, { key: 'w/B' }], (e) => bump(e.key)).map((e) => e.key), ['w/B', 'w/A']);
  assert.equal(bump('w/Z'), null);
});

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
test('a paused build reads its pause, neither live nor stale once paused', () => {
  const now = Date.parse('2026-11-09T12:00:00.000Z');
  const record = (pause) => ({ A1: { main: { label: 'Builder', kind: 'claude', started: '2026-11-09T10:00:00.000Z', session: { pid: 4, at: '2026-11-09T10:00:00.000Z' }, pause } } });
  const build = (pause, alive) => buildBoard({ fromWaves: false, now, events: [], alive: { 'w/A1': alive },
    files: [{ slug: 'w', agents: record(pause), itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'progress' }] } }] }).items[0];
  const paused = build({ cause: 'blocked', words: 'blocked by #61', at: '2026-11-09T11:00:00.000Z', paused: '2026-11-09T11:02:00.000Z' }, false);
  assert.deepEqual([paused.lane, paused.builder.pause, paused.builder.stale, paused.builder.alive, paused.stale], ['progress', { cause: 'blocked', words: 'blocked by #61', paused: true }, false, null, false]);
  const pausing = build({ cause: 'held', words: 'held', at: '2026-11-09T11:59:00.000Z' }, true);
  assert.deepEqual([pausing.builder.pause.paused, pausing.builder.alive], [false, true]);
});

// docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md
test("a card made from an ask reads New until its session sets ready, grilling or prototyping, and only a Ready card the owner owes nothing reads ready and is pullable", () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which way?', options: [{ id: 'A', label: 'One' }] };
  const card = ({ item = {}, owner = {}, agents = {}, dep, events = [] } = {}) => buildBoard({
    fromWaves: false, events, owner, prs: {},
    files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', from_ask: 'e1', ...item }, ...(dep ? [{ id: 'A2', title: 'Two', status: dep }] : [])] } }],
  }).items.find((i) => i.id === 'A1');
  const fields = (c) => [c.unsorted, c.ready, c.grilling];
  const fresh = card();
  assert.deepEqual(fields(fresh), [true, false, false]);
  assert.deepEqual(pullOf([fresh]).pullable, []);
  assert.equal(card({ item: { from_ask: undefined } }).unsorted, false);
  // docs/adr/2026-11-07-1300-a-card-filed-held-stays-new-until-unheld.md: a card filed held reads New but is sorted, so its unhold arrives it.
  const filedHeld = card({ item: { filed_held: true, held: true } });
  assert.deepEqual([filedHeld.phase, filedHeld.unsorted], ['new', false]);
  // Once unheld it is unsorted again, for the orchestrator to sort.
  assert.equal(card({ item: { filed_held: true } }).unsorted, true);
  // docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md: an agent's item add reads New too.
  assert.equal(card({ item: { from_ask: undefined, unfiled: true } }).unsorted, true);
  assert.deepEqual(pullOf([card({ item: { from_ask: undefined, unfiled: true } })]).pullable, []);
  const ready = card({ item: { phase: 'ready' } });
  assert.deepEqual(fields(ready), [false, true, false]);
  assert.deepEqual(pullOf([ready]).pullable, ['w/A1']);
  assert.equal(card({ item: { phase: 'ready', held: true } }).ready, false, 'the owner blocked it');
  assert.equal(card({ item: { phase: 'ready', deps: ['A2'] }, dep: 'building' }).ready, false);
  assert.equal(card({ item: { phase: 'ready' }, owner: { items: [q] } }).ready, false);
  assert.equal(card({ item: { phase: 'ready', lane: 'progress' } }).ready, false);
  for (const state of ['grilling', 'prototyping']) {
    const c = card({ item: { phase: state } });
    assert.deepEqual([c.unsorted, c.ready], [false, false]);
    assert.deepEqual(pullOf([c]).pullable, []);
  }
  // A grill is under way while a grill agent runs and while a Grill tap waits on its reply, not because the card says grilling.
  assert.deepEqual([card({ item: { phase: 'grilling' } }).grilling, card({ item: { phase: 'grilling' }, owner: { items: [q] } }).grilling], [false, false]);
  const grill = { kind: 'grill', started: '2026-10-23T10:00:00Z' };
  assert.equal(card({ item: { state: 'ready' }, agents: { A1: { main: grill } } }).grilling, true);
  assert.equal(card({ item: { state: 'ready' }, agents: { A1: { main: { ...grill, done: '2026-10-23T10:30:00Z' } } } }).grilling, false);
  assert.equal(card({ item: { phase: 'ready' }, events: [{ id: 'g1', ts: '2026-10-23T10:00:00Z', kind: 'grill-more', data: { key: 'w/A1' } }] }).grilling, true);
  // A grill-more event is handled by a reply, by questions posted on the card after it, or by a grill agent that started after it and finished.
  const event = { id: 'g1', ts: '2026-10-23T10:00:00Z', kind: 'grill-more', data: { key: 'w/A1' } };
  const grilling = (extra) => card({ item: { phase: 'ready' }, events: [event], ...extra }).grilling;
  const posted = (asked_at) => ({ items: [{ id: 'q1', topic: 'item:w/A1', question: 'Which?', asked_at }] });
  assert.deepEqual([grilling({ owner: posted('2026-10-23T10:05:00Z') }), grilling({ owner: posted('2026-10-23T09:00:00Z') })], [false, true]);
  const ran = (started, done) => ({ agents: { A1: { main: { kind: 'grill', started, done } } } });
  assert.deepEqual([
    grilling(ran('2026-10-23T10:01:00Z', '2026-10-23T10:30:00Z')), grilling(ran('2026-10-23T10:01:00Z')), grilling(ran('2026-10-23T09:00:00Z', '2026-10-23T09:30:00Z')),
  ], [false, true, true]);
  // The board server opens the grill in the request's own millisecond.
  assert.equal(grilling(ran('2026-10-23T10:00:00Z', '2026-10-23T10:30:00Z')), false);
  // A card's Prototype tap is under way the same way, until questions post, a reply comes or a prototype agent that started after it finishes.
  const tap = { id: 'p1', ts: '2026-10-23T10:00:00Z', kind: 'prototype-request', data: { key: 'w/A1' } };
  const prototyping = (extra) => card({ item: { phase: 'ready' }, events: [tap], ...extra });
  assert.deepEqual([prototyping().prototyping, prototyping().grilling], [true, false]);
  const drew = (started, done) => ({ agents: { A1: { main: { kind: 'prototype', started, done } } } });
  assert.deepEqual([
    prototyping({ owner: posted('2026-10-23T10:05:00Z') }).prototyping, prototyping({ owner: posted('2026-10-23T09:00:00Z') }).prototyping,
    prototyping({ events: [{ ...tap, reply: { at: '2026-10-23T10:02:00Z' } }] }).prototyping,
    prototyping(drew('2026-10-23T10:01:00Z', '2026-10-23T10:30:00Z')).prototyping, prototyping(drew('2026-10-23T10:01:00Z')).prototyping,
  ], [false, true, false, false, true]);
  assert.equal(card({ item: { phase: 'ready' }, ...drew('2026-10-23T09:00:00Z') }).prototyping, true);
  // A prototype request on one question is the questions page's Prototype, not the card's tap.
  assert.equal(card({ item: { phase: 'ready' }, events: [{ ...tap, data: { key: 'w/A1', question: 'q1' } }] }).prototyping, false);
});

test("an owner answer stops waiting on Claude once its question is resolved after it, a later round names it, or a build starts after it", () => {
  const q = (id, extra = {}) => ({ id, topic: 'item:w/A1', question: `${id}?`, ...extra });
  const owner = { items: [
    q('resolved', { resolved: 'Acted on: replied', resolved_at: '2026-10-23T12:00:00Z' }),
    q('reopened', { resolved: 'Earlier', resolved_at: '2026-10-23T10:30:00Z' }),
    q('rounded'), q('round2', { round_of: 'rounded', round: 2 }),
    q('before-build'), q('after-build'), q('before-grill'),
  ] };
  const answer = (id, ts) => ({ id: `a-${id}`, ts, kind: 'owner-answer', data: { id, choice: 'A' }, reply: null });
  const events = [answer('resolved', '2026-10-23T11:00:00Z'), answer('reopened', '2026-10-23T11:20:00Z'), answer('rounded', '2026-10-23T11:00:00Z'),
    answer('before-build', '2026-10-23T11:10:00Z'), answer('before-grill', '2026-10-23T11:20:00Z'), answer('after-build', '2026-10-23T13:30:00Z')];
  const agents = { grill: { kind: 'grill', started: '2026-10-23T12:30:00Z', done: '2026-10-23T12:40:00Z' }, main: { kind: 'claude', started: '2026-10-23T11:15:00Z' } };
  // Answers sharing a ts are one message; each answer's own state is read from its event id.
  const states = (a) => Object.fromEntries(threadOf('w/A1', { events, owner, agents: a }).flatMap(stateEntries).map(([id, state]) => [id.replace(/^a-/, ''), state]));
  assert.deepEqual(states(agents), { resolved: 'answered', reopened: 'waiting', rounded: 'answered', 'before-build': 'answered', 'before-grill': 'waiting', 'after-build': 'waiting' });
  assert.equal(states({ grill: agents.grill })['before-build'], 'waiting');
  // The questions page reads the same resolution from ownerQuestion.
  assert.deepEqual(['resolved', 'reopened'].map((id) => ownerQuestion(owner.items.find((x) => x.id === id), events).answers.map((a) => a.acted)), [[true], [false]]);
});

test("a card's worktree is the path its newest builder record keeps, done or running, and null with none", () => {
  const card = (agents) => board({ agents }).items.find((i) => i.key === 'w/A1');
  const old = { label: 'Opus builder', started: '2026-10-23T09:00:00Z', done: '2026-10-23T09:30:00Z', worktree: { path: '/wt/old', branch: 'A1', repo: '/r' } };
  const done = { label: 'Opus builder', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z', worktree: { path: '/wt/A1', branch: 'A1', repo: '/r' } };
  assert.equal(card({ A1: { main: old, second: done } }).worktree, '/wt/A1');
  assert.equal(card({ A1: { main: { label: 'Grill', started: '2026-10-23T11:00:00Z' }, second: done } }).worktree, '/wt/A1');
  assert.equal(card({ A1: { main: { label: 'Opus builder', started: '2026-10-23T10:00:00Z' } } }).worktree, null);
  assert.equal(card({}).worktree, null);
});

// docs/adr/2026-11-03-1551-an-idle-board-triages-its-todo-once-a-day.md
test("todoOf reads the Todo a triage sees: its cards' keys, titles and deps, and nothing outside Todo", () => {
  const todo = (items) => todoOf(buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, files: [{ slug: 'w', itemFile: { repo: 'o/r', items } }] }).items);
  const base = [{ id: 'A1', title: 'One' }, { id: 'A2', title: 'Two', deps: ['A1'] }, { id: 'A3', title: 'Running', lane: 'progress' }];
  const seen = todo(base);
  assert.equal(todo([...base]), seen);
  assert.notEqual(todo([...base, { id: 'A4', title: 'New' }]), seen);
  assert.notEqual(todo([{ ...base[0], title: 'One, renamed' }, ...base.slice(1)]), seen);
  assert.notEqual(todo([base[0], { ...base[1], deps: [] }, base[2]]), seen);
  assert.equal(todo([base[0], base[1], { ...base[2], title: 'Running, renamed' }]), seen);
  assert.equal(todo([base[0], base[1], { ...base[2], lane: 'done' }]), seen);
  assert.equal(todo([{ id: 'A3', title: 'Running', lane: 'progress' }]), '');
});

// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md
test("triageOf names the open cards waiting on unanswered questions, and what it saw changes with them or with Todo", () => {
  const card = (key, lane, open = 0, askedAt = []) => ({ key, kind: 'work', lane, title: key, deps: [], questions: open ? { open, askedAt } : null });
  const base = [card('w/T1', 'todo', 2, ['2026-11-04T10:00:00Z']), card('w/T2', 'todo'), card('w/P1', 'progress', 1, ['2026-11-04T11:00:00Z'])];
  const seen = triageOf(base);
  assert.deepEqual(seen.waiting, ['w/T1', 'w/P1']);
  assert.deepEqual(triageOf([...base, card('w/D1', 'done', 1)]), seen, 'a Done task waits on nothing');
  assert.deepEqual(triageOf([...base, { ...card('w/N1', 'new', 1), kind: 'note' }]).waiting, seen.waiting, 'only work tasks');
  assert.deepEqual(triageOf([card('w/T1', 'todo', 0), ...base.slice(1)]).waiting, ['w/P1'], 'answered questions wait on nothing');
  assert.notEqual(triageOf([card('w/T1', 'todo', 3, ['2026-11-04T10:00:00Z', '2026-11-04T12:00:00Z']), ...base.slice(1)]).seen, seen.seen, 'a new question');
  assert.notEqual(triageOf([...base, card('w/T3', 'todo')]).seen, seen.seen, 'a Todo change');
});

test('a triage sees stale reviews beside Todo, and never Done ones, which leave the board by the archive rule', () => {
  const card = (key, lane, stale = false) => ({ key, lane, stale, title: key, deps: [] });
  const todo = todoOf([card('w/T1', 'todo')]);
  assert.notEqual(todoOf([card('w/T1', 'todo'), card('w/S1', 'review', true)]), todo);
  assert.match(todoOf([card('w/S1', 'review', true)]), /w\/S1/);
  assert.equal(todoOf([card('w/T1', 'todo'), card('w/R1', 'review')]), todo);
  assert.equal(todoOf([card('w/T1', 'todo'), card('w/D1', 'done')]), todo);
});

// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md
// docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md
test("a headless builder whose process lives is never stale however long it is silent, and stopped the moment its process is gone without done; one with no known process goes stale after 15 minutes", () => {
  const worktree = { path: '/w/GH-1' };
  const record = { kind: 'claude', started: '2026-10-30T10:00:00Z', worktree };
  const at = (minutes) => Date.parse(record.started) + minutes * 60000;
  const card = (minutes, { moved, alive } = {}) => board({ now: at(minutes), agents: { A1: { main: record } }, moved, alive }).items.find((i) => i.key === 'w/A1').builder;
  assert.equal('quiet' in card(5, { alive: { 'w/A1': true } }), false);
  // A live process is never stale, however long it is silent.
  assert.deepEqual([card(90, { alive: { 'w/A1': true } }).alive, card(90, { alive: { 'w/A1': true } }).stale], [true, false]);
  const stopped = card(1, { alive: { 'w/A1': false } });
  assert.deepEqual([stopped.alive, stopped.stale], [false, true]);
  const untracked = card(14, { alive: {} });
  assert.deepEqual([untracked.alive, untracked.stale], [null, false]);
  assert.equal(card(15, { alive: {} }).stale, true);
  assert.equal(card(30, { alive: {}, moved: { '/w/GH-1': at(20) } }).stale, false, 'transcript movement is a sign of life');
});

test("a running planner's line is the card's builder line, marked planner, until a build runs, whose line wins; before its first line a planner reads its kind's word, grilling for a grill and prototyping for a prototype", () => {
  const status = (ts, text, extra = {}) => ({ ts, who: 'claude', kind: 'status', text, ...extra });
  const proto = { kind: 'prototype', model: 'sonnet', label: 'Prototype', started: '2026-10-23T10:00:00Z' };
  const build = { kind: 'claude', model: 'opus', label: 'Builder', started: '2026-10-23T10:10:00Z' };
  const threads = { 'w/A1': [status('2026-10-23T10:05:00Z', 'Prototyping: the notes', { planner: true }), status('2026-10-23T10:12:00Z', 'Building: the page', { phase: 'building' }), status('2026-10-23T10:15:00Z', 'Prototyping: the takes', { planner: true })] };
  const card = (agents, lines = threads) => board({ pr: null, now: Date.parse('2026-10-23T10:20:00Z'), agents: { A1: agents }, threads: lines }).items.find((i) => i.key === 'w/A1');
  const alone = card({ main: proto });
  assert.deepEqual([alone.lane, alone.builder.planner, alone.builder.kind, alone.builder.progress, alone.builder.phase], ['todo', true, 'prototype', 'Prototyping · the takes', null]);
  const both = card({ main: proto, fix: build });
  assert.deepEqual([both.lane, both.builder.planner, both.builder.kind, both.builder.progress, both.builder.phase], ['progress', false, 'claude', 'Building · the page', 'building']);
  assert.equal(card({ main: build }).builder.planner, false);
  assert.equal(card({ main: proto }, {}).builder.progress, 'prototyping');
  assert.equal(card({ main: { ...proto, kind: 'grill', model: 'opus' } }, {}).builder.progress, 'grilling');
  assert.equal(card({ main: build }, {}).builder.progress, null);
});

test('a planner\'s agent and status lines in the thread are marked planner and name its model and kind; an implementer\'s are not', () => {
  const agents = {
    main: { kind: 'prototype', model: 'sonnet', label: 'Prototype', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:30:00Z' },
    grill: { kind: 'grill', model: 'opus', label: 'Grill agent', started: '2026-10-23T10:01:00Z' },
    build: { kind: 'claude', model: 'opus', label: 'Builder', started: '2026-10-23T10:02:00Z' },
  };
  const lines = [{ ts: '2026-10-23T10:05:00Z', who: 'claude', kind: 'status', text: 'Reading: the notes', planner: true }, { ts: '2026-10-23T10:06:00Z', who: 'claude', kind: 'status', text: 'Building: the page' }];
  const msgs = threadOf('w/A1', { lines, agents });
  assert.deepEqual(msgs.map((m) => [m.text, Boolean(m.planner)]), [
    ['Claude Sonnet prototype started', true], ['Claude Opus grill started', true], ['Claude Opus implementer started', false],
    ['Reading: the notes', true], ['Building: the page', false], ['Claude Sonnet prototype finished', true],
  ]);
});

// docs/adr/2026-11-07-0700-one-agents-status-lines-fold-into-one-line.md
test("a thread's status line names the agent it belongs to: the newest started of its kind of work that was running at its time; a line no agent covers names none", () => {
  const agents = {
    old: { kind: 'claude', model: 'opus', label: 'Builder', started: '2026-10-23T10:00:00Z', done: '2026-10-23T10:10:00Z' },
    build: { kind: 'claude', model: 'opus', label: 'Builder', started: '2026-10-23T10:20:00Z' },
    proto: { kind: 'prototype', model: 'sonnet', label: 'Prototype', started: '2026-10-23T10:15:00Z' },
  };
  const status = (ts, planner) => ({ ts, who: 'claude', kind: 'status', text: `at ${ts}`, ...(planner ? { planner: true } : {}) });
  const lines = [status('2026-10-23T09:00:00Z'), status('2026-10-23T10:05:00Z'), status('2026-10-23T10:16:00Z', true), status('2026-10-23T10:25:00Z'), status('2026-10-23T10:26:00Z', true)];
  const got = threadOf('w/A1', { lines, agents }).filter((m) => m.kind === 'status').map((m) => [m.ts.slice(11, 16), m.run || null, m.running ?? null]);
  assert.deepEqual(got, [['09:00', null, null], ['10:05', '2026-10-23T10:00:00Z', false], ['10:16', '2026-10-23T10:15:00Z', true], ['10:25', '2026-10-23T10:20:00Z', true], ['10:26', '2026-10-23T10:15:00Z', true]]);
  const ends = threadOf('w/A1', { lines, agents }).filter((m) => m.kind === 'agent').map((m) => [m.text.split(' ').pop(), m.run, m.agent]);
  assert.deepEqual(ends.filter(([, run]) => run === '2026-10-23T10:00:00Z'), [['started', '2026-10-23T10:00:00Z', 'Claude Opus implementer'], ['finished', '2026-10-23T10:00:00Z', 'Claude Opus implementer']]);
  // A line's own run id wins over the time guess: this one falls in both runs' time but names the older.
  const tagged = threadOf('w/A1', { lines: [{ ...status('2026-10-23T10:25:00Z'), run: '2026-10-23T10:00:00Z' }], agents }).find((m) => m.kind === 'status');
  assert.deepEqual([tagged.run, tagged.running], ['2026-10-23T10:00:00Z', false]);
});

// docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
// docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md
test("a card's bare Grill and Prototype taps are muted request entries in its thread carrying their command key, one with text is the owner's message with the request as its footer status, an answer's status is answers submitted, and a quick ask has no Implementation requested line", () => {
  const ev = (id, kind, data, ts) => ({ id, ts, kind, data: { key: 'w/A1', ...data }, reply: null });
  const events = [
    { id: 'a1', ts: '2026-10-23T09:00:00Z', kind: 'ask', data: { text: 'Add a badge', quick: true }, reply: null },
    ev('g1', 'grill-more', {}, '2026-10-23T10:00:00Z'), ev('p1', 'prototype-request', {}, '2026-10-23T10:01:00Z'),
    ev('g2', 'grill-more', { text: 'Ask about the colours' }, '2026-10-23T10:02:00Z'), ev('p2', 'prototype-request', { text: 'Phone width first' }, '2026-10-23T10:03:00Z'),
    { id: 'q1a', ts: '2026-10-23T10:04:00Z', kind: 'owner-answer', data: { id: 'q1', label: 'A. Keep it', note: 'yes' }, reply: null },
  ];
  const msgs = threadOf('w/A1', { events, fromAsk: 'a1', owner: { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Keep it?' }] } });
  assert.deepEqual(msgs.map((m) => [m.kind, m.text, Boolean(m.request), m.status || null, m.command || null]), [
    ['ask', 'Add a badge', false, null, null],
    ['grill-more', 'Grill requested', true, null, 'grill'], ['prototype-request', 'Prototype requested', true, null, 'prototype'],
    ['grill-more', 'Ask about the colours', false, 'Grill requested', null], ['prototype-request', 'Phone width first', false, 'Prototype requested', null],
    ['owner-answer', 'Question 1 · Keep it?\n→ A. Keep it · yes', false, 'answers submitted', null],
  ]);
  assert.deepEqual(msgs.filter((m) => m.status).map((m) => m.state), ['waiting', 'waiting', 'waiting']);
  assert.equal(threadOf('w/A1', { events: [{ ...events[0], data: { text: 'Add a badge' } }], fromAsk: 'a1' }).length, 1);
});

// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
test("a thread message's footer names Implement when that sent it; a Reply, being the default message, and a one-button box's message have none", () => {
  const ev = (id, data) => ({ id, ts: `2026-10-23T10:0${id.slice(1)}:00Z`, kind: 'item-message', data: { key: 'w/A1', ...data }, reply: null });
  const events = [ev('m1', { text: 'Use the blue', intent: 'build' }), ev('m2', { text: 'Just a reply', intent: 'reply' }), ev('m3', { text: 'Sent' })];
  const shown = (opts) => threadOf('w/A1', { events, ...opts }).map((m) => [m.text, m.status || null, Boolean(m.request)]);
  assert.deepEqual(shown({}), [['Use the blue', 'Implement', false], ['Just a reply', null, false], ['Sent', null, false]]);
});

// docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md
test("a thread-file line a button wrote is a request line carrying its command key, naming its mark when its words vary", () => {
  const lines = [
    { ts: '2026-10-23T10:00:00Z', who: 'claude', text: 'Marked as staged', command: 'staged', sendId: 's1' },
    { ts: '2026-10-23T10:01:00Z', who: 'love', text: 'Blocked until Fri 10/24, 9:00 AM', command: 'hold', by: 'Dana Reyes' },
    { ts: '2026-10-23T10:02:00Z', who: 'love', text: 'Earlier hand-typed line' },
  ];
  assert.deepEqual(threadOf('w/A1', { lines }).map((m) => [m.kind ?? null, m.command ?? null, Boolean(m.request), m.mark ?? null, m.by ?? null]), [
    ['command', 'staged', true, 'Marked as staged', null], ['command', 'hold', true, 'Blocked', 'Dana Reyes'], [null, null, false, null, null],
  ]);
  // A link's line names the other card by key, drawn with its ref as it stands, and links to it.
  const cards = new Map([['w/A2', { ref: '#12' }]]);
  const linked = threadOf('w/A1', { lines: [{ ts: '2026-11-06T10:00:00Z', who: 'claude', text: 'Related to', command: 'related', card: 'w/A2' }], cards });
  assert.deepEqual(linked.map((m) => [m.text, m.words, m.link, m.card, m.mark]), [['Related to #12', 'Related to', '#selectedCard=w%2FA2', 'w/A2', 'Related to']]);
  assert.deepEqual(Object.keys(COMMANDS), ['prototype', 'grill', 'visual', 'reviewer', 'research', 'prototype-started', 'grill-started', 'visual-started', 'reviewer-started', 'research-started', 'reask', 'hold', 'resume', 'done', 'reopened', 'cancelled', 'discussing', 'staged', 'readied', 'related', 'unrelated', 'followup', 'followup-of', 'filed', 'created', 'created-from', 'blocked-by', 'unblocks',
    'bumped', 'unbumped', 'merge', 'served', 'killed', 'script-ran', 'script-declined', 'tagged', 'untagged', 'tag-archived', 'tag-restored', 'belled', 'unbelled',
    'blocker-removed', 'blocks-removed', 'blocked-until', 'until-cleared', 'recommend-cleared', 'recommend-dismissed']);
});

test('only a running build keeps the board from being idle: a running planner leaves Pull free to start the next ready card', () => {
  const card = (agents) => ({ key: 'w/A1', lane: 'todo', buildable: true, phase: 'ready', blockedBy: [], agents });
  for (const kind of ['prototype', 'grill']) assert.equal(pullOf([card([{ kind, started: '2026-10-23T10:00:00Z', done: null }])]).idle, true, kind);
  assert.equal(pullOf([card([{ kind: 'claude', started: '2026-10-23T10:00:00Z', done: null }])]).idle, false);
});

// docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md
test('every card In Progress takes one implementer slot until it lands, whatever runs on it; the pull fills the rest, bumped first', () => {
  const at = '2026-11-13T10:00:00Z';
  const run = (kind, more = {}) => ({ name: 'main', kind, started: at, done: null, ...more });
  const card = (key, more = {}) => ({ key, title: 'feat: task', lane: 'todo', kind: 'work', buildable: true, phase: 'ready', blockedBy: [], questions: null, grilling: false, working: false, held: false, agents: [], ...more });
  const progress = (key, more) => card(key, { lane: 'progress', buildable: false, state: null, ...more });
  const todo = ['w/T1', 'w/T2', 'w/T3'].map((k) => card(k));
  const bumped = card('w/T4', { bumpedAt: at });
  const lane = [
    progress('w/P1', { agents: [run('claude')] }),
    progress('w/P2', { waitsOn: 'checking', agents: [run('claude', { done: at })] }),
    progress('w/P3', { builder: { phase: 'landing' }, agents: [run('claude', { label: 'Lander' })] }),
    progress('w/P4', { waitsOn: 'owner' }),
    progress('w/P5', { agents: [run('claude', { pause: { cause: 'usage', at, paused: at } })] }),
    progress('w/P6', { stalled: 'Crashed twice', agents: [run('claude', { stopped: { run: 'build', at } })] }),
    progress('w/P7', { agents: [run('claude', { waits: 'tests' }), { name: 'tests', kind: 'helper', writes: true, started: at, done: null }] }),
  ];
  const others = [card('w/R1', { lane: 'review', buildable: false, agents: [run('claude', { label: 'Rebase' })] }), card('w/G1', { phase: 'grilling', grilling: true, agents: [{ kind: 'grill', started: at, done: null }] })];
  const full = pullOf([...lane, ...others, ...todo, bumped], { cap: 7 });
  assert.deepEqual([full.free, full.pulls], [0, []], 'building, checking, landing, waiting on the owner, paused, stalled or helped: each task In Progress is one slot');
  assert.deepEqual(pullOf([...lane, ...others, ...todo, bumped], { cap: 9 }).pulls, ['w/T4', 'w/T1'], 'a task In Review or Todo takes none, and the bumped task goes first');
  const landed = pullOf([...lane.filter((i) => i.key !== 'w/P2'), { ...lane[1], lane: 'done' }, ...todo, bumped], { cap: 7 });
  assert.deepEqual(landed.pulls, ['w/T4'], 'once one lands, the next starts, bumped first');
  assert.deepEqual(pullOf([...lane.slice(0, 2), ...todo]).pulls, ['w/T1', 'w/T2', 'w/T3'], 'the default cap of 5 leaves room for every ready task beside two In Progress');
  assert.deepEqual(pullOf([...lane.slice(0, 3), ...todo]).pulls, ['w/T1', 'w/T2'], 'the default cap of 5 stops the pull at five cards In Progress');
  assert.equal(pullOf([lane[1]]).idle, false, 'a task in Orchestrator review keeps the board from idle');
  assert.equal(pullOf([lane[3]]).idle, true, 'a task waiting on the owner leaves it idle');

  const started = pullOf([progress('w/T1', { agents: [run('claude')] }), ...todo.slice(1)], { cap: 2 });
  assert.deepEqual([started.held, started.pulls], [1, ['w/T2']], 'a pulled task, once its start moves it In Progress, counts as a task in the lane');
});

// docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md
test('every helper a card asks for launches at once, whatever the cap, and a read-only helper alone leaves the board idle', () => {
  const at = '2026-11-06T10:00:00Z';
  const card = (key, more = {}) => ({ key, title: 'feat: task', lane: 'todo', kind: 'work', buildable: true, phase: 'ready', blockedBy: [], questions: null, grilling: false, working: false, held: false, agents: [], ...more });
  const progress = (key, agents) => card(key, { lane: 'progress', buildable: false, state: null, agents });
  const main = (more = {}) => ({ name: 'main', kind: 'claude', started: at, done: null, ...more });
  const helper = (name, more = {}) => ({ name, kind: 'helper', writes: true, started: at, done: null, ...more });
  const asked = (name, writes = true) => helper(name, { started: null, requested: at, writes });
  const top = progress('w/P1', [main(), asked('a'), asked('look', false)]);
  const out = pullOf([top, card('w/T1')], { cap: 1 });
  assert.deepEqual([out.helpers, out.pulls], [[{ key: 'w/P1', name: 'a' }, { key: 'w/P1', name: 'look' }], []]);
  assert.deepEqual(pullOf([{ ...top, lane: 'done' }], { cap: 5 }).helpers, [], 'a closed task launches none');
  assert.equal(pullOf([progress('w/P1', [main(), helper('survey', { writes: false })])]).idle, false);
  assert.equal(pullOf([progress('w/P1', [helper('survey', { writes: false })])]).idle, true, 'a read-only helper alone leaves the board idle, as a planner does');
});

// docs/adr/2026-11-03-1631-the-idle-pull-takes-ready-cards-first.md
test('the pull takes only ready cards in board order, never a card with no state', () => {
  const card = (key, more = {}) => ({ key, title: 'feat: task', lane: 'todo', kind: 'work', buildable: true, state: null, blockedBy: [], questions: null, grilling: false, working: false, held: false, agents: [], ...more });
  const items = [card('w/A1'), card('w/A2', { phase: 'ready' }), card('w/A3'), card('w/A4', { phase: 'ready' }), card('w/A5', { phase: 'ready', blockedBy: [{ key: 'w/X' }], blocked: true })];
  assert.deepEqual(pullOf(items).pullable, ['w/A2', 'w/A4']);
});

// docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md
test("a held incoming-PR review is in the Auto Review lane, in Needs you and among the owner's pushes", () => {
  const built = buildBoard({
    autoReview: true, files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One' }] } }],
    incoming: { at: '2026-11-03T11:56:00Z', repo: 'o/r', prs: [{ number: 437, title: 'One endpoint', author: 'quinn', url: 'u', head: 'h', touches: ['w/A1'], asked: false }] },
    reviewRecords: { 437: { number: 437, title: 'One endpoint', author: 'quinn', url: 'u', head: 'h', touches: ['w/A1'], state: 'needs', text: 'Clashes with A1.', at: '2026-11-03T11:58:00Z' } },
    now: Date.parse('2026-11-03T12:00:00Z'),
  });
  assert.deepEqual(built.reviews.cards.map((c) => [c.number, c.state, c.touches.map((t) => t.key)]), [[437, 'needs', ['w/A1']]]);
  assert.deepEqual(needsAnswer(built).items.at(-1), { kind: 'Review', text: 'PR #437 One endpoint · review held for you', url: '#review=437' });
  assert.match(built.needsSummary, /1 review held/);
  assert.deepEqual(ownerActions(built).map((a) => a.tag), ['review-437']);
});

test("a card whose code landed stays in In Review on its owner step, the step as its Next with no bump, until the owner's Done; an open PR, a Done card whose PR closed unmerged and a reopening go as before", () => {
  const step = 'Add the npm trusted publisher and tag a release';
  const close = (ts) => ({ id: 'c' + ts, ts, kind: 'card-done', data: { key: 'w/A1' }, reply: null });
  const merged = { ...greenDraft, isDraft: false, state: 'MERGED', mergedAt: '2026-10-23T11:00:00Z' };
  const card = (item, { pr = merged, events = [], threads = {} } = {}) => board({ pr, events, threads, item: { lane_at: '2026-10-23T11:00:00Z', closed_at: '2026-10-23T11:00:00Z', owner_step: step, ...item } }).items.find((i) => i.key === 'w/A1');
  const look = (c) => [c.lane, c.waitsOn, c.next, c.bumpable, c.action, c.finishable];
  const waiting = ['review', 'owner', step, false, { kind: 'close', url: '#selectedCard=w%2FA1&reply', label: step, step }, true];
  assert.deepEqual(look(card({})), waiting);
  assert.deepEqual(look(card({ lane: 'done' }, { pr: null })), waiting);
  assert.deepEqual(look(card({ lane: 'done', prs: [{ number: 7, merged_at: '2026-10-23T11:00:00Z' }] }, { pr: null })), waiting);
  // The owner's Done closes it at once; a Done older than the landing doesn't.
  assert.deepEqual(look(card({ lane: 'done' }, { events: [close('2026-10-23T11:30:00Z')] })).slice(0, 5), ['done', null, null, false, null]);
  assert.deepEqual(look(card({ lane: 'done', lane_at: '2026-10-23T11:40:00Z', closed_at: '2026-10-23T11:40:00Z' }, { events: [close('2026-10-23T11:30:00Z')] })), waiting);
  // Before the code lands the card waits on its PR as ever.
  const open = card({}, { pr: { ...greenDraft, isDraft: false, checks: { state: 'pass' } } });
  assert.deepEqual([open.lane, open.next, open.action], ['review', 'Waiting for PR reviewers', null]);
  // A Done card whose PR closed unmerged never landed: its step doesn't hold it.
  assert.deepEqual(look(card({ lane: 'done' }, { pr: { ...merged, state: 'CLOSED', mergedAt: null } })).slice(0, 5), ['done', null, null, false, null]);
  // A reopened card Claude has answered waits on the same Done, reading its step.
  const msg = { id: 'm1', ts: '2026-10-23T11:30:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
  const reopened = { lane: 'review', reopened_at: '2026-10-23T11:20:00Z' };
  // Once the owner has written, only the orchestrator's newer close mark offers it
  // (docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md).
  const answer = { threads: { 'w/A1': [{ ts: '2026-10-23T11:40:00Z', who: 'claude', text: 'Done that.' }] } };
  assert.deepEqual(look(card(reopened, { events: [msg], ...answer })).slice(0, 5), ['review', null, null, true, null]);
  const answered = card({ ...reopened, waits_on_owner: { on: 'close', at: '2026-10-23T11:41:00Z', phase: 'new', lane: 'review' } }, { events: [msg], ...answer });
  assert.deepEqual(look(answered), waiting);
  // Until Claude answers, the reply keeps it in In Review waiting on the orchestrator
  // (docs/adr/2026-11-09-1804-in-progress-means-a-builder-runs.md).
  assert.deepEqual(look(card(reopened, { events: [msg] })), ['review', null, 'Your reply waits on the orchestrator', true, null, true]);
});

// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md
test("a landed release card waits in In Review while it publishes, asks for the owner's Done once published, reads its failure while failed, and closes on the owner's Done", () => {
  const close = (ts) => ({ id: 'c' + ts, ts, kind: 'card-done', data: { key: 'w/A1' }, reply: null });
  const card = (release, { events = [], lane = 'done' } = {}) => board({ pr: null, events, item: { lane, lane_at: '2026-11-17T19:00:00Z', closed_at: '2026-11-17T19:00:00Z', release: { version: '0.19.1', tag: 'v0.19.1', since: '2026-11-17T19:00:00Z', ...release } } }).items.find((i) => i.key === 'w/A1');
  const look = (c) => [c.lane, c.waitsOn, c.next, c.action?.kind ?? null, c.finished, c.release];
  assert.deepEqual(look(card({ state: 'publishing' })), ['review', null, null, null, false, { state: 'publishing', version: '0.19.1', url: null, failure: null }]);
  const url = 'https://github.com/o/r/actions/runs/5';
  assert.deepEqual(look(card({ state: 'published', url })), ['review', 'owner', 'Tap Done', 'close', false, { state: 'published', version: '0.19.1', url, failure: null }]);
  assert.deepEqual(look(card({ state: 'failed', url, failure: 'a test (a.test.mjs:9)' })), ['review', null, null, null, false, { state: 'failed', version: '0.19.1', url, failure: 'a test (a.test.mjs:9)' }]);
  assert.equal(card({ state: 'publishing' }).laneSince, '2026-11-17T19:00:00Z');
  // The owner's Done closes it at once, whatever its state.
  for (const state of ['publishing', 'published', 'failed']) assert.deepEqual(look(card({ state }, { events: [close('2026-11-17T20:00:00Z')] })), ['done', null, null, null, true, null], state);
  // Before its code lands, the card is wherever its build is.
  assert.equal(card({ state: 'publishing' }, { lane: 'progress' }).release, null);
});

// docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md
test("a card waiting on its owner step reads what its code check waits for, or that the check can't run", () => {
  const step = 'Publish kickflip to npm';
  const card = (item) => board({ pr: null, item: { lane: 'done', lane_at: '2026-10-23T11:00:00Z', closed_at: '2026-10-23T11:00:00Z', owner_step: step, ...item } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(card({ owner_check: { check: 'npm kickflip 0.3.*', since: '2026-10-23T11:00:00Z' } }).action.check, { words: 'kickflip@0.3.* on npm', broken: null });
  assert.deepEqual(card({ owner_check: { check: 'npm kickflip 0.3.*', since: '2026-10-23T11:00:00Z', broken: 'npm view failed: E404' } }).action.check,
    { words: 'kickflip@0.3.* on npm', broken: 'npm view failed: E404' });
  assert.equal(card({}).action.check, undefined);
  // Before the code lands, the card waits on its build and reads no check.
  assert.equal(card({ lane: 'progress', owner_check: { check: 'npm kickflip 0.3.*', since: '2026-10-23T11:00:00Z' } }).action?.check, undefined);
});

// docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md
test('a draft PR waits in In Review with Action needed "Review draft PR #N" from the moment it opens, whatever its CI, which still shows', () => {
  const card = (checks, item = {}) => board({ pr: { ...greenDraft, checks: { state: checks } }, item }).items.find((i) => i.key === 'w/A1');
  for (const checks of ['pending', 'fail', 'pass', 'none']) {
    const c = card(checks);
    assert.deepEqual([c.lane, c.waitsOn, c.next, c.action, resolvedByOf(c.action), c.pr.checks.state],
      ['review', 'ready', 'Review draft PR #7', { kind: 'ready', url: 'https://github.com/o/r/pull/7', label: 'Review draft PR #7' }, 'github', checks], checks);
  }
  assert.equal(card('pending', { next: 'Wait for the design pass' }).next, 'Review draft PR #7');
  // A builder fixing the draft takes it back to In Progress.
  const fixing = board({ pr: { ...greenDraft, checks: { state: 'fail' } }, agents: { A1: { main: { started: '2026-10-23T10:00:00Z' } } } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([fixing.lane, fixing.waitsOn, fixing.action], ['progress', 'builder', null]);
});

test('with Skip the draft on, a draft waits on its CI in In Review with no Action needed, reads Fix the failing CI there once red, and a ready PR reads as before', () => {
  const card = (pr) => board({ pr, skipDraft: true }).items.find((i) => i.key === 'w/A1');
  for (const checks of ['pending', 'pass', 'none']) {
    const c = card({ ...greenDraft, checks: { state: checks } });
    assert.deepEqual([c.lane, c.waitsOn, c.next, c.action, resolvedByOf(c.action)], ['review', 'ci', 'Marked ready for review once CI passes', null, null], checks);
  }
  const red = card({ ...greenDraft, checks: { state: 'fail' } });
  assert.deepEqual([red.lane, red.waitsOn, red.next, red.action], ['review', null, 'Fix the failing CI', null]);
  const ready = card({ ...greenDraft, isDraft: false });
  assert.deepEqual([ready.lane, ready.waitsOn, ready.next, ready.action], ['review', 'reviewers', 'Waiting for PR reviewers', null]);
  assert.deepEqual(board({ skipDraft: true }).needs, []);
});

// docs/adr/2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md
test('a board is strictly idle only with nothing building, grilling, prototyping or landing', () => {
  const at = '2026-11-04T10:00:00Z';
  const built = (item = {}, agents = {}, events = []) => buildBoard({ now: Date.parse(at), owner: {}, events,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', ...item }, { id: 'A2', title: 'Two', lane: 'done', closed_at: at }] } }] });
  assert.equal(strictlyIdle(built()), true, 'a ready task with nothing running is idle');
  assert.equal(strictlyIdle(built({}, { A1: { main: { kind: 'claude', started: at } } })), false, 'a builder runs');
  assert.equal(strictlyIdle(built({}, { A1: { main: { kind: 'claude', started: at, done: at } } })), true, 'a finished builder');
  assert.equal(strictlyIdle(built({}, { A1: { main: { kind: 'grill', started: at } } })), false, 'a grill runs');
  assert.equal(strictlyIdle(built({}, {}, [{ id: 'e1', ts: at, kind: 'prototype-request', data: { key: 'w/A1' }, reply: null }])), false, 'a prototype is under way');
  assert.equal(strictlyIdle(built({ lane: 'progress' }, { A1: { main: { kind: 'claude', started: at, done: at, handed_back: at } } })), false, 'a task waits to land');
  assert.equal(strictlyIdle(built({ phase: 'ready' })), true, 'a ready task nobody pulled');
  assert.equal(strictlyIdle({ ...built(), working: 1 }), true, 'a working mark is display only');
});

test('the idle notification waits the minutes set into an idle stretch', () => {
  const at = (m) => new Date(Date.parse('2026-11-04T10:00:00Z') + m * 60000);
  const began = idleStep({}, { idle: true, now: at(0), minutes: 30 }).state;
  assert.equal(idleStep(began, { idle: true, now: at(29), minutes: 30 }).push, false);
  assert.equal(idleStep(began, { idle: true, now: at(30), minutes: 30 }).push, true);
});

test('the idle notification pushes once 15 minutes into an idle stretch, and again only after the board was busy', () => {
  let now = Date.parse('2026-11-04T10:00:00Z');
  const tick = (minutes) => { now += minutes * 60000; };
  let state = {};
  const step = (idle) => {
    const r = idleStep(state, { idle, now: new Date(now), minutes: 15 });
    state = r.state;
    return r.push;
  };
  assert.equal(step(true), false);
  const turnedOn = state.last;
  tick(14);
  assert.equal(step(true), false, '14 minutes is not yet idle');
  tick(1);
  assert.equal(step(true), true, '15 minutes idle pushes');
  assert.equal(state.last, new Date(now).toISOString());
  assert.notEqual(state.last, turnedOn);
  tick(30);
  assert.equal(step(true), false, 'one push per idle stretch');
  tick(1);
  assert.equal(step(false), false);
  assert.deepEqual(state, { last: new Date(now - 31 * 60000).toISOString() }, 'busy ends the stretch and keeps the last push');
  tick(1);
  assert.equal(step(true), false);
  tick(10);
  assert.equal(step(false), false, 'busy again inside 15 minutes');
  tick(1);
  assert.equal(step(true), false);
  tick(15);
  assert.equal(step(true), true, 'a new stretch pushes again');
});

test("the idle push sums up the cards landed since the last idle push", () => {
  const items = [
    { id: 'A1', title: 'Old', lane: 'done', closed_at: '2026-11-04T09:00:00Z' },
    { id: 'A2', title: 'Two', lane: 'done', closed_at: '2026-11-04T10:10:00Z' },
    { id: 'A3', title: 'Three', lane: 'done', closed_at: '2026-11-04T10:20:00Z', prs: [{ repo: 'o/r', number: 3, merged_at: '2026-11-04T10:20:00Z' }] },
    { id: 'A4', title: 'Unlanded', lane: 'done', closed_at: '2026-11-04T10:20:00Z', prs: [{ repo: 'o/r', number: 4 }] },
    { id: 'B1', title: 'Open' },
  ];
  const built = buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), events: [], owner: {}, prs: { 'o/r#4': { state: 'CLOSED' } }, files: [{ slug: 'w', itemFile: { internal: true, items } }] });
  const ref = (id) => built.items.find((i) => i.id === id).ref;
  assert.equal(idleSummary(built.items, '2026-11-04T10:00:00Z'), `2 tasks landed: ${ref('A3')}, ${ref('A2')}`);
  assert.equal(idleSummary(built.items, '2026-11-04T10:15:00Z'), `1 task landed: ${ref('A3')}`);
  assert.equal(idleSummary(built.items, '2026-11-04T10:30:00Z'), 'Nothing closed since the last idle notification.');
  const many = Array.from({ length: 7 }, (_, i) => ({ kind: 'work', lane: 'done', ref: `B${i}`, closedAt: '2026-11-04T10:20:00Z', prs: [] }));
  assert.equal(idleSummary(many, '2026-11-04T10:00:00Z'), '7 tasks landed: B0, B1, B2, B3, B4, B5, B6');
});

// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md: the board groups events by card once per build,
// and lines at the same moment keep the event log's order.
test("a card's thread keeps the event log's order across its own key, its ask's and its questions, and shows its ask once", () => {
  const ts = '2026-10-23T10:00:00Z';
  const ask = { id: 'k0', ts: '2026-10-23T09:00:00Z', kind: 'ask', data: { text: 'Make one' }, reply: null };
  const msg = (id, key) => ({ id, ts, kind: 'item-message', data: { key, text: id }, reply: null });
  const answer = (id, q) => ({ id, ts, kind: 'owner-answer', data: { id: q, choice: 'A' }, reply: null });
  const events = [ask, msg('m1', 'w/A1'), answer('a2', 'q2'), msg('m2', 'ask:k0'), answer('a1', 'q1'), msg('m3', 'w/A1')];
  const owner = { items: [{ id: 'q1', topic: 'item:w/A1', question: 'One?' }, { id: 'q2', topic: 'item:w/A1', question: 'Two?' }] };
  // The two answers share a ts, so they fold into one message in log order.
  const thread = threadOf('w/A1', { events, owner, fromAsk: 'k0' });
  assert.deepEqual(thread.map((m) => m.eventId), ['k0', 'm1', 'm2', 'm3', 'a2']);
  assert.deepEqual(thread.at(-1).answers.map((a) => a.eventId), ['a2', 'a1']);
  assert.deepEqual(threadOf('w/A1', { events, owner, fromAsk: 'k0', moved: ['k0'] }).map((m) => m.eventId), ['k0', 'm1', 'm2', 'm3', 'a2']);
});

// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md: the server shares one build of its data and adds
// the hub's side, the session's pending prompts and whether it listens, to each board it serves.
test("the hub's side added to a shared build gives the board built with it", () => {
  const perm = { id: 'p1', tool: 'Bash', action: 'run npm test', detail: 'npm test', rule: 'Bash(npm test)', questions: null, cwd: '~/r', at: '2026-10-30T10:00:00Z' };
  const snapshot = { now: Date.parse('2026-10-30T11:00:00Z'), fromWaves: false, files: [], events: [], checked: { at: '2026-10-30T10:59:00Z', every: 30 } };
  assert.deepEqual(withHub(buildBoard(snapshot), { listen: 'asleep', prompts: [perm] }), buildBoard({ ...snapshot, listen: 'asleep', prompts: [perm] }));
  assert.deepEqual(withHub(buildBoard(snapshot), {}), buildBoard(snapshot));
});

test("a thread line carries no log, since the page links none, and an old launch line reads without the clause naming its log under the logs folder", () => {
  const at = (text, log) => threadOf('w/A1', { lines: [{ ts: '2026-11-04T19:10:00Z', text, ...(log ? { log } : {}) }] })[0];
  const kept = at('Builder launched headless on Claude Sonnet in /wt/GH-222.', 'builder-GH-222-x.log');
  assert.deepEqual([kept.text, kept.log], ['Builder launched headless on Claude Sonnet in /wt/GH-222.', undefined]);
  const old = at('Lander launched headless on Claude Sonnet in /wt/GH-222; its log is /Users/lovek4d/.claude/kickflip/logs/lander-GH-222-2026-11-04T19-10-31-120Z.log.');
  assert.deepEqual([old.text, old.log], ['Lander launched headless on Claude Sonnet in /wt/GH-222.', undefined]);
  const elsewhere = at('Builder launched headless on Claude Sonnet in /wt/A; its log is /tmp/x.log.');
  assert.match(elsewhere.text, /its log is \/tmp/);
});

test("a re-ask of a resolved question is pending while its reask-request is newer than the question's resolved_at, and reads as a muted 're-ask requested' entry in the card's thread", () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'Yes' }], resolved: 'Picked A', resolved_at: '2026-10-23T11:00:00Z' };
  const reask = (ts) => ({ id: `r-${ts}`, ts, kind: 'reask-request', data: { key: 'w/A1', question: 'q1' }, reply: null });
  assert.equal(ownerQuestion(q, [], [], []).reask, null);
  assert.equal(ownerQuestion(q, [], [], [reask('2026-10-23T10:00:00Z')]).reask, null, 'one the question was resolved after is done');
  assert.deepEqual(ownerQuestion(q, [], [], [reask('2026-10-23T10:00:00Z'), reask('2026-10-23T12:00:00Z')]).reask, { id: 'r-2026-10-23T12:00:00Z', ts: '2026-10-23T12:00:00Z' });
  const msgs = threadOf('w/A1', { events: [reask('2026-10-23T12:00:00Z')], owner: { items: [q] } });
  assert.deepEqual(msgs.map((m) => [m.kind, m.text, Boolean(m.request)]), [['reask-request', 'Re-ask requested', true]]);
});

// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
test("a prototype request waits on its prototype: the card's own while it is under way and each question reading requested, none while a prototype agent runs or once the card is Done", () => {
  const plain = { id: 'q0', topic: 'item:w/A1', question: 'Where?', options: [{ id: 'A', label: 'Top' }] };
  const card = { id: 'p1', ts: '2026-10-23T10:00:00Z', kind: 'prototype-request', data: { key: 'w/A1' }, reply: null };
  const asked = { id: 'p2', ts: '2026-10-23T10:05:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'q0', note: '' }, reply: null };
  const waits = (opts) => { const b = board({ owner: { items: [plain] }, ...opts }); return prototypeWaits(b, opts.events); };
  assert.deepEqual(waits({ events: [card, asked] }), [
    { key: 'w/A1', request: 'p1', since: '2026-10-23T10:00:00Z' },
    { key: 'w/A1', request: 'p2', question: 'q0', since: '2026-10-23T10:05:00Z' },
  ]);
  assert.deepEqual(waits({ events: [] }), []);
  assert.deepEqual(waits({ events: [card, asked], agents: { A1: { p: { kind: 'prototype', started: '2026-10-23T10:10:00Z' } } } }), []);
  assert.deepEqual(waits({ events: [card, asked], item: { lane: 'done' }, pr: { ...greenDraft, state: 'MERGED' } }), []);
  // The round naming the question resolves it, and a question posted after the card's request answers that.
  const round = { id: 'q1', topic: 'item:w/A1', question: 'Which?', url: 'prototype-x.html?q=q1', options: [{ id: 'A', label: 'Top' }], round_of: 'q0', asked_at: '2026-10-23T11:00:00Z' };
  assert.deepEqual(prototypeWaits(board({ owner: { items: [{ ...plain, resolved: 'Followed by prototype round 1', resolved_at: '2026-10-23T11:00:00Z' }, round] }, events: [card, asked] }), [card, asked]), []);
});

// docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md
test("every unsorted new task's card or agent-added card is an intake wait from its event, picked up once the watcher marks it working, until it is sorted", () => {
  const at = (m) => `2026-11-06T10:${String(m).padStart(2, '0')}:00Z`;
  const ask = (id, m, extra = {}) => ({ id, ts: at(m), kind: 'ask', data: { text: `Task ${id}` }, reply: null, ...extra });
  const added = { id: 'c1', ts: at(3), kind: 'card-added', data: { key: 'w/A2', title: 'Follow-up' }, reply: null };
  const items = [{ id: 'A1', title: 'Filed', phase: 'grilling' }, { id: 'A2', title: 'Follow-up', unfiled: true }];
  const asked = (id, extra = {}) => ({ id: `T-${id.slice(1)}`, title: `Task ${id}`, from_ask: id, ...extra });
  const built = (events, { waveItems = items, working = {} } = {}) => buildBoard({ now: Date.parse(at(59)), events, working, files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: waveItems } }] });
  const waits = (events, options) => orchestratorWaits(built(events, options)).map(({ key, kind, since, picked, next }) => [key, kind, since, picked, next]);
  const sort = (id) => {
    const key = `w/T-${id.slice(1)}`;
    return `Triage the new task first, from what you know of the board, reading no code: ${triage(key)}. Then investigate: item notes, questions, a reply ${key}.`;
  };
  const triage = (key) => `item triage ${key} --title "<type>(<scope>): <summary>" --phase discussing|grilling|prototyping|researching|visual --summary "<your understanding of the task>" [--relate <keys>] [--parent <key> [--split]] [--blocked-by <keys>] [--ticket <id>], or --fold-into <task> for a duplicate`;
  const cards = [asked('e1'), asked('e2')];

  const byBuilder = ask('e1', 1, { data: { text: 'Task e1', asked: { by: 'builder', ref: 'T-9', key: 'w/T-9' } } });
  assert.match(waits([byBuilder], { waveItems: cards })[0][4], /a reply w\/T-1\. If it rests on a claim nobody has checked .* \(item brief w\/T-1 --kind reviewer\), before any plan or reply that rests on it\.$/);
  assert.doesNotMatch(waits([ask('e1', 1)], { waveItems: cards })[0][4], /reviewer/);
  // An ask with no card yet waits on no one: it is unfiled, for the board server to file.
  assert.deepEqual(waits([ask('e1', 1)]), []);
  assert.deepEqual(built([ask('e1', 1)]).unfiled, ['e1']);
  assert.deepEqual(waits([ask('e1', 1), ask('e2', 2)], { waveItems: cards }), [['w/T-1', 'intake', at(1), null, sort('e1')], ['w/T-2', 'intake', at(2), null, sort('e2')]]);
  assert.deepEqual(waits([ask('e1', 1)], { waveItems: cards, working: { e1: at(4) } }), [['w/T-1', 'intake', at(1), at(4), sort('e1')]], 'picked up when the watcher marks it working');
  assert.deepEqual(waits([ask('e1', 1)], { waveItems: [asked('e1', { phase: 'grilling' })] }), [], 'a sorted task is sorted');
  assert.deepEqual(waits([ask('e1', 1, { reply: { at: at(2) } })], { waveItems: [asked('e1', { answered_at: at(2) })] }).filter((w) => w[1] === 'intake'), [], 'an answered task is sorted');
  assert.deepEqual(waits([added]), [['w/A2', 'intake', at(3), null, `Triage the task an agent added, from what you know of the board: ${triage('w/A2')}. Then investigate: item notes.`]]);
  assert.deepEqual(waits([added], { waveItems: [{ id: 'A2', title: 'Follow-up', phase: 'grilling' }] }), [], 'a filed task is sorted');
  // A message on a work card's thread is no intake.
  const message = { id: 'm1', ts: at(4), kind: 'item-message', data: { key: 'w/A1', text: 'x' }, reply: null };
  assert.deepEqual(waits([message]).filter((w) => w[1] === 'intake'), []);
});

// docs/adr/2026-11-11-1300-a-planner-that-ends-without-its-question-waits-on-the-orchestrator.md
test("a planner's unasked line is an orchestrator wait on a card still in its phase, held until a question, a planner of its kind, or a new phase", () => {
  const at = '2026-11-04T10:00:00Z';
  const line = (kind) => ({ ts: at, who: 'claude', kind: 'hub', line: 'planner-unasked', text: `Its ${kind} planner ended without posting a question, so it waits on the orchestrator`, detail: kind });
  const waits = ({ phase, kind, agents = {}, owner = {} }) => orchestratorWaits(buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner, events: [], threads: { 'w/A1': [line(kind)] }, working: {},
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'todo', phase }] } }] })).map(({ kind: k, since, next }) => [k, since, next]);
  for (const [kind, phase] of [['grill', 'grilling'], ['prototype', 'prototyping']]) {
    const ended = { A1: { planner: { kind, started: '2026-11-04T09:00:00Z', done: '2026-11-04T09:59:00Z' } } };
    assert.deepEqual(waits({ phase, kind, agents: ended }), [['unasked', at, `Its ${kind} planner ended without its question: read its log, then post the question, start the planner again, or move the task's phase`]]);
    assert.deepEqual(waits({ phase: 'ready', kind, agents: ended }), [], 'a new phase clears it');
    assert.equal(waits({ phase, kind, agents: { A1: { planner: { ...ended.A1.planner, started: '2026-11-04T10:30:00Z', done: undefined } } } }).some((w) => w[0] === 'unasked'), false, 'a planner running again clears it');
  }
  assert.equal(waits({ phase: 'prototyping', kind: 'grill' }).some((w) => w[0] === 'unasked'), false, 'another phase than its planner kind');
});

// docs/adr/2026-11-14-2015-a-clean-visual-end-with-no-page-reads-unplaced.md
test("a visual-unplaced line is an orchestrator wait held until a page lands or a newer visual agent starts", () => {
  const at = '2026-11-04T10:00:00Z';
  const line = { ts: at, who: 'claude', kind: 'hub', line: 'visual-unplaced', text: 'Its visual agent ended without placing its page, so it waits on the orchestrator' };
  const page = { ts: '2026-11-04T10:10:00Z', who: 'claude', kind: 'visual', text: 'Page', link: 'https://x/y' };
  const waits = ({ thread = [line], agents = {} }) => orchestratorWaits(buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner: {}, events: [], threads: { 'w/A1': thread }, working: {},
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'todo', phase: 'ready' }] } }] })).map(({ kind, since }) => [kind, since]);
  const visual = (started, done) => ({ A1: { 'visual-1': { kind: 'visual', started, ...(done ? { done } : {}) } } });
  assert.deepEqual(waits({ agents: visual('2026-11-04T09:00:00Z', '2026-11-04T09:59:00Z') }), [['visual', at]]);
  assert.deepEqual(waits({ thread: [line, page], agents: visual('2026-11-04T09:00:00Z', '2026-11-04T09:59:00Z') }), [], 'a page clears it');
  assert.deepEqual(waits({ agents: visual('2026-11-04T10:30:00Z') }), [], 'a newer visual agent clears it');
});

// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
test("a block holds a card's calls and checking waits as it holds staging, and a pickup from before a wait's since doesn't pick it up", () => {
  const at = '2026-11-04T10:00:00Z';
  const built = ({ items, agents = {}, events = [], working = {} }) => buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner: {}, events, threads: {}, working,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
  const waits = (item, rest = {}) => orchestratorWaits(built({ items: [{ id: 'A1', title: 'One', lane: 'progress', ...item }], ...rest }))
    .filter((w) => w.kind !== 'limbo').map(({ kind, since, picked }) => [kind, since, picked]);
  const handed = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z', done: at, handed_back: at, calls: [{ at: '2026-11-04T09:30:00Z', text: 'x' }] } } };
  const verified = { A1: { main: { ...handed.A1.main, verified: { at: '2026-11-04T10:20:00Z' } } } };
  assert.deepEqual(waits({}, { agents: handed }), [['calls', at, null]]);
  assert.deepEqual(waits({ blocked_until: 'the load eases', block_reason: 'host busy' }, { agents: handed }), [], 'a block holds the calls');
  assert.deepEqual(waits({ blocked_until: 'the load eases', block_reason: 'host busy' }, { agents: verified }), [], 'and the check');
  assert.deepEqual(waits({ unblocked_at: '2026-11-04T10:40:00Z' }, { agents: handed }), [['unblocked', '2026-11-04T10:40:00Z', null], ['calls', '2026-11-04T10:40:00Z', null]],
    'the calls are owed from the block\'s end, beside the block\'s own wait');
  // A grill asked at 09:00 and marked working at 09:30 picks up the grill, not the calls that opened at 10:00.
  const grill = { id: 'g1', ts: '2026-11-04T09:00:00Z', kind: 'grill-more', data: { key: 'w/A1' }, reply: null };
  assert.deepEqual(waits({}, { agents: handed, events: [grill], working: { g1: '2026-11-04T09:30:00Z' } }).find((w) => w[0] === 'calls'), ['calls', at, null]);
});

// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
test("stalledStep pushes each card once its wait has been open 15 minutes, one per card, closes it when no wait of the card is that old, and skips it while the deaf push covers the board", () => {
  const t0 = Date.parse('2026-12-05T10:00:00Z');
  const at = (m) => new Date(t0 + m * 60000);
  const wait = (key, kind, m) => ({ key, ref: key === 'w/A1' ? '#624' : 'T-2', title: `Card ${key}`, kind, since: at(m).toISOString() });
  const step = (state, waits, m, covered = false, minutes = 15) => stalledStep(state, waits, at(m), { covered, minutes });
  const brief = (r) => ({ state: r.state, push: r.push.map((w) => [w.key, w.ref, w.since]), close: r.close });
  assert.deepEqual(brief(step(null, [wait('w/A1', 'calls', 0)], 20)), { state: { 'w/A1': at(0).toISOString() }, push: [], close: [] }, 'the first check records without pushing');
  assert.deepEqual(brief(step({}, [wait('w/A1', 'calls', 0)], 14)), { state: {}, push: [], close: [] }, 'under 15 minutes');
  const one = step({}, [wait('w/A1', 'calls', 0), wait('w/A1', 'reply', 5)], 15);
  assert.deepEqual(brief(one), { state: { 'w/A1': at(0).toISOString() }, push: [['w/A1', '#624', at(0).toISOString()]], close: [] }, 'one push per card, from its oldest wait');
  assert.deepEqual(brief(step(one.state, [wait('w/A1', 'reply', 5), wait('w/B2', 'staging', 1)], 30)),
    { state: { 'w/A1': at(0).toISOString(), 'w/B2': at(1).toISOString() }, push: [['w/B2', 'T-2', at(1).toISOString()]], close: [] }, 'another card pushes beside it; the first sounds no more while a wait of it stays old');
  assert.deepEqual(brief(step(one.state, [wait('w/A1', 'reply', 25)], 30)), { state: {}, push: [], close: ['w/A1'] }, 'closed once no wait of the card is 15 minutes old');
  assert.deepEqual(brief(step({}, [wait('w/A1', 'limbo', 0)], 60)), { state: {}, push: [], close: [] }, 'a limbo wait is backlog');
  assert.deepEqual(brief(step({}, [wait('w/A1', 'calls', 0)], 20, true)), { state: { 'w/A1': at(0).toISOString() }, push: [], close: [] }, 'skipped, never pushed later, while the deaf push covers the board');
  assert.deepEqual(brief(step({}, [wait('w/A1', 'calls', 0)], 29, false, 30)), { state: {}, push: [], close: [] }, 'under the minutes set');
  assert.deepEqual(brief(step({}, [wait('w/A1', 'calls', 0)], 30, false, 30)), { state: { 'w/A1': at(0).toISOString() }, push: [['w/A1', '#624', at(0).toISOString()]], close: [] }, 'at the minutes set');
  assert.deepEqual(brief(step(one.state, [wait('w/A1', 'calls', 0)], 20, false, 30)), { state: {}, push: [], close: ['w/A1'] }, 'raising the minutes closes a push no longer that old');
});

// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
const owedT0 = Date.parse('2026-12-08T00:00:00Z');
const owedAt = (m) => new Date(owedT0 + m * 60000).toISOString();
const owedBoard = (items, { agents = {}, threads = {}, landers = {}, now = 0 } = {}) => buildBoard({ now: owedT0 + now * 60000, owner: {}, events: [], threads, working: {}, landers,
  files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
// The stalled pushes at minute m for the waits the server builds from the board at that minute.
const stalledAt = (items, m, more = {}) => stalledStep({}, orchestratorWaits(owedBoard(items, { ...more, now: m })), new Date(owedT0 + m * 60000), { minutes: 15 })
  .push.map((w) => [w.key, w.kind, owedSince(w)]);

test("a blocked task's staging wait is owed from its blocker's close, before the block-ended step records unblocked_at", () => {
  const items = [{ id: 'A1', title: 'Staged', lane: 'todo', phase: 'staging', staged_at: owedAt(-90), deps: ['B1'] },
    { id: 'B1', title: 'Blocker', lane: 'done', phase: 'merged', closed_at: owedAt(0) }];
  assert.deepEqual(stalledAt(items, 1), [], 'the moment its blocker lands it owes a minute, not an hour and a half');
  assert.deepEqual(stalledAt(items, 15), [['w/A1', 'staging', owedAt(0)]]);
  const recorded = [{ ...items[0], unblocked_at: owedAt(0.1) }, items[1]];
  assert.deepEqual(stalledAt(recorded, 15.1), [['w/A1', 'staging', owedAt(0.1)]], 'and from unblocked_at once it is written');
  const outside = [{ id: 'A1', title: 'Staged', lane: 'todo', phase: 'staging', staged_at: owedAt(-90), deps: ['other:hub/T-9'], deps_ended: { 'other:hub/T-9': { at: owedAt(0), how: 'landed' } } }];
  assert.deepEqual(stalledAt(outside, 1), [], "a dep outside the board, from its recorded end");
  const never = [{ id: 'A1', title: 'Staged', lane: 'todo', phase: 'staging', staged_at: owedAt(-90) }];
  assert.deepEqual(stalledAt(never, 1), [['w/A1', 'staging', owedAt(-90)]], 'a task nothing blocked is owed from its staging');
});

test("a checking wait owes nothing while its land is the lander's or the board's, and a faulted land is owed", () => {
  const v = owedAt(-40);
  const agents = { A1: { main: { kind: 'claude', started: owedAt(-90), done: owedAt(-40), handed_back: owedAt(-40), verified: { at: v } } } };
  const items = [{ id: 'A1', title: 'Landing', lane: 'progress' }];
  const entry = { verified: v, pid: 7, alive: true, limited: false };
  const waits = (landers) => orchestratorWaits(owedBoard(items, { agents, landers })).map((w) => [w.kind, owedSince(w)]);
  assert.deepEqual(waits({ 'w/A1': entry }), [['checking', null]], 'a lander running the land suite');
  assert.deepEqual(waits({}), [['checking', null]], 'the board launching one');
  assert.deepEqual(stalledAt(items, 0, { agents, landers: { 'w/A1': entry } }), [], 'forty minutes landing is no stall');
  assert.deepEqual(waits({ 'w/A1': { ...entry, alive: false, relaunched: 1 } }), [['stale', owedAt(-40)]], 'a faulted land hands it back');
  const handed = { A1: { main: { kind: 'claude', started: owedAt(-90), done: owedAt(-40), handed_back: owedAt(-40) } } };
  assert.deepEqual(stalledAt(items, 0, { agents: handed }), [['w/A1', 'checking', owedAt(-40)]], 'an unverified hand-back is the orchestrator\'s to check');
});

test('a paused build owes nothing but the words waiting on a reply, and is owed again from when it resumed', () => {
  const pause = { cause: 'usage', words: 'usage limit', at: owedAt(-40), paused: owedAt(-30) };
  const ask = { ts: owedAt(-50), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', agent: 'main', text: 'Which file?' };
  const items = [{ id: 'A1', title: 'Building', lane: 'progress', phase: 'ready' }];
  const paused = { A1: { main: { kind: 'claude', started: owedAt(-90), pause } } };
  const owed = (agents, lines) => orchestratorWaits(owedBoard(items, { agents, threads: { 'w/A1': lines } })).map((w) => [w.kind, owedSince(w)]);
  assert.deepEqual(owed(paused, [ask]), [['ask', null]], "a paused build's ask waits on the pause");
  assert.deepEqual(stalledAt(items, 0, { agents: paused, threads: { 'w/A1': [ask] } }), []);
  const resumed = { ts: owedAt(-5), who: 'claude', kind: 'hub', line: 'resumed', text: 'Resumed: the usage pause lifted' };
  const running = { A1: { main: { kind: 'claude', started: owedAt(-90) } } };
  assert.deepEqual(owed(running, [ask, resumed]), [['ask', owedAt(-5)]], 'owed from the resume');
  assert.deepEqual(owed(running, [resumed]), [['stale', owedAt(-5)]], 'a build silent since before its pause, too');
  assert.deepEqual(stalledAt(items, 0, { agents: running, threads: { 'w/A1': [ask, resumed] } }), [], 'no push the moment the pause lifts');
  assert.deepEqual(stalledAt(items, 10, { agents: running, threads: { 'w/A1': [ask, resumed] } }), [['w/A1', 'ask', owedAt(-5)]]);
});

test('the timings of a wait read it through owedSince: its tone, its re-wakes and the again line', () => {
  const now = new Date(owedAt(0));
  const wait = (owed) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind: 'checking', since: owedAt(-60), owed, picked: null, next: 'Land it' });
  assert.equal(waitTone(wait(null), now), 'grey', 'a wait in another\'s hands stays grey');
  assert.equal(waitTone(wait(owedAt(-5)), now), 'grey');
  assert.equal(waitTone(wait(owedAt(-31)), now), 'red');
  assert.equal(waitTone({ key: 'w/A1', kind: 'intake', since: owedAt(-31) }, now), 'red', 'a wait no other hand holds is owed from its since');
  const stored = (owed) => [{ ...wait(owed), bumped: owedAt(-60) }];
  assert.deepEqual(waitsStep(stored(null), [wait(null)], now).again, [], 'a held wait wakes nobody');
  assert.deepEqual(waitsStep(stored(owedAt(-5)), [wait(owedAt(-5))], now).again, [], 'its clock starts when it is owed');
  const again = waitsStep(stored(owedAt(-20)), [wait(owedAt(-20))], now).again;
  assert.deepEqual(again.map((w) => w.key), ['w/A1']);
  assert.match(waitsAgainLine(again, owedT0), /^still waiting on you: A1 checking for 20m: Land it/);
  assert.deepEqual(waitsStep([], [wait(null)], now).opened.map((w) => [w.since, w.owed]), [[owedAt(-60), null]], 'the log records when it is owed');
});

// docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md
test('the board lists each card idle on the orchestrator, Todo then In Progress, with since and when it was picked up', () => {
  const at = '2026-11-04T10:00:00Z';
  const later = '2026-11-04T10:20:00Z';
  const built = ({ items, agents = {}, events = [], threads = {}, owner = {}, working = {} }) => buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner, events, threads, working,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
  // A bare Todo card here also owes nobody anything; its limbo wait has its own tests (owner-word-waits.test.mjs).
  const one = (item, rest = {}) => orchestratorWaits(built({ items: [{ id: 'A1', title: 'One', ...item }], ...rest })).filter((w) => w.kind !== 'limbo');
  const shape = (list) => list.map(({ key, kind, since, picked }) => [key, kind, since, picked]);

  // A hand-back with unverified calls waits from when it reached checking; the session's verify picks it up.
  const handed = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z', done: at, handed_back: at, calls: [{ at: '2026-11-04T09:30:00Z', text: 'x' }] } } };
  const calls = one({ lane: 'progress', next: "Verify the builder's judgment calls" }, { agents: handed });
  assert.deepEqual(shape(calls), [['w/A1', 'calls', at, null]]);
  assert.match(calls[0].next, /^Verify the builder's judgment calls: read each with builder calls w\/A1 /);
  assert.equal(calls[0].ref, 'A1');
  const verified = { A1: { main: { ...handed.A1.main, verified: { at: later } } } };
  assert.deepEqual(shape(one({ lane: 'progress' }, { agents: verified })), [['w/A1', 'checking', at, later]], 'verified: under orchestrator review');
  const said = { 'w/A1': [{ ts: later, who: 'claude', text: 'Looking at the calls.' }] };
  assert.deepEqual(shape(one({ lane: 'progress' }, { agents: handed, threads: said })), [['w/A1', 'calls', at, later]], 'a thread line picks it up');
  const progress = { 'w/A1': [{ ts: later, who: 'claude', kind: 'status', text: 'Testing: x' }] };
  assert.deepEqual(shape(one({ lane: 'progress' }, { agents: handed, threads: progress })), [['w/A1', 'calls', at, null]], 'a status line is no pick-up');
  // The board writes command lines (staged, related, followup) on a card; none is the session's pickup.
  const staged = { phase: 'staging', staged_at: at };
  const stagedLine = { 'w/A1': [{ ts: later, who: 'claude', command: 'staged', text: 'Marked as staged' }, { ts: later, who: 'claude', command: 'related', text: 'Related to', card: 'w/A2' }] };
  assert.deepEqual(shape(one(staged, { threads: stagedLine })), [['w/A1', 'staging', at, null]], 'a board command line is no pick-up');
  assert.deepEqual(waitsStep([], orchestratorWaits(built({ items: [{ id: 'A1', title: 'One', ...staged }], threads: stagedLine })), new Date(later)).added, ['w/A1'], 'an Implement tap wakes the orchestrator');

  // An open builder ask, until it is answered.
  const ask = { ts: at, who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', agent: 'main', text: 'Which file?' };
  const building = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z' } } };
  const fresh = { ts: '2026-11-04T10:55:00Z', who: 'claude', kind: 'status', text: 'Testing: x' };
  const quiet = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z' } } };
  const asked = one({ lane: 'progress' }, { agents: building, threads: { 'w/A1': [fresh, ask] } });
  assert.deepEqual(shape(asked), [['w/A1', 'ask', at, null]]);
  assert.match(asked[0].next, /Which file\?/);
  assert.deepEqual(one({ lane: 'progress' }, { agents: building, threads: { 'w/A1': [ask, { ts: later, who: 'claude', kind: 'builder-answer', ask: 'ask1', text: 'a' }, { ...fresh, ts: '2026-11-04T10:56:00Z' }] } }), []);

  // An owner answer not acted on; the watcher's working mark picks it up.
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which?', asked_at: '2026-11-04T09:00:00Z' };
  const answer = { id: 'e1', ts: at, kind: 'owner-answer', data: { id: 'q1', note: 'this' }, reply: null };
  assert.deepEqual(shape(one({}, { owner: { items: [q] }, events: [answer] })), [['w/A1', 'answer', at, null]]);
  assert.deepEqual(one({}, { owner: { items: [q] }, events: [{ ...answer, reply: { at: later } }] }), [], 'replied');
  // Send resolves the question "Answered" and leaves the wait; the session's next thread line ends it.
  const folded = { items: [{ ...q, resolved: 'Answered', resolved_at: at }] };
  assert.deepEqual(shape(one({}, { owner: folded, events: [answer] })), [['w/A1', 'answer', at, null]], 'a folded answer still waits');
  assert.deepEqual(one({}, { owner: folded, events: [answer], threads: { 'w/A1': [{ ts: later, who: 'claude', text: 'Acting on it.' }] } }), [], 'a thread line ends it');
  assert.deepEqual(one({}, { owner: { items: [{ ...q, resolved: 'Acted on: replied', resolved_at: at }] }, events: [answer] }), [], 'another resolution is no wait');

  // A grill or prototype asked for with no planner running.
  const grill = { id: 'g1', ts: at, kind: 'grill-more', data: { key: 'w/A1' }, reply: null };
  assert.deepEqual(shape(one({}, { events: [grill] })), [['w/A1', 'grill', at, null]]);
  assert.deepEqual(one({}, { events: [grill], agents: { A1: { g: { kind: 'grill', started: '2026-11-04T10:55:00Z' } } } }), [], 'a grill runs');
  const proto = { id: 'p1', ts: at, kind: 'prototype-request', data: { key: 'w/A1' }, reply: null };
  assert.deepEqual(shape(one({}, { events: [proto] })), [['w/A1', 'prototype', at, null]]);

  // A builder silent past the stale limit waits from its last sign of life; a progress line ends it.
  const silent = one({ lane: 'progress' }, { agents: quiet });
  assert.deepEqual(shape(silent), [['w/A1', 'stale', '2026-11-04T09:00:00Z', null]]);
  assert.match(silent[0].next, /silent/);
  assert.deepEqual(one({ lane: 'progress' }, { agents: quiet, threads: { 'w/A1': [{ ts: '2026-11-04T10:55:00Z', who: 'claude', kind: 'status', text: 'Testing: x' }] } }), [], 'recent progress');

  // A ready card the pull refused.
  const refused = { 'w/A1': [{ ts: at, who: 'claude', kind: 'hub', line: 'build-refused', text: "Couldn't start implementing: no repo" }] };
  const refusal = one({ phase: 'ready' }, { threads: refused });
  assert.deepEqual(shape(refusal), [['w/A1', 'refused', at, null]]);
  assert.equal(refusal[0].next, "Couldn't start implementing: no repo: fix what refused the build and start it, or say on the task why it waits");

  // A card past Todo whose block ended waits until the session writes on it.
  const unblocked = { lane: 'review', unblocked_at: at };
  assert.deepEqual(shape(one(unblocked)), [['w/A1', 'unblocked', at, null]]);
  assert.deepEqual(one({ ...unblocked, lane: 'todo' }), [], 'a Todo task is the pull\'s');
  // docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md: a verified build whose block
  // ended is its land step's, so it waits on the lander, never on a second look from the session.
  const verifiedBack = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z', done: at, handed_back: at, verified: { at } } } };
  assert.deepEqual(shape(one({ lane: 'progress', unblocked_at: later }, { agents: verifiedBack })), [['w/A1', 'checking', later, null]], 'owed from the block\'s end');

  assert.deepEqual(one({ ...unblocked, blocked_until: 'the API ships' }), [], 'blocked again');
  assert.equal(one(unblocked, { threads: { 'w/A1': [{ ts: later, who: 'claude', text: 'On it.' }] } }).length, 0, 'the session wrote on it');

  // A started card with no live builder and nothing placing it waits from its last build's end.
  assert.deepEqual(shape(one({ lane: 'progress', lane_at: '2026-11-04T09:00:00Z' }, { agents: { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z', done: at } } } })),
    [['w/A1', 'unowned', at, null]]);
  assert.deepEqual(one({ lane: 'progress' }, { agents: building, threads: { 'w/A1': [fresh] } }), [], 'a live builder owns it');
  assert.deepEqual(one({ phase: 'ready' }), [], 'a ready task nobody refused');
  assert.deepEqual(one({ lane: 'done', closed_at: at }), [], 'a Done task');

  // Todo first, then In Progress (the order of waits is tested in its own test); a card's item carries its wait.
  const both = built({ items: [{ id: 'T1', title: 'Todo', phase: 'ready' }, { id: 'P1', title: 'Building', lane: 'progress' }], threads: { 'w/T1': refused['w/A1'] },
    agents: { P1: handed.A1 } });
  assert.deepEqual(orchestratorWaits(both).map((w) => w.key), ['w/T1', 'w/P1']);
  assert.deepEqual(both.items.find((i) => i.key === 'w/P1').waits[0], { kind: 'calls', since: at, owed: at, picked: null, next: orchestratorWaits(both)[1].next });
  assert.equal(both.items.find((i) => i.key === 'w/P1').waitFacts, undefined, 'the facts stay off the task');
});

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
test("a card whose PR a rebase run fixes stays in In Review with the run's line, keeps the board from idle, and reads done or handed to the orchestrator after it", () => {
  const conflicting = { ...greenDraft, isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'CONFLICTING', headRefOid: 'aaaaaaaaaa1111' };
  const run = { pr: 7, base: 'main', conflict: 'aaaaaaaaaa1111@main', at: '2026-11-05T10:00:00Z' };
  const rebasing = { kind: 'claude', model: 'opus', label: 'Rebase', started: '2026-11-05T10:00:00Z' };
  const line = { ts: '2026-11-05T10:01:00Z', who: 'claude', kind: 'status', text: 'Rebasing onto main · resolving 2 files' };
  const running = board({ pr: conflicting, now: Date.parse('2026-11-05T10:05:00Z'), item: { lane: 'progress', rebase_run: run }, agents: { A1: { main: rebasing } }, threads: { 'w/A1': [line] } });
  const card = running.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card.lane, card.waitsOn, card.builder.progress, card.next], ['review', 'builder', 'Rebasing onto main · resolving 2 files', null]);
  assert.equal(pullOf(running.items, { cap: 1 }).idle, false, 'the run keeps the board from idle');
  assert.deepEqual(card.waits, []);
  // A run gone silent past the stale limit waits on the orchestrator, the card still In Review.
  const silent = board({ pr: conflicting, now: Date.parse('2026-11-05T10:30:00Z'), item: { lane: 'progress', rebase_run: run }, agents: { A1: { main: rebasing } }, threads: { 'w/A1': [line] } });
  assert.deepEqual(orchestratorWaits(silent).filter((w) => w.key === 'w/A1').map((w) => [w.key, w.kind]), [['w/A1', 'stale']]);
  assert.equal(silent.items.find((i) => i.key === 'w/A1').lane, 'review');

  // Failed: its call hands the card back, still In Review, waiting on the orchestrator with the run's own line.
  const handed = { ...rebasing, done: '2026-11-05T10:20:00Z', handed_back: '2026-11-05T10:20:00Z', calls: [{ at: '2026-11-05T10:19:00Z', text: 'Rebase failed in 2 files · both sides rewrote the send bar' }] };
  const failed = board({ pr: conflicting, item: { lane: 'progress', next: "Verify the builder's judgment calls", rebase_run: run }, agents: { A1: { main: handed } } });
  const stuck = failed.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([stuck.lane, stuck.waitsOn, stuck.rebaseFailed, stuck.waits[0]?.kind], ['review', 'checking', 'Rebase failed in 2 files · both sides rewrote the send bar', 'calls']);
  assert.deepEqual(orchestratorWaits(failed).filter((w) => w.kind !== 'limbo').map((w) => w.key), ['w/A1']);
  assert.equal(running.items.find((i) => i.key === 'w/A1').rebaseFailed, null);

  // Done: while the PR's head is the run's push, Next says so, and that the PR is clean once GitHub reads it so.
  const pushed = { rebased: [{ from: 'aaaaaaaaaa1111', to: 'bbbbbbbbbb2222', base: 'main', at: '2026-11-05T10:30:00Z' }] };
  const done = { ...rebasing, done: '2026-11-05T10:30:00Z' };
  const next = (pr) => board({ pr, item: pushed, agents: { A1: { main: done } } }).items.find((i) => i.key === 'w/A1');
  const clean = next({ ...conflicting, headRefOid: 'bbbbbbbbbb2222', mergeable: 'MERGEABLE' });
  assert.deepEqual([clean.lane, clean.next], ['review', 'Rebased onto main, pushed · PR is clean again']);
  assert.equal(next({ ...conflicting, headRefOid: 'bbbbbbbbbb2222', mergeable: 'UNKNOWN' }).next, 'Rebased onto main, pushed');
  assert.equal(next({ ...conflicting, headRefOid: 'cccccccccc3333', mergeable: 'MERGEABLE' }).next, 'Waiting for PR reviewers', 'a later push leaves the run behind');
});

test('rebasesDue lists each open card whose PR, draft or ready, conflicts, once per head and the card\'s base, while nothing runs on it', () => {
  const pr = (extra) => ({ ...greenDraft, mergeable: 'CONFLICTING', headRefOid: 'aaaaaaaaaa', headRefName: 'by-hand', ...extra });
  const items = (p, extra = {}) => board({ pr: p, ...extra }).items;
  assert.deepEqual(rebasesDue(items(pr()), {}, () => 'main'), [{ key: 'w/A1', pr: 7, branch: 'by-hand', base: 'main', conflict: 'aaaaaaaaaa@main' }], 'a draft too');
  // docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md: a card with its own base conflicts with that one.
  assert.deepEqual(rebasesDue(items(pr()), { 'w/A1': 'aaaaaaaaaa@main' }, (key) => (key === 'w/A1' ? 'agent-main' : 'main')).map((d) => [d.base, d.conflict]), [['agent-main', 'aaaaaaaaaa@agent-main']], "the card's own base");
  assert.deepEqual(rebasesDue(items(pr({ isDraft: false })), {}, () => 'main').map((d) => d.key), ['w/A1']);
  assert.deepEqual(rebasesDue(items(pr()), { 'w/A1': 'aaaaaaaaaa@main' }, () => 'main'), [], 'one run per conflict');
  assert.deepEqual(rebasesDue(items(pr({ headRefOid: 'bbbbbbbbbb' })), { 'w/A1': 'aaaaaaaaaa@main' }, () => 'main').map((d) => d.conflict), ['bbbbbbbbbb@main'], 'a new head conflicting again');
  for (const [why, p, extra] of [
    ['mergeable', pr({ mergeable: 'MERGEABLE' })],
    ['unknown', pr({ mergeable: 'UNKNOWN' })],
    ['merged', pr({ state: 'MERGED' })],
    ['running', pr(), { agents: { A1: { main: { kind: 'claude', started: '2026-11-05T10:00:00Z' } } } }],
    ['checking', pr(), { agents: { A1: { main: { kind: 'claude', started: '2026-11-05T10:00:00Z', done: '2026-11-05T10:20:00Z', handed_back: '2026-11-05T10:20:00Z' } } } }],
    ['done', pr(), { item: { lane: 'done' } }],
  ]) assert.deepEqual(rebasesDue(items(p, extra), {}, () => 'main'), [], why);
});

// docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md
test("a visual request is a request line, or the owner's message with visual requested under it, and the agent's page is a visual link line that answers it", () => {
  const ev = (id, data, ts) => ({ id, ts, kind: 'visual-request', data: { key: 'w/A1', ...data }, reply: null });
  const events = [ev('v1', {}, '2026-10-23T10:00:00Z'), ev('v2', { text: 'Draw the land queue' }, '2026-10-23T10:01:00Z')];
  const lines = [{ ts: '2026-10-23T10:05:00Z', who: 'claude', kind: 'visual', text: 'How a land moves', link: 'visuals/A1/how-a-land-moves.html' }];
  const msgs = threadOf('w/A1', { events, lines });
  assert.deepEqual(msgs.map((m) => [m.kind, m.text, Boolean(m.request), m.status || null, m.link || null]), [
    ['visual-request', 'Visual requested', true, null, null], ['visual-request', 'Draw the land queue', false, 'Visual requested', null],
    ['visual', 'How a land moves', false, null, 'visuals/A1/how-a-land-moves.html'],
  ]);
  assert.equal(msgs[1].state, 'answered', 'the page answers the request');
});

test("a visual agent is a planner beside the card's work: its card shows the build, not the visual", () => {
  const visual = { kind: 'visual', model: 'sonnet', started: '2026-10-23T10:00:00Z' };
  const build = { kind: 'claude', model: 'opus', started: '2026-10-23T09:00:00Z' };
  const board = (agents, items = [{ id: 'A1', title: 'One', phase: 'grilling' }]) => buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, now: Date.parse('2026-10-23T10:01:00Z'), files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', items } }] });
  const one = (b) => b.items.find((i) => i.id === 'A1');
  assert.equal(one(board({ A1: { 'visual-v1': visual } })).builder, null, 'a visual alone gives the task no status');
  const both = one(board({ A1: { main: build, 'visual-v1': visual } }, [{ id: 'A1', title: 'One', lane: 'progress' }]));
  assert.deepEqual([both.builder.kind, both.builder.planner], ['claude', false]);
  const thread = threadOf('w/A1', { agents: { 'visual-v1': visual } });
  assert.deepEqual(thread.map((m) => [m.text, m.planner]), [['Claude Sonnet visual started', true]]);
});

test("a card's questions keep their numbers in its thread: a later round's questions number on after the earlier ones", () => {
  const q = (id, n) => ({ id, topic: 'item:w/A1', question: `Q${n}?`, options: [{ id: 'A', label: 'Yes' }] });
  const owner = { items: [q('a', 1), { id: 'x', topic: 'item:w/OTHER', question: 'Elsewhere?' }, q('b', 2), q('c', 3), q('d', 4), q('e', 5)] };
  const answer = (id, ts) => ({ id: `a-${id}`, ts, kind: 'owner-answer', data: { id, choice: 'A', label: 'A. Yes' }, reply: null });
  const msgs = threadOf('w/A1', { events: [answer('a', '2026-10-23T10:00:00Z'), answer('c', '2026-10-23T10:01:00Z'), answer('e', '2026-10-24T10:00:00Z')], owner });
  assert.deepEqual(msgs.map((m) => m.text), ['Question 1 · Q1?\n→ A. Yes', 'Question 3 · Q3?\n→ A. Yes', 'Question 5 · Q5?\n→ A. Yes']);
});

test("a Done card that had questions keeps its quiet Questions button, and a card that never had any has none", () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }] };
  const picked = { id: 'e1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A' }, reply: null };
  const done = board({ owner: { items: [q] }, events: [picked], pr: { ...greenDraft, state: 'MERGED' } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([done.lane, resolvedByOf(done.action)], ['done', null]);
});

// docs/adr/2026-11-16-1200-each-orchestrator-wait-carries-its-tone-from-the-server.md
test('a wait is grey under 15 minutes, orange from 15, red from 30, a limbo wait always grey, and each check restamps the tone so the stored file changes at a threshold', () => {
  const base = Date.parse('2026-11-05T10:00:00Z');
  const at = (min) => new Date(base + min * 60000);
  const wait = (kind, o = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind, since: at(0).toISOString(), picked: null, next: 'Go', ...o });
  const tones = (kind) => [14, 15, 29, 30, 3000].map((m) => waitTone(wait(kind), at(m)));
  assert.deepEqual(tones('calls'), ['grey', 'orange', 'orange', 'red', 'red']);
  // docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md
  assert.deepEqual(tones('limbo'), ['grey', 'grey', 'grey', 'grey', 'grey']);
  const joined = waitsStep([], [wait('calls')], at(1));
  assert.equal(joined.waits[0].tone, 'grey');
  const crossed = waitsStep(joined.waits, [wait('calls')], at(15));
  assert.equal(crossed.waits[0].tone, 'orange');
  assert.notDeepEqual(crossed.waits, joined.waits, 'the stored waits differ, so the file is written and the page reloads');
  assert.equal(waitsStep(crossed.waits, [wait('calls')], at(16)).waits[0].tone, 'orange');
});

test('pr-review, review-failed, arch-review and slack-question waits only re-wake the orchestrator: a wait 30+ minutes old has no pushed field and no owner push', () => {
  const base = Date.parse('2026-11-05T10:00:00Z');
  const at = (min) => new Date(base + min * 60000);
  for (const kind of ['pr-review', 'review-failed', 'arch-review', 'slack-question']) {
    const wait = { key: `e/${kind}`, ref: 'PR #1', title: 'T', kind, since: at(0).toISOString(), picked: null, next: 'Go' };
    let step = waitsStep([], [wait], at(0));
    for (const m of [15, 30, 45]) step = waitsStep(step.waits, [wait], at(m), step.againAt);
    assert.equal(step.waits[0].pushed, undefined, kind);
    assert.deepEqual(Object.keys(step).sort(), ['added', 'again', 'againAt', 'cleared', 'opened', 'waits'], 'no push in the step result');
    assert.equal(step.again.length, 1, `${kind} re-wakes at 45`);
  }
});

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
test('a wait still open re-wakes the session every 15 minutes until picked up, then hourly from an hour after pickup (daily for a stale review), in one batch per check', () => {
  assert.equal(REWAKE_AFTER, 15 * 60000);
  assert.equal(PICKED_REWAKE_AFTER, 60 * 60000);
  assert.equal(DAILY_REWAKE_AFTER, 24 * 60 * 60000);
  const base = Date.parse('2026-11-05T10:00:00Z');
  const at = (min) => new Date(base + min * 60000);
  const iso = (min) => at(min).toISOString();
  const wait = (o = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind: 'calls', since: iso(0), picked: null, next: 'Verify', ...o });
  const keys = (list) => list.map((w) => w.key);

  const joined = waitsStep([], [wait()], at(1));
  assert.deepEqual([joined.added, keys(joined.again)], [['w/A1'], []]);
  assert.equal(joined.waits[0].bumped, iso(1), 'joining counts as its wake');
  const early = waitsStep(joined.waits, [wait()], at(15));
  assert.deepEqual([early.added, early.again], [[], []]);
  assert.equal(early.waits[0].bumped, iso(1));
  const due = waitsStep(early.waits, [wait()], at(16));
  assert.deepEqual([due.added, due.again], [[], [{ key: 'w/A1', ref: 'A1', kind: 'calls', since: iso(0), owed: iso(0), next: 'Verify' }]]);
  assert.equal(due.waits[0].bumped, iso(16));
  assert.deepEqual(waitsStep(due.waits, [wait()], at(30)).again, []);
  assert.deepEqual(keys(waitsStep(due.waits, [wait()], at(31)).again), ['w/A1']);

  // Picked up at 20: quiet until an hour after the pickup, then hourly while the wait lasts.
  const picked = wait({ picked: iso(20) });
  assert.deepEqual(waitsStep(due.waits, [picked], at(79)).again, []);
  const hour = waitsStep(due.waits, [picked], at(80));
  assert.deepEqual(keys(hour.again), ['w/A1']);
  assert.deepEqual(waitsStep(hour.waits, [picked], at(139)).again, []);
  assert.deepEqual(keys(waitsStep(hour.waits, [picked], at(140)).again), ['w/A1']);
  assert.deepEqual(waitsStep([], [picked], at(21)), { waits: [{ ...picked, tone: 'orange', bumped: iso(21) }], added: [], opened: [{ key: 'w/A1', ref: 'A1', title: 'One', kind: 'calls', since: iso(0), owed: iso(0), picked: iso(20) }], cleared: [], again: [], againAt: null }, 'one that joins picked up wakes nothing');

  // docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md: a daily wait (a stale review) re-wakes
  // every 15 minutes until picked up, then once a day from its pickup; a change on its PR wakes the session by github-change.
  const review = wait({ kind: 'stale', daily: true });
  const reviewJoined = waitsStep([], [review], at(1)).waits;
  assert.deepEqual(keys(waitsStep(reviewJoined, [review], at(16)).again), ['w/A1']);
  const reviewPicked = wait({ kind: 'stale', daily: true, picked: iso(20) });
  assert.deepEqual(waitsStep(reviewJoined, [reviewPicked], at(80)).again, [], 'not hourly');
  assert.deepEqual(waitsStep(reviewJoined, [reviewPicked], at(20 + 1439)).again, []);
  assert.deepEqual(keys(waitsStep(reviewJoined, [reviewPicked], at(20 + 1440)).again), ['w/A1']);

  // A new kind or since is a new wait: it joins, it doesn't re-wake.
  const anew = waitsStep(due.waits, [wait({ kind: 'ask', since: iso(40) })], at(41));
  assert.deepEqual([anew.added, anew.again], [['w/A1'], []]);
  // Several due at once ride one batch; a stored entry from before re-wakes counts from its since.
  const two = waitsStep([wait(), wait({ key: 'w/A2', ref: 'A2' })], [wait(), wait({ key: 'w/A2', ref: 'A2' })], at(20));
  assert.deepEqual([two.added, keys(two.again)], [[], ['w/A1', 'w/A2']]);
  // A wait that closes leaves the list.
  assert.deepEqual(waitsStep(due.waits, [], at(60)), { waits: [], added: [], opened: [], cleared: [{ key: 'w/A1', ref: 'A1', title: 'One', kind: 'calls', since: iso(0), owed: iso(0), picked: null, cleared: iso(60) }], again: [], againAt: null });
});

// docs/adr/2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md
test("an unread request (a reply, an intake) re-wakes every minute outside the shared clock, and a read one waits an hour", () => {
  assert.equal(REQUEST_REWAKE_AFTER, 1 * 60000);
  const base = Date.parse('2026-11-18T10:00:00Z');
  const at = (min) => new Date(base + min * 60000);
  const iso = (min) => at(min).toISOString();
  const wait = (o = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind: 'reply', since: iso(0), picked: null, next: 'Act', ...o });
  const keys = (list) => list.map((w) => w.key);
  for (const kind of REQUEST_KINDS) {
    const joined = waitsStep([], [wait({ kind })], at(0));
    assert.deepEqual(joined.added, ['w/A1'], 'joining wakes');
    assert.deepEqual(waitsStep(joined.waits, [wait({ kind })], new Date(base + 59000)).again, [], `${kind} not due at 59 seconds`);
    const due = waitsStep(joined.waits, [wait({ kind })], at(1), iso(0.5));
    assert.deepEqual(keys(due.again), ['w/A1'], `${kind} due at 1 minute, though the shared clock woke at 30 seconds`);
    assert.equal(due.againAt, iso(0.5), 'an unread request leaves the shared clock alone');
    assert.deepEqual(waitsStep(due.waits, [wait({ kind })], new Date(base + 119000)).again, []);
    assert.deepEqual(keys(waitsStep(due.waits, [wait({ kind })], at(2)).again), ['w/A1'], 'and again 1 minute later');
    const read = wait({ kind, picked: iso(0.5) });
    assert.deepEqual(waitsStep(joined.waits, [read], at(30)).again, [], `a read ${kind} stays quiet`);
    assert.deepEqual(keys(waitsStep(joined.waits, [read], at(61)).again), ['w/A1'], 'until an hour after the read');
  }
  const other = wait({ kind: 'calls' });
  assert.deepEqual(waitsStep(waitsStep([], [other], at(0)).waits, [other], at(2)).again, [], 'another kind keeps its 15 minutes');
});

// docs/adr/2026-11-30-1200-a-cards-waiting-messages-make-one-wait-read-whole.md
test("a card's waiting messages make one reply wait that reads picked up only once every one is read; an inline reply answers only its own message", () => {
  const items = [{ id: 'A4', title: 'Four', lane: 'review', lane_at: '2026-10-23T10:00:00Z' }];
  const msg = (n, ts) => ({ id: `m${n}`, ts, kind: 'item-message', data: { key: 'w/A4', text: `Thing ${n}` }, reply: null });
  const build = (events, working = {}, over = {}) => buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), files: [{ slug: 'w', agents: {}, itemFile: { items } }], events, working, ...over });
  const wait = (b) => orchestratorWaits(b).filter((w) => w.key === 'w/A4' && w.kind === 'reply');
  const two = [msg(1, '2026-10-23T11:00:00Z'), msg(2, '2026-10-23T11:05:00Z')];
  assert.deepEqual(wait(build(two)).map((w) => [w.since, w.picked]), [['2026-10-23T11:00:00Z', null]], 'two unread messages are one wait, unpicked');
  assert.deepEqual(wait(build(two, { m1: '2026-10-23T11:10:00Z' })).map((w) => [w.since, w.picked]), [['2026-10-23T11:00:00Z', null]], 'the first read and the second not: still unpicked');
  assert.deepEqual(wait(build(two, { m1: '2026-10-23T11:10:00Z', m2: '2026-10-23T11:10:00Z' })).map((w) => [w.since, w.picked]), [['2026-10-23T11:00:00Z', '2026-10-23T11:10:00Z']], 'both read: picked');
  const inline = [{ ...two[0], reply: { at: '2026-10-23T11:20:00Z', text: 'Done' } }, two[1]];
  assert.deepEqual(wait(build(inline, { m2: '2026-10-23T11:10:00Z' })).map((w) => [w.since, w.picked]), [['2026-10-23T11:05:00Z', '2026-10-23T11:10:00Z']], 'an inline reply to message 1 leaves message 2 waiting');
});

test('reminders share one board-wide clock: a wait that falls due within 15 minutes of the last reminder waits for the next one, which carries every due wait', () => {
  const base = Date.parse('2026-11-05T10:00:00Z');
  const at = (min) => new Date(base + min * 60000);
  const iso = (min) => at(min).toISOString();
  const wait = (key, since) => ({ key, ref: key, title: key, kind: 'calls', since: iso(since), picked: null, next: 'Verify' });
  const keys = (step) => step.again.map((w) => w.key);
  const list = [wait('w/A', 0), wait('w/B', 1)];
  const joined = waitsStep(waitsStep([], [list[0]], at(2)).waits, list, at(3));
  const first = waitsStep(joined.waits, list, at(17));
  assert.deepEqual([keys(first), first.againAt], [['w/A'], iso(17)], 'A is due at 17, B a minute later');
  const blocked = waitsStep(first.waits, list, at(18), first.againAt);
  assert.deepEqual([keys(blocked), blocked.againAt], [[], iso(17)], 'B is due at 18 but the clock was used at 17');
  assert.equal(blocked.waits[1].bumped, iso(3), 'a held reminder keeps its wake time');
  assert.deepEqual(keys(waitsStep(blocked.waits, list, at(31), blocked.againAt)), []);
  const next = waitsStep(blocked.waits, list, at(32), blocked.againAt);
  assert.deepEqual([keys(next), next.againAt], [['w/A', 'w/B'], iso(32)], 'one reminder carries both');
  const added = waitsStep(first.waits, [...list, wait('w/C', 19)], at(20), first.againAt);
  assert.deepEqual([added.added, keys(added)], [['w/C'], []], 'a new wait still wakes at once');
});

test("a re-wake's plain line names each card still waiting with its kind, how long and its next step", () => {
  const at = Date.parse('2026-11-05T12:00:00Z');
  assert.equal(waitsAgainLine([
    { key: 'w/A1', ref: '#263', kind: 'calls', since: '2026-11-05T10:00:00Z', next: "Verify the builder's judgment calls" },
    { key: 'w/A2', ref: '#266', kind: 'ask', since: '2026-11-05T11:35:00Z', next: 'Answer the builder' },
  ], at), "still waiting on you: #263 calls for 2h: Verify the builder's judgment calls; #266 ask for 25m: Answer the builder · a wait that is wrong (owed by a done task, already answered, impossible to clear) is a board bug: file a fix task naming it, never skip it");
  assert.equal(waitsAgainLine([{ key: 'w/A1', ref: '#1', kind: 'stale', since: '2026-11-05T09:10:00Z', next: 'x' }], at), 'still waiting on you: #1 stale for 2h 50m: x · a wait that is wrong (owed by a done task, already answered, impossible to clear) is a board bug: file a fix task naming it, never skip it');
});

test('a builder whose launch the board holds for a usage pause is no wait on the orchestrator: the board launches it once the pause lifts', () => {
  const quiet = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z' } } };
  const built = (alive) => buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), alive, files: [{ slug: 'w', agents: quiet, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'progress' }] } }] });
  assert.deepEqual(orchestratorWaits(built()).map((w) => w.kind), ['stale']);
  // docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md: a stale run gets one restart, then a stall.
  assert.match(orchestratorWaits(built())[0].next, /restart it once from its worktree with a thread line; if the restarted run goes stale too, item stall it/);
  assert.equal(orchestratorWaits(built())[0].daily, undefined);
  const held = built({ 'w/A1': 'held' });
  assert.deepEqual(orchestratorWaits(held), []);
  const card = held.items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card.builder.stale, card.builder.alive, card.builder.held], [false, null, true]);
});

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
test('a card blocked until a condition, with a reason, is blocked as a dep blocks it: not ready and not pulled until the condition clears, but grilled', () => {
  const built = (item) => buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [
    { id: 'A1', title: 'feat: one', phase: 'ready', ...item }, { id: 'A2', title: 'Two', lane: 'progress' }] } }] });
  const card = (b) => b.items.find((i) => i.key === 'w/A1');
  const blocked = built({ blocked_until: 'the CI run on main is green', block_reason: 'the suite is red on main' });
  assert.deepEqual([card(blocked).blockedUntil, card(blocked).blockReason, card(blocked).blocked, card(blocked).ready], ['the CI run on main is green', 'the suite is red on main', true, false]);
  assert.deepEqual(pullOf(blocked.items).pullable, []);
  const free = built({});
  assert.deepEqual([card(free).blockedUntil, card(free).blockReason, card(free).blocked, card(free).ready], [null, null, false, true]);
  assert.deepEqual(pullOf(free.items).pullable, ['w/A1']);
  // A reason rides a dep block too, and a Done card is blocked by nothing.
  const dep = built({ deps: ['A2'], block_reason: 'shares the send bar' });
  assert.deepEqual([card(dep).blocked, card(dep).blockReason, card(dep).blockedBy.map((d) => d.ref)], [true, 'shares the send bar', ['A2']]);
  const done = built({ lane: 'done', blocked_until: 'x', block_reason: 'y' });
  assert.deepEqual([card(done).blockedUntil, card(done).blockReason, card(done).blocked], [null, null, false]);
});

// docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
test("answers written together (one ts) are one thread message with one status; the message is as pending as its most pending answer", () => {
  const qs = ['q1', 'q2'].map((id) => ({ id, topic: 'item:w/A1', question: `${id}?`, options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }] }));
  const answer = (id, choice, ts) => ({ id: `a-${id}-${ts}`, ts, kind: 'owner-answer', data: { id, choice, note: id === 'q2' ? 'because' : '' }, reply: null });
  const at = '2026-11-05T01:00:55.627Z';
  const together = threadOf('w/A1', { events: [answer('q1', 'A', at), answer('q2', 'B', at)], owner: { items: qs } });
  assert.equal(together.length, 1);
  assert.equal(together[0].text, 'Question 1 · q1?\n→ A\n\nQuestion 2 · q2?\n→ B · because');
  assert.equal(together[0].status, 'answers submitted');
  assert.equal(together[0].eventId, `a-q1-${at}`);
  assert.deepEqual(together[0].answers.map((a) => a.eventId), [`a-q1-${at}`, `a-q2-${at}`]);
  const apart = threadOf('w/A1', { events: [answer('q1', 'A', at), answer('q2', 'B', '2026-11-05T01:05:00.000Z')], owner: { items: qs } });
  assert.equal(apart.length, 2);
  // q1 is resolved after the submit, q2 is not: the message still waits, each answer keeps its own state.
  const half = threadOf('w/A1', { events: [answer('q1', 'A', at), answer('q2', 'B', at)], owner: { items: [{ ...qs[0], resolved: 'Done', resolved_at: '2026-11-05T02:00:00Z' }, qs[1]] } });
  assert.equal(half[0].state, 'waiting');
  assert.deepEqual(stateEntries(half[0]).map(([, s]) => s), ['answered', 'waiting']);
  const lone = threadOf('w/A1', { events: [answer('q1', 'A', at)], owner: { items: qs } });
  assert.equal(lone[0].text, 'Question 1 · q1?\n→ A');
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test("a run gone silent reads stale and waits on the orchestrator; one the orchestrator stalls stays in its lane, reads stalled as an Action needed with one push, waits on nobody else and keeps its slot", () => {
  const now = Date.parse('2026-11-06T12:00:00Z');
  const open = { A1: { main: { kind: 'claude', started: '2026-11-06T10:00:00Z' } } };
  const stopped = { A1: { main: { kind: 'claude', started: '2026-11-06T10:00:00Z', stopped: { run: 'build', at: '2026-11-06T11:00:00Z' } } } };
  const built = (agents, a1 = {}) => buildBoard({ now, files: [{ slug: 'w', agents, itemFile: { internal: true, items: [
    { id: 'A1', title: 'One', lane: 'progress', ...a1 }, { id: 'T1', title: 'feat: next', phase: 'ready', created: '2026-11-06T09:00:00Z' }] } }] });
  const card = (b) => b.items.find((i) => i.key === 'w/A1');

  const stale = built(open);
  assert.deepEqual([card(stale).stale, card(stale).builder.stale, card(stale).stalled, card(stale).action], [true, true, null, null]);
  assert.deepEqual(orchestratorWaits(stale).map((w) => [w.key, w.kind]), [['w/A1', 'stale']]);
  assert.deepEqual(pullOf(stale.items, { cap: 1 }).pulls, [], 'a stale run still holds its slot');

  const stalled = built(stopped, { stalled: { reason: 'Crashed twice on the same test', at: '2026-11-06T11:00:00Z' } });
  const it = card(stalled);
  assert.deepEqual([it.lane, it.stalled, it.waitsOn], ['progress', 'Crashed twice on the same test', 'builder']);
  assert.deepEqual(it.action, { kind: 'stalled', url: '#selectedCard=w%2FA1', label: 'stalled: Crashed twice on the same test' });
  assert.deepEqual(it.waits, []);
  assert.deepEqual(orchestratorWaits(stalled), []);
  assert.deepEqual(pullOf(stalled.items, { cap: 1 }).pulls, [], 'a stalled task In Progress keeps its slot');
  const [push] = ownerActions(stalled).filter((a) => a.tag === 'item-w/A1');
  assert.deepEqual([push.kind, push.title.endsWith(': stalled: Crashed twice on the same test')], ['stalled', true]);
  assert.ok(stalled.needs.some((line) => line.key === 'w/A1' && line.text.endsWith('stalled: Crashed twice on the same test')));

  // A stalled review stays In Review; stalled wins over its stale age.
  const sent = { 'o/r#7': { links: { Ann: { ts: '1792800000.000100' } } } };
  const review = buildBoard({ now: Date.parse('2026-11-06T00:00:00Z'), prSlack: sent, prs: { 'o/r#7': { ...greenDraft, isDraft: false } }, files: [{ slug: 'w', itemFile: { repo: 'o/r', reviewers: [{ name: 'Ann', github: 'ann' }],
    items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review', stalled: { reason: 'Ann left', at: '2026-11-05T00:00:00Z' } }] } }] });
  assert.deepEqual([card(review).lane, card(review).stalled, card(review).action.kind, card(review).waits], ['review', 'Ann left', 'stalled', []]);
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a lander's started, status and finished lines carry the run of the build it lands, and a landing line with that run joins it, so the build and its landing are one section", () => {
  const agents = {
    main: { kind: 'claude', model: 'opus', label: 'Lander', started: '2026-11-07T11:00:00Z' },
    'past-1': { kind: 'claude', model: 'opus', label: 'Builder', started: '2026-11-07T10:00:00Z', done: '2026-11-07T10:30:00Z' },
    'past-0': { kind: 'grill', model: 'opus', label: 'Grill', started: '2026-11-07T09:00:00Z', done: '2026-11-07T09:30:00Z' },
  };
  const lines = [
    { ts: '2026-11-07T10:10:00Z', who: 'claude', kind: 'status', text: 'Building: x', run: '2026-11-07T10:00:00Z' },
    { ts: '2026-11-07T10:40:00Z', who: 'claude', kind: 'status', text: 'Landing: rebasing onto main and landing', run: '2026-11-07T10:00:00Z' },
    { ts: '2026-11-07T11:05:00Z', who: 'claude', kind: 'status', text: 'Landing: rebasing', run: '2026-11-07T11:00:00Z' },
    { ts: '2026-11-07T09:10:00Z', who: 'claude', kind: 'status', text: 'Grilling: y', run: '2026-11-07T09:00:00Z', planner: true },
  ];
  const got = threadOf('w/A1', { lines, agents }).filter((m) => m.kind === 'status' || m.kind === 'agent').map((m) => [m.text, m.run]);
  const build = '2026-11-07T10:00:00Z';
  assert.deepEqual(got, [
    ['Claude Opus grill started', '2026-11-07T09:00:00Z'], ['Grilling: y', '2026-11-07T09:00:00Z'], ['Claude Opus grill finished', '2026-11-07T09:00:00Z'],
    ['Claude Opus implementer started', build], ['Building: x', build], ['Claude Opus implementer finished', build],
    ['Landing: rebasing onto main and landing', build],
    ['Claude Opus lander started', build], ['Landing: rebasing', build],
  ]);
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a card with a past run's record shows only its live agents, while the thread still folds the past run's lines", () => {
  const agents = { A1: {
    main: { kind: 'claude', label: 'Lander', started: '2026-11-07T11:00:00Z' },
    'past-1': { kind: 'claude', label: 'Builder', started: '2026-11-07T10:00:00Z', done: '2026-11-07T10:30:00Z' },
  } };
  const item = board({ agents }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(item.agents.map((a) => a.name), ['main']);
});

// docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md
test("the board's status lines carry their kind's mark; only a fault is unread, and none answers like a message is drawn", () => {
  const threads = { 'w/A1': [
    { ts: '2026-10-23T10:02:00Z', who: 'claude', kind: 'hub', line: 'pulled', text: 'Pulled in: an implementer slot was free.' },
    { ts: '2026-10-23T10:03:00Z', who: 'claude', kind: 'hub', line: 'host-busy', text: 'Host is busy, work will resume when the host recovers' },
    { ts: '2026-10-23T10:04:00Z', who: 'claude', kind: 'hub', line: 'relaunch-failed', text: "Couldn't relaunch the builder headless: spawn ENOENT" },
  ] };
  const card = board({ pr: null, item: { prs: undefined, lane: 'progress' }, threads }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(card.othersAt, ['2026-10-23T10:04:00Z']);
  assert.deepEqual(threadOf('w/A1', { lines: threads['w/A1'] }).map((m) => [m.kind, m.line, m.mark, m.fault]), [
    ['hub', 'pulled', 'Implementation requested', false], ['hub', 'host-busy', 'Held', false], ['hub', 'relaunch-failed', 'Fault', true]]);
});

test("a PR whose hub record has no url still links to it, by its repo and number, so the card's chips draw", () => {
  const item = board({ pr: { state: 'MERGED', isDraft: false, reviewDecision: 'APPROVED', url: undefined } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual(item.prs.map((p) => p.url), ['https://github.com/o/r/pull/7']);
  assert.equal(item.pr.url, 'https://github.com/o/r/pull/7');
});

// docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
test("a Done card the owner reopened reads In Review, its PR merged or not, still counting as finished for its dependents, and a build takes it to In Progress", () => {
  const merged = { ...greenDraft, isDraft: false, state: 'MERGED', mergedAt: '2026-10-23T11:00:00Z' };
  const back = { lane: 'review', lane_at: '2026-10-23T12:00:00Z', closed_at: '2026-10-23T11:00:00Z', reopened_at: '2026-10-23T12:00:00Z' };
  const msg = { id: 'm1', ts: '2026-10-23T12:30:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Try the blue' }, reply: null };
  const card = (opts) => board(opts).items.find((i) => i.key === 'w/A1');
  for (const opts of [{ pr: null, item: { prs: undefined, ...back } }, { pr: merged, item: back }]) {
    const it = card(opts);
    assert.deepEqual([it.lane, it.reopened, it.closedAt, it.action?.kind], ['review', true, null, 'close']);
  }
  assert.equal(card({ pr: null, item: { prs: undefined, ...back }, events: [msg] }).action, null, 'a message there waits on the orchestrator');
  const deps = buildBoard({ fromWaves: false, files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'One', ...back }, { id: 'A5', title: 'Five', deps: ['A1'] }] } }] });
  assert.deepEqual(deps.items.find((i) => i.id === 'A5').blockedBy, []);
  const building = card({ pr: null, item: { prs: undefined, ...back }, agents: { A1: { main: { kind: 'claude', model: 'opus', started: '2026-10-23T12:40:00Z' } } } });
  assert.equal(building.lane, 'progress');
});

// docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
test("an In Progress card the owner blocked reads their block, so its paused build stays paused until the Unblock; a usage pause alone doesn't read blocked", () => {
  const build = (pause) => ({ A1: { main: { kind: 'claude', started: '2026-11-09T11:00:00Z', pause } } });
  const paused = { cause: 'held', words: 'held', at: '2026-11-09T11:50:00Z', paused: '2026-11-09T11:55:00Z' };
  const of = (item, pause = paused) => buildBoard({ fromWaves: false, files: [{ slug: 'w', agents: build(pause), itemFile: { items: [{ id: 'A1', title: 'One', lane: 'progress', ...item }] } }] });
  const held = of({ held: true, held_at: '2026-11-09T11:50:00Z' });
  assert.deepEqual([held.items[0].lane, held.items[0].ownerBlock, held.items[0].blocked], ['progress', { until: null }, true]);
  assert.deepEqual(pauseWork(held.items, { usageHeld: () => false }).resume, []);
  const asked = of({ held: true, held_at: '2026-11-09T11:50:00Z' }, { ...paused, paused: undefined });
  assert.deepEqual(pauseWork(asked.items, { usageHeld: () => false }).drop, []);
  assert.deepEqual(pauseWork(of({}).items, { usageHeld: () => false }).resume, ['w/A1']);
  const usage = of({}, { cause: 'usage', words: 'usage limit', at: '2026-11-09T11:50:00Z', paused: '2026-11-09T11:55:00Z' });
  assert.deepEqual([usage.items[0].ownerBlock, usage.items[0].blocked], [null, false]);
});

// docs/adr/2026-11-12-1300-builder-done-posts-no-line-to-the-thread.md
test("a card's builder line is its still-running runs' newest line: a finished helper's last line no longer stands while main runs", () => {
  const status = (ts, text, run) => ({ ts, who: 'claude', kind: 'status', run, text });
  const main = { kind: 'claude', started: '2026-10-23T10:00:00Z' };
  const helper = { kind: 'helper', started: '2026-10-23T10:10:00Z', done: '2026-10-23T10:20:00Z' };
  const lines = [status('2026-10-23T10:05:00Z', 'Building: the page', main.started), status('2026-10-23T10:15:00Z', 'Lint testing: running', helper.started)];
  const card = board({ now: Date.parse('2026-10-23T10:30:00Z'), agents: { A1: { main, lint: helper } }, threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1');
  assert.equal(card.builder.progress, 'Building: the page');
});

test('on a tie a message sorts above the status line it causes', () => {
  const ts = '2026-11-12T19:35:05.149Z';
  const msg = { id: 'e1', ts, kind: 'item-message', data: { key: 'w/A1', text: 'Go build it', intent: 'build' } };
  const lines = [{ ts, who: 'claude', command: 'staged', text: 'Marked as staged' }, { ts, who: 'claude', kind: 'move', text: 'Moved to In Progress' }];
  const thread = threadOf('w/A1', { lines, events: [msg] });
  assert.deepEqual(thread.map((m) => m.text), ['Go build it', 'Marked as staged', 'Moved to In Progress']);
});

// docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
test("a Questions added line stays in the thread, open while any of its own batch's questions is open and not once each is answered or resolved", () => {
  const q = (id, extra = {}) => ({ id, topic: 'item:w/A1', question: `${id}?`, asked_at: '2026-11-12T10:00:00Z', ...extra });
  const added = (ts, ids) => ({ ts, who: 'claude', kind: 'hub', line: 'questions-added', text: `${ids.length} question${ids.length === 1 ? '' : 's'} added`, link: `questions.html#${ids[0]}`, questions: ids });
  const answer = (id) => ({ id: `ans-${id}`, ts: '2026-11-12T11:00:00Z', kind: 'owner-answer', data: { id, choice: 'A' }, reply: null });
  const lines = [added('2026-11-12T10:00:00Z', ['qa', 'qb']), added('2026-11-12T10:30:00Z', ['qc'])];
  const opens = (items, events = []) => threadOf('w/A1', { lines, events, owner: { items } }).filter((m) => m.line === 'questions-added').map((m) => [m.text, m.link, m.open]);
  assert.deepEqual(opens([q('qa'), q('qb'), q('qc')]), [['2 questions added', 'questions.html#qa', true], ['1 question added', 'questions.html#qc', true]]);
  // One of the first batch answered leaves it open; the other resolved closes it, while the second batch stays open.
  assert.deepEqual(opens([q('qa'), q('qb'), q('qc')], [answer('qa')]).map((m) => m[2]), [true, true]);
  assert.deepEqual(opens([q('qa'), q('qb', { resolved: 'Settled', resolved_at: '2026-11-12T11:30:00Z' }), q('qc')], [answer('qa')]).map((m) => m[2]), [false, true]);
  assert.deepEqual(opens([q('qa'), q('qb'), q('qc')], [answer('qa'), answer('qb'), answer('qc')]).map((m) => m[2]), [false, false]);
});

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
test('a card lists every wait it has on the orchestrator, so one never hides another, and a brief is owed in every lane', () => {
  const at = '2026-11-04T10:00:00Z';
  const built = ({ items, agents = {}, events = [], owner = {} }) => buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner, events, threads: {}, working: {},
    files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
  const kinds = (b) => orchestratorWaits(b).map((w) => [w.key, w.kind, w.since]);
  const handed = { A1: { main: { kind: 'claude', started: '2026-11-04T09:00:00Z', done: at, handed_back: at, calls: [{ at: '2026-11-04T09:30:00Z', text: 'x' }] } } };
  const stray = [{ kind: 'grill', at: '2026-11-04T08:00:00Z' }];
  // A brief owed past Todo waits beside a hand-back's calls, the brief first.
  const calls = built({ items: [{ id: 'A1', title: 'One', lane: 'progress', briefs: stray }], agents: handed });
  assert.deepEqual(kinds(calls), [['w/A1', 'brief', '2026-11-04T08:00:00Z'], ['w/A1', 'calls', at]]);
  assert.equal(calls.items[0].waits[0].kind, 'brief');
  // An owner answer not acted on and the calls both wait, the answer first on the card.
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which?', asked_at: '2026-11-04T08:30:00Z' };
  const answer = { id: 'e1', ts: '2026-11-04T09:45:00Z', kind: 'owner-answer', data: { id: 'q1', note: 'this' }, reply: null };
  const both = built({ items: [{ id: 'A1', title: 'One', lane: 'progress' }], agents: handed, owner: { items: [q] }, events: [answer] });
  assert.deepEqual(kinds(both), [['w/A1', 'answer', '2026-11-04T09:45:00Z'], ['w/A1', 'calls', at]]);
  assert.deepEqual([both.items[0].waits.map((w) => w.kind)], [['answer', 'calls']]);
  // In Todo the brief is owed, and a refusal beside it still lists.
  const refused = { 'w/A1': [{ ts: at, who: 'claude', kind: 'hub', line: 'build-refused', text: "Couldn't start implementing: no repo" }] };
  const todo = buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner: {}, events: [], threads: refused, working: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', phase: 'ready', briefs: stray }] } }] });
  assert.deepEqual(kinds(todo), [['w/A1', 'brief', '2026-11-04T08:00:00Z'], ['w/A1', 'refused', at]]);
  // Each wait joins the stored list and wakes the session once.
  assert.deepEqual(waitsStep([], orchestratorWaits(both), new Date('2026-11-04T11:00:00Z')).added, ['w/A1']);
});

test("a message's working ends at the orchestrator's next command on its card or the card's close, as at a Claude line, and an earlier one leaves it", () => {
  const msg = { id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Send it' }, reply: null };
  const working = { m1: '2026-10-23T10:01:00Z' };
  // The message's state on its card's thread, the card held as the orchestrator's topic throughout.
  const card = (item = {}, actedOn = {}, events = [msg]) => ({ working: buildBoard({ fromWaves: false, now: Date.parse('2026-10-23T12:00:00Z'), events, working, actedOn, topic: { key: 'w/A1', since: working.m1 },
    files: [{ slug: 'w', itemFile: { items: [{ id: 'A1', title: 'feat: one', ...item }] } }] }).threadViews['w/A1'].find((m) => m.eventId === 'm1').state === 'working' });
  assert.equal(card().working, true);
  // T-175: item set --phase ready after the owner's "Send it" answers the message.
  assert.equal(card({ phase: 'ready' }, { 'w/A1': '2026-10-23T10:05:00Z' }).working, false, 'a command after it');
  assert.equal(card({ phase: 'ready' }, { 'w/A1': '2026-10-23T09:00:00Z' }).working, true, 'a command before it');
  assert.equal(threadOf('w/A1', { events: [msg], working, clearedAt: '2026-10-23T10:05:00Z' })[0].state, 'answered');
  // T-115: the owner's own close after their message.
  assert.equal(card({ lane: 'done', closed_at: '2026-10-23T10:10:00Z' }).working, false, 'a close after it');
  assert.equal(card({}, {}, [msg, { id: 'd1', ts: '2026-10-23T10:10:00Z', kind: 'card-done', data: { key: 'w/A1' } }]).working, false, "the owner's Done tap after it");
});

// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
test("every thread line that names a card carries its key and words, reads its current ref, never its <file>/T-n key, and links to it", () => {
  const itemFile = { items: [
    { id: 'T-1', title: 'Parent', ticket: '#620', lane: 'todo' },
    { id: 'T-2', title: 'Child', ticket: '#631', lane: 'progress', parent: 'T-1' },
    { id: 'T-3', title: 'No ticket yet', lane: 'todo' },
  ] };
  const at = (n) => `2026-11-12T22:0${n}:00Z`;
  const named = (command, card, n) => ({ ts: at(n), who: 'claude', text: COMMANDS[command], command, card });
  const threads = {
    'hub/T-2': [named('created-from', 'hub/T-1', 1), named('related', 'hub/T-3', 2), named('unrelated', 'hub/T-3', 3), named('followup-of', 'hub/T-1', 4),
      // A card that left the board reads by its id.
      named('related', 'hub/T-9', 5),
      { ts: at(6), who: 'claude', kind: 'hub', line: 'ticket-made', text: 'Created ticket #631' }],
    'hub/T-1': [named('created', 'hub/T-2', 1), named('followup', 'hub/T-2', 2)],
  };
  const b = buildBoard({ fromWaves: false, tickets: { source: 'github' }, threads, files: [{ slug: 'hub', itemFile }] });
  const cards = new Map(b.items.map((i) => [i.key, { ref: i.ref }]));
  const naming = (key) => threadOf(key, { lines: threads[key] || [], cards }).filter((m) => m.card);
  assert.deepEqual(naming('hub/T-2').map((m) => [m.words, m.card, m.text, m.link]), [
    ['Created from', 'hub/T-1', 'Created from #620', '#selectedCard=hub%2FT-1'],
    ['Related to', 'hub/T-3', 'Related to T-3', '#selectedCard=hub%2FT-3'],
    ['Unrelated from', 'hub/T-3', 'Unrelated from T-3', '#selectedCard=hub%2FT-3'],
    ['Follow-up of', 'hub/T-1', 'Follow-up of #620', '#selectedCard=hub%2FT-1'],
    ['Related to', 'hub/T-9', 'Related to T-9', '#selectedCard=hub%2FT-9'],
    // The card's own Created ticket line names the card itself, so it reads the ticket the card has now.
    ['Created ticket', 'hub/T-2', 'Created ticket #631', '#selectedCard=hub%2FT-2'],
  ]);
  assert.deepEqual(naming('hub/T-1').map((m) => m.text), ['Created ticket #631', 'Follow-up #631']);
  // An ask's links name their cards the same way.
  const ask = { id: 'a1', ts: at(0), kind: 'ask', data: { text: 'Fix it' }, reply: null };
  const asked = threadOf('ask:a1', { events: [ask], links: [{ key: 'hub/T-2', ref: '#631', became: true }, { key: 'hub/T-3', ref: 'T-3', title: 'No ticket yet', became: false, folded: true }] }).filter((m) => m.card);
  assert.deepEqual(asked.map((m) => [m.words, m.card, m.text]), [['Became', 'hub/T-2', 'Became #631'], ['Moved to', 'hub/T-3', 'Moved to T-3']]);
  // No line the board draws, in any thread, names a card by its key.
  for (const m of [...b.items.flatMap((i) => threadOf(i.key, { lines: threads[i.key] || [], cards })), ...asked]) assert.doesNotMatch(m.text, /\b[\w-]+\/[A-Z]+-\d+\b/, m.text);
});

test("an owner event's thread line, an answer's included, carries the sendId of the tap that wrote it, so the page can match its own copy", () => {
  const events = [
    { id: 'e1', ts: '2026-10-23T10:01:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Hi', sendId: 's-1' }, reply: null },
    { id: 'e2', ts: '2026-10-23T10:02:00Z', kind: 'prototype-request', data: { key: 'w/A1', sendId: 'p-1' }, reply: null },
    { id: 'e3', ts: '2026-10-23T10:03:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'No id' }, reply: null },
    // An answer the questions sheet sent carries its own (docs/adr/2026-11-16-0500-each-answered-question-shows-at-once-as-sending.md).
    { id: 'e4', ts: '2026-10-23T10:04:00Z', kind: 'owner-answer', data: { id: 'q1', label: 'A. Keep it', sendId: 'a-1' }, reply: null },
  ];
  const owner = { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Keep it?' }] };
  assert.deepEqual(threadOf('w/A1', { events, owner }).map((m) => m.sendId), ['s-1', 'p-1', undefined, 'a-1']);
});

test('a reviewer and a prototype queued on one card keep separate entries', () => {
  const reviewer = queuedPlannerKey('w/A1', 'reviewer');
  const prototype = queuedPlannerKey('w/A1', 'prototype');
  assert.notEqual(reviewer, prototype);
  assert.equal(queuedPlannerCard(reviewer), 'w/A1');
  assert.equal(queuedPlannerCard(prototype), 'w/A1');
  const queued = { ...{ [reviewer]: { kind: 'reviewer' } }, [prototype]: { kind: 'prototype' } };
  assert.deepEqual(Object.values(queued).map((q) => q.kind), ['reviewer', 'prototype']);
});

test('a card whose planner waits in the queue for a launch hold carries plannerQueued, from the server only', () => {
  const built = (queuedPlanners) => buildBoard({ now: Date.parse('2026-11-14T06:00:00Z'), owner: {}, events: [], threads: {}, working: {}, queuedPlanners,
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'todo' }, { id: 'A2', title: 'Two', lane: 'todo' }] } }] });
  assert.deepEqual(built({ [queuedPlannerKey('w/A1', 'grill')]: { kind: 'grill' } }).items.map((i) => i.plannerQueued), [true, false]);
  assert.deepEqual(built({ 'w/A1': { kind: 'grill' } }).items.map((i) => i.plannerQueued), [true, false]);
  assert.deepEqual(built(undefined).items.map((i) => i.plannerQueued), [false, false]);
});

// docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md
test("a New card's ask carries the send id the page gave it, so the page's sending row gives way to the card's", () => {
  const b = askBoard([askAt('a1', '2026-10-23T09:00:00Z', { data: { text: 'Fix the header', sendId: 's1' } }), askAt('a2', '2026-10-23T09:05:00Z', { data: { text: 'From Slack' } })],
    { items: [{ id: 'T-1', title: 'Fix the header', from_ask: 'a1' }, { id: 'T-2', title: 'From Slack', from_ask: 'a2' }] });
  assert.deepEqual(['w/T-1', 'w/T-2'].map((key) => b.items.find((i) => i.key === key).ask.sendId), ['s1', undefined]);
});

test('every tap command has a tone, and a thread line carries its kind\'s tone; a questions-added line is orange while a question is open', () => {
  assert.deepEqual(Object.keys(COMMAND_TONES), Object.keys(COMMANDS));
  assert.ok(Object.values(COMMAND_TONES).every((t) => ['orange', 'blue', 'green', 'grey'].includes(t)));
  const at = (n) => `2026-11-06T10:0${n}:00Z`;
  const lines = Object.keys(COMMANDS).map((command, n) => ({ ts: at(n), who: 'claude', text: COMMANDS[command], command }));
  const tones = Object.fromEntries(threadOf('w/A1', { lines }).map((m) => [m.command, m.tone]));
  assert.deepEqual(tones, COMMAND_TONES);
  assert.equal(COMMAND_TONES.staged, 'orange');
  for (const command of ['blocked-by', 'unblocks', 'blocked-until', 'blocker-removed', 'until-cleared', 'blocks-removed']) assert.equal(COMMAND_TONES[command], 'blue', command);
  assert.equal(COMMAND_TONES.prototype, 'blue');
  assert.equal(COMMAND_TONES.readied, 'green');
  assert.equal(COMMAND_TONES.hold, 'grey');
});

// docs/adr/2026-11-15-0715-a-merge-mode-done-card-shows-its-commit-as-a-badge.md
test("a Done card with a landed sha has a commit, linking its repo's GitHub commit, and no link without one; an open card or one with no sha has none", () => {
  const sha = 'abcdef0123456789abcdef0123456789abcdef01';
  const view = (github, item) => buildBoard({ fromWaves: false, github, files: [{ slug: 's', itemFile: { items: [{ id: 'S1', title: 'One', ...item }] } }] }).items[0].commit;
  assert.deepEqual(view('o/r', { lane: 'done', landed_sha: sha }), { sha: 'abcdef0', url: `https://github.com/o/r/commit/${sha}` });
  assert.deepEqual(view(undefined, { lane: 'done', landed_sha: sha }), { sha: 'abcdef0', url: null });
  assert.equal(view('o/r', { lane: 'done' }), null);
  assert.equal(view('o/r', { lane: 'progress', landed_sha: sha }), null);
});

// docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md
test("a card's Tap Done is an owner action like any other", () => {
  const item = (key, kind) => ({ key, ref: key, title: 'The card', action: { kind, label: kind, url: `#${key}` } });
  const built = { items: [item('w/A1', 'close'), item('w/A2', 'close'), item('w/A3', 'implement')], needs: [], owner: [], reviews: { cards: [] } };
  assert.deepEqual(ownerActions(built).map((a) => [a.tag, a.kind]), [['item-w/A1', 'close'], ['item-w/A2', 'close'], ['item-w/A3', 'implement']]);
});

// docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md
test("a ready Todo card whose refused start is its newest line isn't pulled until a later line clears it", () => {
  const card = (lines) => buildBoard({ fromWaves: false, threads: { 'w/T-1': lines }, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'feat: hi', phase: 'ready' }] } }] }).items.find((i) => i.key === 'w/T-1');
  const refused = { ts: '2026-11-16T01:00:00.000Z', who: 'claude', kind: 'hub', line: 'build-refused', text: "Couldn't start implementing: leftover" };
  assert.deepEqual(pullOf([card([])]).pullable, ['w/T-1']);
  assert.deepEqual(pullOf([card([refused])]).pullable, []);
  assert.deepEqual(pullOf([card([refused, { ...refused, ts: '2026-11-16T01:05:00.000Z', line: 'refusal-cleared', text: 'Cleared' }])]).pullable, ['w/T-1']);
});

// docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md
test("a refusal a hold wrote doesn't stand: the card shows none and the pull takes it", () => {
  const card = (why) => buildBoard({ fromWaves: false, threads: { 'w/T-1': [{ ts: '2026-11-16T01:00:00.000Z', who: 'claude', kind: 'hub', line: 'build-refused', text: `Couldn't start implementing: ${why}`, detail: why }] }, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'feat: hi', phase: 'ready' }] } }] }).items.find((i) => i.key === 'w/T-1');
  for (const gate of [
    { state: 'normal', machine: { state: 'busy', reason: 'load high' } },
    { state: 'paused', manual: 'board', resets_at: 'forever' },
    { state: 'paused', manual: null, window: 'five_hour', used: 91, resets_at: '2026-11-16T06:00:00.000Z' },
  ]) {
    const held = card(pauseReason(gate));
    assert.deepEqual([held.refusal, pullOf([held]).pullable], [null, ['w/T-1']], pauseReason(gate));
  }
  const codex = card(pauseReasonFor({ state: 'normal', manual: null, codex: { past: true, window: 'weekly', used: 95, resets_at: 'x' } }, 'codex'));
  assert.equal(codex.refusal, null);
  assert.ok(card('leftover').refusal);
});

// docs/adr/2026-11-16-1200-the-server-sends-a-cards-footer-and-builder-words.md
test("a card's footer is one ordered list of words from the server: the owner's block, what else blocks it, stale, then a pause", () => {
  const deps = [{ key: 'w/B1', ref: '#61', lane: 'progress' }];
  const card = { lane: 'todo', ownerBlock: { until: '2026-11-16T09:00:00.000Z' }, blockedBy: deps, blockedUntil: 'CI is green', blockReason: 'the suite is red', stale: true, phase: 'ready' };
  assert.deepEqual(footerOf(card), [
    { kind: 'owner-block', until: '2026-11-16T09:00:00.000Z', then: 'It starts on its own then, once nothing else blocks it.' },
    { kind: 'blocked', lead: 'blocked by ', deps, tail: ' and until CI is green, the suite is red' },
    { kind: 'stale', words: 'stale' },
  ]);
  assert.deepEqual(footerOf({ lane: 'todo', blockedBy: [], blockedUntil: 'CI is green', blockReason: 'x' }).map((e) => [e.kind, e.tail]), [['blocked', 'blocked until CI is green, x']]);
  assert.deepEqual(footerOf({ lane: 'todo', blockedBy: [], blockReason: 'a reason alone says nothing' }), []);
  assert.equal(footerOf({ lane: 'progress', ownerBlock: { until: null }, blockedBy: [] })[0].then, 'Claude picks it up again then.');
  // A stalled card or one whose phase already reads stale shows no stale word.
  assert.deepEqual(footerOf({ lane: 'review', blockedBy: [], stale: true, stalled: 'Crashed' }), []);
  assert.deepEqual(footerOf({ lane: 'review', blockedBy: [], stale: true, phase: 'stale' }), []);
});

test("a pause stands in for the block that caused it in the footer, and only In Progress shows one", () => {
  const deps = [{ key: 'w/B1', ref: '#61', lane: 'progress' }];
  const base = { lane: 'progress', blockedBy: deps, ownerBlock: { until: null } };
  const pause = (cause, paused) => ({ builder: { pause: { cause, words: `${cause} words`, paused } } });
  assert.deepEqual(footerOf({ ...base, ...pause('blocked', false) }).map((e) => e.kind), ['owner-block', 'pause']);
  assert.deepEqual(footerOf({ ...base, ...pause('held', true) }).map((e) => e.kind), ['blocked', 'pause']);
  assert.deepEqual(footerOf({ ...base, ...pause('usage', true) }).slice(-1), [{ kind: 'pause', paused: true, words: 'paused · usage words' }]);
  assert.deepEqual(footerOf({ ...base, ...pause('usage', false) }).slice(-1), [{ kind: 'pause', paused: false, words: 'pausing · usage words' }]);
  assert.deepEqual(footerOf({ ...base, lane: 'review', ...pause('usage', true) }).map((e) => e.kind), ['owner-block', 'blocked']);
});

test("a built work card carries its footer, and its builder the words of its line: starting, stopped, or the progress", () => {
  const at = (m) => `2026-11-06T10:${String(m).padStart(2, '0')}:00.000Z`;
  const built = (more = {}) => buildBoard({ fromWaves: false, now: Date.parse(at(30)), events: [], ...more,
    files: [{ slug: 'w', agents: runningBuilders('B1'), itemFile: { internal: true, items: [{ id: 'B1', title: 'One', lane: 'progress' }, { id: 'T1', title: 'Held', lane: 'todo', phase: 'ready', block_reason: 'x', blocked_until: 'CI is green' }] } }] }).items;
  const [one, two] = ['B1', 'T1'].map((id) => built().find((i) => i.id === id));
  assert.equal(one.builder.words, 'starting');
  assert.deepEqual(two.footer, [{ kind: 'blocked', lead: 'blocked by ', deps: [], tail: 'blocked until CI is green, x' }]);
  assert.equal(built({ alive: { 'w/B1': false } }).find((i) => i.id === 'B1').builder.words, 'stopped');
});

// docs/adr/2026-11-16-1400-todo-sorts-strictly-by-created.md
test('Todo sorts strictly by created: a backfilled old card sorts above a newer one however recent its activity, and a Todo card with none never takes its latest activity', () => {
  const build = (items) => buildBoard({ now: Date.parse('2026-11-14T06:00:00Z'), owner: {}, events: [], threads: {}, working: {}, files: [{ slug: 'w', agents: {}, itemFile: { items } }] });
  const todo = (id, created) => ({ id, title: id, lane: 'todo', ...(created ? { created } : {}) });
  const b = build([todo('NEW', '2026-11-10T00:00:00Z'), todo('OLD', '2026-11-01T00:00:00Z')]);
  assert.deepEqual(b.items.filter((i) => i.lane === 'todo').map((i) => [i.id, i.sortAt]).sort((x, y) => x[1].localeCompare(y[1])), [['OLD', '2026-11-01T00:00:00Z'], ['NEW', '2026-11-10T00:00:00Z']]);
  assert.equal(build([{ ...todo('OLD'), updated_at: '2026-11-15T00:00:00Z' }]).items[0].sortAt, null);
});

// docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md
const tapCard = (more = {}) => ({ key: 'w/A1', ref: '#1', kind: 'work', lane: 'todo', storedPhase: 'discussing', phase: 'discussing', version: 'todo/discussing', ...more });
const EVENT = { do: 'event' };
const IN_DONE = 'w/A1 is already in Done, so its item file stays as it is.';

test('tapPlan refuses a tap drawn from a version of the card it has moved from, and a bare Implement it has had, naming where it is', () => {
  const rows = [
    // [card, kind, body, the refusal's words or null]
    [tapCard({ lane: 'progress', version: 'progress/new', storedPhase: null }), 'card-done', { version: 'todo/ready' }, '#1 is already in progress, so nothing changed.'],
    [tapCard({ storedPhase: 'ready', version: 'todo/ready' }), 'card-cancel', { version: 'todo/staging' }, '#1 is already ready, so nothing changed.'],
    [tapCard({ ref: null, version: 'todo/discussing' }), 'card-hold', { key: 'w/A1', version: 'todo/new', hold: true }, 'w/A1 is discussing now, so nothing changed.'],
    [tapCard({ storedPhase: null, version: 'todo/new' }), 'card-merge', { version: 'review/new' }, '#1 is new now, so nothing changed.'],
    [tapCard({ storedPhase: 'staging', version: 'todo/staging' }), 'item-message', { intent: 'build', text: ' ' }, '#1 is already staged, so nothing changed.'],
    [tapCard({ storedPhase: 'ready', version: 'todo/ready' }), 'item-message', { intent: 'build' }, '#1 is already ready, so nothing changed.'],
    [tapCard({ storedPhase: 'ready', version: 'todo/ready' }), 'item-message', { intent: 'build', version: 'todo/discussing' }, '#1 is already ready, so nothing changed.'],
    [tapCard({ lane: 'progress', storedPhase: null, version: 'progress/new' }), 'item-message', { intent: 'build', version: 'todo/prototyping' }, '#1 is already in progress, so nothing changed.'],
    // A drawn version that matches, an Implement with words, a plain message, no version, or no card: nothing refused.
    [tapCard(), 'card-done', { version: 'todo/discussing' }, null],
    [tapCard({ storedPhase: 'staging', version: 'todo/staging' }), 'item-message', { intent: 'build', text: 'and add a test' }, null],
    [tapCard({ storedPhase: 'staging', version: 'todo/staging' }), 'item-message', { text: '' }, null],
    // An Implement drawn before a prototype pick moved the card on, to discussing or back to prototyping: it has had
    // no Implement yet, so the tap stands.
    [tapCard(), 'item-message', { intent: 'build', version: 'todo/prototyping' }, null],
    [tapCard({ storedPhase: 'prototyping', version: 'todo/prototyping' }), 'item-message', { intent: 'build', version: 'todo/discussing' }, null],
    [tapCard({ version: 'todo/discussing' }), 'card-hold', { hold: true }, null],
    [undefined, 'card-done', { key: 'w/A1', version: 'todo/new' }, null],
    // Only a card tap or an Implement carries a version.
    [tapCard(), 'grill-more', { key: 'w/A1', version: 'todo/new' }, null],
  ];
  for (const [card, kind, body, words] of rows) {
    const plan = tapPlan(card, kind, { key: 'w/A1', ...body });
    assert.deepEqual(plan.refuse ?? null, words && { status: 409, words }, `${kind} ${JSON.stringify(body)}`);
  }
});

test("tapPlan stages an Implement or a Reply on a Todo card by its phase, and an owner's message on any card clears what it ends", () => {
  const rows = [
    // [card, body, effects]
    // A bare Implement on a Todo card, or a ready card, is staged as it is, with no event.
    [tapCard(), { intent: 'build' }, [{ do: 'stage', as: 'asIs' }]],
    [tapCard({ phase: 'grilling', storedPhase: 'grilling', version: 'todo/grilling' }), { intent: 'build', files: [] }, [{ do: 'stage', as: 'asIs' }]],
    [tapCard({ lane: 'progress', ready: true, version: 'progress/new' }), { text: '' }, [{ do: 'stage', as: 'asIs' }]],
    // An Implement with words is recorded, then staged.
    [tapCard(), { intent: 'build', text: 'go' }, [EVENT, { do: 'stage', as: 'implement' }]],
    [tapCard(), { intent: 'build', files: ['a.png'] }, [EVENT, { do: 'stage', as: 'implement' }]],
    // A Reply on a ready Todo card stages it again; one on a discussing card is a message.
    [tapCard({ phase: 'ready', storedPhase: 'ready' }), { text: 'one more thing' }, [EVENT, { do: 'stage', as: 'reply' }]],
    [tapCard(), { text: 'a thought' }, [EVENT]],
    // On a running card only the orchestrator hears it; the builder gets it by a relay.
    [tapCard({ lane: 'progress' }), { text: '  stop at the API  ' }, [EVENT]],
    [tapCard({ lane: 'progress' }), { files: ['a.png'] }, [EVENT]],
    // In Review or Done it is a message, recorded.
    [tapCard({ lane: 'review' }), { text: 'hm' }, [EVENT]],
    [tapCard({ lane: 'review' }), { text: '' }, [EVENT]],
    // A stall or an owner mark comes off first.
    [tapCard({ stalled: 'stuck', ownerWait: 'implement' }), { intent: 'build' }, [{ do: 'clearStall' }, { do: 'clearOwnerWait' }, { do: 'stage', as: 'asIs' }]],
    [tapCard({ lane: 'progress', stalled: 'stuck' }), { text: 'go on' }, [{ do: 'clearStall' }, EVENT]],
  ];
  for (const [card, body, effects] of rows) assert.deepEqual(tapPlan(card, 'item-message', { key: 'w/A1', ...body }), effects, `${card.lane}/${card.phase} ${JSON.stringify(body)}`);
  // A message on no card, or on an ask's card, is only recorded.
  assert.deepEqual(tapPlan(undefined, 'item-message', { key: 'w/A9', text: '' }), [EVENT]);
  assert.deepEqual(tapPlan(tapCard({ kind: 'ask', key: 'ask:1' }), 'item-message', { key: 'ask:1', text: '' }), [EVENT]);
});

test('tapPlan writes a Block, Unblock, Done, Reopen or Cancel before its event, stopping the agents a Block or a Done closes unless the card is landing', () => {
  const record = (nothing, stops) => ({ do: 'record', nothing, stops });
  const rows = [
    // [card, kind, body, effects]
    [tapCard({ lane: 'progress' }), 'card-hold', { hold: true }, [record(IN_DONE, true), EVENT]],
    [tapCard({ lane: 'progress', landing: true }), 'card-hold', { hold: true, until: '2026-11-18T09:00:00.000Z' }, [record(IN_DONE, true), EVENT]],
    [tapCard({ lane: 'progress' }), 'card-hold', { hold: false }, [record(IN_DONE, false), { do: 'resume' }, EVENT]],
    [tapCard({ lane: 'progress' }), 'card-done', {}, [record(IN_DONE, true), { do: 'clearOwnerWait' }, EVENT]],
    [tapCard({ lane: 'progress', landing: true }), 'card-done', {}, [record(IN_DONE, false), { do: 'clearOwnerWait' }, EVENT]],
    [undefined, 'card-done', {}, [record(IN_DONE, true), { do: 'clearOwnerWait' }, EVENT]],
    [tapCard({ lane: 'done' }), 'card-reopen', {}, [record('w/A1 isn’t in Done, so there is nothing to reopen.', false), EVENT]],
    [tapCard({ storedPhase: 'ready' }), 'card-cancel', {}, [record('w/A1 isn’t staged or ready, so there is no Implement to cancel.', false), EVENT]],
  ];
  for (const [card, kind, body, effects] of rows) assert.deepEqual(tapPlan(card, kind, { key: 'w/A1', ...body }), effects, `${kind} ${JSON.stringify(card ?? null)}`);
});

test("tapPlan lands a held card's Merge with the owner's line, merges any other card's PR, and starts a Build, each with no event", () => {
  assert.deepEqual(tapPlan(tapCard({ lane: 'review', mergeReady: { branch: 'T-1', at: 'x', base: 'main' } }), 'card-merge', { key: 'w/A1' }), [{ do: 'merge', held: true }, { do: 'line', command: 'merge' }]);
  assert.deepEqual(tapPlan(tapCard({ lane: 'review', mergeReady: null }), 'card-merge', { key: 'w/A1' }), [{ do: 'merge', held: false }]);
  assert.deepEqual(tapPlan(undefined, 'card-merge', { key: 'w/A9' }), [{ do: 'merge', held: false }]);
  assert.deepEqual(tapPlan(tapCard({ phase: 'ready' }), 'card-build', { key: 'w/A1' }), [{ do: 'build' }]);
});

test("tapPlan records a planner request, then clears the card's owner mark and owes the kind's brief with what was asked", () => {
  const rows = [
    // [kind, body, the brief's kind, ask]
    ['grill-more', { text: 'and the edges' }, 'grill', { text: 'and the edges' }],
    ['prototype-request', { files: ['a.png'], text: '' }, 'prototype', { files: ['a.png'] }],
    ['visual-request', {}, 'visual', {}],
    // docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md: no round follows a review or a
    // visual request, so one from a question settles it; a prototype or grill request holds its question for the round.
    ['review-request', { question: 'q1', note: 'n', choice: 0 }, 'reviewer', { question: 'q1', note: 'n', choice: 0 }, { do: 'settle' }],
    ['visual-request', { question: 'q1' }, 'visual', { question: 'q1' }, { do: 'settle' }],
    ['grill-more', { question: 'q1', choice: null, files: [] }, 'grill', { question: 'q1' }],
    ['prototype-request', { question: 'q1' }, 'prototype', { question: 'q1' }],
  ];
  for (const [kind, body, brief, ask, ...after] of rows) {
    assert.deepEqual(tapPlan(tapCard(), kind, { key: 'w/A1', ...body }), [EVENT, { do: 'clearOwnerWait' }, { do: 'plan', kind: brief, ask }, ...after], `${kind} ${JSON.stringify(body)}`);
  }
  // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md
  const nowhere = { refuse: { status: 400, words: 'That question isn’t on a task, so the request has nowhere to go; nothing changed.' } };
  for (const [kind, body] of [['grill-more', { text: 'no card' }], ['review-request', { question: 'q1' }], ['visual-request', { question: 'q1' }]]) {
    assert.deepEqual(tapPlan(undefined, kind, body), nowhere, `${kind} naming no task is refused, not dropped`);
  }
});

test("tapPlan moves a bumped card's queued lands after its event, then writes the owner's line", () => {
  assert.deepEqual(tapPlan(tapCard(), 'card-bump', { key: 'w/A1' }), [EVENT, { do: 'moveLand', first: true }, { do: 'line', command: 'bumped' }]);
  assert.deepEqual(tapPlan(tapCard(), 'card-unbump', { key: 'w/A1' }), [EVENT, { do: 'moveLand', first: false }, { do: 'line', command: 'unbumped' }]);
  assert.deepEqual([...TAP_KINDS].sort(), ['card-bell', 'card-block', 'card-build', 'card-bump', 'card-cancel', 'card-done', 'card-hold', 'card-merge', 'card-relate', 'card-reopen', 'card-tag', 'card-unbump', 'grill-more', 'item-message', 'prototype-request', 'research-request', 'review-request', 'tag-archive', 'visual-request']);
});

test("a built card is landing while its own newest status line is the finish step's landing line", () => {
  const landing = (lines) => board({ threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1').landing;
  const status = (phase, ts) => ({ kind: 'status', phase, text: 'x', ts, who: 'claude' });
  assert.equal(landing([]), false);
  assert.equal(landing([status('checking', '2026-10-23T10:00:00Z'), status('landing', '2026-10-23T10:05:00Z')]), true);
  assert.equal(landing([status('landing', '2026-10-23T10:05:00Z'), status('building', '2026-10-23T10:06:00Z')]), false);
  assert.equal(landing([status('landing', '2026-10-23T10:05:00Z'), { kind: 'message', who: 'love', text: 'hi', ts: '2026-10-23T10:07:00Z' }]), true);
});

// docs/adr/2026-11-18-1400-a-wait-line-goes-quiet-when-its-wait-is-over.md
test('a wait line draws orange while its wait is on, whatever is written after it, and grey once its wait is over or its land is gone', async () => {
  const { spawnSync } = await import('node:child_process');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const wait = (n, line, pid) => ({ ts: `2026-11-18T10:0${n}:00.000Z`, who: 'claude', kind: 'hub', line, text: `Waiting ${n}`, pid });
  const toneOf = (lines) => Object.fromEntries(threadOf('w/A1', { lines }).filter((m) => m.line).map((m) => [m.line === 'unblocked-done' ? 'later' : m.text, m.tone]));
  const later = { ts: '2026-11-18T10:05:00.000Z', who: 'claude', kind: 'hub', line: 'unblocked-done', text: 'Added questions', card: '#5' };
  // Still waiting, though other lines follow it.
  assert.deepEqual(toneOf([wait(1, 'test-waiting', process.pid), later]), { 'Waiting 1': 'orange', later: 'blue' });
  // Its land recorded the end, which the thread reader (cards.mjs readThreadLog) marks on the wait line.
  const ended = [{ ...wait(1, 'test-waiting', process.pid), over: true }, wait(3, 'land-waiting', process.pid)];
  assert.deepEqual(toneOf(ended), { 'Waiting 1': 'grey', 'Waiting 3': 'orange' });
  // Its land was killed mid-wait: no end recorded, no process.
  assert.deepEqual(toneOf([wait(1, 'land-waiting', gone)]), { 'Waiting 1': 'grey' });
});

test("a merging card's Next names its newest wait only while that wait is on", async () => {
  const { spawnSync } = await import('node:child_process');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const tapped = { branch: 'A1', at: '2026-11-04T10:00:00Z', tapped: '2026-11-04T11:00:00Z' };
  const next = (thread) => buildBoard({ fromWaves: true, branch: 'trunk', threads: { 'w/A1': thread },
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'One', branch: 'A1', merge_ready: tapped }] } }] }).items[0].next;
  const wait = { ts: '2026-11-04T11:00:30Z', who: 'claude', kind: 'hub', line: 'land-waiting', text: 'Waiting for #210 to land', pid: process.pid };
  assert.equal(next([wait]), 'Merging · waiting for #210 to land');
  assert.equal(next([{ ...wait, over: true }]), 'Merging');
  assert.equal(next([{ ...wait, pid: gone }]), 'Merging');
});

// docs/adr/2026-10-30-1309-an-unstarted-card-waits-on-its-questions-in-todo.md
test("every Todo work card has the Questions button, and a card in another lane has it only once it has had a question", () => {
  const todo = board({ pr: null }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([todo.lane, todo.questions ?? null], ['todo', null]);
  const started = board({ pr: null, item: { prs: undefined, lane: 'progress' } }).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([started.lane], ['progress']);
});

// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
test("a landing card's live line names an open test or land wait with its age, over every builder line, until the wait is over", async () => {
  const { spawnSync } = await import('node:child_process');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const agents = { A1: { main: { kind: 'claude', started: '2026-11-18T10:00:00.000Z' } } };
  const landing = { ts: '2026-11-18T10:10:00.000Z', who: 'claude', kind: 'status', phase: 'landing', text: 'Landing: rebasing onto main and landing' };
  const testWait = { ts: '2026-11-18T10:10:01.000Z', who: 'claude', kind: 'hub', line: 'test-waiting', text: 'Waiting to test: #1068 is testing first', waitFor: '#1068', pid: process.pid };
  const taking = { ts: '2026-11-18T10:10:15.000Z', who: 'claude', kind: 'status', phase: 'landing', text: 'Landing: taking up the verified build' };
  const builder = (lines) => board({ now: Date.parse('2026-11-18T10:16:00.000Z'), agents, threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1').builder;
  const read = (b) => [b.words, b.at, b.word ?? null, b.phase, Boolean(b.failed)];
  assert.deepEqual(read(builder([landing, testWait, taking])), ['Waiting to test · #1068 is testing first', testWait.ts, 'Waiting to test', 'landing', false],
    "the lander's line taking up the build doesn't hide the wait, and the wait's age counts from when it began");
  assert.deepEqual(read(builder([landing, { ...testWait, over: true }, taking])), ['Landing · taking up the verified build', taking.ts, null, 'landing', false]);
  assert.equal(builder([landing, { ...testWait, pid: gone }]).word, undefined, "a wait whose land is gone is over");
  // The land lock's wait, the newest open wait winning.
  const landWait = { ts: '2026-11-18T10:15:00.000Z', who: 'claude', kind: 'hub', line: 'land-waiting', text: 'Waiting for #12 to land', waitFor: '#12', pid: process.pid };
  assert.deepEqual(read(builder([landing, testWait, landWait])), ['Waiting to land · #12 lands first', landWait.ts, 'Waiting to land', 'landing', false]);
  // A retry's wait says so.
  assert.deepEqual(read(builder([landing, { ...testWait, retry: true }])), ['Retrying: waiting to test · #1068 is testing first', testWait.ts, 'Retrying', 'landing', false]);
  // A planner's run reads no land wait.
  const planning = board({ now: Date.parse('2026-11-18T10:16:00.000Z'), agents: { A1: { main: { kind: 'grill', started: '2026-11-18T10:00:00.000Z' } } }, threads: { 'w/A1': [testWait] } }).items.find((i) => i.key === 'w/A1').builder;
  assert.equal(planning.word, undefined);
});

test("a land's test run reads Testing while it runs, and red Land failed with its count once it fails, until the builder's next line", () => {
  const agents = { A1: { main: { kind: 'claude', started: '2026-11-18T10:00:00.000Z' } } };
  const at = (m) => `2026-11-18T10:${String(m).padStart(2, '0')}:00.000Z`;
  const line = (m, text, more = {}) => ({ ts: at(m), who: 'claude', kind: 'status', phase: 'landing', text, ...more });
  const builder = (...lines) => board({ now: Date.parse(at(40)), agents, threads: { 'w/A1': lines } }).items.find((i) => i.key === 'w/A1').builder;
  const read = (b) => [b.words, b.word ?? null, b.phase, Boolean(b.failed)];
  const start = line(10, 'Landing: 200 test files', { test: 'start' });
  const update = line(12, 'Landing: 250 tests run, 6 failing', { test: 'update', live: true });
  assert.deepEqual(read(builder(start)), ['Testing · 200 test files', 'Testing', 'landing', false]);
  assert.deepEqual(read(builder(start, update)), ['Testing · 250 tests run, 6 failing', 'Testing', 'landing', false]);
  const failed = line(15, 'Landing: 2543 passed, 6 failed in 5m 50s', { test: 'end', failed: 6 });
  assert.deepEqual(read(builder(start, update, failed)), ['Land failed: 6 tests', 'Land failed', 'landing', true]);
  assert.equal(builder(start, { ...failed, failed: 1 }).words, 'Land failed: 1 test');
  const passed = line(15, 'Landing: 2549 passed, 0 failed in 5m 50s', { test: 'end', failed: 0 });
  assert.deepEqual(read(builder(start, passed)), ['Landing · 2549 passed, 0 failed in 5m 50s', null, 'landing', false]);
  const fixing = line(18, 'Landing: fixing hub/views.test.mjs');
  assert.deepEqual(read(builder(start, failed, fixing)), ['Landing · fixing hub/views.test.mjs', null, 'landing', false]);
  // A builder's own test run in building is no land's.
  assert.deepEqual(read(builder({ ...start, phase: 'building', text: 'Building: 3 test files' })), ['Building · 3 test files', null, 'building', false]);
});

// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
test('fixesDue lists each card whose ready PR has red CI and no builder, once per head and failing checks', () => {
  const red = (extra) => ({ ...greenDraft, isDraft: false, headRefOid: 'aaaaaaaaaa', headRefName: 'feat-a', checks: { state: 'fail' }, failing: ['lint', 'unit'], ...extra });
  const items = (p, extra = {}) => board({ pr: p, ...extra }).items;
  assert.deepEqual(fixesDue(items(red()), {}), [{ key: 'w/A1', pr: 7, branch: 'feat-a', failing: ['lint', 'unit'], fix: 'aaaaaaaaaa:lint,unit' }]);
  assert.deepEqual(fixesDue(items(red()), { 'w/A1': 'aaaaaaaaaa:lint,unit' }), [], 'one run per head and failing set');
  assert.deepEqual(fixesDue(items(red({ headRefOid: 'bbbbbbbbbb' })), { 'w/A1': 'aaaaaaaaaa:lint,unit' }).map((d) => d.fix), ['bbbbbbbbbb:lint,unit'], 'a new head gone red again');
  assert.deepEqual(fixesDue(items(red({ failing: ['e2e'] })), { 'w/A1': 'aaaaaaaaaa:lint,unit' }).map((d) => d.fix), ['aaaaaaaaaa:e2e'], 'another check failing');
  assert.deepEqual(fixesDue(items(red({ isDraft: true })), {}), [], 'a red draft waits for the owner unless the board skips the draft');
  assert.deepEqual(fixesDue(board({ pr: red({ isDraft: true }), skipDraft: true }).items, {}).map((d) => d.key), ['w/A1'], 'a red draft on a board that skips the draft');
  for (const [why, p, extra] of [
    ['green', red({ checks: { state: 'pass' } })],
    ['pending', red({ checks: { state: 'pending' } })],
    ['merged', red({ state: 'MERGED' })],
    ['running', red(), { agents: { A1: { main: { kind: 'claude', started: '2026-11-05T10:00:00Z' } } } }],
    ['checking', red(), { agents: { A1: { main: { kind: 'claude', started: '2026-11-05T10:00:00Z', done: '2026-11-05T10:20:00Z', handed_back: '2026-11-05T10:20:00Z' } } } }],
    ['done', red(), { item: { lane: 'done' } }],
  ]) assert.deepEqual(fixesDue(items(p, extra), {}), [], why);
});

// docs/adr/2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md
test("fixesDue leaves out the checks a verified fix run excused on the PR's head, and a new head clears them", () => {
  const red = (extra) => ({ ...greenDraft, isDraft: false, headRefOid: 'aaaaaaaaaa', headRefName: 'feat-a', checks: { state: 'fail' }, failing: ['format'], ...extra });
  const excused = { ci_excused: { head: 'aaaaaaaaaa', checks: ['format'] } };
  const due = (p, sent = {}) => fixesDue(board({ pr: p, item: excused }).items, sent);
  assert.deepEqual(due(red()), [], 'the excused check failing again on the same head');
  assert.deepEqual(due(red({ failing: ['format', 'format'] })), [], 'an extra shard failing the same excused check');
  assert.deepEqual(due(red(), { 'w/A1': 'aaaaaaaaaa:format,unit' }), [], 'a rerun that flips another check leaves only the excused one');
  assert.deepEqual(due(red({ failing: ['format', 'unit'] })).map((d) => [d.fix, d.failing]), [['aaaaaaaaaa:unit', ['unit']]], 'another check failing is keyed without the excused one');
  assert.deepEqual(due(red({ failing: ['format', 'unit'] }), { 'w/A1': 'aaaaaaaaaa:unit' }), [], 'and runs once for it');
  assert.deepEqual(due(red({ headRefOid: 'bbbbbbbbbb' }), { 'w/A1': 'aaaaaaaaaa:format' }).map((d) => d.fix), ['bbbbbbbbbb:format'], 'a new head starts one');
});

test("a PR failing only checks excused on its head reads them as its blue Next, not Fix the failing CI", () => {
  const red = (extra) => ({ ...greenDraft, isDraft: false, headRefOid: 'aaaaaaaaaa', headRefName: 'feat-a', checks: { state: 'fail' }, failing: ['format', 'lint', 'format'], ...extra });
  const excused = { ci_excused: { head: 'aaaaaaaaaa', checks: ['format', 'lint'] } };
  const card = (p, item) => board({ pr: p, item: item ?? excused }).items.find((i) => i.key === 'w/A1');
  const look = (c) => [c.lane, c.waitsOn, c.next, Boolean(c.nextInfo), c.action];
  assert.deepEqual(look(card(red())), ['review', null, "CI fails only on checks this change didn't cause: format, lint", true, null]);
  assert.deepEqual(look(card(red({ failing: ['format', 'unit'] }))), ['review', null, 'Fix the failing CI', false, null], 'an unexcused check failing too');
  assert.deepEqual(look(card(red({ headRefOid: 'bbbbbbbbbb' }))), ['review', null, 'Fix the failing CI', false, null], 'a new head clears the excuse');
  assert.deepEqual(look(card(red(), {})), ['review', null, 'Fix the failing CI', false, null], 'nothing excused');
});

// docs/adr/2026-11-24-0200-a-read-only-helper-never-moves-a-card.md
test('a read-only helper never moves a card: Todo stays Todo, running or finished, and In Review stays In Review', () => {
  const at = '2026-11-23T10:00:00Z';
  const helper = (more = {}) => ({ kind: 'helper', writes: false, started: at, done: null, ...more });
  const laneOfCard = (item, agent, pr = null) => board({ pr, item: { prs: pr ? [{ number: 7 }] : undefined, ...item }, agents: { A1: { measure: agent } } }).items.find((i) => i.key === 'w/A1').lane;
  const todo = { lane: 'todo', phase: 'discussing' };
  assert.equal(laneOfCard(todo, helper()), 'todo', 'running');
  assert.equal(laneOfCard(todo, helper({ done: '2026-11-23T10:05:00Z' })), 'todo', 'finished');
  assert.equal(laneOfCard(todo, helper({ writes: true })), 'progress', 'a writing helper still moves it');
  assert.equal(laneOfCard({ lane: 'review', lane_at: at }, helper(), greenDraft), 'review', 'a card with an open PR');
  assert.equal(laneOfCard({ lane: 'review', lane_at: at }, helper({ writes: true }), greenDraft), 'progress');
});

test('every action kind has the button that resolves it, and no action has none', () => {
  for (const kind of Object.values(ACTION_KIND)) assert.ok(Object.values(BUTTON).includes(resolvedByOf({ kind })), kind);
  assert.equal(resolvedByOf(null), null);
});

// docs/adr/2026-12-10-0201-a-pick-up-time-ending-on-a-todo-task-opens-a-wait.md
test("a pick-up time ending on a Todo task opens the unblocked wait, until the session writes on the task, unless its staging wait brings it back", () => {
  const ended = '2026-11-04T10:40:00Z';
  const waits = (item, thread = []) => orchestratorWaits(buildBoard({ now: Date.parse('2026-11-04T11:00:00Z'), owner: {}, events: [], threads: { 'w/A1': thread }, working: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'todo', ...item }] } }] }))
    .filter((w) => w.kind !== 'limbo').map(({ kind, since, next }) => [kind, since, next]);
  const timed = { unblocked_at: ended, unblock_timed: true };
  assert.deepEqual(waits(timed), [['unblocked', ended, 'Its pick-up time ended: act on what it waited for, or set its Next; a thread line ends the wait']]);
  assert.deepEqual(waits({ ...timed, phase: 'grilling' }).map((w) => w[0]), ['unblocked'], 'in any phase before staging');
  assert.deepEqual(waits({ ...timed, phase: 'staging', staged_at: '2026-11-04T09:00:00Z' }).map((w) => w[0]), ['staging'], 'a staged task\'s staging wait brings it back instead');
  assert.deepEqual(waits(timed, [{ ts: '2026-11-04T10:50:00Z', who: 'claude', kind: 'note', text: 'Picked up.' }]), [], 'the session\'s next line ends it');
  assert.deepEqual(waits({ unblocked_at: ended }), [], 'a Todo task\'s block ended another way opens no wait');
  assert.deepEqual(waits({ ...timed, lane: 'review' }).map((w) => w[2]), ['Its pick-up time ended: act on what it waited for, or set its Next; a thread line ends the wait'], 'past Todo it names the pick-up time too');
});
