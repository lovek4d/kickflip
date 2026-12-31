// [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, prView, writePR, writeUser, writeReviews, writeMerge, writeUpdateBranch, writeCommit, calls } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { buildBoard, orchestratorWaits } from '../board/domain.mjs';

const home = tempDir('auto-merge-');
process.env.HOME = home;
const priorPath = process.env.PATH;
process.env.PATH = `${fakeGh(home)}:${priorPath}`;
writeUser(home, { login: 'owner' });
const { checkGitHub } = await import('./github.mjs');
const { mergeCard, tapPRMerge } = await import('../board/merge-card.mjs');
const { reviewItem } = await import('../board/card-reviewers.mjs');
const { changeReviewers } = await import('./reviewer-routes.mjs');
after(() => { process.env.PATH = priorPath; });

const stateFile = path.join(home, '.claude', 'kickflip', 'github-state.json');
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const go_ahead = { by: 'tap', at: '2026-12-29T09:00:00Z' };
let next = 0;
// A board with one task, A1, on PR numbers prs of o/r, or {repo, number}; auto off leaves Auto merge off, reviewer puts
// Ann on the task.
function board({ auto = true, reviewer = false, prs = 1, item = {} } = {}) {
  const route = `b${++next}`;
  const dir = path.join(home, route);
  const numbers = Array.from({ length: prs }, (_, i) => next * 10 + i);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(home, '.claude', 'kickflip', 'reviewers.json'), { reviewers: [{ id: 'ann', name: 'Ann', github: 'ann-gh', slack_user: '' }] });
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'w', auto_merge: auto, reviewer_picks: reviewer ? ['ann'] : [] });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'review', phase: 'ready', created: '2026-12-29T08:00:00Z', prs: numbers.map((number) => ({ number })), go_ahead, ...item }] });
  const manifest = { sites: { [route]: { dir, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  const itemOf = () => JSON.parse(fs.readFileSync(path.join(dir, 'data/items.json'), 'utf8')).items[0];
  const poll = () => checkGitHub({ every: 1, manifest });
  const of = (call) => calls(home).filter((a) => call(a) && numbers.some((n) => a.includes(String(n)) || a.some((x) => String(x).includes(`/pulls/${n}/`))));
  return {
    dir, itemOf, poll, pr: numbers[0], prs: numbers,
    // A check, and one a minute after it.
    async settle() {
      const first = await poll();
      this.age();
      const { failed } = await poll();
      return [...first.failed, ...failed];
    },
    // The PRs have stood as they are for a minute.
    age() {
      const state = readState();
      for (const kept of Object.values(state.prs)) kept.seen.at = new Date(Date.parse(kept.seen.at) - 60_000).toISOString();
      fs.writeFileSync(stateFile, JSON.stringify(state));
    },
    merges: () => of((a) => a[0] === 'pr' && a[1] === 'merge').length,
    updates: () => of((a) => a[0] === 'api' && String(a[3]).endsWith('/update-branch')).map((a) => a[5]),
    records: () => {
      const file = path.join(dir, 'data/threads/w__A1.jsonl');
      return (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((l) => l.kind === 'audit' && l.call.startsWith('auto-'));
    },
    // The task's waits by their Next, read as the board draws it, after lines the thread holds.
    waits: (lines = []) => orchestratorWaits(buildBoard({ now: Date.now(), owner: {}, events: [], working: {}, delivered: {}, threads: { 'w/A1': lines },
      prs: readState().prs, autoMerge: true, files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [itemOf()] } }] })).filter((w) => w.kind === 'pr-state').map((w) => w.next),
  };
}
const clean = (more = {}) => prView({ reviewDecision: '', mergeStateStatus: 'CLEAN', baseRefName: 'main', baseRef: { target: { oid: 'main1' } }, updatedAt: '2026-12-29T10:00:00Z', head: 'aaa', ...more });
const approvedAt = (head) => [{ id: 1, state: 'APPROVED', submitted_at: '2026-12-29T10:00:00Z', commit_id: head, user: { login: 'ann-gh' } }];
const wrote = (role) => ({ ts: new Date(Date.now() + 1000).toISOString(), who: 'claude', text: 'Seen.', actor: { role } });

test('a PR of a task with no reviewer merges once green, with Auto merge on alone', async () => {
  const on = board();
  writePR(home, on.pr, clean());
  assert.deepEqual(await on.settle(), []);
  assert.deepEqual([on.merges(), on.itemOf().lane], [1, 'done']);
  // docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md
  assert.deepEqual(on.records().map(({ call, result, reason, inputs }) => ({ call, result, reason, inputs })), [{ call: 'auto-merge', result: 'merged', reason: `Auto merge is on and PR #${on.pr} is green and clean, with no reviewer on the task.`,
    inputs: { repo: 'o/r', pr: on.pr, reviewDecision: '', mergeStateStatus: 'CLEAN', checks: 'passed' } }]);
  const off = board({ auto: false });
  writePR(home, off.pr, clean());
  await off.settle();
  assert.deepEqual([off.merges(), off.records()], [0, []]);
});

test('a task with a reviewer waits for their approval, and one GitHub asks a review for merges with none', async () => {
  const asked = board({ reviewer: true });
  writePR(home, asked.pr, clean());
  await asked.settle();
  assert.equal(asked.merges(), 0);
  writePR(home, asked.pr, clean({ reviewDecision: 'APPROVED' }));
  writeReviews(home, asked.pr, approvedAt('aaa'));
  await asked.settle();
  assert.equal(asked.merges(), 1);
  const required = board();
  writePR(home, required.pr, clean({ reviewDecision: 'REVIEW_REQUIRED' }));
  await required.settle();
  assert.equal(required.merges(), 0);
});

// [A board's default reviewers join a task once, and can come off](../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
test("a task whose last reviewer was removed is never merged for the owner, approved or not, and their Merge lands it", async () => {
  for (const reviewDecision of ['', 'APPROVED']) {
    const b = board({ reviewer: true });
    writePR(home, b.pr, clean({ reviewDecision }));
    writeReviews(home, b.pr, reviewDecision ? approvedAt('aaa') : []);
    await reviewItem(b.dir, 'w/A1', { unreviewer: 'ann' });
    await b.settle();
    assert.deepEqual([b.merges(), b.records(), b.itemOf().pr_refused], [0, [], undefined], reviewDecision);
    await assert.rejects(mergeCard(b.dir, 'w/A1'), /Not merged: w\/A1's last reviewer was removed, so its merge is the owner's/);
    assert.equal(b.merges(), 0);
    await (await tapPRMerge(b.dir, 'w/A1'))();
    assert.deepEqual([b.merges(), b.itemOf().lane], [1, 'done'], reviewDecision);
  }
});

test("a reviewer deleted from the hub's list leaves the merge to the owner, one left still has to approve, and one added back ends the hold", async () => {
  const deleted = board({ reviewer: true });
  writePR(home, deleted.pr, clean());
  await changeReviewers({ remove: 'ann', confirmed: true }, [{ dir: deleted.dir, title: 'B', picks: ['ann'], cards: [] }]);
  await deleted.settle();
  assert.deepEqual([deleted.merges(), typeof deleted.itemOf().reviewers_removed_at], [0, 'string']);

  const b = board({ item: { reviewers_filled_at: '2026-12-29T09:00:00Z', extra_reviewers: ['ann', 'bob'] } });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'reviewers.json'), JSON.stringify({ reviewers: ['ann', 'bob'].map((id) => ({ id, name: id, github: `${id}-gh`, slack_user: '' })) }));
  writePR(home, b.pr, clean());
  await reviewItem(b.dir, 'w/A1', { unreviewer: 'bob' });
  await b.settle();
  await reviewItem(b.dir, 'w/A1', { unreviewer: 'ann' });
  await reviewItem(b.dir, 'w/A1', { reviewer: 'bob' });
  await b.settle();
  assert.equal(b.merges(), 0, 'neither the one left nor the one added back has approved');
  writePR(home, b.pr, clean({ reviewDecision: 'APPROVED' }));
  writeReviews(home, b.pr, approvedAt('aaa'));
  await b.settle();
  assert.equal(b.merges(), 1);
});

test('a push or a Ready with no checks listed yet merges only once a check a minute on reads it the same', async () => {
  const b = board();
  writePR(home, b.pr, clean({ isDraft: true }));
  await b.settle();
  writePR(home, b.pr, clean());
  await b.poll();
  await b.poll();
  assert.equal(b.merges(), 0, 'just out of draft');
  b.age();
  writePR(home, b.pr, clean({ head: 'bbb' }));
  await b.poll();
  await b.poll();
  assert.equal(b.merges(), 0, 'just pushed');
  writePR(home, b.pr, clean({ head: 'bbb', pending: 1 }));
  b.age();
  await b.poll();
  assert.equal(b.merges(), 0, 'its checks run');
  writePR(home, b.pr, clean({ head: 'bbb' }));
  await b.poll();
  assert.equal(b.merges(), 1);
});

test("what is the owner's to merge, blocked or being built is left alone, with no wait", async () => {
  const building = { label: 'Builder', kind: 'claude', started: new Date().toISOString() };
  for (const { why, item = {}, record = null } of [{ why: 'no Start', item: { go_ahead: undefined } }, { why: 'manual steps', item: { manual_steps: ['Turn it on'] } }, { why: 'a block', item: { blocked_until: 'the API ships' } }, { why: 'a builder', record: building }]) {
    const b = board({ item });
    if (record) { fs.mkdirSync(path.join(b.dir, 'data/agents'), { recursive: true }); fs.writeFileSync(path.join(b.dir, 'data/agents/A1.json'), JSON.stringify(record)); }
    for (const mergeStateStatus of ['CLEAN', 'BEHIND', 'BLOCKED']) {
      writePR(home, b.pr, clean({ mergeStateStatus }));
      await b.settle();
    }
    assert.deepEqual([b.merges(), b.updates(), b.itemOf().pr_refused], [0, [], undefined], why);
  }
});

test('a task with two PRs merges once both could', async () => {
  const b = board({ prs: 2 });
  writePR(home, b.prs[0], clean());
  writePR(home, b.prs[1], clean({ pending: 1 }));
  await b.settle();
  assert.equal(b.merges(), 0);
  writePR(home, b.prs[1], clean());
  await b.settle();
  assert.equal(b.merges(), 2);
});

test('commits after the approval open one wait on the head, tried again only once the PR changes', async () => {
  const b = board({ reviewer: true });
  const approved = (more) => clean({ reviewDecision: 'APPROVED', head: 'bbb', ...more });
  writePR(home, b.pr, approved());
  writeReviews(home, b.pr, approvedAt('aaa'));
  assert.deepEqual(await b.settle(), []);
  const [wait] = b.waits();
  assert.match(wait, new RegExp(`^Auto merge left PR #${b.pr} unmerged: commits after the approval: pass --after-approval .* pr rereview w/A1 .*; a thread line ends the wait$`));
  const { at } = b.itemOf().pr_refused[0];
  await b.poll();
  assert.equal(b.itemOf().pr_refused[0].at, at);
  // Only the orchestrator's own line ends it.
  assert.deepEqual([b.waits([wrote('board')]).length, b.waits([wrote('orchestrator')])], [1, []]);
  writePR(home, b.pr, approved({ updatedAt: '2026-12-29T11:00:00Z' }));
  await b.poll();
  assert.deepEqual([b.itemOf().pr_refused[0].at, b.itemOf().pr_refused[0].read], [at, '2026-12-29T11:00:00Z'], 'refused for the same reason opens no second wait');
  writeReviews(home, b.pr, approvedAt('bbb'));
  writePR(home, b.pr, approved({ updatedAt: '2026-12-29T12:00:00Z' }));
  await b.poll();
  assert.deepEqual([b.merges(), b.waits()], [1, []]);
});

test("a merge GitHub refuses, and one its rules hold back, wait on the orchestrator; a new head ends the wait", async () => {
  const refused = board();
  writePR(home, refused.pr, clean());
  writeMerge(home, refused.pr, { error: 'base branch policy prohibits the merge' });
  await refused.settle();
  assert.deepEqual(refused.waits(), [`Auto merge left PR #${refused.pr} unmerged: gh pr merge #${refused.pr} failed: base branch policy prohibits the merge. See to that; a thread line ends the wait`]);
  await refused.poll();
  assert.equal(refused.merges(), 1);
  writePR(home, refused.pr, clean({ head: 'ccc', pending: 1 }));
  await refused.poll();
  assert.deepEqual(refused.waits(), []);

  const held = board();
  writePR(home, held.pr, clean({ mergeStateStatus: 'BLOCKED' }));
  await held.settle();
  assert.deepEqual([held.merges(), held.waits()], [0, [`Auto merge left PR #${held.pr} unmerged: GitHub's rules for main hold it back. See to that; a thread line ends the wait`]]);
  writePR(home, held.pr, clean());
  await held.poll();
  assert.deepEqual([held.merges(), held.itemOf().lane], [1, 'done'], 'it merges once they let it');

  const off = board({ auto: false });
  writePR(home, off.pr, clean({ mergeStateStatus: 'BLOCKED' }));
  await off.settle();
  assert.deepEqual(off.waits(), []);
});

test('a PR behind its base is updated by GitHub once for each new tip, and its merge after still counts as approved', async () => {
  const b = board({ reviewer: true });
  const behind = (tip, more = {}) => clean({ reviewDecision: 'APPROVED', mergeStateStatus: 'BEHIND', baseRef: { target: { oid: tip } }, ...more });
  writeReviews(home, b.pr, approvedAt('aaa'));
  writePR(home, b.pr, behind('main1'));
  await b.settle();
  await b.poll();
  assert.deepEqual([b.updates(), b.merges()], [['expected_head_sha=aaa'], 0]);
  writePR(home, b.pr, behind('main2'));
  await b.poll();
  assert.deepEqual(b.updates().length, 2);

  // GitHub's merge commit on the head it updated, against one someone pushed.
  const commit = (login, parent) => ({ parents: [{ sha: parent }, { sha: 'main2' }], committer: { login }, commit: { verification: { verified: true } } });
  writePR(home, b.pr, clean({ reviewDecision: 'APPROVED', head: 'bbb' }));
  writeCommit(home, 'bbb', commit('quinn', 'aaa'));
  await assert.rejects(mergeCard(b.dir, 'w/A1'), /commits after the approval/);
  writeCommit(home, 'bbb', commit('web-flow', 'zzz'));
  await assert.rejects(mergeCard(b.dir, 'w/A1'), /commits after the approval/);
  writeCommit(home, 'bbb', commit('web-flow', 'aaa'));
  assert.deepEqual(await b.settle(), []);
  assert.equal(b.merges(), 1);
  const lines = fs.readFileSync(path.join(b.dir, 'data/threads/w__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).text);
  assert.ok(lines.includes("After the approval: only the board's update with main."));

  const off = board({ auto: false });
  writePR(home, off.pr, clean({ mergeStateStatus: 'BEHIND' }));
  await off.settle();
  assert.deepEqual(off.updates(), []);
});

test('an update GitHub refuses waits on the orchestrator until its base moves; one it never answered is asked again', async () => {
  const b = board();
  const behind = (tip) => clean({ mergeStateStatus: 'BEHIND', baseRef: { target: { oid: tip } } });
  writePR(home, b.pr, behind('main1'));
  writeUpdateBranch(home, b.pr, { status: 422, message: 'merge conflict between base and head' });
  assert.deepEqual(await b.settle(), []);
  await b.poll();
  assert.equal(b.updates().length, 1);
  assert.deepEqual(b.waits(), [`Auto merge couldn't bring PR #${b.pr} up to date with main: gh: merge conflict between base and head (HTTP 422). Update its branch another way; a thread line ends the wait`]);
  writeUpdateBranch(home, b.pr, { status: 502, message: 'Bad gateway' });
  writePR(home, b.pr, behind('main2'));
  assert.equal((await b.poll()).failed.length, 1);
  assert.equal((await b.poll()).failed.length, 1);
  assert.equal(b.updates().length, 3);
});
