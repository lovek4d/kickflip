// A save of a task's item file is an edit
// ([Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)):
// one made at the same moment as another keeps both, and one whose facts changed while it waited for the lock decides on
// the file as it is. Each test holds the item file's lock until every writer waits at it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { atOnce } from '../shared/test-helpers.mjs';
import { at, onHome, question, read, site, write } from './board-fixture.mjs';
import { markNoReply, retitleAskCard } from './asks.mjs';
import { moveWaiters, rewireWaiters } from './blockers.mjs';
import { dropFromCards, reviewItem } from './card-reviewers.mjs';
import { endOutsideDep } from './outside-deps.mjs';
import { archiveCards, archiveFile, archiveTag, blockEnded, loadToChange, markRead, markRelease, moveCard, readArchivedTags, readHidden, readMarks, recordOwnerTap, remindItem, setHidden, tagItem, tapMerge } from './cards.mjs';
import { dropCard } from './drop-card.mjs';
import { editItem } from './edit-item.mjs';
import { rerunTriageTask } from './overnight-triage.mjs';
import { breakOwnerCheck } from './owner-step.mjs';
import { queuePRComment, skipPRComment } from './pr-comments.mjs';
import { appendNotes, clearNext, clearOwnerWait, leadNotes, markWaiting, moveOnAnswered, planAgain, publishQuestions, resolveAnswered, settleAnswers } from './questions.mjs';
import { clearRecommends, dismissRecommend, recommendReply } from './recommend.mjs';
import { abandonLaunch, clearStall, closeRecord, markStalled, stopHeldMerge, verifyCalls } from './runs.mjs';
import { endFixRun } from './fix-run.mjs';
import { recordRebase } from './rebase-run.mjs';
import { keepTicketRetry } from './task-ticket.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const TS = '2026-12-22T10:00:00.000Z';
const LATER = '2026-12-22T11:00:00.000Z';
const KEY = 'w/A1';
const orch = () => site('orch');
const file = () => at('waves', 'w', 'wave.json');
const record = () => at('waves', 'w', 'agents', 'A1.json');
const stored = (id = 'A1') => read(file()).items.find((it) => it.id === id);
const seed = (fields = {}, ...others) => write(file(), { title: 'W', items: [{ id: 'A1', title: 'feat: one', ...fields }, ...others] });
const events = (...list) => write(site('orch', 'data', 'events.jsonl'), list.map((e) => JSON.stringify({ ts: TS, data: {}, ...e }) + '\n').join(''));
const owner = (...items) => write(site('orch', 'data', 'owner.json'), { topics: [], items });
const comment = { id: 7, kind: 'issue_comment', repo: 'o/r', pr: 3, at: TS, who: 'ann', words: 'Hm?', url: 'https://github.com/o/r/pull/3#7' };
const recommend = { id: 'r1', at: TS, message: 'm1', source: 'linear', issue: 'ENG-9', url: 'https://linear.app/x' };
const slackMessage = { id: 'm1', kind: 'item-message', data: { key: KEY, text: 'Hi', slack: { link: 'https://x.slack.com/1', by: 'Ann', thread: { channel: 'C1', thread_ts: '1.0' } } } };
const gate = () => question('q1', { topic: `item:${KEY}`, prototype_gate: true, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] });
const published = () => markRelease(orch(), KEY, 'v1', { state: 'published', url: 'https://x', failure: undefined, target: undefined, words: undefined });

// Each save: the card's fields before it (of), what else it needs (given), the save, and what the card holds after it.
const SAVES = {
  'a Slack message marked as needing no reply': { given: () => events(slackMessage), save: () => markNoReply(orch(), 'm1'), then: (it) => assert.ok(it.no_reply.m1) },
  "a new card's retitle from its ask's edit": {
    of: { from_ask: 'e1' }, given: () => events({ id: 'e1', kind: 'ask', data: { text: 'New words' } }),
    save: () => retitleAskCard(orch(), 'e1'), then: (it) => assert.deepEqual([it.title, it.plan], ['New words', 'a1-notes.md']),
  },
  "a waiter's trade of a split card": { of: { deps: ['B1'] }, others: ['B1', 'B2'], save: () => moveWaiters(orch(), 'w/B1', { entries: ['w/B2'], words: 'B2', waiters: [KEY] }), then: (it) => assert.deepEqual(it.deps, ['B2']) },
  "a waiter's loss of a dropped card": { of: { deps: ['B1'] }, others: ['B1'], save: () => rewireWaiters(orch(), 'w/B1', null), then: (it) => assert.equal(it.deps, undefined) },
  'an extra reviewer': {
    given: () => write(at('kickflip', 'reviewers.json'), { reviewers: [{ id: 'ann', name: 'Ann', slack_user: 'U1', github: 'ann' }] }),
    save: () => reviewItem(orch(), KEY, { reviewer: 'ann' }), then: (it) => assert.deepEqual(it.extra_reviewers, ['ann']),
  },
  "a reviewer off the hub's list": { of: { extra_reviewers: ['ann', 'bob'] }, save: () => dropFromCards(orch(), { id: 'ann', name: 'Ann' }), then: (it) => assert.deepEqual(it.extra_reviewers, ['bob']) },
  'the end of a block': { save: () => blockEnded(orch(), KEY, TS), then: (it) => assert.equal(it.unblocked_at, TS) },
  'a reminder': { save: () => remindItem(orch(), KEY, { when: 'done', cancel: undefined }), then: (it) => assert.equal(it.remind_when, 'done') },
  'a bell': { save: () => recordOwnerTap(orch(), 'card-bell', { key: KEY, on: true }), then: (it) => assert.equal(it.bell, true) },
  'Force run': { save: () => recordOwnerTap(orch(), 'card-force', { key: KEY, on: true }), then: (it) => assert.ok(it.force_run) },
  'a tag': { of: { tags: ['one'] }, save: () => tagItem(orch(), KEY, { tag: 'two', untag: undefined, sendId: undefined }), then: (it) => assert.deepEqual(it.tags, ['one', 'two']) },
  "the owner's link": { others: ['B1'], save: () => recordOwnerTap(orch(), 'card-relate', { key: KEY, other: 'w/B1', on: true }), then: (it) => assert.deepEqual(it.related, ['w/B1']) },
  "the owner's unlink on the other card": { of: { related: ['w/B1'] }, others: ['B1'], save: () => recordOwnerTap(orch(), 'card-relate', { key: 'w/B1', other: KEY, on: false }), then: (it) => assert.equal(it.related, undefined) },
  "the owner's Cancel": { of: { lane: 'todo', phase: 'ready', ready_at: TS }, save: () => recordOwnerTap(orch(), 'card-cancel', { key: KEY }), then: (it) => assert.deepEqual([it.phase, it.ready_at, it.waits_on_owner.on], ['backlog', undefined, 'implement']) },
  "the owner's Block": { save: () => recordOwnerTap(orch(), 'card-hold', { key: KEY, hold: true }), then: (it) => assert.equal(it.held, true) },
  "a release's state": { of: { lane: 'done', release: { version: 'v1', state: 'publishing' } }, save: () => published(), then: (it) => assert.equal(it.release.state, 'published') },
  "an outside blocker's end": { of: { deps: ['o/r#12'] }, save: () => endOutsideDep(orch(), KEY, 'o/r#12', 'merged'), then: (it) => assert.equal(it.deps_ended['o/r#12'].how, 'merged') },
  "the owner's Merge": { of: { lane: 'review', merge_ready: { branch: 'b', at: TS } }, save: () => tapMerge(orch(), KEY), then: (it) => assert.ok(it.merge_ready.tapped) },
  'a move between lanes': { save: () => moveCard(orch(), KEY, 'progress', 'it began'), then: (it) => assert.equal(it.lane, 'progress') },
  "a night's new triage title": { save: () => rerunTriageTask(orch(), KEY, 'Triage', '12/22'), then: (it) => assert.equal(it.title, 'Triage') },
  "an owner step's broken check": { of: { owner_step: 'Look', owner_check: { check: 'c' } }, save: () => breakOwnerCheck(orch(), KEY, 'c', 'no'), then: (it) => assert.equal(it.owner_check.broken, 'no') },
  "a failed ticket move's retry": { save: () => keepTicketRetry(orch(), KEY, 'done'), then: (it) => assert.equal(it.ticket_retry, 'done') },
  'a PR comment queued': { save: () => queuePRComment(orch(), KEY, comment), then: (it) => assert.deepEqual(it.pr_comments, [comment]) },
  'a PR comment skipped': { of: { pr_comments: [comment] }, save: () => skipPRComment(orch(), KEY, '7', 'Thanks'), then: (it) => assert.equal(it.pr_comments, undefined) },
  'a recommended reply': { given: () => events(slackMessage), save: () => recommendReply(orch(), KEY, 'm1', 'Yes.'), then: (it) => assert.deepEqual([it.recommends[0].message, Boolean(it.no_reply.m1)], ['m1', true]) },
  'a recommended reply skipped': { of: { recommends: [recommend] }, save: () => dismissRecommend(orch(), KEY, 'r1'), then: (it) => assert.equal(it.recommends, undefined) },
  'a gate answer': { of: { phase: 'discussing' }, given: () => owner(gate()), save: () => settleAnswers(orch(), [{ id: 'q1', choice: 'no' }]), then: (it) => assert.equal(it.gates.prototype, 'no') },
  "a ready card's new question": { of: { phase: 'ready' }, save: () => publishQuestions(orch(), [question('q1', { topic: `item:${KEY}` })]), then: (it) => assert.equal(it.phase, 'discussing') },
  "a prototype yes once nothing is open": { of: { phase: 'discussing', gates: { prototype: 'yes' } }, save: () => moveOnAnswered(orch(), KEY), then: (it) => assert.deepEqual([it.gates.prototype, it.briefs[0].kind], ['ran', 'prototype']) },
  'its first notes': { of: { triaged: { at: TS } }, save: () => appendNotes(orch(), KEY, 'Found', 'Words.'), then: (it) => assert.deepEqual([it.plan, Boolean(it.triaged.investigated_at)], ['a1-notes.md', true]) },
  "its notes' lead": { save: () => leadNotes(orch(), KEY, { original: 'Words.' }), then: (it) => assert.equal(it.plan, 'a1-notes.md') },
  "a request on a ready card": { of: { lane: 'todo', phase: 'ready', ready_at: TS }, save: () => planAgain(orch(), KEY, 'grill'), then: (it) => assert.deepEqual([it.phase, it.ready_at], ['discussing', undefined]) },
  "the owner's wait ended": { of: { waits_on_owner: { on: 'implement' } }, save: () => clearOwnerWait(orch(), KEY), then: (it) => assert.equal(it.waits_on_owner, undefined) },
  "a wait on the owner's Done": { save: () => markWaiting(orch(), KEY, 'close'), then: (it) => assert.equal(it.waits_on_owner.on, 'close') },
  'a Next cleared': { of: { next: 'Old', next_at: TS }, save: () => clearNext(orch(), KEY), then: (it) => assert.equal(it.next, undefined) },
  "a fix run's end": { of: { fix_run: { pr: 3 } }, save: () => endFixRun(orch(), KEY), then: (it) => assert.equal(it.fix_run, undefined) },
  "a rebase run's push": { of: { rebase_run: { base: 'main' } }, save: () => recordRebase(orch(), KEY, { from: 'a', to: 'b', replayed: true }), then: (it) => assert.deepEqual([it.rebased[0].to, it.rebase_run], ['b', undefined]) },
  'a launch that failed': { of: { lane: 'progress', phase: 'reading' }, save: () => abandonLaunch(orch(), KEY, 'no agent'), then: (it) => assert.equal(it.lane, 'todo') },
  "a held merge's stop": { of: { merge_ready: { branch: 'b' } }, save: () => stopHeldMerge(orch(), KEY), then: (it) => assert.ok(it.merge_ready.stopped) },
  'a stall': { save: () => markStalled(orch(), KEY, 'Stuck'), then: (it) => assert.equal(it.stalled.reason, 'Stuck') },
  "a stall's end": { of: { stalled: { reason: 'Stuck' } }, save: () => clearStall(orch(), KEY), then: (it) => assert.equal(it.stalled, undefined) },
  'the checks a verified fix run excuses': {
    of: { fix_run: { fix: 'abc:main', failing: ['lint'] } }, given: () => write(record(), { started: TS, done: TS, calls: [{ at: TS, text: 'Not mine', checks: ['lint'] }] }),
    save: () => verifyCalls(orch(), KEY, {}), then: (it) => assert.deepEqual(it.ci_excused, { head: 'abc', checks: ['lint'] }),
  },
  "a stopped build's Next": { of: { lane: 'progress' }, given: () => write(record(), { started: TS }), save: () => closeRecord(orch(), KEY, { agent: 'main', next: 'Pick it up' }), then: (it) => assert.equal(it.next, 'Pick it up') },
};

for (const [name, { of, others = [], given, save, then }] of Object.entries(SAVES)) {
  test(`${name} and another change to the task at once both stay`, async (t) => {
    onHome(t);
    seed(of, ...others.map((id) => ({ id, title: `feat: ${id}` })));
    given?.();
    await atOnce(file(), [save, () => editItem(orch(), KEY, (item) => { item.size = 'small'; })]);
    then(stored());
    assert.equal(stored().size, 'small');
  });
}

// The task as another save left it while this one waited for the lock.
const waited = (save, fields) => atOnce(file(), [save], () => seed(fields));

test("a prototype yes owes a task the owner staged meanwhile nothing", async (t) => {
  onHome(t);
  const yes = { gates: { prototype: 'yes' } };
  seed({ phase: 'discussing', ...yes });
  await waited(() => moveOnAnswered(orch(), KEY), { phase: 'staging', staged_at: LATER, ...yes });
  assert.deepEqual([stored().phase, stored().gates, stored().briefs], ['staging', yes.gates, undefined]);
});

test('a settle move leaves a task a tap moved meanwhile', async (t) => {
  onHome(t);
  seed({ lane: 'progress', phase: 'reading' });
  const [moved] = await waited(() => moveCard(orch(), KEY, 'review', 'it finished', undefined, { lane: 'progress', phase: 'reading' }), { lane: 'todo', phase: 'ready' });
  assert.deepEqual([moved, stored().lane], [null, 'todo']);
});

test('a Cancel leaves a task pulled meanwhile building, with no line', async (t) => {
  onHome(t);
  seed({ lane: 'todo', phase: 'ready' });
  const [cancelled] = await waited(() => recordOwnerTap(orch(), 'card-cancel', { key: KEY }), { lane: 'progress', phase: 'reading' });
  assert.deepEqual([cancelled, stored().phase, fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl'))], [null, 'reading', false]);
});

test("a release's state is left alone on a task reopened meanwhile", async (t) => {
  onHome(t);
  const release = { version: 'v1', state: 'publishing' };
  seed({ lane: 'done', release });
  assert.deepEqual(await waited(published, { lane: 'review', release }), [false]);
  assert.deepEqual(stored().release, release);
});

test("the owner's message at its source leaves a recommended reply that began sending meanwhile", async (t) => {
  onHome(t);
  seed({ recommends: [recommend] });
  await waited(() => clearRecommends(orch(), KEY, { source: 'linear', issue: 'ENG-9', at: LATER }), { recommends: [{ ...recommend, sending: LATER }] });
  assert.equal(stored().recommends[0].sending, LATER);
});

test('a Next set as the last question resolves stays', async (t) => {
  onHome(t);
  seed({ next: 'Old', next_at: TS, next_on_questions: true });
  await waited(() => resolveAnswered(orch(), KEY, 'Acted on'), { next: 'New', next_at: LATER });
  assert.equal(stored().next, 'New');
});

test('a stall is refused on a task that closed meanwhile', async (t) => {
  onHome(t);
  seed({ lane: 'review' });
  await assert.rejects(waited(() => markStalled(orch(), KEY, 'Stuck'), { lane: 'done' }), /is done; there is nothing to stall/);
  assert.equal(stored().stalled, undefined);
});

test('a task that left its item file while a save waited is refused, and the file stays as it was', async (t) => {
  onHome(t);
  seed();
  const left = { title: 'W', items: [{ id: 'B1', title: 'feat: B1' }] };
  await assert.rejects(atOnce(file(), [() => clearStall(orch(), KEY)], () => write(file(), left)), /item file "w" has no item "A1"/);
  assert.deepEqual(read(file()), left);
});

test('two tasks archived and dropped as another changes all stay as asked', async (t) => {
  onHome(t);
  write(file(), { title: 'W', items: [{ id: 'A1', title: 'feat: one' }, { id: 'D1', title: 'feat: old', lane: 'done' }, { id: 'T-9', title: 'feat: gone' }] });
  const gone = await loadToChange(orch(), 'w/T-9');
  await atOnce(file(), [
    () => archiveCards(orch(), [{ key: 'w/D1', closed_at: TS }]),
    () => dropCard(orch(), { ...gone, key: 'w/T-9' }),
    () => editItem(orch(), KEY, (item) => { item.size = 'small'; }),
  ]);
  assert.deepEqual([read(file()).items.map((it) => it.id), stored().size, read(file()).last_task], [['A1'], 'small', 9]);
  assert.deepEqual(read(archiveFile(orch())).cards.map((a) => a.key), ['w/D1']);
});

test('a Done task is archived as it stands, and one reopened meanwhile stays out of the archive', async (t) => {
  onHome(t);
  seed({ lane: 'done' }, { id: 'D1', title: 'feat: old', lane: 'done' });
  const picks = ['w/A1', 'w/D1'].map((key) => ({ key, closed_at: TS }));
  const [moved] = await atOnce(file(), [() => archiveCards(orch(), picks)], () => seed({ lane: 'review' }, { id: 'D1', title: 'feat: renamed', lane: 'done' }));
  assert.deepEqual([moved, read(file()).items.map((it) => it.id)], [['w/D1'], ['A1']]);
  assert.deepEqual(read(archiveFile(orch())).cards.map((a) => a.item.title), ['feat: renamed']);
});

test('only the questions the archive holds leave the questions file', async (t) => {
  onHome(t);
  seed({ lane: 'done' });
  const asked = (id, resolved) => question(id, { topic: `item:${KEY}`, ...(resolved ? { resolved } : {}) });
  owner(asked('q1', 'Yes'), asked('q2'));
  await atOnce(file(), [() => archiveCards(orch(), [{ key: KEY, closed_at: TS }])], () => owner(asked('q1', 'Yes'), asked('q2', 'Closed just now')));
  assert.deepEqual(read(archiveFile(orch())).cards[0].questions.map((q) => q.id), ['q1']);
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items.map((q) => q.id), ['q2']);
});

test('an archived task comes back beside a change to another', async (t) => {
  onHome(t);
  seed({}, { id: 'D1', title: 'feat: old', lane: 'done' });
  await archiveCards(orch(), [{ key: 'w/D1', closed_at: TS }]);
  await atOnce(file(), [() => loadToChange(orch(), 'w/D1'), () => editItem(orch(), KEY, (item) => { item.size = 'small'; })]);
  assert.deepEqual([stored().size, stored('D1').title], ['small', 'feat: old']);
});

test('hidden asks, archived tags and read marks saved at once with a change made elsewhere all stay', async (t) => {
  onHome(t);
  const data = (name) => site('orch', 'data', name);
  await atOnce(data('hidden.json'), [() => setHidden(orch(), 'e2', true)], () => write(data('hidden.json'), { events: ['e1'] }));
  assert.deepEqual([...await readHidden(orch())], ['e1', 'e2']);
  await atOnce(data('tags.json'), [() => archiveTag(orch(), 'two', true)], () => write(data('tags.json'), { archived: ['one'] }));
  assert.deepEqual(await readArchivedTags(orch()), ['one', 'two']);
  await atOnce(data('read.json'), [() => markRead(orch(), [KEY, 'w/B1'], { 'w/B1': TS })], () => write(data('read.json'), { cards: { [KEY]: LATER, 'w/B1': '2026-12-01T10:00:00.000Z' } }));
  assert.deepEqual(await readMarks(orch()), { [KEY]: LATER, 'w/B1': TS });
});
