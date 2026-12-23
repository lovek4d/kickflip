// [One test gate decides whether a build may move on](../docs/adr/2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md)
// The rules every test of a build goes by before the build moves on: whose turn it is, when the host is free, which
// failures are the base's own, whether the task still wants it, and what is kept of the run. test-runs.mjs has the parts;
// this is the one place that puts them in order.
import { BoardError } from './checks.mjs';
import { git } from './git.mjs';
import { failingOnBase, passTests, testTurn, untilHostEases } from './test-runs.mjs';
import { testedRef } from './worktree.mjs';

const CHANGED = () => 'the build changed since its hand-off';
const FIX = 'fix them, commit and run builder done again';
// What differs between the moments a build is tested at.
// turn: its place in the host's test line, for a run that takes a turn; undone: what a refusal left undone, or what to do
// about it; marks: whether a pass marks the commit tested, with excused, the failing files it was excused; toLand: whether
// a failure the base shares in another way is left to the land; lost: the refusal of a build whose task stopped wanting it.
// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md):
// a check is a hand-back's; a whole one and a rebase run's test the full set, as a land does.
/** @type {Record<string, {turn?: {check?: boolean}, undone: string, marks: (excused?: string[]) => boolean, toLand?: boolean, lost: (name: string) => string}>} */
const PURPOSES = {
  land: {
    turn: {},
    undone: 'nothing landed',
    marks: () => true,
    lost: (name) => `not landed: ${name} was closed, sent back or stopped while its land ran`,
  },
  push: {
    turn: {},
    undone: 'nothing was pushed',
    marks: () => true,
    lost: (name) => `not pushed: ${name} was closed, sent back or stopped while its build was tested`,
  },
  check: { undone: FIX, marks: () => false, toLand: true, lost: CHANGED },
  'whole check': { turn: { check: true }, undone: FIX, marks: (excused) => !excused, toLand: true, lost: CHANGED },
  'rebase check': { turn: { check: true }, undone: 'nothing was pushed', marks: (excused) => !excused, toLand: true, lost: CHANGED },
};

/** @typedef {{head: string, testedOn: string, tested?: boolean, moved?: string | null, gained?: string[]}} Prepared */
/** @typedef {{waits: () => any, ready: () => any, start: (at: Prepared) => any, end: (result: 'passed' | 'failed') => any}} Times */
/** @typedef {{ask?: any, report?: any, lost?: () => any, testWait?: {onWait: any, onTurn: any}, times?: Partial<Times>}} Task */

// Times that keep nothing.
/** @type {Times} */
const NO_TIMES = { waits: () => {}, ready: () => {}, start: () => {}, end: () => {} };

// build's tests run for purpose, then next, the caller's step, run while the test turn is still held.
//
// build is what is tested: the worktree dir and its branch, in repo, base, the name of the branch it goes to, and name,
// whose build it is in the test line; whose is passTests'.
//
// task is what the board's task says of it, all of it left out for a build of no task: ask, its place in the test line;
// report, its live line; testWait {onWait, onTurn}, told of its wait for a turn; lost(), why the task no longer wants
// this, or null while it does; and times, told when the run starts to wait (waits), when nothing is left to wait for
// (ready), and of each test run's start and end.
//
// prepare(stillWanted) readies the branch once nothing is left to wait for → {head, the commit to test, testedOn, the
// base's commit under it, tested, whether that commit passed already}, and what times.start takes. nothingToTest() says
// beforehand that it did, so no turn is taken. runTests is the run and runOnBase(repo, commit, files, {watch}) the rerun
// of its failing files on the base. found(files) is told of the failures it excused.
//
// The task is asked again after the tests, passed or failed: one that stopped wanting the build is refused with cancelled,
// the reason, whatever the tests said, save by an error of a push that failed, whose land is on the base already. next(at,
// stillWanted) can ask once more, in a lock it waited for. A next that answers nothing found the base moved: the branch is
// prepared and tested again in the same turn. → next's answer
/** @param {keyof typeof PURPOSES} purpose @param {{dir: string, repo: string, branch: string, base: string, name: string, whose?: any}} build
 *  @param {Task} task
 *  @param {{prepare: (stillWanted: () => Promise<void>) => any, nothingToTest?: () => boolean, runTests: any, runOnBase?: any, found?: (files: string[]) => any, next?: (at: Prepared, stillWanted: () => Promise<void>) => any, say?: any, wait?: any}} steps
 *  @returns {Promise<any>} */
export async function throughTestGate(purpose, { dir, repo, branch, base, name, whose }, { ask = {}, report, lost = () => null, testWait, times: told },
  { prepare, nothingToTest = () => false, runTests, runOnBase = failingOnBase, found = () => {}, next = (at) => at, say = console.log, wait }) {
  const { turn, undone, marks, toLand, lost: refusal } = PURPOSES[purpose];
  const times = { ...NO_TIMES, ...told };
  const asked = Date.now();
  const stillWanted = async () => {
    const cancelled = await lost();
    if (cancelled) throw Object.assign(new BoardError(refusal(name)), { cancelled });
  };
  const moveOn = async (at) => {
    await stillWanted();
    return next(at, stillWanted);
  };
  const test = async (at) => {
    await times.start(at);
    const excused = await passTests(dir, { say, runTests, outcome: undone, report, whose, onBaseRun: (files, of) => runOnBase(repo, at.testedOn, files, of) }).then(async (passed) => {
      await times.end('passed');
      return passed?.failingOnBase;
    }, async (e) => {
      await times.end('failed');
      if (!toLand || !e.failsOnBase) throw e;
      say(`${e.failsOnBase.join(', ')} fail on ${base} too; the land leaves them to ${base}'s fix`);
      return e.failsOnBase;
    });
    if (excused) await found(excused);
    if (marks(excused)) markTested(repo, branch, at.head);
  };
  const untilMovedOn = async () => {
    for (;;) {
      await untilHostEases({ say, report, wait, bumped: Boolean(ask.first) });
      await times.ready();
      const at = await prepare(stillWanted);
      if (!at.tested) await test(at);
      const done = await moveOn(at);
      if (done) return done;
      await times.waits();
    }
  };
  try {
    if (nothingToTest()) {
      const at = await prepare(stillWanted);
      const done = at.tested && await moveOn(at);
      if (done) return done;
    }
    await times.waits();
    return await (turn ? testTurn(name, untilMovedOn, { say, report, ...testWait, asked, ...ask, ...turn }) : untilMovedOn());
  } catch (e) {
    if (!e.pushFailed) await stillWanted();
    throw e;
  }
}

// refs/kickflip/tested/<branch> (worktree.mjs testedRef) keeps the commit whose whole set passed last, by the purposes
// that mark one. testedAsIs: it holds head's tree and sits on base as it is now, so its pass holds for head.
const markTested = (repo, branch, commit) => git(repo, 'update-ref', testedRef(branch), commit);
export function testedAsIs(repo, branch, head, base) {
  const tested = git(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch)).out;
  const tree = (commit) => git(repo, 'rev-parse', `${commit}^{tree}`).out;
  return Boolean(tested) && tree(tested) === tree(head) && git(repo, 'merge-base', '--is-ancestor', base, tested).ok;
}
