// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { annReviewer, at, board, bobReviewer, home, hubReviewers, lines, read, site, slackAnswered, slackOwed, write } from './board-fixture.mjs';
import { buildBoard, tapPlan } from './domain.mjs';
import { recordOwnerTap } from './cards.mjs';
import { dropFromCards, fillTaskReviewers } from './card-reviewers.mjs';

const zoe = { name: 'Zoe', slack_user: 'U7', dm: 'D7', github: 'zoe' };
// The fixture makes a new home for each test, so the file is named as it is read.
const audit = () => site('audit', 'data', 'items.json');
const item = (id) => read(audit()).items.find((it) => it.id === id);
const card = (id, extra = {}) => write(audit(), { ...read(audit()), items: [...read(audit()).items, { id, title: `feat: ${id}`, lane: 'todo', phase: 'discussing', ...extra }] });
const thread = (id) => {
  const file = site('audit', 'data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const said = (id) => thread(id).filter((m) => m.command?.startsWith('reviewer-')).map((m) => [m.who, m.command, m.text]);
const set = (id, ...args) => board('item', 'set', `audit/${id}`, '--site', 'audit', ...args);
// The hub's list holds Ann, Bob and Zoe, and the audit board picks Ann alone.
const annPicked = () => { hubReviewers('audit', zoe, bobReviewer); hubReviewers('audit', annReviewer); };

test('item set --reviewer adds reviewers from the hub list by name, Slack member or GitHub login, --unreviewer takes them off, a line each', async () => {
  annPicked();
  card('R1');
  const r = await set('R1', '--reviewer', 'zoe, U2');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(item('R1').extra_reviewers, ['rzoe', 'rbob']);
  assert.equal((await set('R1', '--unreviewer', 'Zoe')).code, 0);
  assert.deepEqual(item('R1').extra_reviewers, ['rbob']);
  assert.deepEqual(said('R1'), [['claude', 'reviewer-added', 'Added reviewer Zoe'], ['claude', 'reviewer-added', 'Added reviewer Bob'], ['claude', 'reviewer-removed', 'Removed reviewer Zoe']]);
  assert.equal((await set('R1', '--unreviewer', 'bob')).code, 0);
  assert.equal('extra_reviewers' in item('R1'), false, 'the last one off leaves no field');
});

test("item set --reviewer refuses a name off the hub's list and a change that changes nothing, and goes with other flags", async () => {
  annPicked();
  card('R2');
  assert.match((await set('R2', '--reviewer', 'Nobody')).err, /the hub's reviewers have no "Nobody"/);
  assert.match((await set('R2', '--unreviewer', 'Zoe')).err, /has none of the reviewers named/);
  const both = await set('R2', '--reviewer', 'Zoe', '--tag', 'phone', '--title', 'feat: renamed');
  assert.equal(both.code, 0, both.err);
  assert.deepEqual([item('R2').extra_reviewers, item('R2').tags, item('R2').title], [['rzoe'], ['phone'], 'feat: renamed']);
  assert.match((await set('R2', '--reviewer', 'Zoe')).err, /already has every reviewer named/);
});

test("the owner's card-reviewer tap is written to the item file with their line, refused with why when it changes nothing", async (t) => {
  // recordOwnerTap runs in this process, which reads the hub's list from its own HOME.
  const was = process.env.HOME;
  t.after(() => { process.env.HOME = was; });
  process.env.HOME = home;
  annPicked();
  card('R3');
  const dir = site('audit');
  assert.ok(await recordOwnerTap(dir, 'card-reviewer', { key: 'audit/R3', reviewer: 'rzoe', on: true, sendId: 's1' }));
  assert.deepEqual([item('R3').extra_reviewers, thread('R3').at(-1).sendId, said('R3')], [['rzoe'], 's1', [['love', 'reviewer-added', 'Added reviewer Zoe']]]);
  assert.equal(await recordOwnerTap(dir, 'card-reviewer', { key: 'audit/R3', reviewer: 'rzoe', on: true }), null);
  await assert.rejects(recordOwnerTap(dir, 'card-reviewer', { key: 'audit/R3', reviewer: 'rgone', on: true }), /the hub's reviewers have no "rgone"/);
  const tap = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'review' };
  assert.deepEqual(tapPlan(tap, 'card-reviewer', { key: 'w/A1', reviewer: 'rzoe', name: 'Zoe', on: true }), [{ do: 'record', nothing: '#1 already has that reviewer, so nothing changed.', stops: false }]);
  assert.deepEqual(tapPlan(tap, 'card-reviewer', { key: 'w/A1', reviewer: 'rzoe', name: 'Zoe', on: false }), [{ do: 'record', nothing: '#1 doesn’t have that reviewer, so nothing changed.', stops: false }]);
});

const filled = '2026-12-31T20:00:00.000Z';
test("a built card's reviewers are its own, whose approval it waits on; one with a PR that was never filled counts the board's picks too", () => {
  const list = [{ id: 'rann', ...annReviewer }, { id: 'rzoe', ...zoe }];
  const files = [{ slug: 's', itemFile: { items: [
    { id: 'S1', title: 'Filled', reviewers_filled_at: filled, extra_reviewers: ['rzoe', 'rgone'], prs: [{ number: 1 }] },
    { id: 'S2', title: 'Filled with none', reviewers_filled_at: filled, prs: [{ number: 2 }] },
    { id: 'S3', title: 'Not filled', extra_reviewers: ['rzoe'], prs: [{ number: 3 }] },
    { id: 'S4', title: 'No PR' }] } }];
  const prs = Object.fromEntries([1, 2, 3].map((n) => [`o/r#${n}`, { state: 'OPEN', isDraft: false }]));
  const built = (snapshot) => buildBoard({ fromWaves: false, github: 'o/r', files, prs, ...snapshot }).items;
  const items = built({ reviewers: [list[0]], hubReviewers: list });
  assert.deepEqual(items.map((i) => [i.reviewers, i.waitsOn]), [[['Zoe'], 'reviewers'], [[], 'merge'], [['Ann', 'Zoe'], 'reviewers'], [[], null]]);
  assert.deepEqual(items[2].extraReviewers, [{ id: 'rann', name: 'Ann' }, { id: 'rzoe', name: 'Zoe' }]);
  assert.deepEqual(built({ reviewers: [], hubReviewers: null })[0].extraReviewers, null, 'a board that opens no PRs takes no reviewers');
});

test("a task's first handover joins the board's picks to its own reviewers, once, in the save that stores its PR", async () => {
  annPicked();
  card('F1', { extra_reviewers: ['rzoe'] });
  assert.equal((await set('F1', '--pr', 'o/r#1')).code, 0);
  assert.deepEqual([item('F1').extra_reviewers, item('F1').prs.length, Boolean(item('F1').reviewers_filled_at)], [['rzoe', 'rann'], 1, true]);
  assert.equal((await set('F1', '--unreviewer', 'Ann')).code, 0, 'a default comes off like any other');
  hubReviewers('audit', bobReviewer);
  assert.equal((await set('F1', '--pr', 'o/r#2')).code, 0);
  assert.deepEqual(item('F1').extra_reviewers, ['rzoe'], 'a later handover adds neither the one removed nor a pick made since');
  assert.equal((await set('F1', '--reviewer', 'Ann')).code, 0);
  assert.deepEqual(item('F1').extra_reviewers, ['rzoe', 'rann'], 'one removed can be added back');
});

test("taking off a task's last reviewer leaves its merge to the owner, until one is added", async () => {
  annPicked();
  card('H1', { prs: [{ number: 1 }] });
  assert.equal((await set('H1', '--unreviewer', 'Ann')).code, 0, 'a task never filled gets the picks as it changes');
  assert.deepEqual(['extra_reviewers' in item('H1'), typeof item('H1').reviewers_removed_at], [false, 'string']);
  assert.equal((await set('H1', '--reviewer', 'Zoe')).code, 0);
  assert.deepEqual([item('H1').extra_reviewers, item('H1').reviewers_removed_at], [['rzoe'], undefined]);
});

test("a task whose last reviewer was removed waits for the owner's Merge with Auto merge on, and says why", () => {
  const list = [{ id: 'rann', ...annReviewer }];
  const ready = { state: 'OPEN', isDraft: false, reviewDecision: null, mergeStateStatus: 'CLEAN', checks: { state: 'pass' } };
  const of = (own, pr = ready) => buildBoard({ fromWaves: false, github: 'o/r', autoMerge: true, reviewers: [], hubReviewers: list, prs: { 'o/r#1': pr },
    files: [{ slug: 's', itemFile: { items: [{ id: 'S1', title: 'One', go_ahead: { by: 'tap', at: filled }, reviewers_filled_at: filled, prs: [{ number: 1 }], ...own }] } }] }).items[0];
  const off = { reviewers_removed_at: filled };
  const words = (it) => [it.action?.kind, it.next, it.ownerNext];
  assert.deepEqual(words(of(off)), ['merge', 'Merge · last reviewer removed', 'Merge · last reviewer removed']);
  assert.deepEqual(words(of(off, { ...ready, reviewDecision: 'APPROVED' })), words(of(off)), 'an approval the removed one gave changes nothing');
  assert.equal(of({ extra_reviewers: ['rgone'] }).action?.kind, 'merge', 'so does one whose reviewers the hub no longer lists');
  assert.equal(of({}).action, null, 'Auto merge takes one that never had a reviewer');
});

test('the task-reviewers migration gives each open task with a PR the picks as its own, once', async () => {
  annPicked();
  card('M1', { lane: 'review', prs: [{ number: 1 }], extra_reviewers: ['rzoe'] });
  card('M2');
  card('M3', { lane: 'review', prs: [{ number: 3 }], reviewers_filled_at: filled });
  card('M4', { lane: 'done', prs: [{ number: 4 }] });
  await fillTaskReviewers(site('audit'));
  assert.deepEqual(['M1', 'M2', 'M3', 'M4'].map((id) => item(id).extra_reviewers), [['rzoe', 'rann'], undefined, undefined, undefined]);
  assert.deepEqual(await fillTaskReviewers(site('audit')), []);
});

test("an extra's links and digest hold all of their card's PRs and no other card's", async () => {
  const now = '2026-11-02T17:00:00Z';
  slackAnswered();
  assert.equal((await board('slack', 'set', '--timezone', 'America/Los_Angeles')).code, 0);
  hubReviewers('orch', zoe);
  hubReviewers('orch', annReviewer);
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [
    { id: 'A1', title: 'One', prs: [{ number: 1 }, { number: 2 }], extra_reviewers: ['rzoe'] },
    { id: 'A2', title: 'Two', prs: [{ number: 3 }] },
  ] });
  write(site('orch', 'data', 'pr-slack.json'), {});
  write(site('orch', 'data', 'review-digests.json'), {});
  const open = { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED' };
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': open, 'o/r#2': open, 'o/r#3': open } });
  const due = slackOwed('reviewDue', now);
  const links = (name) => due.links.filter((l) => l.reviewer === name).map((l) => l.pr);
  assert.deepEqual([links('Ann'), links('Zoe')], [['o/r#1', 'o/r#2', 'o/r#3'], ['o/r#1', 'o/r#2']]);
  const digest = slackOwed('reviewDigest', now).reviewers;
  assert.deepEqual(digest.map((r) => [r.name, r.slack_user, r.dm, r.owed, r.items.map((i) => i.pr)]),
    [['Zoe', 'U7', 'D7', true, ['o/r#1', 'o/r#2']], ['Ann', 'U1', 'D1', true, ['o/r#1', 'o/r#2', 'o/r#3']]]);
  // A link already sent to an extra follows its PR's state, and stops once they are off the card.
  write(site('orch', 'data', 'pr-slack.json'), { 'o/r#1': { links: { Zoe: { channel: 'D7', ts: '1.1', reactions: [] } }, replies: [] } });
  write(at('kickflip', 'github-state.json'), { prs: { 'o/r#1': { state: 'MERGED' } } });
  assert.deepEqual(slackOwed('reviewDue', now).reactions.map((r) => [r.reviewer, r.kind]), [['Zoe', 'merged']]);
  write(at('waves', 'w', 'wave.json'), { repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 1 }] }] });
  assert.deepEqual(slackOwed('reviewDue', now).reactions, []);
});

test("dropFromCards takes a reviewer off every card, Done ones too, with the owner's line on each", async () => {
  annPicked();
  card('R4', { extra_reviewers: ['rzoe', 'rbob'] });
  card('R5', { lane: 'done', closed_at: '2026-11-20T00:00:00.000Z', extra_reviewers: ['rzoe'] });
  const dir = site('audit');
  await dropFromCards(dir, { id: 'rzoe', ...zoe });
  assert.deepEqual([item('R4').extra_reviewers, 'extra_reviewers' in item('R5')], [['rbob'], false]);
  assert.deepEqual([said('R4'), said('R5')], [[['love', 'reviewer-removed', 'Removed reviewer Zoe']], [['love', 'reviewer-removed', 'Removed reviewer Zoe']]]);
  assert.deepEqual(read(audit()).items.filter((it) => it.extra_reviewers?.includes('rzoe')), []);
  card('R6', { prs: [{ number: 6 }] });
  await dropFromCards(dir, { id: 'rann', ...annReviewer });
  assert.equal(typeof item('R6').reviewers_removed_at, 'string', 'one that only counted the board’s pick has lost its last reviewer too');
});
