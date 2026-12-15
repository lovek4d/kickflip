// A builder resume on an In Review task whose last run was a lander: the lander ran on the card's main record, so the
// rerun mark lands on a record labelled Lander. The mark is the card's run whatever agent ran last, so the card stays
// In Progress and the server's rerun pass launches its builder; a mark no builder takes opens a wait on the orchestrator
// ([A resume marked on a lander's record is the card's run](../docs/adr/2026-12-14-1928-a-resume-marked-on-a-landers-record-is-the-cards-run.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, launchesDue, RESUME_GRACE } from './domain.mjs';

const at = (m) => new Date(Date.parse('2026-12-14T10:00:00.000Z') + m * 60_000).toISOString();
const openPR = { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, headRefOid: 'a'.repeat(40), headRefName: 'b' };
// The card's main record as a finished lander left it, then marked rerun by builder resume at at(0): a reported card's
// record, its lander's process gone and no landers.json entry. The lander resumed the builder's own session
// (headless.mjs landByBuilder), so that session is the one the rerun resumes.
const landerMarked = (more = {}) => ({
  kind: 'claude', label: 'Lander', started: at(-30), done: at(-10), verified: { at: at(-40) }, session: { id: 's1', pid: 52912, log: 's1.log' },
  rerun: { at: at(0), from: 'orchestrator', text: 'Rename the button', pr: 1 }, ...more,
});
const board = (main, { now = at(1), item = {}, hostHold = null } = {}) => {
  const built = buildBoard({
    now: Date.parse(now), owner: {}, events: [], threads: {}, working: {}, hostHold,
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

test('a resume no builder takes within its grace opens a resuming wait on the orchestrator until one does', () => {
  const grace = RESUME_GRACE / 60_000;
  const resuming = (main, opts) => board(main, opts).card.waits.filter((w) => w.kind === 'resuming');
  assert.deepEqual(resuming(landerMarked(), { now: at(grace - 1) }), [], 'none while the board may still take it');
  const [wait] = resuming(landerMarked(), { now: at(grace + 1) });
  assert.deepEqual([wait.since, wait.owed], [at(0), at(0)]);
  assert.match(wait.next, /^Its builder resume hasn't started a builder: .* builder resume w\/A1 again or start a new build$/);
  // Taken (runs.mjs takeRerun): the mark is off and the record open again, so the wait ends.
  const { rerun: _, done: __, ...taken } = landerMarked({ label: 'Builder' });
  assert.deepEqual(resuming(taken, { now: at(grace + 1) }), []);
  // A busy host holding the launch has it in hand: the wait shows, owed by no one.
  const held = resuming(landerMarked(), { now: at(grace + 1), hostHold: { cause: 'load', since: at(-60), kinds: ['claude'] } });
  assert.equal(held[0].owed, null);
});

test('a resume dropped while its card read In Review still opens the wait', () => {
  // A bounce back to In Review (the cause this fixes, or any other) leaves the mark on the record: the wait shows it.
  const { card } = board(landerMarked({ label: 'install', kind: 'install' }), { now: at(RESUME_GRACE / 60_000 + 1) });
  assert.equal(card.lane, 'review');
  assert.deepEqual(card.waits.filter((w) => w.kind === 'resuming').map((w) => w.since), [at(0)]);
});
