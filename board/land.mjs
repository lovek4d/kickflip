// A land: a checked worktree's branch squashed, rebased, tested and fast-forwarded into the live repo's base branch, in
// its turn on the host's land queue (land-queue.mjs), for `board.mjs land` (commands.mjs) and a finish (finish.mjs).
import fs from 'node:fs';
import { BoardError, landRefusal, nothingToLand } from './checks.mjs';
import { releaseVersion, squashMessage, subjectFault } from './commit-message.mjs';
import { checkRelease, landRelease } from './release.mjs';
import { refuseNumberedAdr } from './adr-names.mjs';
import { moveFolder, withFolder } from '../hub/base-worktree.mjs';
import { registerMergeDrivers } from '../shared/merge-drivers.mjs';
import { git } from './git.mjs';
import { resetCeilings } from './ceilings.mjs';
import { removeClosedWorktree, testedRef } from './worktree.mjs';
import { failingOnBase, passTests, repoRun, testTurn, untilHostEases } from './test-runs.mjs';
import { holdingLandLock } from './land-queue.mjs';

const fail = (msg) => { throw new BoardError(msg); };
const short = (repo, ref) => git(repo, 'rev-parse', '--short', ref).out;
// Where a land of tree goes (worktree.mjs builderRepo's lands): the folder it fast-forwards and the branch checked out
// there, onto, which is base itself but in a board's base worktree (hub/base-worktree.mjs). Messages name base. folder is
// the owner's folder that worktree came from, which the land moves forward on base after it.
/** @param {any} tree @returns {{repo: string, onto: string, folder?: string}} */
const landsIn = ({ repo, base, lands = { dir: repo, branch: base } }) => ({ repo: lands.dir, onto: lands.branch, folder: lands.folder });

// docs/adr/2026-11-11-2318-every-land-squashes-the-branch-into-one-commit.md
// The commits branch adds since it left base made one commit in the worktree dir, its message squashMessage's (with
// commit, the card's store.commitRefs: its ticket ending the subject and its Refs trailers; title the builder's
// --title), its author and date the branch's first commit's. Refuses, changing nothing, a message with an empty
// subject, one still holding the "# Conflicts:" note a `rebase --continue` under core.commentChar=';' keeps as message
// text, or on a card a subject off the commit standard
// (docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md) or a message citing a
// task key (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md),
// naming the first commit, where the subject and detail come from. A branch already one commit with that message is
// left as it is.
// [A land squashes under a release commit, and a kept body holds only while its commits do](../docs/adr/2026-12-15-1434-a-land-squashes-under-a-release-commit-and-a-kept-body-holds-only-while-its-commits-do.md):
// a branch holding a release commit ("chore(release): <version>", its newest one) squashes under that commit's message
// in place of the first's.
function squash(dir, repo, onto, branch, { base, commit, title }) {
  const from = git(repo, 'merge-base', onto, branch).out;
  const commits = git(repo, 'rev-list', '--reverse', `${from}..${branch}`).out.split('\n');
  const messageOf = (c) => git(repo, 'log', '-1', '--format=%B', c).out;
  const release = commits.findLast((c) => releaseVersion(git(repo, 'log', '-1', '--format=%s', c).out));
  const first = release ?? git(repo, 'rev-list', '--first-parent', '--reverse', `${from}..${branch}`).out.split('\n')[0];
  const message = squashMessage([first, ...commits.filter((c) => c !== first)].map(messageOf), { refs: commit?.refs, ticket: commit?.ticket, title, body: commit?.body });
  const subject = message.split('\n')[0];
  const named = `commit ${short(repo, first)} "${subject}"`;
  if (!subject) fail(`${branch} has a commit with an empty subject (${short(repo, first)}); reword it in ${dir} and land again`);
  if (/^# Conflicts:/m.test(message)) fail(`land: ${named} still holds a "# Conflicts:" note in its message; amend it out and land again`);
  const fault = commit && (subjectFault(subject) || commit.cites(message));
  if (fault) fail(`land: ${named} ${fault}; reword it to the commit standard and land again`);
  if (commits.length === 1 && messageOf(first) === message) return;
  if (git(repo, 'diff', '--quiet', from, branch).ok) nothingToLand(`${branch}'s commits change nothing beyond ${base}; nothing to land`);

  const [author, date] = git(repo, 'log', '-1', '--format=%an <%ae>%x00%aI', first).out.split('\0');
  const head = git(repo, 'rev-parse', branch).out;
  git(dir, 'reset', '--quiet', '--soft', from);
  const made = git(dir, 'commit', '--quiet', '--no-verify', '--cleanup=verbatim', `--author=${author}`, `--date=${date}`, '-m', message);
  if (!made.ok) {
    git(dir, 'reset', '--quiet', '--soft', head);
    fail(`squashing ${branch} into one commit failed: ${made.err}`);
  }
}

// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md
// A Merge upstream task's land in place of squash and the rebase: the branch, which merged upstream's tag (upstream.tag)
// and may have fixed things after, made one merge commit in the worktree dir whose parents are base and the tag's
// commit, so upstream's history stays reachable and the next release's merge starts from this tag. Its tree is the
// branch's, with what base gained since the branch left it merged in (git merge-tree); a conflict there is refused, naming
// the files. Its message is squashMessage's over the branch's own (first-parent) commits, titled upstream.title, the
// task's. A branch already that merge commit is left as it is.
function landUpstreamMerge(dir, repo, onto, branch, { base, commit }) {
  const { tag, title } = commit.upstream;
  const tagged = git(repo, 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`).out;
  if (!tagged) fail(`land: ${tag} isn't a tag in ${repo}; fetch it with git fetch upstream tag ${tag} and land again`);
  if (!git(repo, 'merge-base', '--is-ancestor', tagged, branch).ok) fail(`land: ${branch} hasn't merged ${tag}; run git merge ${tag} in ${dir} and land again`);
  const from = git(repo, 'merge-base', onto, branch).out;
  const own = git(repo, 'rev-list', '--first-parent', '--reverse', `${from}..${branch}`).out.split('\n').filter(Boolean);
  const message = squashMessage(own.map((c) => git(repo, 'log', '-1', '--format=%B', c).out), { refs: commit.refs, ticket: commit.ticket, title, body: commit.body });
  const fault = subjectFault(message.split('\n')[0]) || commit.cites(message);
  if (fault) fail(`land: the merge commit "${message.split('\n')[0]}" ${fault}; retitle the task and land again`);
  const head = git(repo, 'rev-parse', branch).out;
  const baseCommit = git(repo, 'rev-parse', onto).out;
  if (git(repo, 'log', '-1', '--format=%P', head).out === `${baseCommit} ${tagged}` && git(repo, 'log', '-1', '--format=%B', head).out === message) return;
  const merged = git(repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', onto, branch);
  if (!merged.ok) {
    const [, ...conflicted] = merged.out.split('\n').filter(Boolean);
    fail(`merging ${branch} with ${base} conflicts in ${conflicted.join(', ') || merged.err}; resolve it in ${dir} and land again`);
  }
  const made = git(dir, 'commit-tree', merged.out.split('\n')[0], '-p', baseCommit, '-p', tagged, '-m', message);
  if (!made.ok) fail(`making ${branch}'s merge commit failed: ${made.err}`);
  git(dir, 'reset', '--quiet', '--hard', made.out);
}

// The worktree dir's branch rebased onto onto (a ref in repo, which base names in messages) when it isn't on it yet, a
// land's own step and that of a hand-back that runs the whole set (finish.mjs testHandBack). A conflict is refused, naming the files, with the
// rebase undone; again is what the refusal tells the builder to run next.
export function rebaseOnto(dir, repo, onto, { branch, base, say = console.log, again }) {
  if (git(repo, 'merge-base', '--is-ancestor', onto, branch).ok) return;
  registerMergeDrivers(dir);
  const rebased = git(dir, 'rebase', '--quiet', onto);
  if (!rebased.ok) {
    const conflicted = git(dir, 'diff', '--name-only', '--diff-filter=U').out.split('\n').filter(Boolean);
    git(dir, 'rebase', '--abort');
    if (!conflicted.length) fail(`rebasing ${branch} onto ${base} failed: ${rebased.err}`);
    landRefusal('conflicts', `rebasing ${branch} onto ${base} conflicts in ${conflicted.join(', ')}; resolve it in ${dir} and ${again}`);
  }
  resetCeilings(dir, onto);
  say(`rebased ${branch} onto ${base} (${short(repo, onto)})`);
}

// A land of no card, which keeps no tries and no times.
const NO_TRIES = { waits: () => {}, ready: () => {}, start: (_moved, _commits) => {}, end: (_result) => {}, landed: (_commit) => {} };

// A land's checks that change nothing and run no test, which a build made ready to land passes first (finish.mjs
// checkReady). → the branch's tip when an earlier land tested it and fast-forwarded base to it, else null
export function checkLandable(tree) {
  const { path: dir, branch, base, title } = tree;
  const { repo, onto } = landsIn(tree);
  if (!fs.existsSync(dir)) fail(`no worktree at ${dir}`);
  onBase(repo, onto);
  if (!git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).ok) fail(`no branch ${branch} in ${repo} to land`);
  if (git(dir, 'status', '--porcelain').out) fail(`${dir} has uncommitted changes; commit them there first`);
  if (Number(git(repo, 'rev-list', '--count', `${onto}..${branch}`).out) === 0) {
    const tip = git(repo, 'rev-parse', branch).out;
    if (git(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch)).out !== tip) nothingToLand(`${branch} has no commits beyond ${base}; nothing to land`);
    return tip;
  }
  const fault = title !== undefined && subjectFault(title);
  if (fault) fail(`--title "${title}" ${fault}; pass --title "<type>(<scope>): <summary>", at most 100 characters`);
  refuseNumberedAdr(git(repo, 'diff', '--name-only', '--no-renames', '--diff-filter=A', `${onto}...${branch}`, '--', 'docs/adr').out.split('\n'));
  return null;
}

// docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md
// The part of a land that runs outside the land lock: the checks (checkLandable), the squash of the branch into one commit (squash),
// or a Merge upstream task's one merge commit on base (landUpstreamMerge, when commit.upstream names its tag), the rebase
// of that commit onto base when base moved, and a release's check (release.mjs checkRelease); its tests come next
// (testPrepared). title is the builder's --title, the squash commit's subject, and commit the card's store.commitRefs.
// → {head, the commit to test and land, testedOn, base's commit it sits on, tested, whether its tests passed there
// already}; a branch whose tested commit an earlier land already fast-forwarded base to is answered as it is, for its
// land to finish (docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md). site is the card's board, whose
// release script the check runs.
function prepareLand(tree, { say = console.log } = {}) {
  const { path: dir, branch, base, commit, title, site } = tree;
  const { repo, onto } = landsIn(tree);
  const landed = checkLandable(tree);
  if (landed) {
    say(`${branch} is on ${base} already, tested; finishing its land`);
    return { head: landed, testedOn: landed, tested: true };
  }
  if (commit?.upstream) landUpstreamMerge(dir, repo, onto, branch, { base, commit });
  else squash(dir, repo, onto, branch, { base, commit, title });

  rebaseOnto(dir, repo, onto, { branch, base, say, again: 'land again' });

  const head = git(repo, 'rev-parse', branch).out;
  // The commit base names now, the one the change sits on and is tested on: main's failures are rerun there, however
  // base moves while the tests run
  // ([A land reruns main's failures on the commit it tested on](../docs/adr/2026-12-10-2041-a-land-reruns-mains-failures-on-the-commit-it-tested-on.md)).
  const testedOn = git(repo, 'rev-parse', onto).out;
  checkRelease(repo, dir, head, site);
  const tested = testedAsIs(repo, branch, head, onto);
  if (tested) say(`${branch} was tested on ${base} as it is now; not testing it again`);
  return { head, testedOn, tested };
}

// The repo's tests (repoRun: its test script, else the node tests the change affects) on prepared, prepareLand's
// answer, unless that commit passed them already; a pass marks it tested, so a head testedAsIs is not tested again.
// tries, the card's land-moves.mjs landTries, is told each test run's start, with base's name when base moved past the
// commit tested last and the commits base gained since, and its result. runOnBase(repo, commit, files, {watch})
// reruns a failed run's files on the commit base names (test-runs.mjs failingOnBase).
/** @param {any} tree @param {{head: string, testedOn: string, tested: boolean}} prepared @param {{say?: any, runTests?: any, runOnBase?: any, report?: any, found?: any, tries?: any}} [opts] */
async function testPrepared(tree, { head, testedOn, tested }, { say = console.log, runTests = repoRun({ site: tree.site, base: landsIn(tree).onto, say }), runOnBase = failingOnBase, report, found = () => {}, tries = NO_TRIES } = {}) {
  if (tested) return;
  const { path: dir, branch, base } = tree;
  const { repo } = landsIn(tree);
  const moved = git(repo, 'merge-base', '--is-ancestor', testedOn, testedRef(branch)).ok ? null : base;
  const gained = git(repo, 'rev-list', `${testedRef(branch)}..${testedOn}`).out.split('\n').filter(Boolean);
  await tries.start(moved, gained);
  let passed;
  try {
    const whose = tree.site ? { site: tree.site, key: tree.key, name: tree.ref ?? branch } : undefined;
    passed = await passTests(dir, { say, runTests, outcome: 'nothing landed', report, onBaseRun: (files, of) => runOnBase(repo, testedOn, files, of), whose });
  } catch (e) {
    await tries.end('failed');
    throw e;
  }
  await tries.end('passed');
  if (passed?.failingOnBase) await found(passed.failingOnBase);
  markTested(repo, branch, head);
}

// Whether tree's land has no tests to run as things stand, so it needs no test turn: its pass holds on base as it is
// now, or its branch adds nothing base lacks, which prepareLand finishes or refuses.
function needsNoTests(tree) {
  const { repo, onto } = landsIn(tree);
  return Number(git(repo, 'rev-list', '--count', `${onto}..${tree.branch}`).out) === 0 || testedAsIs(repo, tree.branch, tree.branch, onto);
}
// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
// refs/kickflip/tested/<branch> (worktree.mjs testedRef) keeps the commit whose whole set passed last: a land's, a PR
// push's or, where a hand-back runs the whole set, a hand-back's (finish.mjs). testedAsIs: it holds head's tree and sits
// on base as it is now, so its pass holds for head.
export const markTested = (repo, branch, commit) => git(repo, 'update-ref', testedRef(branch), commit);
export function testedAsIs(repo, branch, head, base) {
  const tested = git(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch)).out;
  const tree = (commit) => git(repo, 'rev-parse', `${commit}^{tree}`).out;
  return Boolean(tested) && tree(tested) === tree(head) && git(repo, 'merge-base', '--is-ancestor', base, tested).ok;
}
function onBase(repo, base) {
  const head = git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD').out;
  if (head !== base) fail(`${repo} is on ${head || 'a detached HEAD'}, not ${base}; switch it to ${base} (git -C ${repo} switch ${base}) and land again`);
}

// Brings a checked worktree's branch into the live repo's base branch (worktree.mjs builderRepo's base), saying each
// step: refuses unless the repo has base checked out, naming it, or while the worktree has uncommitted changes or the
// branch adds nothing; squashes it into one commit and rebases that onto base when base moved, refusing on a conflict
// with the rebase undone; runs the repo's tests unless that commit passed them already (testPrepared); fast-forwards base
// (landPrepared); pushes it when the caller asks (push). The worktree and branch go once its card is closed
// (worktree.mjs removeClosedWorktree). It restarts nothing: the hub restarts what runs new code once idle
// (docs/adr/2026-11-15-2221-new-server-code-waits-behind-a-restart-row-and-restarts-itself-once-idle.md).
// A whole land: prepareLand and testPrepared, then, under the land lock, the fast-forward (landPrepared). When base moved
// while the branch was tested, the lock is let go and the branch is prepared again. hold stops once the tests pass, before the
// fast-forward: the verified branch waits in its worktree for the owner's Merge
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). sync runs under the lock before the fast-forward. queue
// {site, key, first, blocked} names the board card the land is for, its standing bump and whether it is blocked, for its
// place in the land queue and the test line, and a bumped land's tests don't wait for a busy host (wait: test-runs.mjs
// untilHostEases).
// → landPrepared's {release, commit} once it landed.
// The land runs in the host's one test turn (test-runs.mjs testTurn): once it has the turn and the host eases, with
// nothing left to wait for, it rebases onto base as it is then, tests, and keeps the turn through the fast-forward, so no
// other test run starts in between
// ([Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)).
// A land with no tests to run (needsNoTests) takes no turn, unless base moves before its fast-forward: the land lock is
// what keeps its fast-forward and another land's apart. Such a land, or a commit made by hand, can still move base under
// a land that is testing, which then tests again at once, in its own turn. A hold gives the turn up once the tests pass.
// onTestWait(card) names the run a land waits for; onTurn and onTestTurn run once its wait for the land lock or a test
// turn ends, when it had one, whether it got its turn or its land stopped. tries is told when the land starts to wait to
// test (waits) and when nothing is left to wait for (ready): the turn and the host before its first run, the host alone
// before a retest.
/** @param {any} tree @param {{hold?: boolean, onWait?: any, onTurn?: any, onTestWait?: any, onTestTurn?: any, wait?: any, sync?: any, queue?: {site?: any, key?: string, first?: string | null, blocked?: boolean}, say?: any, report?: any, runTests?: any, runOnBase?: any, found?: any, tries?: any, push?: any}} [opts] */
export async function landInTurn(tree, { hold = false, onWait, onTurn, onTestWait, onTestTurn, wait, sync = () => {}, queue = {}, ...opts } = {}) {
  const { say = console.log, report, tries = NO_TRIES } = opts;
  const asked = Date.now();
  const card = tree.ref ?? tree.branch;
  // tries is told the landed commit under the lock, so a land that finds base moved reads whose commit moved it.
  const fastForward = async (head) => {
    await sync();
    const landed = await landPrepared(tree, head, opts);
    if (landed) await tries.landed(landed.commit);
    return landed;
  };
  const moveBase = async (head) => {
    const landed = await holdingLandLock(card, () => fastForward(head), { onWait, asked, ...queue });
    if (!landed) say(`${tree.base} moved while ${tree.branch} was tested; testing it on ${tree.base} again`);
    return landed;
  };
  if (needsNoTests(tree)) {
    const { head, tested } = prepareLand(tree, opts);
    if (tested) {
      if (hold) return;
      const landed = await moveBase(head);
      if (landed) return landed;
    }
  }
  await tries.waits();
  return testTurn(card, async () => {
    for (;;) {
      await untilHostEases({ say, report, wait, bumped: Boolean(queue.first) });
      await tries.ready();
      const prepared = prepareLand(tree, opts);
      await testPrepared(tree, prepared, opts);
      if (hold) return;
      const landed = await moveBase(prepared.head);
      if (landed) return landed;
      await tries.waits();
    }
  }, { say, report, onWait: onTestWait, onTurn: onTestTurn, asked, ...queue });
}

// The land as one step with its cleanup, for a caller that holds the land lock already.
export async function land(tree, { hold = false, ...opts } = {}) {
  const prepared = prepareLand(tree, opts);
  await testPrepared(tree, prepared, opts);
  if (hold) return;
  if (!await landPrepared(tree, prepared.head, opts)) fail(`${tree.base} moved while ${tree.branch} was tested; land again`);
  await removeClosedWorktree(tree, tree);
}

// Under the land lock: fast-forwards base to tested, the commit testPrepared tested, unless an earlier land did, and the
// owner's folder with it on a board working in a worktree of it (hub/base-worktree.mjs moveFolder), takes its
// release when it is one (release.mjs landRelease) and runs push with that commit, which throws when it didn't reach origin. The
// worktree, branch and tested ref stay, so a land that stops before its card closes is finished by the card's next land
// (docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md). → {release, commit, fastForwarded, behind}:
// landRelease's release, the commit it landed, whether this land fast-forwarded base, and moveFolder's reason the
// owner's folder stayed as it was, else null; or false, changing nothing, when base moved past tested or the branch moved.
async function landPrepared(tree, tested, { say = console.log, push = (_commit) => {} } = {}) {
  const { branch, base } = tree;
  const { repo, onto, folder } = landsIn(tree);
  // → whether this call moved base to tested, or null when base moved past it or the branch moved
  const fastForward = () => {
    onBase(repo, onto);
    if (git(repo, 'rev-parse', branch).out !== tested) return null;
    if (git(repo, 'merge-base', '--is-ancestor', tested, onto).ok) return { fastForwarded: false };
    if (!git(repo, 'merge-base', '--is-ancestor', onto, tested).ok) return null;
    const merged = git(repo, 'merge', '--quiet', '--ff-only', tested);
    if (!merged.ok) fail(`could not fast-forward ${base} in ${repo}: ${merged.err}`);
    say(`${base} fast-forwarded to ${short(repo, onto)} in ${repo}`);
    return { fastForwarded: true };
  };
  let behind = null;
  const moved = folder ? await withFolder(folder, async () => {
    const done = fastForward();
    if (done) behind = await moveFolder({ path: repo, branch: onto, copy: folder }, base, git(repo, 'rev-parse', onto).out);
    return done;
  }) : fastForward();
  if (!moved) return false;
  if (behind) say(`${folder} is behind ${base}: ${behind.files.join(', ') || behind.why}`);

  // docs/adr/2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md: the release is the commit as it landed.
  const release = landRelease(repo, tested);
  push(tested);
  return { release, commit: tested, ...moved, behind };
}
