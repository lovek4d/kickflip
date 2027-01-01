// [Each land behaviour is tested at one seam](../docs/adr/2026-12-22-0620-each-land-behaviour-is-tested-at-one-seam.md)
// What a land does to the branch and to main, through land.mjs landInTurn with real git and a scripted test run: what it
// refuses, its squash and message, and its rebase. land-queue.test.mjs holds its turn, a moved main and what is tested
// once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { landInTurn } from './land.mjs';
import { at, commit, failing, git, onHome, passing, scratchRepo, worktree, write } from './board-fixture.mjs';

// The scratch repo with a worktree on branch A1, and land(opts), which lands it as a card's with no ticket (opts.title
// the builder's --title), answering what it said.
function built(t) {
  onHome(t);
  const repo = scratchRepo();
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', worktree(), 'main');
  /** @param {{title?: string, tests?: {runTests: any}}} [opts] */
  const land = async ({ title, tests = passing() } = {}) => {
    const said = [];
    const card = { refs: [], ticket: null, cites: () => null };
    await landInTurn({ path: worktree(), branch: 'A1', repo, base: 'main', ref: 'A1', title, commit: card }, { say: (line) => said.push(line), ...tests });
    return said;
  };
  // The land refused with message, main and the branch left as they were and the worktree clean.
  const refuses = async (message, opts) => {
    const now = () => [git(repo, 'rev-parse', 'main'), git(repo, 'rev-parse', 'A1')];
    const before = now();
    await assert.rejects(land(opts), { message });
    assert.deepEqual([...now(), git(worktree(), 'symbolic-ref', '--short', 'HEAD')], [...before, 'A1']);
  };
  return { repo, land, refuses, head: (ref = 'HEAD') => git(worktree(), 'rev-parse', ref), landed: () => git(repo, 'log', '-1', '--format=%B', 'main') };
}
// A commit in the worktree with message as it is written, "#" lines kept. → its short name
const say = (message, ...more) => {
  write(path.join(worktree(), 'card.txt'), message || 'x');
  git(worktree(), 'add', '-A');
  git(worktree(), '-c', 'core.commentChar=;', 'commit', '--quiet', ...more, '-m', message);
  return git(worktree(), 'rev-parse', '--short', 'HEAD');
};

test('a land refuses a branch with no commits beyond main, or whose commits change nothing, before it reaches the land lock', async (t) => {
  const { refuses } = built(t);
  const lock = at('kickflip', 'land.lock');
  write(lock, { card: 'B2', pid: process.pid, at: '2026-11-02T10:00:00.000Z' });
  await refuses('A1 has no commits beyond main; nothing to land');
  commit(worktree(), 'gone.txt', 'gone\n', 'feat: gone');
  git(worktree(), 'rm', '--quiet', 'gone.txt');
  git(worktree(), 'commit', '--quiet', '-m', 'drop it');
  await refuses("A1's commits change nothing beyond main; nothing to land");
  assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).card, 'B2');
});

test('a land refuses a worktree with uncommitted changes, and one whose tests fail', async (t) => {
  const { refuses } = built(t);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work');
  await refuses(`tests failed in ${worktree()} (1 failing); nothing merged\nwork breaks`, { tests: failing() });
  write(path.join(worktree(), 'work.txt'), 'more\n');
  await refuses(`${worktree()} has uncommitted changes; commit them there first`);
  assert.equal(fs.readFileSync(path.join(worktree(), 'work.txt'), 'utf8'), 'more\n');
});

test('a land refuses a new ADR named with a number instead of a timestamp, naming it and the name to use; numbered ADRs already on main pass', async (t) => {
  const { repo, land, refuses } = built(t);
  commit(repo, 'docs/adr/0007-old.md', '# Old\n');
  commit(worktree(), 'docs/adr/2026-11-03-1111-fine.md', '# Fine\n', 'docs: decide');
  commit(worktree(), 'docs/adr/0008-numbered-again.md', '# Numbered again\n');
  await refuses('land: docs/adr/0008-numbered-again.md is named with a number; name it docs/adr/YYYY-MM-DD-HHMM-numbered-again.md, the time you wrote it, and land again');
  git(worktree(), 'mv', 'docs/adr/0008-numbered-again.md', 'docs/adr/2026-11-03-1112-numbered-again.md');
  git(worktree(), 'commit', '--quiet', '-m', 'name it by time');
  await land();
  assert.deepEqual(fs.readdirSync(path.join(repo, 'docs', 'adr')).sort(), ['0007-old.md', '2026-11-03-1111-fine.md', '2026-11-03-1112-numbered-again.md']);
});

// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
test("a card's land refuses a message whose subject isn't Conventional, runs past 100 characters or is empty, or that still holds a \"# Conflicts:\" note, naming the commit it comes from", async (t) => {
  const { refuses } = built(t);
  const again = () => git(worktree(), 'reset', '--quiet', '--hard', 'main');
  for (const subject of ['A1: the old form', 'feature(board): x']) {
    const c = say(`${subject}\n\nRefs: A1`);
    await refuses(`land: commit ${c} "${subject}" isn't "<type>(<scope>): <summary>" with the type one of feat, fix, refactor, docs, test, chore, perf, build, ci, style, revert and a lowercase scope or a comma list of them; reword it to the commit standard and land again`);
    again();
  }
  const long = `feat(board): ${'x'.repeat(88)}`;
  const past = say(`${long}\n\nRefs: A1`);
  await refuses(`land: commit ${past} "${long}" is 101 characters, over 100; reword it to the commit standard and land again`);
  again();
  const empty = say('', '--allow-empty-message', '--cleanup=verbatim');
  await refuses(`A1 has a commit with an empty subject (${empty}); reword it in ${worktree()} and land again`);
  again();
  const noted = say('fix: fine\n\nRefs: A1\nCo-Authored-By: X\n\n# Conflicts:\n#\tshared/notes.md');
  await refuses(`land: commit ${noted} "fix: fine" still holds a "# Conflicts:" note in its message; amend it out and land again`);
});

test("a land writes the trailer block: the card's Refs, none for a card with no ticket, then each Co-Authored-By, with no blank line between", async (t) => {
  const { land, landed } = built(t);
  say('fix(board)!: fine\n\nThe detail.\n\nRefs: A2\n\nCo-Authored-By: X');
  await land();
  assert.equal(landed(), 'fix(board)!: fine\n\nThe detail.\n\nCo-Authored-By: X');
});

// docs/adr/2026-11-11-2318-every-land-squashes-the-branch-into-one-commit.md
test("a land squashes the branch into one commit on main: --title else the first commit's subject, the first commit's detail, each Co-Authored-By once; a fix-up's and a helper merge's messages are dropped", async (t) => {
  const { repo, land, refuses, head, landed } = built(t);
  const main = git(repo, 'rev-parse', 'main');
  commit(worktree(), 'work.txt', 'built\n', 'feat(board): work\n\nThe detail.\n\nRefs: A1\n\nCo-Authored-By: Claude <c@x>');
  git(worktree(), 'switch', '--quiet', '-c', 'helper');
  commit(worktree(), 'helper.txt', 'helped\n', 'test: helper tests\n\nCo-Authored-By: Ann <ann@x>');
  git(worktree(), 'switch', '--quiet', 'A1');
  commit(worktree(), 'fix.txt', 'fixed\n', 'review fixes\n\nCo-Authored-By: Claude <c@x>');
  git(worktree(), 'merge', '--quiet', '--no-ff', '-m', 'chore: merge the tests helper branch', 'helper');
  const tree = head('HEAD^{tree}');
  await refuses(/^--title "Work" isn't "<type>\(<scope>\): <summary>".*; pass --title "<type>\(<scope>\): <summary>", at most 100 characters$/, { title: 'Work' });
  await land({ title: 'feat(board): the title' });
  assert.deepEqual([git(repo, 'rev-parse', 'main~1'), git(repo, 'rev-parse', 'main^{tree}')], [main, tree]);
  assert.equal(landed(), 'feat(board): the title\n\nThe detail.\n\nCo-Authored-By: Claude <c@x>\nCo-Authored-By: Ann <ann@x>');
});

test('a branch already one commit with the squash message lands as that commit, unrewritten', async (t) => {
  const { repo, land, head } = built(t);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nThe detail.\n\nCo-Authored-By: X');
  const tip = head();
  await land();
  assert.equal(git(repo, 'rev-parse', 'main'), tip);
});

test('a land rebased onto a main that moved keeps a message line starting with "#"', async (t) => {
  const { repo, land, landed } = built(t);
  say('feat: subject\n\n#7 starts this line.');
  commit(repo, 'shared/notes.md', 'b\n');
  const moved = git(repo, 'rev-parse', 'main');
  assert.equal((await land())[0], `rebased A1 onto main (${git(repo, 'rev-parse', '--short', moved)})`);
  assert.equal(landed(), 'feat: subject\n\n#7 starts this line.');
  assert.equal(git(repo, 'rev-parse', 'main~1'), moved);
});

test('a land refuses a rebase that conflicts, naming the files, and keeping them on the refusal, with the rebase undone', async (t) => {
  const { repo, refuses, land } = built(t);
  commit(worktree(), 'shared/notes.md', 'branch\n', 'feat: work');
  commit(repo, 'shared/notes.md', 'main\n');
  await refuses(`rebasing A1 onto main conflicts in shared/notes.md; resolve it in ${worktree()} and land again\nTo resolve it: \`git -c core.commentChar=';' rebase main\`, keep both sides' intent in each conflict, and \`git -c core.commentChar=';' rebase --continue\`.`);
  await assert.rejects(land(), { refusal: 'conflicts', hit: { base: 'main', files: ['shared/notes.md'] } });
  assert.equal(git(worktree(), 'status', '--porcelain'), '');
  assert.equal(fs.readFileSync(path.join(worktree(), 'shared', 'notes.md'), 'utf8'), 'branch\n');
});
