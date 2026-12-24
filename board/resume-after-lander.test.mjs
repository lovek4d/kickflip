// A builder resume on an In Review task whose last run was a lander: the lander ran on the card's main record, so the
// rerun mark lands on a record labelled Lander. The mark is the card's run whatever agent ran last, so the card stays
// In Progress and the server's rerun pass launches its builder; a mark whose launch fails opens a wait on the orchestrator
// ([A resume marked on a lander's record is the card's run](../docs/adr/2026-12-14-1928-a-resume-marked-on-a-landers-record-is-the-cards-run.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardSteps } from './board-steps.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

const at = (m) => new Date(Date.parse('2026-12-14T10:00:00.000Z') + m * 60_000).toISOString();
const openPR = { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, headRefOid: 'a'.repeat(40), headRefName: 'b' };
// The card's main record as a finished lander left it, then marked rerun by builder resume at at(0): a reported card's
// record, its lander's process gone and no landers.json entry. The lander resumed the builder's own session
// (headless.mjs landByBuilder), so that session is the one the rerun resumes.
const landerMarked = (more = {}) => ({
  kind: 'claude', label: 'Lander', started: at(-30), done: at(-10), verified: { at: at(-40) }, session: { id: 's1', pid: 52912, log: 's1.log' },
  rerun: { at: at(0), from: 'orchestrator', text: 'Rename the button', pr: 1 }, ...more,
});
const board = (main, { now = at(1), item = {} } = {}) => {
  const built = buildBoard({
    now: Date.parse(now), owner: {}, events: [], threads: {}, working: {},
    files: [{ slug: 'w', agents: { A1: { main } }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', prs: [{ number: 1 }], ...item }] } }],
    prs: { 'o/r#1': openPR },
  });
  return { built, card: built.items.find((i) => i.key === 'w/A1') };
};

test("a resume marked on a lander's record keeps the card In Progress, and the server's rerun pass launches its builder", () => {
  const { built, card } = board(landerMarked());
  assert.equal(card.lane, 'progress');
  assert.deepEqual(launchesDue(built.items).filter((d) => d.key === 'w/A1').map((d) => [d.run, d.from]), [['rerun', at(0)]]);
});

test("a resume marked on a builder's record keeps a card whose PR is out of draft In Progress", () => {
  // Its record closed, so no builder runs yet: the ready PR read as idle and the card went back to In Review.
  const { built, card } = board(landerMarked({ label: 'Builder', verified: undefined }));
  assert.equal(card.lane, 'progress');
  assert.deepEqual(launchesDue(built.items).filter((d) => d.key === 'w/A1').map((d) => d.run), ['rerun']);
});

test('a finished lander with no resume marked still leaves its open PR In Review', () => {
  const { rerun: _, ...landed } = landerMarked();
  assert.equal(board(landed).card.lane, 'review');
});

test('a marked resume opens a resuming wait on the orchestrator only once a try at it failed, until one starts', () => {
  const resuming = (main) => board(main, { now: at(60) }).card.waits.filter((w) => w.kind === 'resuming');
  assert.deepEqual(resuming(landerMarked()), [], 'none while the board has it, however long');
  const failed = landerMarked();
  Object.assign(failed.rerun, { failed: { at: at(2), error: 'spawn claude ENOENT' } });
  const [wait] = resuming(failed);
  assert.deepEqual([wait.since, wait.owed], [at(2), at(2)]);
  assert.match(wait.next, /spawn claude ENOENT/);
  // Taken (runs.mjs takeRerun): the mark is off and the record open again, so the wait ends.
  const { rerun: _, done: __, ...taken } = landerMarked({ label: 'Builder' });
  assert.deepEqual(resuming(taken), []);
});

test('a resume dropped while its card read In Review still opens a wait', () => {
  // A bounce back to In Review (the cause this fixes, or any other) leaves the mark on the record: the wait shows it.
  const { built, card } = board(landerMarked({ label: 'install', kind: 'install' }));
  assert.equal(card.lane, 'review');
  const waits = boardSteps([], built.items, launchesDue(built.items), usageGate({}));
  assert.deepEqual(waits.map((w) => [w.kind, w.since, Boolean(w.free)]), [['launch', at(0), true]]);
});
