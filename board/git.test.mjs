// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { git, pushReason } from './git.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const run = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();

test("a push git rejects gives git's rejected line as its reason, not where it pushed, and keeps the whole error", () => {
  const home = tempDir('kf-push-');
  const origin = path.join(home, 'origin.git');
  const ours = path.join(home, 'ours');
  const theirs = path.join(home, 'theirs');
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', origin]);
  for (const [dir, words] of [[theirs, 'theirs'], [ours, 'ours']]) {
    execFileSync('git', ['init', '--quiet', '-b', 'main', dir]);
    fs.writeFileSync(path.join(dir, 'a'), words);
    run(dir, 'add', 'a');
    run(dir, 'commit', '--quiet', '-m', words);
  }
  run(theirs, 'push', '--quiet', origin, 'main');
  const pushed = git(ours, 'push', '--quiet', origin, 'main');
  assert.equal(pushed.ok, false);
  assert.match(pushed.err, /^To /, "git's first line says only where it pushed");
  assert.match(pushReason(pushed.whole), /^! \[rejected\] +main -> main \(fetch first\)$/);
  assert.match(pushed.whole, /^To [^]*\nerror: failed to push some refs/);
});

test("a push's reason is the remote's, git's or ssh's own words, and plain words where none fits", () => {
  const says = (reason, ...lines) => assert.equal(pushReason(lines.join('\n')), reason);
  says('remote: error: GH006: Protected branch update failed for refs/heads/main.', 'remote: error: GH006: Protected branch update failed for refs/heads/main.', 'To https://github.com/o/r.git', ' ! [remote rejected] main -> main (protected branch hook declined)');
  says("fatal: unable to access 'https://github.com/o/r.git/': Recv failure", "fatal: unable to access 'https://github.com/o/r.git/': Recv failure");
  says('ssh: Could not resolve hostname github.com', 'ssh: Could not resolve hostname github.com', 'fatal: Could not read from remote repository.');
  says('git@github.com: Permission denied (publickey).', 'git@github.com: Permission denied (publickey).', 'fatal: Could not read from remote repository.');
  says('git killed by SIGTERM', 'git killed by SIGTERM');
  says('git gave no reason', 'To https://github.com/o/r.git');
  says('git gave no reason', 'Running the checks', '2 of them failed', "error: failed to push some refs to 'https://github.com/o/r.git'");
  says('git gave no reason', '');
});
