// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { annReviewer, at, board, bobReviewer, home, hubReviewers, lines, read, site, slackAnswered, slackOwed, write } from './board-fixture.mjs';
import { buildBoard, tapPlan } from './domain.mjs';
import { recordOwnerTap } from './cards.mjs';
import { dropFromCards } from './card-reviewers.mjs';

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

test("item set --reviewer refuses a name off the hub's list, a reviewer the board picks and a change that changes nothing, and goes with other flags", async () => {
  annPicked();
  card('R2');
  assert.match((await set('R2', '--reviewer', 'Nobody')).err, /the hub's reviewers have no "Nobody"/);
  assert.match((await set('R2', '--reviewer', 'Ann')).err, /Ann already reviews every PR on this board/);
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

test("a built card's reviewers are the board's picks, then its extras, whose approval it waits on; a board that opens no PRs has neither", () => {
  const list = [{ id: 'rann', ...annReviewer }, { id: 'rzoe', ...zoe }];
  const files = [{ slug: 's', itemFile: { items: [
    { id: 'S1', title: 'One', extra_reviewers: ['rzoe', 'rann', 'rgone'], prs: [{ number: 1 }] }, { id: 'S2', title: 'Two', prs: [{ number: 2 }] }] } }];
  const prs = { 'o/r#1': { state: 'OPEN', isDraft: false }, 'o/r#2': { state: 'OPEN', isDraft: false } };
  const built = (snapshot) => buildBoard({ fromWaves: false, github: 'o/r', files, prs, ...snapshot }).items;
  const picked = built({ reviewers: [list[0]], hubReviewers: list });
  assert.deepEqual(picked.map((i) => [i.reviewers, i.extraReviewers]), [[['Ann', 'Zoe'], [{ id: 'rzoe', name: 'Zoe' }]], [['Ann'], []]]);
  // With no board picks, only the card with an extra waits on a review.
  const alone = built({ reviewers: [], hubReviewers: list });
  assert.deepEqual(alone.map((i) => [i.reviewers, i.waitsOn]), [[['Ann', 'Zoe'], 'reviewers'], [[], 'merge']]);
  assert.deepEqual(built({ reviewers: [], hubReviewers: null }).map((i) => [i.reviewers, i.extraReviewers]), [[[], null], [[], null]]);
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
    [['Ann', 'U1', 'D1', true, ['o/r#1', 'o/r#2', 'o/r#3']], ['Zoe', 'U7', 'D7', true, ['o/r#1', 'o/r#2']]]);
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
});
