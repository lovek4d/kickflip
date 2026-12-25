// A reopened task whose PRs have all merged or closed, with nothing running, waits in In Review, never In Progress
// ([Work on main never waits in In Progress](../docs/adr/2026-12-25-1057-work-on-main-never-waits-in-in-progress.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits } from './domain.mjs';

const at = (h) => `2026-12-07T${String(h).padStart(2, '0')}:00:00.000Z`;
const merged = (h) => ({ state: 'MERGED', mergedAt: at(h) });
const open = { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {} };
// Landed once (PR 7), reopened at 5, rebuilt from 6 to 7 into PR 8.
const reopened = { lane: 'progress', lane_at: at(5), closed_at: at(2), reopened_at: at(5) };
const built = { main: { kind: 'build', started: at(6), done: at(7) } };

/** @param {{pr?: any, agents?: any, question?: any, events?: any[]}} [of] */
function card({ pr = merged(8), agents = built, question = null, events = [] } = {}) {
  const snapshot = {
    fromWaves: true, branch: 'trunk',
    prs: { 'o/r#7': merged(1), 'o/r#8': pr },
    owner: question ? { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Keep it?', asked_at: at(9), options: [{ id: 'A', label: 'Keep' }], ...question }] } : {},
    events,
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }, { number: 8 }], ...reopened }] } }],
  };
  const items = buildBoard(snapshot);
  return { ...items.items.find((i) => i.id === 'A1'), waits: orchestratorWaits(items).filter((w) => w.key === 'w/A1') };
}

const fromOwner = (h) => ({ id: `e${h}`, ts: at(h), kind: 'item-message', data: { key: 'w/A1', text: 'Looks off?' }, reply: null });
const answered = (h) => ({ ...fromOwner(h), reply: { at: at(h + 1), text: 'It is right.' } });
// What was said or asked since the reopening.
const SINCE = {
  nothing: {},
  'a message before the rebuild, answered': { events: [answered(5)] },
  'a message after the merge, answered': { events: [answered(9)] },
  'a message still unanswered': { events: [fromOwner(9)] },
  'a question since settled': { question: { resolved: true, resolved_at: at(10) } },
  'a question open': { question: {} },
};
// How the rebuild's PR ended.
const ENDED = { merged: merged(8), 'closed unmerged': { state: 'CLOSED' } };

test('a reopened task whose PRs have all merged or closed reads In Review whatever was said since', () => {
  for (const [said, since] of Object.entries(SINCE)) {
    for (const [end, pr] of Object.entries(ENDED)) {
      for (const calls of [[], [{ at: at(7), text: 'Kept the name' }]]) {
        const agents = { main: { ...built.main, calls, verified: at(7) } };
        const it = card({ pr, agents, ...since });
        const was = `${said}; ${end}; ${calls.length} calls`;
        assert.equal(it.lane, 'review', was);
        assert.ok(!it.waits.some((w) => w.kind === 'unowned'), was);
        if (said === 'nothing') assert.equal(it.waitsOn, 'owner', was);
        if (said === 'a question open') assert.equal(it.action?.kind, 'questions', was);
      }
    }
  }
});

test('a reopened task with a run still going, or a PR still open, is placed by that', () => {
  assert.equal(card({ agents: { main: { kind: 'build', started: at(9) } }, events: [fromOwner(9)] }).lane, 'progress', 'a builder changing it again');
  assert.equal(card({ agents: { ...built, lander: { kind: 'build', label: 'Lander', started: at(9) } }, events: [fromOwner(9)] }).lane, 'progress', 'a lander not exited');
  const failing = card({ pr: { ...open, checks: { state: 'fail' } }, events: [fromOwner(9)] });
  assert.deepEqual([failing.lane, failing.pr.status], ['review', 'open'], 'red on its own PR, with nothing running');
});

test('a reopened task with nothing building it and no PR for the rebuild is owed to the orchestrator, with a Next that is true', () => {
  const items = buildBoard({
    fromWaves: true, branch: 'trunk',
    events: [answered(9)],
    files: [{ slug: 'w', agents: { A1: built }, itemFile: { repo: 'o/r', items: [{ id: 'A1', title: 'One', ...reopened, landed_sha: 'abc' }] } }],
  });
  const it = items.items.find((i) => i.id === 'A1');
  assert.deepEqual([it.lane, it.next, it.stuckSince], ['progress', 'none set yet', null]);
  const [wait] = orchestratorWaits(items).filter((w) => w.kind === 'unowned');
  assert.ok(wait.owed);
  assert.match(wait.next, /restarts no builder on a reopened task.*builder resume w\/A1 --text/);
});
