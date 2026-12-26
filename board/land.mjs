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
import { testedRef } from './worktree.mjs';
import { repoRun } from './test-runs.mjs';
import { holdingLandLock } from './land-queue.mjs';
import { testedAsIs, throughTestGate } from './test-gate.mjs';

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
    throw Object.assign(new BoardError(`merging ${branch} with ${base} conflicts in ${conflicted.join(', ') || merged.err}; resolve it in ${dir} and land again`), conflicted.length ? { hit: { base, files: conflicted } } : {});
  }
  const made = git(dir, 'commit-tree', merged.out.split('\n')[0], '-p', baseCommit, '-p', tagged, '-m', message);
  if (!made.ok) fail(`making ${branch}'s merge commit failed: ${made.err}`);
  git(dir, 'reset', '--quiet', '--hard', made.out);
}

// The worktree dir's branch rebased onto onto (a ref in repo, which base names in messages) when it isn't on it yet, a
// land's own step and that of a hand-back that runs the whole set (finish.mjs testHandBack). A conflict is refused, naming the files, with the
// rebase undone; again is what the refusal tells the builder to run next.
export async function rebaseOnto(dir, repo, onto, { branch, base, say = console.log, again }) {
  if (git(repo, 'merge-base', '--is-ancestor', onto, branch).ok) return;
  await registerMergeDrivers(dir);
  const rebased = git(dir, 'rebase', '--quiet', onto);
  if (!rebased.ok) {
    const conflicted = git(dir, 'diff', '--name-only', '--diff-filter=U').out.split('\n').filter(Boolean);
    git(dir, 'rebase', '--abort');
    if (!conflicted.length) fail(`rebasing ${branch} onto ${base} failed: ${rebased.err}`);
    landRefusal('conflicts', `rebasing ${branch} onto ${base} conflicts in ${conflicted.join(', ')}; resolve it in ${dir} and ${again}`, { hit: { base, files: conflicted } });
  }
  resetCeilings(dir, onto);
  say(`rebased ${branch} onto ${base} (${short(repo, onto)})`);
}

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
// (test-gate.mjs). title is the builder's --title, the squash commit's subject, and commit the card's store.commitRefs.
// → {head, the commit to test and land, testedOn, base's commit it sits on, tested, whether its tests passed there
// already, moved, base's name when base moved past the commit tested last, else null, and gained, the commits base gained
// since}; a branch whose tested commit an earlier land already fast-forwarded base to is answered as it is, for its
// land to finish (docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md). site is the card's board, whose
// release script the check runs.
async function prepareLand(tree, { say = console.log } = {}) {
  const { path: dir, branch, base, commit, title, site } = tree;
  const { repo, onto } = landsIn(tree);
  const landed = checkLandable(tree);
  if (landed) {
    say(`${branch} is on ${base} already, tested; finishing its land`);
    return { head: landed, testedOn: landed, tested: true };
  }
  if (commit?.upstream) landUpstreamMerge(dir, repo, onto, branch, { base, commit });
  else squash(dir, repo, onto, branch, { base, commit, title });

  await rebaseOnto(dir, repo, onto, { branch, base, say, again: 'land again' });

  const head = git(repo, 'rev-parse', branch).out;
  // The commit base names now, the one the change sits on and is tested on: main's failures are rerun there, however
  // base moves while the tests run
  // ([A land reruns main's failures on the commit it tested on](../docs/adr/2026-12-10-2041-a-land-reruns-mains-failures-on-the-commit-it-tested-on.md)).
  const testedOn = git(repo, 'rev-parse', onto).out;
  await checkRelease(repo, dir, head, site);
  const tested = testedAsIs(repo, branch, head, onto);
  if (tested) say(`${branch} was tested on ${base} as it is now; not testing it again`);
  const moved = git(repo, 'merge-base', '--is-ancestor', testedOn, testedRef(branch)).ok ? null : base;
  const gained = git(repo, 'rev-list', `${testedRef(branch)}..${testedOn}`).out.split('\n').filter(Boolean);
  return { head, testedOn, tested, moved, gained };
}

// Whether tree's land has no tests to run as things stand, so it needs no test turn: its pass holds on base as it is
// now, or its branch adds nothing base lacks, which prepareLand finishes or refuses.
function needsNoTests(tree) {
  const { repo, onto } = landsIn(tree);
  return Number(git(repo, 'rev-list', '--count', `${onto}..${tree.branch}`).out) === 0 || testedAsIs(repo, tree.branch, tree.branch, onto);
}
function onBase(repo, base) {
  const head = git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD').out;
  if (head !== base) fail(`${repo} is on ${head || 'a detached HEAD'}, not ${base}; switch it to ${base} (git -C ${repo} switch ${base}) and land again`);
}

// Brings a checked worktree's branch into the live repo's base branch (worktree.mjs builderRepo's base), saying each
// step: refuses unless the repo has base checked out, naming it, or while the worktree has uncommitted changes or the
// branch adds nothing; squashes it into one commit and rebases that onto base when base moved, refusing on a conflict
// with the rebase undone; runs the repo's tests (repoRun) unless that commit passed them already; fast-forwards base
// (landPrepared); pushes it when the caller asks (push). The worktree and branch go once its card is closed
// (worktree.mjs removeClosedWorktree). It restarts nothing: the hub restarts what runs new code once idle
// (docs/adr/2026-11-15-2221-new-server-code-waits-behind-a-restart-row-and-restarts-itself-once-idle.md).
// The test gate (test-gate.mjs throughTestGate) runs it: prepareLand once there is nothing left to wait for, the tests,
// then, under the land lock and with the test turn still held, the fast-forward, so no other test run starts in between
// ([Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)).
// When base moved while the branch was tested, the lock is let go and the branch is prepared and tested again at once, in
// its own turn: a land with nothing to test (needsNoTests), which takes no turn, or a commit made by hand moved it.
// hold stops once the tests pass, before the fast-forward, and gives the turn up: the verified branch waits in its
// worktree for the owner's Merge (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
// task is the board's task as the gate takes it, its times (land-moves.mjs landTries) told the landed commit too, and
// found, runTests, runOnBase, say and wait are the gate's. sync runs under the lock before the fast-forward, and
// lockWait {onWait, onTurn} is told of its wait for that lock: onWait(card) names the land it waits for.
// → landPrepared's {release, commit} once it landed, or {held: true}
/** @param {any} tree @param {{hold?: boolean, task?: any, lockWait?: {onWait: any, onTurn: any}, sync?: any, push?: any, found?: any, runTests?: any, runOnBase?: any, say?: any, wait?: any}} [opts] */
export async function landInTurn(tree, { hold = false, task = {}, lockWait, sync = () => {}, push, found, runTests, runOnBase, say = console.log, wait } = {}) {
  const { path: dir, branch, base, site, key, ref } = tree;
  const { repo, onto } = landsIn(tree);
  const name = ref ?? branch;
  const asked = Date.now();
  // A release's land runs the browser tests as the nightly does (test-runs.mjs affectedRun), so it goes by its time limit.
  const releasing = git(repo, 'log', '--format=%s', `${onto}..${branch}`).out.split('\n').some((subject) => releaseVersion(subject));
  // times is told the landed commit under the lock, so a land that finds base moved reads whose commit moved it.
  const fastForward = async (head) => {
    await sync();
    const landed = await landPrepared(tree, head, { say, push });
    if (landed) await task.times?.landed(landed.commit);
    return landed;
  };
  return throughTestGate('land', { dir, repo, branch, base, name, whose: site ? { site, key, name, suite: releasing ? 'nightly' : 'land' } : undefined }, task, {
    nothingToTest: () => needsNoTests(tree),
    prepare: () => prepareLand(tree, { say }),
    runTests: runTests ?? repoRun({ site, base: onto, say }),
    runOnBase,
    found,
    say,
    wait,
    next: async ({ head }, stillWanted) => {
      if (hold) return { held: true };
      const landed = await holdingLandLock(name, async () => { await stillWanted(); return fastForward(head); }, { ...lockWait, asked, ...task.ask });
      if (!landed) say(`${base} moved while ${branch} was tested; testing it on ${base} again`);
      return landed;
    },
  });
}

// Under the land lock: fast-forwards base to tested, the commit the gate tested, unless an earlier land did, and the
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
