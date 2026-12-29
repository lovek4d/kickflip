// [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)
// A rebase run on a task's PR in another repo than its board's, from its start to its push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import { startRebase } from './rebase-run.mjs';
import { boardWith, home, at, site, read, write, git, commit, boardWorktree, launched, record, itemOf, remoteBoard, onHome } from './board-fixture.mjs';

// GitHub's o/site as a bare repo, which git reaches over an ssh that runs its command here, and the hub's clone of it.
function otherRepo(t, from) {
  const github = path.join(home, 'github');
  const bare = path.join(github, 'o', 'site.git');
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  git(home, 'clone', '--quiet', '--bare', from, bare);
  const ssh = path.join(home, 'ssh-here');
  fs.writeFileSync(ssh, `#!/bin/sh\ncd '${github}' && for last; do :; done && eval "$last"\n`, { mode: 0o755 });
  const before = { ...process.env };
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' });
  t.after(() => { for (const name of ['GIT_SSH_COMMAND', 'GIT_SSH_VARIANT']) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; });
  const clone = at('kickflip', 'repos', 'o', 'site');
  fs.mkdirSync(path.dirname(clone), { recursive: true });
  git(home, 'clone', '--quiet', 'git@github.com:o/site.git', clone);
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.com');
  return { bare, clone };
}

test("a rebase run on a task's PR in another repo works in a worktree there and pushes to that PR, and the task keeps its own worktree", async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);

  const { bare, clone } = otherRepo(t, origin);
  git(clone, 'checkout', '--quiet', '-b', 'feat');
  commit(clone, 'site.txt', 'site\n', 'feat: the site');
  git(clone, 'push', '--quiet', 'origin', 'feat');
  git(clone, 'checkout', '--quiet', 'main');
  commit(clone, 'other.txt', 'moved\n', 'main moved');
  git(clone, 'push', '--quiet', 'origin', 'main');
  git(clone, 'branch', '-D', 'feat');
  const before = git(bare, 'rev-parse', 'feat');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items[0].prs.push({ repo: 'o/site', number: 5 });
  write(at('waves', 'w', 'wave.json'), wave);

  const due = { pr: 5, repo: 'o/site', branch: 'feat', base: 'main', conflict: `${before}@main` };
  const started = await startRebase(site('orch'), 'w/A1', due);
  assert.equal(git(started.worktree, 'rev-parse', 'HEAD'), before, "on the PR's branch");
  assert.deepEqual([record().worktree.path, record().label, itemOf().worktree.path], [started.worktree, 'Rebase', boardWorktree()]);
  assert.deepEqual(itemOf().repo_worktrees.map(({ path: p, branch, base }) => [p, branch, base]), [[started.worktree, 'feat', 'main']]);

  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase')).code, 0);
  assert.equal(record().worktree.path, started.worktree);
  git(started.worktree, 'fetch', '--quiet', 'origin');
  git(started.worktree, 'rebase', '--quiet', 'origin/main');
  const rebased = git(started.worktree, 'rev-parse', 'HEAD');
  const own = git(origin, 'rev-parse', 'me/orch/a1');
  const done = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(done.code, 0, done.err);
  assert.ok(done.out.includes('\nA1: pushed feat to PR o/site#5\n'), done.out);
  assert.deepEqual([git(bare, 'rev-parse', 'feat'), git(origin, 'rev-parse', 'me/orch/a1')], [rebased, own]);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && ['create', 'edit'].includes(a[1])).length, 1, "no PR opened or edited but the task's own");
  const item = itemOf();
  assert.deepEqual([item.prs, item.rebase_run, record().worktree], [[{ number: 100 }, { repo: 'o/site', number: 5 }], undefined, undefined]);
  assert.deepEqual(item.rebased.map(({ at: _, ...r }) => r), [{ from: before, to: rebased, base: 'main', replayed: true }]);

  // The next conflict's run starts from GitHub's branch as it is then, and one of the task's own takes its own worktree.
  const again = await startRebase(site('orch'), 'w/A1', { ...due, conflict: `${rebased}@main` });
  assert.deepEqual([again.worktree, git(again.worktree, 'rev-parse', 'HEAD'), itemOf().repo_worktrees.length], [started.worktree, rebased, 1]);
  launched('orch', 'w/A1');
  const build = await b('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(build.code, 0, build.err);
  assert.deepEqual([record().worktree.path, itemOf().rebase_run], [boardWorktree(), undefined]);
});
