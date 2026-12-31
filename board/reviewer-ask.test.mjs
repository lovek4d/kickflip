// docs/adr/2026-12-31-0244-a-pull-request-with-no-reviewer-asks-the-owner-for-one.md
// A PR GitHub wants reviewed, on a task no reviewer is on, through the board's build and the page's card markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-snapshot.js', 'app-sends.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;

const at = (m) => `2026-11-17T10:${String(m).padStart(2, '0')}:00.000Z`;
const NEEDS = { state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', checks: { state: 'pass' }, reviews: {} };
const APPROVED = { ...NEEDS, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' };
const FREE = { ...NEEDS, reviewDecision: null, mergeStateStatus: 'CLEAN' };
const RED = { ...NEEDS, checks: { state: 'fail', fail: 1, total: 2 } };
const LIST = [{ id: 'rann', name: 'Ann', github: 'ann' }, { id: 'rsam', name: 'Sam', github: '' }];
const QUESTIONS = [1, 2].map((n) => ({ id: `q${n}`, topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }] }));
const BUILDING = { main: { kind: 'claude', started: at(2), done: null } };

const build = ({ item = {}, prs = [NEEDS], picked = [], list = LIST, agents = {}, questions = [], skipDraft = false } = {}) => buildBoard({
  now: Date.parse(at(9)), fromWaves: false, autoMerge: false, skipDraft, events: [], working: {}, owner: { items: questions }, threads: {},
  prs: Object.fromEntries(prs.map((pr, i) => [`o/r#${i + 7}`, pr])), reviewers: picked, hubReviewers: list,
  files: [{ slug: 'w', agents: { A1: agents }, itemFile: { repo: 'o/r',
    items: [{ id: 'A1', title: 'One', created: at(0), prs: prs.map((_, i) => ({ number: i + 7 })), ...item }] } }],
});
const built = (opts) => build(opts).items.find((i) => i.key === 'w/A1');
const asks = (opts) => built(opts).action?.kind === 'reviewer';

const plain = (html) => html.replace(/<[^>]+>/g, '');
const row = (html, cls) => { const m = html.match(new RegExp(`<div class="${cls}[^"]*">(.*?)</div>`)); return m ? plain(m[1]) : null; };

test('a PR that needs a review with no reviewer on the task waits on the owner to add one', () => {
  const board = build();
  const it = board.items.find((i) => i.key === 'w/A1');
  assert.deepEqual(it.action, { kind: 'reviewer', url: '#selectedCard=w%2FA1', label: 'Add reviewer' });
  assert.deepEqual([it.lane, it.waitsOn, it.next, it.ownerNext, it.phase], ['review', 'owner', 'Add reviewer', 'Add reviewer', null]);
  assert.equal(it.mergeWait, 'Waiting for a review');
  assert.equal(board.actionNeeded, 1);
  assert.deepEqual(board.needs.map((n) => [n.kind, n.text]), [['Action needed', `${it.ref}: One · Add reviewer`]]);
});

test('a reviewer on the task, one with no GitHub login too, waits on them as before, after their approval while GitHub still wants one', () => {
  for (const opts of [{ item: { extra_reviewers: ['rsam'] } }, { picked: [LIST[0]] }, { picked: [LIST[0]], prs: [{ ...NEEDS, reviews: { ann: 'APPROVED' } }] }]) {
    const it = built(opts);
    assert.deepEqual([it.action, it.waitsOn, it.next, it.phase], [null, 'reviewers', 'Waiting for PR reviewers', 'reviewers']);
  }
});

test('a PR that needs no review, is approved or has changes asked for is unchanged', () => {
  assert.deepEqual([built({ prs: [FREE] }).action.kind, built({ prs: [APPROVED] }).action.kind], ['merge', 'merge']);
  const changes = built({ prs: [{ ...NEEDS, reviewDecision: 'CHANGES_REQUESTED' }] });
  assert.deepEqual([changes.action, changes.waitsOn], [null, 'reviewers']);
});

test('no ask on a draft, on a blocked task, on a board that takes no reviewers or once the PR is over', () => {
  const draft = { ...NEEDS, isDraft: true };
  assert.equal(built({ prs: [draft] }).action.kind, 'ready');
  assert.equal(asks({ prs: [draft], skipDraft: true }), false);
  for (const item of [{ blocked_until: 'the API ships' }, { held: true }]) assert.equal(asks({ item }), false, JSON.stringify(item));
  assert.equal(built({ item: { blocked_until: 'the API ships' } }).ownerNext, null);
  const none = built({ list: null });
  assert.deepEqual([none.action, none.waitsOn], [null, 'reviewers']);
  for (const state of ['MERGED', 'CLOSED']) assert.equal(asks({ prs: [{ ...NEEDS, state }] }), false, state);
});

test('red checks keep the ask, beside the fix run and before one starts', () => {
  const fixing = built({ prs: [RED], agents: BUILDING, item: { lane: 'progress' } });
  assert.deepEqual([fixing.lane, fixing.waitsOn, fixing.action.kind, fixing.ownerNext], ['progress', 'builder', 'reviewer', 'Add reviewer']);
  const idle = built({ prs: [RED] });
  assert.deepEqual([idle.lane, idle.action.kind, idle.ownerNext], ['review', 'reviewer', 'Add reviewer']);
});

test('a conflict keeps the ask beside the rebase run', () => {
  const it = built({ prs: [{ ...NEEDS, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }], agents: BUILDING, item: { lane: 'review', rebase_run: { at: at(2) } } });
  assert.deepEqual([it.lane, it.waitsOn, it.action.kind], ['review', 'builder', 'reviewer']);
});

test('any open PR of the task that needs a review asks, beside one that needs none', () => {
  const it = built({ prs: [FREE, NEEDS] });
  assert.deepEqual([it.action.kind, it.waitsOn, it.next], ['reviewer', 'owner', 'Add reviewer']);
});

test('the ask leads open questions, and Next names both', () => {
  const it = built({ questions: QUESTIONS });
  assert.deepEqual([it.action.kind, it.ownerNext], ['reviewer', 'Add reviewer, Review 2 questions']);
});

test('the closed card reads Action needed and Next: Add reviewer, with an orange person that opens the Reviewers search', () => {
  const it = built();
  const html = ui.workLines(it);
  assert.equal(row(html, 'line3 sub next'), 'Next: Add reviewer');
  assert.match(row(html, 'line6 sub card-alert') ?? row(html, 'line6 sub card-time'), /Action needed/);
  assert.match(ui.cardActions(it, {}), /<button type="button" class="ghost icon owner-done" data-card-reviewers="w\/A1" aria-label="Add reviewer" title="Add reviewer">.*?it-person/);
  assert.doesNotMatch(ui.cardActions(built({ picked: [LIST[0]] }), {}), /owner-done/);
});

test("adding a reviewer takes the ask and its count off at once; taking one off leaves the board's answer to bring it back", () => {
  const tap = (on) => ({ kind: 'card-reviewer', key: 'w/A1', sendId: 's1', fields: { reviewer: 'rann', name: 'Ann', on }, ts: at(30) });
  const [added] = ui.tapped([built()], [tap(true)]);
  assert.deepEqual([added.action, added.next, added.resolved, ui.filterCounts({ actionNeeded: 1 }, [added]).action], [null, null, true, 0]);
  const merge = built({ prs: [APPROVED], item: { extra_reviewers: ['rann'] } });
  assert.equal(ui.tapped([merge], [tap(true)])[0].action.kind, 'merge');
});
