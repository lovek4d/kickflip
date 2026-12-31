import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { until, untilTestEnds } from '../shared/test-helpers.mjs';
import { SUMMARY_HINT } from './agent-briefs.mjs';
import { calls } from '../shared/fake-gh.mjs';
import { boardWith, bin, home, at, site, write, read, run, board, wave, question, git, commit, failing, finishWith, scratchRepo, stubTests, heldBoard, boardWorktree as worktree, land, onOrch, launched, record, itemOf, threadOf, tapMerge, onHome, lines, newsOf } from './board-fixture.mjs';
import { holdingLandLock } from './land-queue.mjs';

// A local board of three cards whose repo has an origin of its own. finish(id) builds the card in its worktree and
// finishes it; again(id) lands it again.
function pushBoard() {
  const repo = scratchRepo();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', phase: 'ready' }, { id: 'A2', title: 'feat: two', phase: 'ready' }, { id: 'A3', title: 'feat: three', phase: 'ready' }] });
  const origin = path.join(home, 'origin.git');
  git(home, 'init', '--quiet', '--bare', origin);
  // docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md: a push otherwise starts one in origin.
  git(origin, 'config', 'maintenance.auto', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '--quiet', 'origin', 'main');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const again = (id) => onOrch('land', `w/${id}`, '--text', 'Checked it.');
  const finish = async (id) => {
    launched('orch', `w/${id}`);
    assert.equal((await onOrch('builder', 'start', `w/${id}`, '--kind', 'build')).code, 0);
    commit(treeOf(id), `${id}.txt`, 'built\n', `feat: work\n\nRefs: ${id}`);
    return onOrch('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', 'Checked it.');
  };
  return { repo, origin, finish, again };
}
const treeOf = (id) => at('kickflip', 'worktrees', 'orch', id);

test('builder done on a build that keeps a worktree finishes the card: it needs --text, closes the record, and the land that follows closes the card; a refused land leaves the build ready, saying why', async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  stubTests(worktree(), 'exit 1');
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const bare = await onOrch('builder', 'done', 'w/A1', '--text', 'Checked it.');
  assert.deepEqual([bare.code, bare.err], [1, `builder_done ends w/A1's build: pass \`"summary":"${SUMMARY_HINT}"\`\n`]);
  const untexted = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.deepEqual([untexted.code, untexted.err], [1, 'builder_done finishes w/A1: pass `"text":"<what you checked>"`, or `"next":"<what happens next>"` to stop without finishing\n']);
  const failed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(failed.code, 1);
  assert.match(failed.err, /^tests failed in .*; nothing merged\n\.kickflip\/test exited 1\n/);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), typeof record().done, itemOf().lane, itemOf().land.state], [main, 'string', undefined, 'verified']);
  assert.match(itemOf().land.refused, /^tests failed in /, "a session's own build has no session the board can resume");
  const line = threadOf().findLast((m) => m.line === 'land-failed');
  assert.match(line.text, /^Not merged: tests failed in .*; nothing merged$/);
  assert.match(line.detail, /^tests failed in .*; nothing merged\n\.kickflip\/test exited 1/, 'the whole refusal folds under it');

  assert.equal((await onOrch('builder', 'start', 'w/A1')).code, 0);
  stubTests(worktree());
  git(worktree(), 'commit', '--quiet', '-am', 'fix: fixed\n\nRefs: A1');
  // docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md: a grill open beside the build doesn't hold it.
  const grill = at('waves', 'w', 'agents', 'A1@grill-1.json');
  write(grill, { kind: 'grill', beside: true, started: new Date().toISOString() });
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built the work; left the docs out.', '--text', 'Checked it.', '--title', 'feat(board): the title');
  assert.equal(r.code, 0, r.err);
  assert.equal(git(repo, 'log', '-1', '--format=%s', 'main'), 'feat(board): the title');
  assert.equal(typeof read(grill).done, 'string', 'the finished task closes it');
  assert.ok(r.out.includes('\nA1: landed and done\n'), r.out);
  assert.equal(record().summary, 'Built the work; left the docs out.');
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.equal(itemOf().lane, 'done');
  assert.equal(typeof record().done, 'string');
  assert.equal(threadOf().at(-1).text, 'Checked it.');
  assert.equal(fs.existsSync(worktree()), false);
});

// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
test('a branch whose later commits changed the approach lands with the final --title and --body-file, handed off for its calls or not', async () => {
  const { repo } = pushBoard();
  const body = path.join(home, 'detail.md');
  write(body, '## Summary\n\nA button opens it.\n\n## Checked\n\nBy hand.\n');
  for (const [id, call] of [['A1', false], ['A2', true]]) {
    launched('orch', `w/${id}`);
    assert.equal((await onOrch('builder', 'start', `w/${id}`, '--kind', 'build')).code, 0);
    commit(treeOf(id), `${id}.txt`, 'link\n', 'feat: a link\n\nA link opens it.');
    commit(treeOf(id), `${id}.txt`, 'button\n', 'fix: a button in its place\n\nThe owner asked.');
    if (call) assert.equal((await onOrch('builder', 'call', `w/${id}`, 'Kept the old colour')).code, 0);
    const done = (title) => onOrch('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', 'Checked it.', '--title', title, '--body-file', body);
    const refused = await done('A button');
    assert.equal(refused.code, 1);
    assert.match(refused.err, /^`title` "A button" isn't "<type>\(<scope>\): <summary>"/);
    const r = await done('feat: a button');
    assert.equal(r.code, 0, r.err);
    if (call) {
      const verified = await onOrch('builder', 'verified', `w/${id}`);
      assert.equal(verified.code, 0, verified.err);
    }
    assert.equal(git(repo, 'log', '-1', '--format=%B', 'main'), 'feat: a button\n\nA button opens it.');
  }
});

// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
test("a build that hands back its judgment calls needs a summary too, which its record keeps for the thread; a helper's done takes none", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--agent', 'lint')).code, 0);
  const helper = await onOrch('builder', 'done', 'w/A1', '--agent', 'lint', '--summary', 'Linted.');
  assert.match(helper.err, /--summary goes on the build's own done/);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--agent', 'lint')).code, 0);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const bare = await onOrch('builder', 'done', 'w/A1');
  assert.deepEqual([bare.code, bare.err], [1, `builder_done ends w/A1's build: pass \`"summary":"${SUMMARY_HINT}"\`\n`]);
  assert.equal(record().done, undefined);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', '  ')).code, 1, 'a blank summary is none');
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Renamed the footer.\nLeft the header as it was.');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^handed back: /m);
  assert.deepEqual([record().summary, typeof record().done], ['Renamed the footer.\nLeft the header as it was.', 'string']);
});

test("builder done --next on a build stops it without finishing, an --agent helper's done only stops its own record, and the main build's done refuses while a helper is still open", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--agent', 'lint')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const busy = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.deepEqual([busy.code, busy.err], [1, 'builder done would finish w/A1 while agent lint is still open; run builder done w/A1 --agent lint first\n']);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--agent', 'lint')).code, 0);
  const stopped = await onOrch('builder', 'done', 'w/A1', '--next', 'Check the build');
  assert.equal(stopped.code, 0, stopped.err);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), typeof record().done, itemOf().next], [main, 'string', 'Check the build']);
});

// docs/adr/2026-11-16-1915-the-hub-status-opens-the-load-sheet-at-any-load-collapsed.md: a build's done refuses while a
// process it started runs detached in its worktree, naming it, and goes on once it ends. Orphans go to launchd, pid 1,
// on a Mac; elsewhere a subreaper may take them.
test("builder done refuses while a process the build left detached in its worktree still runs, naming it, and goes on once it's stopped", { skip: process.platform !== 'darwin' }, async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  // The shell exits at once, leaving its child to launchd; the child ends with this test at the latest. The child keeps
  // the shell's stdout, so the pipe's end is the child's.
  const sh = spawn('sh', ['-c', 'node -e "$0" & echo $!', untilTestEnds()], { cwd: worktree(), stdio: ['ignore', 'pipe', 'ignore'] });
  const ended = once(sh.stdout, 'end');
  const exited = once(sh, 'exit');
  const [pid] = await once(sh.stdout, 'data');
  await exited;
  const left = Number(String(pid).trim());
  assert.ok(left > 0);
  const refused = await onOrch('builder', 'done', 'w/A1', '--next', 'Check the build');
  assert.equal(refused.code, 1);
  assert.match(refused.err, new RegExp(`^builder done refuses while w/A1's build leaves processes running detached: ${left} node -e`));
  assert.match(refused.err, new RegExp(`Stop them \\(kill ${left}\\) and run builder done again\\.\\n$`));
  assert.equal(record().done, undefined);
  process.kill(left);
  await ended;
  const stopped = await onOrch('builder', 'done', 'w/A1', '--next', 'Check the build');
  assert.equal(stopped.code, 0, stopped.err);
});

// docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md
// docs/adr/2026-12-22-1056-a-land-always-pushes-its-base-branch.md
test('a finish on a local board pushes its branch to origin with no setting for it; with no origin it lands and closes, pushing nothing', async () => {
  const { repo, origin, finish } = pushBoard();
  const pushed = await finish('A1');
  assert.equal(pushed.code, 0, pushed.err);
  assert.ok(pushed.out.includes('\npushed main to origin\n'), pushed.out);
  assert.equal(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'));
  assert.deepEqual([fs.existsSync(treeOf('A1')), itemOf('A1').lane], [false, 'done']);
  assert.equal(threadOf('A1').at(-1).text, 'Fast-forwarded and pushed main to origin');

  git(repo, 'remote', 'remove', 'origin');
  const local = await finish('A2');
  assert.equal(local.code, 0, local.err);
  assert.ok(!local.out.includes('origin'), local.out);
  assert.equal(git(repo, 'show', 'main:A2.txt'), 'built');
  assert.deepEqual([fs.existsSync(treeOf('A2')), itemOf('A2').lane, itemOf('A2').landed_sha], [false, 'done', git(repo, 'rev-parse', 'main')]);
  assert.deepEqual(threadOf('A2').filter((m) => ['pushed', 'push-failed'].includes(m.line)), []);
});

// docs/adr/2026-12-22-1056-a-land-always-pushes-its-base-branch.md
test("a land over commits the owner made and hadn't pushed takes them to origin, and its push line says how many", async () => {
  const { repo, origin, finish } = pushBoard();
  commit(repo, 'mine.txt', 'by hand\n');
  commit(repo, 'mine-too.txt', 'by hand\n');
  const r = await finish('A1');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\npushed main to origin with 2 unpushed commits\n'), r.out);
  assert.equal(threadOf('A1').at(-1).text, 'Fast-forwarded and pushed main to origin with 2 unpushed commits');
  assert.equal(git(origin, 'show', 'main:mine.txt'), 'by hand');
  assert.equal((await finish('A2')).code, 0);
  assert.equal(threadOf('A2').at(-1).text, 'Fast-forwarded and pushed main to origin', 'the next land has only its own');
});

test('a push that fails refuses the finish with its reason and keeps the worktree, and finishing again pushes and closes without testing again', async () => {
  const { repo, origin, finish, again: landAgain } = pushBoard();
  git(repo, 'remote', 'set-url', 'origin', path.join(home, 'gone.git'));
  const failed = await finish('A1');
  assert.equal(failed.code, 1);
  assert.match(failed.err, /^main didn't reach origin: .+; its worktree is kept, and finishing again pushes main without testing again\n$/);
  const line = threadOf('A1').at(-1);
  assert.match(line.text, /^Merged, but main didn't reach origin: fatal: .*gone\.git' does not appear to be a git repository$/);
  assert.deepEqual([line.fold, line.reason], [true, itemOf('A1').land.error]);
  assert.match(line.detail, /^fatal: .*\nfatal: Could not read from remote repository\./, "git's whole error folds under it");
  assert.deepEqual([fs.existsSync(treeOf('A1')), itemOf('A1').lane, typeof record('A1').done], [true, 'progress', 'string']);
  assert.deepEqual([itemOf('A1').land.state, itemOf('A1').land.base], ['unpushed', 'main']);
  assert.ok(itemOf('A1').land.error, "it keeps git's reason");
  const landed = git(repo, 'rev-parse', 'main');
  assert.equal(landed, git(treeOf('A1'), 'rev-parse', 'HEAD'), 'main was fast-forwarded');

  git(repo, 'remote', 'set-url', 'origin', origin);
  const again = await landAgain('A1');
  assert.equal(again.code, 0, again.err);
  assert.ok(again.out.includes('is on main already, tested; finishing its land\n'), again.out);
  assert.doesNotMatch(again.out, /testing with/);
  assert.ok(again.out.includes('\npushed main to origin\n'), again.out);
  assert.deepEqual([git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main')], [landed, landed]);
  assert.deepEqual([fs.existsSync(treeOf('A1')), itemOf('A1').lane, itemOf('A1').landed_sha], [false, 'done', landed]);
});

// docs/adr/2026-12-22-0600-a-land-pushes-its-commit-not-its-branch.md
test("a pull that resets the branch to origin's between a land's fast-forward and its push can't keep the commit from origin", async (t) => {
  const { repo, origin, finish } = pushBoard();
  const before = git(repo, 'rev-parse', 'main');
  // A git that runs the pull's reset (hub/try.mjs resetBranch) ahead of the land's push.
  const shim = path.join(home, 'shim');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  write(path.join(shim, 'git'), '');
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase " $* " in *" push "*) ${real} -C '${repo}' checkout --quiet --force -B main refs/remotes/origin/main;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(path.join(shim, 'git'), 0o755);
  const PATH = process.env.PATH;
  t.after(() => { process.env.PATH = PATH; });
  process.env.PATH = `${shim}${path.delimiter}${PATH}`;

  const r = await finish('A1');
  assert.equal(r.code, 0, r.err);
  const landed = itemOf('A1').landed_sha;
  assert.notEqual(landed, before);
  assert.equal(git(origin, 'rev-parse', 'main'), landed);
});

test('a land killed after its fast-forward, before its push, is finished by the next finish', async () => {
  const { repo, origin, finish } = pushBoard();
  heldBoard();
  assert.equal((await finish('A1')).code, 0);
  // What a land killed there leaves: main at the tested commit, the rest as it was.
  git(repo, 'merge', '--quiet', '--ff-only', itemOf('A1').merge_ready.branch);
  const landed = git(repo, 'rev-parse', 'main');
  assert.notEqual(git(origin, 'rev-parse', 'main'), landed);
  tapMerge();
  const again = await onOrch('merge', 'w/A1');
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /testing with/);
  assert.deepEqual([git(origin, 'rev-parse', 'main'), fs.existsSync(treeOf('A1')), itemOf('A1').lane], [landed, false, 'done']);
});

test("a later land's push takes a kept land's commit to origin with its own, and that card's finish then closes it", async () => {
  const { repo, origin, finish, again: landAgain } = pushBoard();
  git(repo, 'remote', 'set-url', 'origin', path.join(home, 'gone.git'));
  assert.equal((await finish('A1')).code, 1);
  git(repo, 'remote', 'set-url', 'origin', origin);
  assert.equal((await finish('A2')).code, 0);
  const tip = git(repo, 'rev-parse', 'main');
  const again = await landAgain('A1');
  assert.equal(again.code, 0, again.err);
  assert.deepEqual([git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), itemOf('A1').lane], [tip, tip, 'done']);
});

test("a verified card whose land stopped before origin had it reads the fault with its reason until its push", async (t) => {
  onHome(t);
  const { repo, origin, finish } = pushBoard();
  git(repo, 'remote', 'set-url', 'origin', path.join(home, 'gone.git'));
  assert.equal((await finish('A1')).code, 1);
  const file = at('waves', 'w', 'agents', 'A1.json');
  const now = new Date().toISOString();
  write(file, { ...record('A1'), done: now, handed_back: now, verified: { at: now } });
  const { builtCards } = await import('./snapshot.mjs');
  const { settleLand } = await import('./land-moves.mjs');
  const { landable } = await import('./landable.mjs');
  const settled = async () => { await settleLand(site('orch'), 'w/A1'); return (await builtCards(site('orch'))).get('w/A1'); };
  const kept = await settled();
  assert.deepEqual([itemOf('A1').land.state, kept.land.state, kept.land.hold, kept.landLine.tone], ['unpushed', 'unpushed', null, 'danger']);
  assert.match(kept.landLine.words, /^main didn't reach origin: .*gone\.git/);
  assert.deepEqual((await landable(site('orch'))).map((c) => [c.key, c.skip]), [['w/A1', null]], 'its lander still launches');

  git(repo, 'push', '--quiet', origin, 'main');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  const pushed = await settled();
  assert.deepEqual([pushed.land.state, pushed.landLine.tone], ['verified', 'live'], 'on origin, it is no unpushed land');
});

// docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md
test('a land killed after its push, before its close, keeps its worktree and the next finish closes it', async () => {
  const { repo, origin, finish } = pushBoard();
  heldBoard();
  assert.equal((await finish('A1')).code, 0);
  git(repo, 'merge', '--quiet', '--ff-only', itemOf('A1').merge_ready.branch);
  git(repo, 'push', '--quiet', 'origin', 'main');
  const landed = git(origin, 'rev-parse', 'main');
  tapMerge();
  const again = await onOrch('merge', 'w/A1');
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /testing with/);
  assert.deepEqual([itemOf('A1').lane, itemOf('A1').landed_sha, fs.existsSync(treeOf('A1'))], ['done', landed, false]);
});

test('a land from builder done, its builder still live, removes its own worktree, branch and tested ref, and keeps its live helper\'s', async (t) => {
  onHome(t);
  const { repo, finish } = pushBoard();
  const { launchLives } = await import('./headless.mjs');
  const done = await finish('A1');
  assert.equal(done.code, 0, done.err);
  assert.equal(launchLives(site('orch'), 'w/A1'), true);
  assert.deepEqual([itemOf('A1').lane, fs.existsSync(treeOf('A1'))], ['done', false]);
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/kickflip'), 'refs/heads/main');
  assert.deepEqual(threadOf('A1').filter((l) => l.line === 'worktree-kept'), []);

  launched('orch', 'w/A2');
  assert.equal((await onOrch('builder', 'start', 'w/A2', '--kind', 'build')).code, 0);
  commit(treeOf('A2'), 'A2.txt', 'built\n', 'feat: work\n\nRefs: A2');
  const helper = at('kickflip', 'worktrees', 'orch', 'A2-tests');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A2-tests', helper, 'main');
  write(at('waves', 'w', 'agents', 'A2@tests.json'), { kind: 'helper', started: new Date().toISOString(), done: new Date().toISOString(), worktree: { path: helper, branch: 'A2-tests', repo } });
  const both = await onOrch('builder', 'done', 'w/A2', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(both.code, 0, both.err);
  assert.deepEqual([itemOf('A2').lane, fs.existsSync(treeOf('A2')), fs.existsSync(helper)], ['done', false, true]);
  assert.deepEqual(threadOf('A2').filter((l) => l.line === 'worktree-kept').map((l) => l.text), ['Kept its worktree, removed in 14 days: its build was still running, on branch A2-tests']);
});

test("a land whose worktree can't be removed is Done all the same, with a worktree-kept line, and the hub's sweep takes the worktree", async (t) => {
  onHome(t);
  const { repo, finish } = pushBoard();
  heldBoard();
  assert.equal((await finish('A1')).code, 0);
  git(repo, 'worktree', 'lock', treeOf('A1'));
  fs.rmSync(site('orch', 'data', 'launches'), { recursive: true });
  tapMerge();
  const landed = await onOrch('merge', 'w/A1');
  assert.equal(landed.code, 0, landed.err);
  assert.deepEqual([itemOf('A1').lane, fs.existsSync(treeOf('A1'))], ['done', true]);
  assert.match(threadOf('A1').find((l) => l.line === 'worktree-kept').text, /^Kept its worktree, removed in 14 days: git could not remove it/);
  git(repo, 'worktree', 'unlock', treeOf('A1'));
  const { sweepLeftovers } = await import('../hub/leftovers.mjs');
  assert.deepEqual((await sweepLeftovers()).worktrees, [treeOf('A1')]);
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/kickflip'), 'refs/heads/main');
});

test("a tapped Merge whose push fails says so once and waits for its Merge again", async () => {
  const { repo, finish } = pushBoard();
  heldBoard();
  assert.equal((await finish('A1')).code, 0);
  git(repo, 'remote', 'set-url', 'origin', path.join(home, 'gone.git'));
  tapMerge();
  assert.equal((await onOrch('merge', 'w/A1')).code, 1);
  assert.deepEqual(threadOf().filter((l) => ['push-failed', 'land-failed'].includes(l.line)).map((l) => l.line), ['push-failed']);
  assert.deepEqual([itemOf().lane, fs.existsSync(treeOf('A1'))], ['review', true]);
});

// docs/adr/2026-11-18-1400-a-wait-line-goes-quiet-when-its-wait-is-over.md
test('a Merge that waits behind another land ends its waiting line as it gets its turn, before its own commit', async (t) => {
  onHome(t);
  const { repo, finish } = pushBoard();
  heldBoard();
  assert.equal((await finish('A1')).code, 0);
  // The thread as it read when the land moved main.
  const atCommit = path.join(home, 'thread-at-commit.jsonl');
  const thread = site('orch', 'data', 'threads', 'w__A1.jsonl');
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'post-merge'), `#!/bin/sh\ncp '${thread}' '${atCommit}'\n`, { mode: 0o755 });
  tapMerge();
  let release;
  const other = holdingLandLock('#210', () => new Promise((r) => { release = r; }));
  let over = false;
  const merging = onOrch('merge', 'w/A1').finally(() => { over = true; });
  // Until the Merge says it waits for the other land.
  while (!over && !threadOf().some((l) => l.line === 'land-waiting')) await new Promise(setImmediate);
  release();
  const [, merged] = await Promise.all([other, merging]);
  assert.equal(merged.code, 0, merged.err);
  const seen = lines(atCommit);
  const waiting = seen.find((l) => l.line === 'land-waiting');
  assert.deepEqual(seen.filter((l) => l.kind === 'wait-over').map((l) => l.of), [waiting.ts]);
});

test("builder verified on a handed-back build says the board lands it, and that land closes the card with its note", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const main = git(repo, 'rev-parse', 'main');
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.')).code, 0);
  assert.deepEqual([itemOf().lane, typeof record().handed_back, git(repo, 'rev-parse', 'main')], [undefined, 'string', main]);
  const r = await onOrch('builder', 'verified', 'w/A1', '--note', 'The old name holds.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.startsWith("A1: judgment calls verified; ready to land; the board lands it next, and its outcome comes as its thread line: item thread w/A1\n"), r.out);
  assert.ok(r.out.includes('\nA1: landed and done\n'), r.out);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.equal(itemOf().lane, 'done');
  assert.equal(threadOf().at(-1).text, 'The old name holds.');
});

// docs/adr/2026-12-01-2240-a-page-change-waits-for-its-final-visual-before-it-lands.md
test("builder done with no calls on a build that changes the page hands back for the orchestrator's check, and builder verified lands it; a change off the page lands as before", async () => {
  const repo = scratchRepo();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'fix: one', phase: 'ready' }, { id: 'A2', title: 'fix: two', phase: 'ready' }, { id: 'A3', title: 'fix: three', phase: 'ready' }] });
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'board/public/style.css', 'a { color: red; }\n', 'fix: red links\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Made links red.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^it changes the page, so the orchestrator checks it before it lands: board\/public\/style\.css\nhanded off: the board checks /m);
  assert.match(r.out, /^handed back: Next "Check the build, then run builder verified w\/A1"$/m);
  assert.deepEqual([itemOf().lane, typeof record().handed_back, git(repo, 'rev-parse', 'main'), itemOf().next], [undefined, 'string', main, 'Check the build, then run builder verified w/A1']);
  const verified = await onOrch('builder', 'verified', 'w/A1', '--note', 'The visual matches.');
  assert.equal(verified.code, 0, verified.err);
  assert.ok(verified.out.includes('\nA1: landed and done\n'), verified.out);
  assert.equal(itemOf().lane, 'done');

  assert.equal((await onOrch('builder', 'start', 'w/A2', '--worktree', '--repo', repo)).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', 'A2'), 'board/server.mjs', 'export {};\n', 'fix: server\n\nRefs: A2');
  const off = await onOrch('builder', 'done', 'w/A2', '--summary', 'Fixed the server.', '--text', 'Checked it.');
  assert.equal(off.code, 0, off.err);
  assert.ok(off.out.includes('\nA2: landed and done\n'), off.out);

  // A lander's done lands the page change its verification already let through.
  assert.equal((await onOrch('builder', 'start', 'w/A3', '--worktree', '--repo', repo, '--label', 'Lander')).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', 'A3'), 'board/public/app.js', 'export {};\n', 'fix: app\n\nRefs: A3');
  const landed = await onOrch('builder', 'done', 'w/A3', '--text', 'Landed it.');
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('\nA3: landed and done\n'), landed.out);
});

test("builder verified leaves a card handed back while one of its questions is open, and a land that is refused keeps the stamp and says why", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'shared/notes.md', 'branch\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.')).code, 0);
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [question('q1', { topic: 'item:w/A1' })] });
  const waits = await onOrch('builder', 'verified', 'w/A1');
  assert.deepEqual([waits.code, waits.err], [0, '']);
  assert.equal(waits.out, "A1: judgment calls verified\nA1 finishes once the owner answers q1\n");
  assert.deepEqual([itemOf().lane, typeof record().handed_back, typeof record().verified.at], [undefined, 'string', 'string']);

  write(site('orch', 'data', 'owner.json'), { topics: [], items: [] });
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--dispatch', '--kind', 'claude')).code, 0);
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old colour')).code, 0);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.')).code, 0);
  commit(repo, 'shared/notes.md', 'main\n');
  const main = git(repo, 'rev-parse', 'main');
  const failed = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(failed.code, 1);
  const conflict = `rebasing me/orch/a1 onto main conflicts in shared/notes.md; resolve it in ${worktree()} and land again`;
  assert.equal(failed.err, `${conflict}\n`);
  assert.deepEqual([itemOf().lane, typeof record().handed_back, git(repo, 'rev-parse', 'main'), (await onOrch('builder', 'calls', 'w/A1')).out.includes('\nverified ')], ['progress', 'string', main, true]);
  assert.equal(record().rerun, undefined, 'a session\'s own build has no session the board can resume');

  // docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md: a build the board launched resumes its builder with
  // what the land hit, and stays verified.
  const file = at('waves', 'w', 'agents', 'A1.json');
  write(file, { ...record(), session: { id: 's9', pid: null, log: 's9.log' }, calls: [...record().calls, { at: new Date().toISOString(), text: 'Kept the old size' }] });
  const resumes = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(resumes.code, 1, resumes.out);
  assert.equal(resumes.err, `${conflict}\nThe board resumes its builder with that.\n`);
  assert.deepEqual([record().rerun.text, newsOf(record()), typeof record().verified.at], [`Its merge failed: ${conflict}`, [['land', conflict]], 'string']);
});

// A verified build with nothing to land, its card In Progress as the board settled it, whose build record keeps the
// session the board launched.
async function handedBackEmpty(repo) {
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Measured it; nothing to change')).code, 0);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Wrote the report.')).code, 0);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  const waves = read(at('waves', 'w', 'wave.json'));
  write(at('waves', 'w', 'wave.json'), { ...waves, items: waves.items.map((i) => (i.id === 'A1' ? { ...i, lane: 'progress' } : i)) });
}

// docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md
test("builder verified on a handed-back build with no commits waits In Review for the owner's Done, its builder closed and its worktree kept", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const main = git(repo, 'rev-parse', 'main');
  await handedBackEmpty(repo);
  const r = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: nothing to land; waits In Review for the owner's Done$/m);
  assert.deepEqual([typeof record().done, record().handed_back, record().rerun, itemOf().lane, itemOf().next], ['string', undefined, undefined, 'review', undefined]);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), fs.existsSync(worktree())], [main, true]);
  assert.equal(threadOf().filter((l) => l.line === 'nothing-landed').length, 1);

  const { builtCards } = await import('./snapshot.mjs');
  const card = async () => (await builtCards(site('orch'))).get('w/A1');
  const waiting = await card();
  assert.deepEqual([waiting.lane, waiting.waitsOn, waiting.action?.kind, waiting.next, waiting.waits, waiting.finished], ['review', 'owner', 'close', 'Done', [], false]);
  const again = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(again.code, 1, 'no calls wait is left to verify');

  const { recordOwnerTap } = await import('./store.mjs');
  await recordOwnerTap(site('orch'), 'card-done', { key: 'w/A1' });
  assert.deepEqual([itemOf().lane, itemOf().nothing_landed_at, fs.existsSync(worktree())], ['done', undefined, false]);
});

test("a build's start ends a nothing-to-land card's wait for the owner's Done", async () => {
  const repo = scratchRepo();
  await handedBackEmpty(repo);
  assert.equal((await onOrch('builder', 'verified', 'w/A1')).code, 0);
  assert.equal(typeof itemOf().nothing_landed_at, 'string');
  launched('orch', 'w/A1');
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  assert.deepEqual([itemOf().lane, itemOf().nothing_landed_at], ['progress', undefined]);
});

test("a lander's builder done on a verified build with nothing to land waits the same way, and an unverified one is refused", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  const done = () => onOrch('builder', 'done', 'w/A1', '--summary', 'Looked.', '--text', 'Checked it.');
  const unverified = await done();
  assert.equal(unverified.code, 1, unverified.out);
  assert.match(unverified.err, /nothing to land\n$/);
  assert.equal(record().done, undefined);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), verified: { at: new Date().toISOString() } });
  const r = await done();
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([typeof record().done, itemOf().lane, typeof itemOf().nothing_landed_at], ['string', 'review', 'string']);
});

// docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md
test("a failed land's resume mark is on disk before its landing marker goes, so no tick sees the build neither landing nor marked", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  const items = read(at('waves', 'w', 'wave.json'));
  write(at('waves', 'w', 'wave.json'), { ...items, items: items.items.map((i) => (i.id === 'A1' ? { ...i, lane: 'progress' } : i)) });
  const seen = [];
  const rmSync = fs.rmSync;
  t.mock.method(fs, 'rmSync', (file, ...rest) => {
    if (String(file).includes(`${path.sep}landing${path.sep}`)) seen.push(record().rerun?.text ?? null);
    return rmSync(file, ...rest);
  });
  assert.match((await finishWith(failing())).err, /^tests failed in /);
  assert.equal(seen.length, 1, 'the landing marker went once');
  assert.match(seen[0], /^Its merge failed: tests failed in /);
});

test("with Auto-merge off, builder done on a local board verifies the build and holds it for the owner's Merge; merge after the tap rebases onto main as it is, lands it, closes the card and pushes main", async () => {
  const repo = scratchRepo();
  heldBoard();
  const origin = path.join(home, 'origin.git');
  git(home, 'init', '--quiet', '--bare', origin);
  // docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md: a push otherwise starts one in origin.
  git(origin, 'config', 'maintenance.auto', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '--quiet', 'origin', 'main');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const main = git(repo, 'rev-parse', 'main');
  const held = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(held.code, 0, held.err);
  assert.ok(held.out.includes('\nA1: verified; waits for your Merge\n'), held.out);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), itemOf().lane, itemOf().merge_ready.branch, typeof record().done], [main, 'review', 'me/orch/a1', 'string']);
  assert.equal(threadOf().at(-1).text, 'Checked it.');
  assert.equal(fs.existsSync(worktree()), true);

  const untapped = await onOrch('merge', 'w/A1');
  assert.deepEqual([untapped.code, untapped.err], [1, "w/A1 isn't waiting on a Merge tap\n"]);
  commit(repo, 'later.txt', 'main moved\n');
  tapMerge();
  const merged = await onOrch('merge', 'w/A1');
  assert.equal(merged.code, 0, merged.err);
  assert.ok(merged.out.includes('\nA1: landed and done\n'), merged.out);
  assert.ok(merged.out.includes('\npushed main to origin with 1 unpushed commit\n'), merged.out);
  assert.equal(git(repo, 'show', 'main:work.txt'), 'built');
  assert.equal(git(repo, 'show', 'main:later.txt'), 'main moved');
  assert.equal(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'));
  assert.deepEqual([itemOf().lane, itemOf().merge_ready], ['done', undefined]);
  assert.deepEqual(threadOf().slice(-2).map((m) => m.text), ['Merged into main on your Merge', 'Fast-forwarded and pushed main to origin with 1 unpushed commit']);
  assert.equal(fs.existsSync(worktree()), false);
});

// Whether a fake claude has written its whole line to file: the file exists, empty, a moment before.
const wroteRun = (file) => fs.existsSync(file) && fs.readFileSync(file, 'utf8').endsWith('\n');

test('a tapped Merge whose rebase conflicts launches a headless lander, and the lander finishes it onto main with no second tap', async () => {
  const repo = scratchRepo();
  heldBoard();
  const seen = path.join(home, 'claude-runs.jsonl');
  const fake = path.join(home, 'claude');
  fs.writeFileSync(fake, `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
  fs.chmodSync(fake, 0o755);
  const env = { KICKFLIP_CLAUDE: fake };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  // The build's run ended, so its launch is the lander's to take.
  fs.rmSync(site('orch', 'data', 'launches'), { recursive: true });
  commit(worktree(), 'shared/notes.md', 'branch\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);
  commit(repo, 'shared/notes.md', 'main\n');
  const main = git(repo, 'rev-parse', 'main');
  tapMerge();
  const failed = await b('merge', 'w/A1');
  assert.equal(failed.code, 1);
  assert.match(failed.err, /^rebasing me\/orch\/a1 onto main conflicts in shared\/notes\.md/);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  assert.deepEqual(threadOf().slice(-1).map((m) => m.text), [
    'Not merged yet: rebase conflicts',
  ]);
  await until(() => wroteRun(seen), 'the lander runs');
  assert.match(fs.readFileSync(seen, 'utf8'), /You are the headless lander for task A1/);

  // The lander resolves the conflict and finishes; the tap was the go.
  const lander = await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander');
  assert.equal(lander.code, 0, lander.err);
  git(worktree(), 'reset', '--quiet', '--hard', 'main');
  commit(worktree(), 'work.txt', 'built on main\n', 'feat: work, kept main\n\nRefs: A1');
  const landed = await b('builder', 'done', 'w/A1', '--text', 'Resolved it.');
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('\nA1: landed and done\n'), landed.out);
  assert.equal(itemOf().lane, 'done');
});

// docs/adr/2026-11-09-1500-a-builder-resumes-to-land-its-own-conflict.md
test("a tapped Merge whose rebase conflicts resumes the card's builder session, in its worktree, with the lander's brief, and says so in the thread", async () => {
  const repo = scratchRepo();
  heldBoard();
  const seen = path.join(home, 'claude-runs.jsonl');
  const fake = path.join(home, 'claude');
  fs.writeFileSync(fake, `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
  fs.chmodSync(fake, 0o755);
  const env = { KICKFLIP_CLAUDE: fake };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'shared/notes.md', 'branch\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);
  fs.rmSync(site('orch', 'data', 'launches'), { recursive: true });
  const file = at('waves', 'w', 'agents', 'A1.json');
  write(file, { ...read(file), session: { id: 'sess-1', pid: 1, log: 'builder.log', at: new Date().toISOString() } });
  commit(repo, 'shared/notes.md', 'main\n');
  tapMerge();
  assert.equal((await b('merge', 'w/A1')).code, 1);
  await until(() => wroteRun(seen), 'the builder resumes');
  const [args] = fs.readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(args.slice(0, 2), ['--resume', 'sess-1']);
  assert.match(args[3], /^The board resumes you, the builder of task A1/);
  assert.match(args[3], /rebasing me\/orch\/a1 onto main conflicts in shared\/notes\.md/);
});

test("a tapped Merge refused for a reason no lander fixes says why in the thread and leaves the card waiting for its Merge", async () => {
  const repo = scratchRepo();
  heldBoard();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);
  git(repo, 'switch', '--quiet', '-c', 'elsewhere');
  tapMerge();
  const failed = await onOrch('merge', 'w/A1');
  assert.equal(failed.code, 1);
  assert.equal(threadOf().at(-1).line, 'land-failed');
  assert.match(threadOf().at(-1).text, /^Not merged: \S+ is[^.]*$/);
  assert.deepEqual([itemOf().lane, itemOf().merge_ready.branch], ['review', 'me/orch/a1']);
});

test("a finished helper that started after the main build never stands for the card: builder verified lands the main worktree, and one that can't land says why", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const helper = at('waves', 'w', 'agents', 'A1@page-tests.json');
  write(helper, { started: new Date(Date.now() + 60_000).toISOString(), done: new Date(Date.now() + 120_000).toISOString(), kind: 'helper', label: 'page-tests', worktree: { path: path.join(home, 'gone', 'A1-page-tests'), branch: 'A1-page-tests', repo } });
  const main = git(repo, 'rev-parse', 'main');
  const done = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /^handed back: /m);
  assert.equal(typeof record().handed_back, 'string');
  const r = await onOrch('builder', 'verified', 'w/A1', '--note', 'Checked.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: landed and done\n'), r.out);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.equal(itemOf().lane, 'done');
});

test("builder verified names why it didn't land when the build hasn't handed back", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const r = await onOrch('builder', 'verified', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "A1: judgment calls verified; A1 didn't land: the build hasn't handed back; run builder done first\n");
});
