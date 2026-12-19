// [A land squashes under a release commit, and a kept body holds only while its commits do](../docs/adr/2026-12-15-1434-a-land-squashes-under-a-release-commit-and-a-kept-body-holds-only-while-its-commits-do.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, at, write, wave, git, commit, scratchRepo, boardWorktree as worktree, onOrch } from './board-fixture.mjs';

const message = (repo) => git(repo, 'log', '-1', '--format=%B', 'main').trim();

// A build on A1 that commits subjects (each [subject, detail]) and hands back with a judgment call and a kept body.
async function handBack(repo, commits) {
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commits.forEach(([subject, detail], i) => commit(worktree(), `work${i}.txt`, `${subject}\n`, `${subject}\n\n${detail}\n\nRefs: A1`));
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const bodyFile = path.join(home, 'pr-body.md');
  fs.writeFileSync(bodyFile, "## Summary\n\nThe first round's body.\n");
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--body-file', bodyFile);
  assert.equal(r.code, 0, r.err);
}
const verify = async () => {
  const r = await onOrch('builder', 'verified', 'w/A1', '--note', 'Calls hold.');
  assert.equal(r.code, 0, r.err);
};
// The resumed round's rewrite: the branch reset to main and committed again.
const rewrite = (repo, commits) => {
  git(worktree(), 'reset', '--quiet', '--hard', git(repo, 'rev-parse', 'main'));
  commits.forEach(([subject, detail], i) => commit(worktree(), `redo${i}.txt`, `${subject}\n`, `${subject}\n\n${detail}\n\nRefs: A1`));
};

test("a kept PR body is the land's detail while each commit it was kept with is still on the branch, a later commit added", async () => {
  const repo = scratchRepo();
  await handBack(repo, [['feat(board): work', 'The first detail.']]);
  commit(worktree(), 'fix.txt', 'fixed\n', 'fix: a fix-up\n\nRefs: A1');
  await verify();
  assert.equal(message(repo), "feat(board): work\n\nThe first round's body.");
});

test("a kept PR body is dropped once the branch's commits are rewritten after it was kept, and the land takes the new first commit's detail", async () => {
  const repo = scratchRepo();
  await handBack(repo, [['feat(board): work', 'The first detail.']]);
  rewrite(repo, [['feat(board): work redone', 'The second detail.']]);
  await verify();
  assert.equal(message(repo), 'feat(board): work redone\n\nThe second detail.');
});

// The 0.29.5 release (lovek4d/kickflip#1660): its resumed round made a test fix, then the release commit.
test("a branch holding a release commit lands under the release's subject and list, whatever commit came first and whatever body was kept", async () => {
  const repo = scratchRepo();
  const calls = path.join(home, 'release-calls.log');
  write(path.join(repo, '.kickflip', 'release'), `#!/bin/sh\necho "$1 $2" >> ${calls}\n`);
  fs.chmodSync(path.join(repo, '.kickflip', 'release'), 0o755);
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'build: release script');
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'chore(release): patch release', phase: 'ready' }] });
  await handBack(repo, [['chore(release): 0.2.0', 'Patch release 0.2.0, in my own words.']]);
  rewrite(repo, [['fix(test): compare only the keys', 'The test fix.'], ['chore(release): 0.2.0', '- feat: earlier work\n- fix(test): compare only the keys']]);
  await verify();
  assert.equal(message(repo), 'chore(release): 0.2.0\n\n- feat: earlier work\n- fix(test): compare only the keys');
  assert.match(fs.readFileSync(calls, 'utf8'), /^check 0\.2\.0\n/, 'the land checked it as a release');
});
