// A build a lander sent to its draft PR, resumed on that PR by builder resume, hands back as a first build does: the
// card stays handed back with a calls wait, and builder verified (or land --dir on its worktree) pushes it to the PR
// ([The build that closed last is the card's newest](../docs/adr/2026-12-17-2320-the-build-that-closed-last-is-the-cards-newest.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import * as store from './store.mjs';
import { handedBackAt } from './land-records.mjs';
import { boardWith, home, at, site, write, read, git, commit, scratchRepo, boardWorktree as worktree, launched, record, itemOf, remoteBoard, onHome, onOrch } from './board-fixture.mjs';

const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const edits = (ghDir) => calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'edit');

// The card with its draft PR #100 opened by a lander, then its builder resumed, with one commit more than the PR's head
// and a judgment call, handed back by builder done.
const handedBackOnPR = async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  const ok = async (...args) => {
    const r = await b(...args);
    assert.equal(r.code, 0, r.err);
    return r.out;
  };
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--kind', 'build');
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'call', 'w/A1', 'Kept the name');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  write(recordFile(), { ...record(), verified: { at: new Date().toISOString() }, session: { id: 's1', pid: null, log: 's1.log' } });
  launched('orch', 'w/A1', 'lander');
  await ok('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander', '--phase', 'landing', '--progress', 'taking up the verified build');
  assert.match(await ok('builder', 'done', 'w/A1', '--text', 'Landed it.', '--title', 'feat(board): the work'), /draft PR #100 opened/);
  write(at('kickflip', 'github-state.json'), { prs: { 'owner/project#100': { state: 'OPEN', isDraft: true } } });

  await ok('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.ok(await store.takeRerun(site('orch'), 'w/A1'));
  commit(worktree(), 'more.txt', 'renamed\n', 'fix: rename the button\n\nRefs: A1');
  await ok('builder', 'call', 'w/A1', 'Renamed its label too');
  assert.match(await ok('builder', 'done', 'w/A1', '--summary', 'Renamed it.', '--text', 'Checked the rename.'), /handed back: Next "Verify the builder's judgment calls"/);
  const pushed = () => git(origin, 'rev-parse', 'me/orch/a1') === git(worktree(), 'rev-parse', 'HEAD');
  return { b, ok, ghDir, pushed };
};

test('a build resumed on its open PR after a lander stays handed back with a calls wait, and builder verified pushes it and replaces the title and body', async (t) => {
  const { ok, ghDir, pushed } = await handedBackOnPR(t);
  const card = await store.shownCard(site('orch'), 'w/A1');
  assert.deepEqual([card.lane, card.waitsOn, card.waits.map((w) => w.kind)], ['progress', 'checking', ['calls']]);
  assert.equal(pushed(), false);

  const body = path.join(home, 'pr-body.md');
  fs.writeFileSync(body, '## Summary\n\nThe work, renamed.\n');
  const said = await ok('builder', 'verified', 'w/A1', '--title', 'feat(board): the renamed work', '--body-file', body);
  assert.match(said, /pushed me\/orch\/a1 to PR #100 and replaced its title and body/);
  assert.equal(pushed(), true);
  assert.deepEqual(edits(ghDir), [['pr', 'edit', '100', '--repo', 'owner/project', '--title', 'feat(board): the renamed work', '--body', '## Summary\n\nThe work, renamed.\n']]);
  assert.deepEqual([itemOf().lane, itemOf().prs], ['review', [{ number: 100 }]]);
  assert.equal((await store.shownCard(site('orch'), 'w/A1')).lane, 'review');
});

test('builder verified refuses a title off the standard for an open PR before anything is pushed', async (t) => {
  const { b, ghDir, pushed } = await handedBackOnPR(t);
  const bad = await b('builder', 'verified', 'w/A1', '--title', 'Renamed');
  assert.equal(bad.code, 1);
  assert.match(bad.err, /--title "Renamed" isn't "<type>\(<scope>\): <summary>"/);
  assert.equal(pushed(), false);
  assert.deepEqual(edits(ghDir), []);
});

test("land --dir naming the task's own worktree finishes it as land does without --dir: one commit ahead of its PR is pushed there", async (t) => {
  const { ok, pushed } = await handedBackOnPR(t);
  write(recordFile(), { ...record(), verified: { at: new Date().toISOString() } });
  assert.match(await ok('land', 'w/A1', '--dir', worktree(), '--text', 'Checked.'), /pushed me\/orch\/a1 to PR #100/);
  assert.equal(pushed(), true);
});

test("a land whose branch doesn't exist says so, not that it has no commits", async () => {
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', scratchRepo())).code, 0);
  write(recordFile(), { ...record(), worktree: { ...record().worktree, branch: 'gone' } });
  const r = await onOrch('land', 'w/A1', '--text', 'Checked.');
  assert.equal(r.code, 1);
  assert.match(r.err, /no branch gone in /);
});

test('the build that closed last is the newest, however early it started; an open one is newer still', () => {
  const main = { started: '2026-12-17T10:00:00.000Z', done: '2026-12-17T13:00:00.000Z', handed_back: '2026-12-17T13:00:00.000Z' };
  const lander = { label: 'Lander', started: '2026-12-17T11:00:00.000Z', done: '2026-12-17T11:10:00.000Z' };
  assert.equal(handedBackAt([main, lander]), main.handed_back);
  assert.equal(handedBackAt([main, { ...lander, done: '2026-12-17T14:00:00.000Z' }]), null);
  assert.equal(handedBackAt([main, { ...lander, done: undefined }]), null);
});
