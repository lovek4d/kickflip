// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// An open stack's way in: each merge in order, what merged or changed below taken in by the PRs above, the owner's one
// Merge, and a builder's push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calls, fakeGh, prView, writePR, writeUser } from '../shared/fake-gh.mjs';
import { checkGitHub } from '../hub/github.mjs';
import { boardsOwnSince } from './after-approval.mjs';
import { reviewItem } from './card-reviewers.mjs';
import { shownCard } from './cards.mjs';
import { editItem } from './edit-item.mjs';
import { mergeCard, tapPRMerge } from './merge-card.mjs';
import { rebaseBrief } from './agent-briefs.mjs';
import { rebasesDue } from './rebases-due.mjs';
import { pushStack } from './stack-open.mjs';
import { tendStack } from './stack-tend.mjs';
import { annReviewer, at, commit, git, home, hubReviewers, itemOf, onHome, read, remoteBoard, site, threadOf, write } from './board-fixture.mjs';

const KEY = 'w/A1', REPO = 'owner/project', NUMBERS = [11, 12, 13];
const BRANCHES = ['me/orch/a1-part-1', 'me/orch/a1-part-2', 'me/orch/a1'];
const SHARED = 'one\ntwo\nthree\nfour\n';

// A task with three stacked PRs open, approved and green: 11 adds shared.txt, 12 changes a line of it and 13 adds a file.
// origin is GitHub's repo and its PRs' fixtures GitHub's answers, read by see once a branch moved.
function stacked(t) {
  onHome(t);
  const origin = remoteBoard(() => ({ github: REPO }));
  const ghDir = path.join(home, 'gh');
  const before = process.env.PATH;
  process.env.PATH = `${fakeGh(ghDir)}:${before}`;
  t.after(() => { process.env.PATH = before; });
  writeUser(ghDir, { login: 'owner' });
  const clone = path.join(home, 'clone');
  const tree = path.join(home, 'tree');
  git(clone, 'worktree', 'add', '--quiet', '-b', BRANCHES[0], tree, 'origin/main');
  commit(tree, 'shared.txt', SHARED, 'feat: the first');
  git(tree, 'checkout', '--quiet', '-b', BRANCHES[1]);
  commit(tree, 'shared.txt', SHARED.replace('two', 'TWO'), 'feat: the second');
  git(tree, 'checkout', '--quiet', '-b', BRANCHES[2]);
  commit(tree, 'third.txt', 'third\n', 'feat: the third');
  git(tree, 'push', '--quiet', 'origin', ...BRANCHES);
  const tip = (branch) => git(origin, 'rev-parse', branch);
  const heads = BRANCHES.map(tip);
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items[0], { lane: 'review', phase: 'ready', go_ahead: { by: 'tap', at: '2026-12-29T09:00:00Z' }, prs: NUMBERS.map((number) => ({ number })),
    stack: { base: 'main', prs: NUMBERS.map((number, i) => ({ number, branch: BRANCHES[i], ...(i ? { on: heads[i - 1] } : { on_base: true }) })) } });
  write(at('waves', 'w', 'wave.json'), wave);
  const file = (n) => path.join(ghDir, 'pr', `${n}.json`);
  const bases = ['main', BRANCHES[0], BRANCHES[1]];
  const see = (n, more = {}) => {
    const i = NUMBERS.indexOf(n);
    const was = fs.existsSync(file(n)) ? read(file(n)) : { baseRefName: bases[i] };
    writePR(ghDir, n, { ...prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', updatedAt: '2026-12-29T10:00:00Z', head: was.state === 'MERGED' ? was.headRefOid : tip(BRANCHES[i]) }), headRefName: BRANCHES[i], baseRef: { target: { oid: tip('main') } }, baseRefName: was.baseRefName, ...(was.state === 'MERGED' ? { state: 'MERGED', mergedAt: was.mergedAt } : {}), ...more });
  };
  NUMBERS.forEach((n) => see(n));
  return {
    origin, tree, tip, see, view: (n) => read(file(n)),
    gh: (verb) => calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === verb),
    // GitHub's squash of PR n into main.
    squash(n) {
      git(origin, 'merge', '--quiet', '--squash', BRANCHES[NUMBERS.indexOf(n)]);
      git(origin, 'commit', '--quiet', '-m', `feat: #${n}`);
      see(n, { state: 'MERGED', mergedAt: '2026-12-29T11:00:00Z', mergeCommit: { oid: tip('main') } });
    },
    push(branch, name, text, subject = 'fix: by hand') {
      git(tree, 'fetch', '--quiet', 'origin');
      git(tree, 'checkout', '--quiet', '-B', branch, `origin/${branch}`);
      commit(tree, name, text, subject);
      git(tree, 'push', '--quiet', 'origin', branch);
      return tip(branch);
    },
    tend: () => tendStack(site('orch'), KEY, NUMBERS.map((pr) => ({ repo: REPO, pr, view: read(file(pr)) }))),
  };
}
const entry = (n) => itemOf().stack.prs.find((p) => p.number === n);
const said = (line) => threadOf().filter((m) => m.line === line).length;

test('once the lowest PR merges, the next targets the base and takes it in by a plain merge, with no conflict and nothing of its own changed', async (t) => {
  const s = stacked(t);
  assert.deepEqual(await s.tend(), { lowest: 11, tapped: false });
  s.see(11, { state: 'MERGED', mergedAt: '2026-12-29T11:00:00Z' });
  const unmoved = BRANCHES.map(s.tip);
  await s.tend();
  assert.deepEqual([BRANCHES.map(s.tip), s.gh('edit')], [unmoved, []], "a merge main doesn't hold yet is waited for");
  s.squash(11);
  const [was, above] = [s.tip(BRANCHES[1]), s.tip(BRANCHES[2])];
  assert.deepEqual(await s.tend(), { lowest: null, tapped: false }, 'the moved PR waits for its checks');
  assert.deepEqual(s.gh('edit').map((a) => a.slice(2)), [['12', '--repo', REPO, '--base', 'main']]);
  const now = s.tip(BRANCHES[1]);
  assert.equal(git(s.origin, 'rev-parse', `${now}^1`), was, 'a merge commit on its own last one, so no push was forced');
  assert.equal(git(s.origin, 'merge-base', 'main', now), s.tip('main'));
  assert.match(git(s.origin, 'diff', '--unified=0', 'main', now), /^diff --git a\/shared\.txt[^]*\n-two\n\+TWO$/);
  assert.equal(s.tip(BRANCHES[2]), above, 'the PR above waits for its turn');
  assert.deepEqual([itemOf().prs[0].merged_at, itemOf().lane, entry(12).on_base, said('stack-merged')], ['2026-12-29T11:00:00Z', 'review', true, 1]);
  assert.equal(await boardsOwnSince(itemOf(), { repo: REPO, number: 12 }, was, now), 'update with main', "the board's own merge is no change after the approval");
  s.see(12);
  assert.deepEqual([await s.tend(), s.tip(BRANCHES[1]), said('stack-unapproved')], [{ lowest: 12, tapped: false }, now, 0]);
});

test('an approval the repo dropped over that merge is said once on the task', async (t) => {
  const s = stacked(t);
  hubReviewers('orch', annReviewer);
  s.squash(11);
  await s.tend();
  s.see(12, { reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' });
  await s.tend();
  await s.tend();
  assert.equal(said('stack-unapproved'), 1);
});

test('a change pushed low in the stack goes up through each PR above, in order', async (t) => {
  const s = stacked(t);
  const fix = s.push(BRANCHES[0], 'fix.txt', 'fixed\n');
  s.see(11);
  const was = [s.tip(BRANCHES[1]), s.tip(BRANCHES[2])];
  assert.equal((await s.tend()).lowest, 11, 'the fixed PR itself can still merge');
  assert.deepEqual([git(s.origin, 'rev-parse', `${BRANCHES[1]}^1`), git(s.origin, 'rev-parse', `${BRANCHES[1]}^2`)], [was[0], fix]);
  assert.deepEqual([git(s.origin, 'rev-parse', `${BRANCHES[2]}^1`), git(s.origin, 'rev-parse', `${BRANCHES[2]}^2`)], [was[1], s.tip(BRANCHES[1])]);
  assert.equal(git(s.origin, 'show', `${BRANCHES[2]}:fix.txt`), 'fixed');
  const after = BRANCHES.map(s.tip);
  NUMBERS.forEach((n) => s.see(n));
  await s.tend();
  assert.deepEqual(BRANCHES.map(s.tip), after, 'taken in once');
});

test('a conflict goes to a builder, told to merge and never rebase, and the PRs above wait for its push', async (t) => {
  const s = stacked(t);
  const fix = s.push(BRANCHES[0], 'shared.txt', SHARED.replace('two', 'second'));
  s.see(11);
  const was = BRANCHES.map(s.tip);
  await s.tend();
  await s.tend();
  assert.deepEqual([BRANCHES.map(s.tip), entry(12).conflict, said('stack-conflict')], [was, { head: was[1], onto: fix, of: fix }, 1]);

  const wave = [await shownCard(site('orch'), KEY)];
  wave[0].prs.forEach((p, i) => Object.assign(p, { state: 'OPEN', headRefOid: was[i], headRefName: BRANCHES[i], baseRefName: 'main', mergeable: 'CONFLICTING' }));
  const due = rebasesDue(wave, {}, () => 'main');
  assert.deepEqual(due.map(({ pr, merge, branch }) => ({ pr, merge, branch })), [{ pr: 12, merge: fix, branch: BRANCHES[1] }]);
  const brief = rebaseBrief({ route: 'orch', tools: true, key: KEY, ref: 'A1', title: 'feat: one', thread: '/t', worktree: '/w', base: BRANCHES[0], pr: 12, merge: fix });
  assert.match(brief, new RegExp(`merge ${fix}`));
  assert.doesNotMatch(brief, /--force-with-lease|rebase origin/);

  git(s.tree, 'checkout', '--quiet', '-B', BRANCHES[1], `origin/${BRANCHES[1]}`);
  git(s.tree, 'merge', '--quiet', '-s', 'ours', '-m', 'Merge the fix', fix);
  git(s.tree, 'push', '--quiet', 'origin', BRANCHES[1]);
  s.see(12);
  await s.tend();
  assert.deepEqual([entry(12).conflict, git(s.origin, 'rev-parse', `${BRANCHES[2]}^2`)], [undefined, s.tip(BRANCHES[1])]);
});

// A check of the hub's, with every PR standing as it is for a minute.
async function check() {
  const file = at('kickflip', 'github-state.json');
  const poll = () => checkGitHub({ every: 1, manifest: read(at('kickflip', 'manifest.json')) });
  await poll();
  const state = read(file);
  for (const kept of Object.values(state.prs)) kept.seen.at = new Date(Date.parse(kept.seen.at) - 60_000).toISOString();
  write(file, state);
  return (await poll()).failed;
}

test("one Merge tap merges the whole stack in order, with Auto merge off and its last reviewer removed, and the task is done with the last", async (t) => {
  const s = stacked(t);
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_merge: false });
  await editItem(site('orch'), KEY, (item) => { item.reviewers_removed_at = '2026-12-29T10:00:00Z'; });
  const merged = () => s.gh('merge').map((a) => Number(a[2]));
  await check();
  assert.deepEqual(merged(), [], 'nothing merges without the owner');
  await (await tapPRMerge(site('orch'), KEY))();
  assert.deepEqual([merged(), itemOf().lane], [[11], 'review']);
  for (const n of [11, 12]) {
    s.squash(n);
    assert.deepEqual(await check(), []);
    s.see(n + 1);
    assert.deepEqual(await check(), []);
    assert.deepEqual(merged(), NUMBERS.filter((m) => m <= n + 1));
  }
  assert.equal(itemOf().lane, 'done');
  assert.equal(git(s.origin, 'show', 'main:shared.txt'), SHARED.replace('two', 'TWO').trim());
});

test('a push that is not the board\'s own, or a reviewer added, ends that tap, and a merge of the lowest alone stays open to Auto merge', async (t) => {
  const s = stacked(t);
  hubReviewers('orch', annReviewer);
  const tapped = () => editItem(site('orch'), KEY, (item) => { item.stack.tap = { at: '2026-12-29T10:00:00Z', heads: Object.fromEntries(NUMBERS.map((n, i) => [n, s.tip(BRANCHES[i])])) }; });
  await tapped();
  assert.equal((await s.tend()).tapped, true);
  s.push(BRANCHES[2], 'late.txt', 'late\n');
  s.see(13);
  assert.deepEqual([(await s.tend()).tapped, itemOf().stack.tap, said('stack-tap-ended')], [false, undefined, 1]);
  await tapped();
  await reviewItem(site('orch'), KEY, { reviewer: 'ann' });
  assert.equal(itemOf().stack.tap, undefined);
  await mergeCard(site('orch'), KEY);
  assert.deepEqual([s.gh('merge').map((a) => a[2]), itemOf().lane, itemOf().stack.tap], [['11'], 'review', undefined]);
});

// Someone merges PR n on GitHub into the branch under it.
function strays(s, n) {
  const i = NUMBERS.indexOf(n);
  git(s.origin, 'checkout', '--quiet', BRANCHES[i - 1]);
  git(s.origin, 'merge', '--quiet', '--squash', BRANCHES[i]);
  git(s.origin, 'commit', '--quiet', '-m', `feat: #${n}`);
  git(s.origin, 'checkout', '--quiet', 'main');
  s.see(n, { state: 'MERGED', mergedAt: '2026-12-29T12:00:00Z' });
  s.see(NUMBERS[i - 1]);
}

test('a PR someone merged into the branch under it goes in with that one, and the PR above still follows', async (t) => {
  const s = stacked(t);
  strays(s, 12);
  await s.tend();
  assert.deepEqual([entry(12).away, git(s.origin, 'rev-parse', `${BRANCHES[2]}^2`)], [true, s.tip(BRANCHES[0])]);
  s.see(13);
  s.squash(11);
  await s.tend();
  assert.deepEqual([entry(13).on_base, git(s.origin, 'diff', '--name-only', 'main', BRANCHES[2])], [true, 'third.txt']);
});

test("a task whose last PR was merged into a branch that had already merged isn't done, and says why", async (t) => {
  const s = stacked(t);
  s.squash(11);
  await s.tend();
  s.squash(12);
  strays(s, 13);
  await check();
  assert.deepEqual([itemOf().lane, threadOf().find((m) => m.line === 'stack-missed').text.endsWith('merged into me/orch/a1-part-2, not main, which lacks its change, so this task waits for your Done')], ['review', true]);
});

test('a PR closed unmerged holds back those above it alone, with a wait on the orchestrator', async (t) => {
  const s = stacked(t);
  s.see(12, { state: 'CLOSED' });
  assert.equal((await s.tend()).lowest, 11);
  s.squash(11);
  assert.equal((await s.tend()).lowest, null);
  assert.deepEqual(itemOf().pr_refused.map((r) => [r.pr, r.said.split(',')[0]]), [[13, '#12 under it was closed without merging']]);
});

test("a builder's push goes to each branch of the stack it added to, and one rewritten is refused", async (t) => {
  const s = stacked(t);
  commit(s.tree, 'top.txt', 'top\n', 'feat: on the last');
  git(s.tree, 'checkout', '--quiet', BRANCHES[0]);
  commit(s.tree, 'low.txt', 'low\n', 'fix: on the first');
  git(s.tree, 'checkout', '--quiet', BRANCHES[2]);
  const was = s.tip(BRANCHES[1]);
  await pushStack(site('orch'), KEY, { dir: s.tree, branch: BRANCHES[2] });
  assert.deepEqual([git(s.origin, 'show', `${BRANCHES[2]}:top.txt`), git(s.origin, 'show', `${BRANCHES[0]}:low.txt`), s.tip(BRANCHES[1])], ['top', 'low', was]);
  git(s.tree, 'commit', '--quiet', '--amend', '-m', 'feat: rewritten');
  const kept = s.tip(BRANCHES[2]);
  await assert.rejects(pushStack(site('orch'), KEY, { dir: s.tree, branch: BRANCHES[2] }), /have parted: run git merge/);
  assert.equal(s.tip(BRANCHES[2]), kept);
});
