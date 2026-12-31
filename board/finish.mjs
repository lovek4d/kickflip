// docs/adr/2026-11-04-1611-finishing-a-build-is-one-step.md
// Finishing a board card's build: the land of a build made ready (ready-land.mjs landReady), a rebase or CI fix run's
// push to its open PR, a held card's Merge, and a typed `land` of a build the land pass has no card for. On a board on GitHub whose
// Landing is Draft PR or Ready PR (settings.mjs opensPRs), it pushes the card's branch, opens a draft PR and moves the card to it, or on a card
// whose PR is open force-pushes it there with a lease, leaving the PR as it is; on a plain git remote it pushes the
// branch for the owner's merge.
// Anywhere else, on Merge, it verifies the worktree
// as a land does and, with Auto-merge off, stops there: the card waits in In Review for the owner's Merge
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). With Auto-merge on, or once the owner tapped Merge, it
// lands the worktree (land.mjs landInTurn), pushing the base branch when the repo has an origin
// (docs/adr/2026-12-22-1056-a-land-always-pushes-its-base-branch.md), then closes the card, removes its worktree and
// closes its ticket. Each refuses with the reason before it changes the card, so the builder fixes it and finishes again. A verified build
// with nothing to land is no refusal: its card waits In Review for the owner's Done
// (docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md).
import fs from 'node:fs';
import path from 'node:path';
import { ghFailure } from '../shared/failure.mjs';
import { ghSync, limitWords } from '../shared/gh.mjs';
import { BoardError, nothingToLand } from './checks.mjs';
import { closeCard, waitForDone } from './close.mjs';
import { saysSame, withUnpushed } from './hub-lines.mjs';
import { landRetry } from './landing-line.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { readThreadLog, threadFile, readAskLinks, askCardOf, messageText, cardName, shownCard, loadToChange, heldMerge, appendStatus, appendWaitOver, setItem, appendMessage, builderModel, cardTitleOf, boardSource, commitRefs, refuseCites, openKeys, parseKey, depCards } from './cards.mjs';
import { checkClose, hasOpenQuestion } from './questions.mjs';
import { editJSON, readJSON } from './files.mjs';
import { editRecord } from './edit-item.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { askItem } from './ask-item.mjs';
import { readBoardSettings } from './settings.mjs';
import { allowed } from './autonomous.mjs';
import { checkCallsVerified, handBackLateCalls, workToCheck } from './hand-back-calls.mjs';
import { recordedWorktree, landFailed, refuseNews, landingLine, testReport, isVerified, readRecord } from './runs.mjs';
import { recordRebase } from './rebase-run.mjs';
import { endFixRun } from './fix-run.mjs';
import { leavePRTree } from './pr-run-tree.mjs';
import { isForced, rankOn } from './owner-marks.mjs';
import { keptPRBody, dropPRBody } from './kept-pr-body.mjs';
import { cardPR } from './card-pr.mjs';
import { blockWordsOf } from './domain.mjs';
import { builderRepo, followOwnFolder, skillRepo, worktreePath } from './worktree.mjs';
import { git, gitAsync, hasOrigin, pushReason } from './git.mjs';
import { checksRun, repoRun } from './test-runs.mjs';
import { scriptFileOf } from './build-script.mjs';
import { typecheckedRun } from './typecheck-apps.mjs';
import { checkLandable, landInTurn, rebaseOnto } from './land.mjs';
import { testedAsIs, throughTestGate } from './test-gate.mjs';
import { readPermissions } from './permissions.mjs';
import { shipRelease } from './release.mjs';
import { landByBuilder } from './headless.mjs';
import { landingAlone } from './land-marker.mjs';
import { landLost, landTo, landTries, pushLost, settleLand, startHandBackTests } from './land-moves.mjs';
import { BOARD, asActor } from './actor.mjs';
import { boardAt, samePath } from '../hub/boards.mjs';
import { boardRepo } from '../hub/board-repo.mjs';
import { commentTicket } from '../tickets/tickets.mjs';
import { subjectFault, withTicket } from './commit-message.mjs';
import { fillRefs, placed, saying } from '../shared/refs.mjs';
import { runDir } from '../shared/run-dir.mjs';

const fail = (msg) => { throw new BoardError(msg); };
// A thread line's words as they read, each ref written out.
const wordsOf = (line) => fillRefs(line.text, line.refs);
const said = (text) => (typeof text === 'string' && text.trim() ? text.trim() : fail('--text must be non-empty text'));

// The tests of the build in dir's branch before it is handed back or pushed, on the base on (repoRun, or tests). A rebase run's
// (the card's rebase_run) typechecks the apps it touched first (typecheck-apps.mjs): those of every file that differs
// from where the PR's branch, as origin has it, left the base, so what the base brought in counts as well as the PR's own.
async function buildTests(site, key, { dir, branch, on, tests = repoRun({ site, base: on }) }) {
  if (!(await loadToChange(site, key)).item.rebase_run) return tests;
  const since = git(dir, 'merge-base', `refs/remotes/origin/${branch}`, on);
  if (!since.ok) fail(`can't tell what the rebase of ${branch} touched: ${since.err}`);
  return typecheckedRun(tests, { since: since.out, on });
}

// The card's place in the host's test line and land queue (land-queue.mjs): its rank, and whether it is blocked; and
// forced, which a busy host's wait asks (test-runs.mjs untilHostEases).
const askOf = async (site, key) => ({ site, key, forced: () => isForced(site, key), first: await rankOn(site, key), blocked: Boolean(blockWordsOf(await shownCard(site, key))) });

// The file that holds the card, which the test gate watches for a card that no longer wants its build.
const itemFileOf = async (site, key) => (await loadToChange(site, key)).source.file;

// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
// The tests between a build and the orchestrator, which the board runs on a build its builder handed off (build-check.mjs
// checkBuild), and a rebase or CI fix run with calls in its own command (builder-done.mjs testPushRun): the
// repo's checks and the change's own tests (test-runs.mjs checksRun), on the branch as it is, refusing on a failure
// before the orchestrator reads the build, so its builder fixes it. They take no test turn and mark nothing tested: the
// land runs the full set. A build with no worktree or no commits has nothing to test; a failure the land leaves to main's
// fix (failsOnBase), and one the base shares, don't refuse it. check is the hand-off tested (land-moves.mjs
// buildCheck), kept told of the commit a rebase leaves; one the card no longer waits on writes no more lines, and the gate
// ends it. A rebase or CI fix run's has none, and is ended once its card closes (pushLost).
// Two builds run the whole set instead, as a land does: in a repo with its own test script, which can't be split, and a
// rebase run (the card's rebase_run), whose failures the orchestrator needs in full. That run takes a check's test turn
// and, on a board that lands here, is rebased onto the base as it is once its turn starts and the host has eased
// (land.mjs rebaseOnto); a clean pass marks the branch's tip tested (test-gate.mjs), so the land of the same tree
// on the same base doesn't run it again. A rebase run is not refused: nothing of it is pushed, so it hands back, its
// record keeping the refusal (failing), which builder calls prints
// ([A rebase run hands back with its tests still failing](../docs/adr/2026-12-21-2320-a-rebase-run-hands-back-with-its-tests-still-failing.md)).
/** @param {string} site @param {string} key @param {{holds: () => Promise<boolean>, testing: (commit: string) => Promise<void>}} [check] */
export async function testHandBack(site, key, check) {
  const work = await workToCheck(site, key);
  if (!work) return;
  const { file, tree, on, at: { base, remote } } = work;
  const { started, done } = await readRecord(file);
  const say = await testReport(site, key, { phase: 'checking' });
  const lost = check ? async () => (await check.holds() ? null : 'changed') : await pushLost(site, key);
  const whileHeld = (write) => async (...line) => { if (!await lost()) await write(...line); };
  const report = { start: whileHeld(say.start), update: whileHeld(say.update), end: whileHeld(say.end) };
  const rebasing = Boolean((await loadToChange(site, key)).item.rebase_run);
  const whole = rebasing || fs.existsSync(scriptFileOf(site, 'test', tree.path));
  const runTests = whole ? await buildTests(site, key, { dir: tree.path, branch: tree.branch, on }) : repoRun({ site, base: on, nodeRun: checksRun(on) });
  const ask = await askOf(site, key);
  const asked = new Date().toISOString();
  const name = await cardName(site, key);
  // [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
  let ended;
  const times = { start: async () => { ended = await startHandBackTests(site, key, asked); }, end: (result) => ended(result) };
  let failing, head;
  await throughTestGate(rebasing ? 'rebase check' : whole ? 'whole check' : 'check', { dir: tree.path, repo: tree.repo, branch: tree.branch, base, name, whose: { site, key, name } }, { ask, report, lost, file: await itemFileOf(site, key), times }, {
    runTests,
    prepare: async () => {
      if (whole && !remote) {
        await rebaseOnto(tree.path, tree.repo, on, { branch: tree.branch, base, again: 'run builder done again' });
        await check?.testing(git(tree.path, 'rev-parse', 'HEAD').out);
      }
      const at = under(tree.path, on);
      head = at.head;
      return at;
    },
  }).catch((e) => {
    if (!rebasing || e.cancelled || !(e instanceof BoardError)) throw e;
    console.log(e.message);
    failing = e.message;
  });
  // A check of the board's asks check.holds instead.
  if (!check && head) await refuseMoved(tree, head);
  // The tests ran long enough for the run to have been closed or another started, whose record this is no part of.
  if (rebasing) await editRecord(file, (record) => { if (record.started === started && record.done === done) record.failing = failing; });
}

// The worktree dir's tip, and the commit of the base on under it, where the base's own failures are rerun however it moves
// meanwhile ([A land reruns main's failures on the commit it tested on](../docs/adr/2026-12-10-2041-a-land-reruns-mains-failures-on-the-commit-it-tested-on.md)).
const under = (dir, on) => ({ head: git(dir, 'rev-parse', 'HEAD').out, testedOn: git(dir, 'merge-base', 'HEAD', on).out });
// Refuses to push or hand back a commit made after the tests began on head.
const refuseMoved = async ({ path: dir, branch }, head) => {
  if ((await gitAsync(dir, 'rev-parse', 'HEAD')).out !== head) fail(`${branch} got a new commit after its tests began, so nothing was pushed or handed back; run builder done again`);
};

// Where the card's finish works and goes: tree, its recorded worktree and branch, their repo and what its land goes to;
// base, that branch's name; remote (worktree.mjs builderRepo); and reviewed, whether it is sent for review rather than
// landed. repo and dir are finishCard's.
/** @param {any} site @param {string} key @param {{repo?: string, dir?: string}} [of] */
async function finishTree(site, key, { repo: given, dir } = {}) {
  const id = key.split('/')[1];
  const recorded = await recordedWorktree(site, key, { dir });
  const { repo, base, remote, lands } = builderRepo(site, { repo: given ?? recorded?.repo, dir: recorded?.path, id });
  const tree = { path: recorded?.path ?? worktreePath(site, id), branch: recorded?.branch ?? id, repo: path.resolve(repo), base, lands: { ...lands, dir: path.resolve(lands.dir) } };
  const reviewed = Boolean(remote && (!boardRepo(boardAt(site).route).github || (await prRun(site, key))?.repo || (await readBoardSettings(site)).prs));
  return { tree, base, remote, reviewed };
}

// Card key's rebase or fix run, null for none: {pr, repo}, repo set when it works in a worktree for its PR alone
// (pr-run-tree.mjs).
async function prRun(site, key) {
  const { rebase_run: rebase, fix_run: fix } = (await loadToChange(site, key)).item;
  return rebase ?? fix ?? null;
}

// Refuses what the finish of the card's build would refuse before it tests anything (land.mjs checkLandable, sendForReview),
// title its --title and text its closing line. A verified build with nothing to land passes: its finish waits for the owner's Done.
/** @param {string} site @param {string} key @param {{title?: string, text: string}} of */
export async function checkReady(site, key, { title, text }) {
  const { tree, reviewed } = await finishTree(site, key);
  try {
    if (reviewed) {
      checkSendable(tree);
      if (boardRepo(boardAt(site).route).github && !(await prRun(site, key))?.repo) await prWords(site, key, { given: title, text: said(text), opens: !await cardPR(site, key) });
    } else checkLandable({ ...tree, title });
  } catch (e) {
    if (!e.nothingToLand || !await isVerified(site, key)) throw e;
  }
}

// text is the card's closing line ("<what was checked>"), the builder's message, unless closing ([kind, inputs]) names
// the board's status line instead; ownerStep land's and builder done's --owner-step, check its --check, repo --repo,
// merge whether the land is the one a held card's Merge tap started. resume (the land pass's, ready-land.mjs landReady) makes a refusal
// resume the build's own builder with it (build-resume.mjs landFailed), marking the refusal resumes: true; the mark is written
// while the card's landing marker still stands, so no land pass sees the build neither landing nor marked
// (docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md). A refusal of a build the board can't resume is kept
// on its land (refused), for the lander session the pass starts, and said on its thread. A verified build with nothing to land waits for the
// owner's Done instead (waitUnlanded). news (a rebase or CI fix run's own finish) refuses, delivering it, the news that reached
// the build while the finish's tests ran, before main moves or the branch is pushed, as builder done's start refuses
// what came before (runs.mjs refuseNews), so the build's records never close with it unread. dir is land's --dir, the
// folder off the board whose builder records name the worktree to land and hold its judgment calls
// ([A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)).
// closedBy is the agent whose words text is, when the land's own lines are the board's: the closing write is its own.
// A land stores its process on the card as it starts and what became of it as it ends (land-moves.mjs): a refusal leaves
// the land unpushed, being fixed, or verified again.
// tests is the test run the finish goes by, as landInTurn takes it: runTests, the run, by default the repo's own
// (test-runs.mjs repoRun), and runOnBase, the rerun of its failing files on the base, by default a real one
// ([Each land behaviour is tested at one seam](../docs/adr/2026-12-22-0620-each-land-behaviour-is-tested-at-one-seam.md)).
// → {said: what became of the card, lines}
/** @param {any} site @param {string} key @param {{text?: string, closing?: any, ownerStep?: string, check?: string, repo?: string, dir?: string, lockWait?: {onWait: any, onTurn: any}, merge?: boolean, title?: string, resume?: boolean, news?: boolean, tests?: {runTests?: any, runOnBase?: any}, closedBy?: any}} opts */
export async function finishCard(site, key, { text, closing, ownerStep, check, repo: given, dir, lockWait, merge = false, title, resume = false, news = false, tests = {}, closedBy }) {
  const callsVerified = () => checkCallsVerified(site, key, { dir });
  // [A land checks for judgment calls again before main moves](../docs/adr/2026-12-20-1750-a-land-checks-for-judgment-calls-again-before-main-moves.md)
  // The finish's last check before main moves, the branch is pushed or the build waits for the owner's Merge: unread
  // news refuses it, and a judgment call recorded since it started hands the build back. A land of --dir's records,
  // which no hand-back closes, refuses over the call as its start does.
  const lastCheck = async () => {
    if (news) await refuseNews(site, key);
    await callsVerified().catch((e) => { throw Object.assign(e, { lateCalls: !dir }); });
  };
  const refusable = (finish) => finish().catch(async (e) => {
    // Nothing is resumed, verified again or filed for a card that no longer wants its land or its push: its thread says
    // why its code went nowhere.
    if (e.cancelled) {
      await appendStatus(site, key, 'land-cancelled', { why: e.cancelled, push: reviewed });
      return { said: e.message, lines: [] };
    }
    if (e.lateCalls) return handBackLateCalls(site, key);
    if (e.nothingToLand && await isVerified(site, key)) return waitUnlanded(site, key, text);
    if (resume && e.limited) return waitOutLimit(site, key, e.limited, text);
    if (resume && e.asking) return waitAfresh(site, key, text, undefined, `not landed: ${e.message}`);
    const why = e.message.split('\n')[0];
    const refused = resume && e instanceof BoardError;
    if (refused && await landFailed(site, key, e.message, e.hit)) e.resumes = true;
    else if (e.pushFailed) await landTo(site, key, 'unpushed', { base, error: e.pushFailed });
    else if (refused && !blockWordsOf(await shownCard(site, key))) {
      await settleLand(site, key, why, { refused: why });
      await appendStatus(site, key, 'land-failed', { why: e.message, whole: e.whole });
    } else await settleLand(site, key, why);
    // Written once the land has moved, whose time its wait counts from, so the line reads where that wait stands.
    if (e.pushFailed) await appendStatus(site, key, 'push-failed', { base, error: e.pushFailed, whole: e.whole });
    throw e;
  });
  messageText(text);
  const { tree, base, remote, reviewed } = await finishTree(site, key, { repo: given, dir });
  const ref = await cardName(site, key);
  if (reviewed) return refusable(() => sendForReview(site, key, { ...tree, title, text: said(text), callsVerified, lastCheck, tests }));
  // [A second land of a task refuses while its first runs](../docs/adr/2026-12-10-1300-a-second-land-of-a-task-refuses-while-its-first-runs.md):
  // a finish asked for a card already landing refuses, naming that land, unless it is a Merge tap's
  // (docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md), which joins that land, then finishes what it
  // left, if anything.
  // The joined land landed the card when it recorded a new landed commit (setItem --landed, with the card's release on a
  // release): a card its owner step or release holds in In Review isn't landed again, and a reopened card's build,
  // whose landed commit is still its earlier land's, lands.
  const landedBefore = (await loadToChange(site, key)).item.landed_sha;
  const landing = () => landCard(site, key, { tree: { ...tree, title }, ref, base, remote, repo: given, dir, text, closing, closedBy, ownerStep, check, lockWait, callsVerified, lastCheck, tests })
    .catch(async (e) => { await landTries(site, key).over(landEndOf(e)); throw e; });
  const ran = await landingAlone(ref, () => refusable(landing), { merge });
  if (!ran.joined) return ran;
  if ((await loadToChange(site, key)).item.landed_sha !== landedBefore) return { said: 'landed by the land it joined', lines: [] };
  return finishCard(site, key, { text, closing, ownerStep, check, repo: given, dir, lockWait, merge, title, resume, news, tests, closedBy });
}

// How a land that threw e ended (land-state.mjs LAND_ENDS), by the marks its refusal carries.
function landEndOf(e) {
  if (e.lateCalls) return 'handed-back';
  if (e.nothingToLand) return 'nothing';
  if (e.pushFailed) return 'unpushed';
  if (e.refusal) return { tests: 'tests-failed', conflicts: 'conflicts' }[e.refusal];
  return e instanceof BoardError ? 'refused' : 'crashed';
}

// [A land GitHub's limit refuses waits for the reset](../docs/adr/2026-12-22-0720-a-land-githubs-limit-refuses-waits-for-the-reset.md)
// GitHub's hourly limit refused the card's land, which resets at until: nothing is broken, so its builder isn't resumed
// and nothing faults. The build stays verified with that time, which holds its land (land-step.mjs), restamped so the
// land after it is a first launch. → {said, lines}
const waitOutLimit = (site, key, until, text) => waitAfresh(site, key, text, { limited: until }, `not landed: ${limitWords(until)}; the board lands it after that`);

// The build goes back to waiting to land, with fields on its land, its next launch a first one. → {said, lines}
async function waitAfresh(site, key, text, fields, said) {
  await landTo(site, key, 'verified', fields);
  await (await import('./ready-land.mjs')).restampReady(site, key, text);
  return { said, lines: [] };
}

// A verified build whose branch has nothing to land: its builders close, its worktree stays, and the card waits In
// Review for the owner's Done, with text, the finish's words, in its thread.
async function waitUnlanded(site, key, text) {
  await dropPRBody(site, key);
  await appendMessage(site, key, { text });
  const { lines } = await waitForDone(site, key, ['nothing-landed']);
  return { said: "nothing to land; waits In Review for the owner's Done", lines };
}

// The wait lines a land writes, one for each card it waits on; the wait line before one, or the last, is ended by
// over() (hub-lines.mjs WAIT_OVER): when its wait is over, whether the land got its turn or stopped. A test wait after
// the card's land failed its tests reads as the land's retry (landing-line.mjs landRetry). A test wait is one line however
// often its place moves: each move is a live status line of report, the land's testReport (landing-line.mjs atLastPlace).
export function waitLines(site, key, kind, report) {
  let open = null;
  const over = async () => {
    const of = open;
    open = null;
    if (of) await appendWaitOver(site, key, of);
  };
  // place: where a test wait stands in the host's line (turn-line.mjs placeWords), which says who is ahead. Either may
  // hold a ref (shared/refs.mjs Said), which the line keeps, waitFor naming its place in the words.
  const onWait = async (card, place) => {
    if (open && place) return report.update(saying(place, (at) => `waiting: ${at}`), { busy: true, waitFor: placed(place).text });
    await over();
    const retry = kind === 'test-waiting' && landRetry(await readThreadLog(threadFile(site, key)));
    open = (await appendStatus(site, key, kind, { card, place, retry }, { pid: process.pid, wait: { for: placed(place ?? card).text, retry } })).line.ts;
  };
  return { onWait, over };
}

// docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
// [A land files main's fix once per failure](../docs/adr/2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md)
// data/main-fixes.json {<ask event id>: {base, files}}: each ask mainFix filed, with the base branch it is for and the
// test files that failed there.
const mainFixesFile = (site) => path.join(site, 'data', 'main-fixes.json');
// Main's fix for test files failing on base, each file covered by an open task other than key: the task its recorded
// ask became or was folded into (a record whose task closed is dropped). The files none covers go in one ask filed in
// key's item file, saying asking(those files), related to key and, with block, blocking it, recorded with them.
// One land looks, files and records at a time, under a lock of its own (<site>/main-fixes), so two lands failing on the
// same red base file one ask: filing takes the locks of other files, and is too slow for an edit.
// → {covering: Map of each open task's key to the files it covers, filed: the ask's key or null}
const mainFix = (site, ...of) => withFileLock(path.join(site, 'main-fixes'), () => coverOrFile(site, ...of), { timeout: 60_000, heartbeat: true });
async function coverOrFile(site, key, files, base, asking, { block = false } = {}) {
  const open = await openKeys(site);
  const live = (fix) => fix && fix !== key && open.has(fix);
  /** @type {import('./stored.d.ts').MainFixes} */
  const record = await readJSON(mainFixesFile(site), {});
  const links = await readAskLinks(site);
  const covered = new Map();
  const ended = [];
  for (const [ask, failure] of Object.entries(record)) {
    const failing = failure.base === base ? files.filter((f) => failure.files.includes(f)) : [];
    if (!failing.length) continue;
    const fix = (await askCardOf(site, ask))?.key ?? routeRecord(links, ask);
    if (live(fix)) for (const file of failing) covered.set(file, fix);
    else ended.push(ask);
  }
  const uncovered = files.filter((f) => !covered.has(f));
  const filed = uncovered.length ? (await askItem(site, parseKey(key).file, { text: asking(uncovered), by: 'land', source: key, ...(block ? { before: key } : {}) })).key : null;
  const asked = filed && (await loadToChange(site, filed)).item.from_ask;
  await editJSON(mainFixesFile(site), (fixes) => {
    for (const ask of ended) delete fixes[ask];
    if (asked) fixes[asked] = { base, files: uncovered };
  });
  const covering = new Map();
  for (const [file, fix] of covered) covering.set(fix, [...covering.get(fix) || [], file]);
  return { covering, filed };
}
const makePass = (files, base) => `Make ${files.length === 1 ? 'it' : 'them'} pass on ${base} again.`;

// [A land excused by main's own failing tests files main's fix](../docs/adr/2026-12-10-0100-a-land-excused-by-mains-own-failing-tests-files-mains-fix.md):
// the land goes on, and main's fix is an open task covering the files or an ask filed for it, blocking nothing. Each
// covering task gets a line naming the files it still fails on, unless its newest such line names the same.
async function excusedLand(site, key, files, base) {
  const ref = await cardName(site, key);
  const { covering } = await mainFix(site, key, files, base, (fails) => `${base} fails ${fails.join(', ')}; ${ref}'s land went on, since ${fails.length === 1 ? 'it fails' : 'they fail'} there the same way. ${makePass(fails, base)}`);
  for (const [fix, fails] of covering) {
    const newest = (await readThreadLog(threadFile(site, fix))).findLast((m) => m.line === 'main-still-fails');
    const inputs = { files: fails.join(', ') };
    if (!saysSame(newest, 'main-still-fails', inputs)) await appendStatus(site, fix, 'main-still-fails', inputs);
  }
}

// The land of card key failed on test files that fail on base too, but differently (test-runs.mjs passTests
// failsOnBase), log its full output: the card waits on main's fix (mainFix), blocked by it, so it takes no slot
// (domain.mjs pullOf). Its build is handed back and verified, restamped so the land after the block is a first launch
// (landStep), and the land pass lands it once the fix is done. → {said, lines}
async function waitOnMainFix(site, key, { files, log, base, text }) {
  const ref = await cardName(site, key);
  const { covering, filed } = await mainFix(site, key, files, base, (fails) => `${base} fails ${fails.join(', ')}, so ${ref}'s verified land waits on its fix. ${makePass(fails, base)}${log ? ` Full test output: ${log}` : ''}`, { block: true });
  const lines = [];
  const { file: slug } = parseKey(key);
  const { item } = await loadToChange(site, key);
  const deps = [...covering.keys()].filter((fix) => !depCards(slug, item.deps).includes(fix));
  if (deps.length) lines.push(...(await setItem(site, key, { gainDeps: deps.map((fix) => (parseKey(fix).file === slug ? parseKey(fix).id : fix)) })).lines);
  await setItem(site, key, { handBack: true });
  await (await import('./ready-land.mjs')).restampReady(site, key, text);
  const fixes = [...covering.keys(), ...(filed ? [filed] : [])];
  await landTo(site, key, 'verified', { fix: fixes });
  const card = (await Promise.all(fixes.map((fix) => cardName(site, fix)))).join(', ');
  await appendStatus(site, key, 'land-held-on-base', { card, files: files.join(', ') });
  return { said: `not landed: ${files.join(', ')} fail on ${base} too, so it is blocked by ${card}, main's fix, and lands once that is done`, lines };
}

// The branch a land goes to (worktree.mjs builderRepo's lands) brought up to origin's base before the land, on a board on
// GitHub whose PRs are off: fetched, then fast-forwarded while its folder has that branch checked out (land refuses any
// other branch, naming it).
function syncBase({ dir: repo, branch }, base) {
  const fetched = git(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  if (!fetched.ok) fail(`could not fetch ${base} from origin into ${repo}: ${fetched.err}`);
  if (git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD').out !== branch) return;
  const moved = git(repo, 'merge', '--quiet', '--ff-only', `refs/remotes/origin/${base}`);
  if (!moved.ok) fail(`${base} in ${repo} doesn't fast-forward to origin's (${moved.err}); bring it level with origin/${base} and land again`);
}

async function landCard(site, key, { tree, ref, base, remote, repo: given, dir, text, closing, closedBy, ownerStep, check, lockWait, callsVerified, lastCheck, tests }) {
  const inItsWords = (write) => (closedBy ? asActor(closedBy, write) : write());
  // Auto merge lands only a task that had its Start (go-ahead.mjs); any other waits for the owner's Merge.
  const { item } = await loadToChange(site, key);
  const go = Boolean(item.merge_ready?.tapped) || (Boolean(item.go_ahead) && await allowed(site, 'merge'));
  // docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md
  const blocked = go && blockWordsOf(await shownCard(site, key));
  if (blocked) fail(`${ref} is blocked ${blocked}, so it can't land; it lands once nothing blocks it`);
  await checkClose(site, key, text, ownerStep, check);
  await callsVerified();
  await landTo(site, key, 'landing', { run: { pid: process.pid } });
  // A card in Done has no land to lose.
  const landing = !await landLost(site, key);
  const lost = () => (landing ? landLost(site, key) : null);
  const sync = () => (remote ? syncBase(tree.lands, base) : followOwnFolder({ base, remote, lands: tree.lands }));
  await sync();
  await landingLine(site, key, go ? undefined : 'rebasing onto main and testing');
  // docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md: only the fast-forward waits for the land lock,
  // and base is brought up to origin's again under it.
  // docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md: a bumped card's land goes ahead in the queue.
  const report = await testReport(site, key, { phase: 'landing' });
  const testWaits = waitLines(site, key, 'test-waiting', report);
  const tries = landTries(site, key);
  const task = { ask: await askOf(site, key), report, lost, file: await itemFileOf(site, key), times: tries, testWait: { onWait: testWaits.onWait, onTurn: testWaits.over } };
  // docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md
  const permissions = go ? await readPermissions(tree.lands.dir, site) : null;
  const pushes = await hasOrigin(tree.lands.dir);
  let unpushed = 0;
  const push = (commit) => { if (pushes) unpushed = pushBase(tree.lands.dir, base, commit); };
  let landed;
  try {
    // [Work on main never waits in In Progress](../docs/adr/2026-12-25-1057-work-on-main-never-waits-in-in-progress.md):
    // a question asked since the land began would refuse the close after main moved, so it holds the land before.
    const beforeMainMoves = async () => {
      await lastCheck();
      if (await hasOpenQuestion(site, key)) throw Object.assign(new BoardError(`${ref} has an open question, so it lands once that is answered`), { asking: true });
      await sync();
    };
    landed = await landInTurn({ ...tree, ref, site, key, commit: { ...await commitRefs(site, key), body: await keptPRBody(site, key) } }, { ...tests, hold: !go, task, lockWait, push, found: (files) => excusedLand(site, key, files, base), sync: beforeMainMoves });
  } catch (e) {
    // docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
    if (!e.failsOnBase) throw e;
    // The wait stamps the build verified, which a call nobody checked must not pass under.
    await lastCheck();
    await tries.over('base-fails');
    return waitOnMainFix(site, key, { files: e.failsOnBase, log: e.log, base, text });
  } finally {
    await testWaits.over();
  }
  if (!go) {
    await lastCheck();
    await tries.over('held');
    const set = await setItem(site, key, { mergeReady: { branch: tree.branch, ...(given ? { repo: given } : {}), ...(dir ? { dir } : {}) }, ownerStep, check });
    await inItsWords(() => appendMessage(site, key, { text }));
    return { said: 'verified; waits for your Merge', lines: set.lines };
  }
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: a release card keeps
  // its release, which holds it in In Review while the hub watches it publish, whether this land ships it or the
  // orchestrator does by hand.
  // On a board that pushes its base with Run release script off, the tag waits for the owner, which the card reads as untagged.
  await dropPRBody(site, key);
  if (landed.behind) await appendStatus(site, key, 'folder-behind', { base, folder: tree.lands.folder, onto: tree.lands.branch, ...landed.behind, hub: samePath(tree.lands.folder, skillRepo()) });
  const release = landed.release ? { version: landed.release.version, pkg: landed.release.pkg, untagged: pushes && !permissions.runRelease } : undefined;
  const closed = await inItsWords(() => closeCard(site, key, 'land', { landed: landed.commit, landedTree: { path: tree.path, branch: tree.branch, repo: tree.repo }, release, ...(closing ? { closing } : { text }), ownerStep, check }));
  const { owner_step: step } = (await loadToChange(site, key)).item;
  return {
    said: release ? `landed; waits until release ${release.version} is published`
      : step ? `landed; waits on the owner step "${step}"` : 'landed and done',
    lines: [...closed.lines, ...(pushes ? await afterPush(site, key, tree.lands.dir, base, { ...landed, unpushed }, permissions) : [])],
  };
}

// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
// `board.mjs merge` on a card waiting for the owner's Merge, which the board server runs on the tap (cards.mjs
// tapMerge records it first): the land, onto the base as it is now. A conflict or failing tests after the rebase
// (checks.mjs landRefusal) go to a headless lander, which fixes them and finishes with the tap as its go; any other
// refusal is one thread line, and the card's Merge shows again. While another card is landing the tap waits its turn,
// saying so on the thread. Its lines are the board's, whoever's command started it.
export const landHeld = (site, key, { launch = landByBuilder } = {}) => asActor(BOARD, () => mergeHeld(site, key, launch));
async function mergeHeld(site, key, launch) {
  const held = await heldMerge(site, key);
  if (!held?.tapped) fail(`${key} isn't waiting on a Merge tap`);
  try {
    const { repo, dir } = held;
    const { base } = builderRepo(site, { repo: repo ?? (await recordedWorktree(site, key, { dir }))?.repo, id: key.split('/')[1] });
    const waits = waitLines(site, key, 'land-waiting');
    try {
      return await finishCard(site, key, { text: `Merged into ${base} on your Merge.`, closing: ['landed-on-merge', { base }], repo, dir, lockWait: { onWait: waits.onWait, onTurn: waits.over }, merge: true });
    } finally {
      await waits.over();
    }
  } catch (e) {
    if (!(e instanceof BoardError)) throw e;
    const why = e.message.split('\n')[0];
    const { refusal, pushFailed, whole } = /** @type {any} */ (e);
    if (refusal) {
      await appendStatus(site, key, 'lander-handoff', { why: { tests: 'tests failed', conflicts: 'rebase conflicts' }[refusal] });
      await landTo(site, key, 'fixing', { from: 'land', reason: why });
      try { await launch(site, { key, model: await builderModel(site, key) }, { why }); } catch (err) {
        await landTo(site, key, 'failed', { reason: `its merge didn't start: ${err.message}` });
        await appendStatus(site, key, 'lander-failed', { error: err.message });
      }
    } else if (!pushFailed) await appendStatus(site, key, 'land-failed', { why: e.message, whole });
    throw e;
  }
}

// The land's push, under the land lock and before its card closes. It pushes the landed commit by its id, since a pull
// can reset the branch at any time (docs/adr/2026-12-22-0600-a-land-pushes-its-commit-not-its-branch.md). A refused push
// stands when origin's base holds the commit already, taken there by a later land's push. One that fails refuses the
// finish with the card open (pushFailed, git's reason), so the card's next finish pushes again.
// → how many commits under the landed one this push took to origin, such as the owner's own, by origin's branches as
// last fetched
function pushBase(dir, base, commit) {
  const under = Number(git(dir, 'rev-list', '--count', `${commit}^`, '--not', '--remotes=origin').out);
  const pushed = git(dir, 'push', '--quiet', 'origin', `${commit}:refs/heads/${base}`);
  const onOrigin = () => git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`).ok
    && git(dir, 'merge-base', '--is-ancestor', commit, `refs/remotes/origin/${base}`).ok;
  if (!pushed.ok && !onOrigin()) {
    const reason = pushReason(pushed.whole);
    throw Object.assign(new BoardError(`${base} didn't reach origin: ${reason}; its worktree is kept, and finishing again pushes ${base} without testing again`), { pushFailed: reason, whole: pushed.whole });
  }
  return pushed.ok ? under : 0;
}

// What follows base reaching origin, with the card closed: its ticket's comment, then release, the land's (release.mjs
// landRelease), ships (docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md).
async function afterPush(site, key, repo, base, { release, commit, fastForwarded, unpushed }, permissions) {
  const lines = [`pushed ${base} to origin${withUnpushed(unpushed)}`];
  // The landed commit is announced on the card's ticket once, when its push put it on origin.
  const github = boardRepo(boardAt(site).route).github;
  if (github) {
    const subject = git(repo, 'log', '-1', '--format=%s', commit).out;
    const posted = await commentTicket(await boardSource(site), (await loadToChange(site, key)).item, { lead: `Merged into ${base}`, title: subject, url: `https://github.com/${github}/commit/${commit}` }, { repo: github });
    if (posted) lines.push(wordsOf((await appendStatus(site, key, posted.kind, posted.inputs)).line));
  }
  // One line on the task for the push: whether this land fast-forwarded base, the unpushed commits it took along, and a
  // release that shipped.
  const shipped = release ? shipRelease(repo, release, permissions, site) : null;
  await appendStatus(site, key, 'pushed', { base, fastForwarded, unpushed, release: shipped && !shipped.failed && !shipped.offer ? release.version : undefined });
  if (!shipped) return lines;
  if (shipped.failed) await appendStatus(site, key, 'push-failed', { base: `release ${release.version}`, error: shipped.failed });
  if (shipped.offer) await offerScript(site, key, shipped.offer);
  return [...lines, shipped.line];
}

// The card's Run card: the script's text goes to a file for appendMessage, which stores it whole on the thread line.
async function offerScript(site, key, { text, body }) {
  const dir = fs.mkdtempSync(path.join(runDir(), 'offer-'));
  try {
    const file = path.join(dir, 'script.sh');
    fs.writeFileSync(file, body);
    await appendMessage(site, key, { text, script: file });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function checkSendable({ path: dir, branch, base }) {
  if (!fs.existsSync(dir)) fail(`no worktree at ${dir}`);
  if (git(dir, 'status', '--porcelain').out) fail(`${dir} has uncommitted changes; commit them there first`);
  if (Number(git(dir, 'rev-list', '--count', `refs/remotes/origin/${base}..HEAD`).out) === 0) nothingToLand(`${branch} has no commits beyond ${base}; nothing to send for review`);
}

// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
// The title and body a finish gives the card's PR, refused when off the standard. A PR it opens (opens) is titled by a
// Conventional subject, the builder's --title (given), else the card's title
// (docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md), ending " (<ticket>)" with the card's ticket, as its
// squash commit's subject does; it and the PR's body cite no task key
// (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md).
// → {title, body}, title undefined for an open PR that keeps its own, body the kept one or null
async function prWords(site, key, { given, text, opens }) {
  const named = given ?? (opens ? await cardTitleOf(site, key) : undefined);
  const title = named === undefined ? undefined : withTicket(named, (await commitRefs(site, key)).ticket);
  const fault = title !== undefined && subjectFault(title);
  if (fault) fail(`${given === undefined ? "the task's title" : '--title'} "${title}" ${fault}; pass --title "<type>(<scope>): <summary>", at most 100 characters`);
  const body = await keptPRBody(site, key);
  await refuseCites(site, [title, opens ? body ?? text : body]);
  return { title, body };
}

async function sendForReview(site, key, { path: dir, repo, branch, base, title: given, text, callsVerified, lastCheck, tests }) {
  const lost = await pushLost(site, key);
  await callsVerified();
  checkSendable({ path: dir, branch, base });
  // A rebase or fix run pushes to its own PR, and one in a worktree for that PR alone leaves its title and body.
  const run = await prRun(site, key);
  const other = run?.repo ? run : null;
  const github = other?.repo ?? boardRepo(boardAt(site).route).github;
  // docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md: with none recorded, the PR GitHub has open from the
  // branch, whatever its base, is the card's: one opened against the board's branch and retargeted with gh pr edit
  // --base gets no second PR beside it.
  const recorded = run?.pr ?? (github ? await cardPR(site, key) : null);
  const found = github && !recorded ? openPROf(github, branch, dir) : null;
  const open = recorded ?? found;
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: a block holds
  // the PR's opening, or a plain remote's push for its merge; a push to an open PR (a rebase or fix run's) goes on.
  const blocked = !open && blockWordsOf(await shownCard(site, key));
  if (blocked) fail(`${await cardName(site, key)} is blocked ${blocked}, so its PR waits; it opens once nothing blocks it`);
  const { title, body } = other ? { title: undefined, body: null } : github ? await prWords(site, key, { given, text, opens: !open }) : { title: given, body: null };
  const report = await testReport(site, key, { phase: 'landing' });
  const on = `refs/remotes/origin/${base}`;
  const nothingToTest = () => testedAsIs(repo, branch, branch, on);
  const name = await cardName(site, key);
  const { head } = await throughTestGate('push', { dir, repo, branch, base, name, whose: { site, key, name } }, { ask: await askOf(site, key), report, lost, file: await itemFileOf(site, key) }, {
    nothingToTest,
    prepare: () => {
      const tested = nothingToTest();
      if (tested) console.log(`${branch} was tested on ${base} as it is now; not testing it again`);
      return { ...under(dir, on), tested };
    },
    runTests: await buildTests(site, key, { dir, branch, on, tests: tests.runTests }),
    runOnBase: tests.runOnBase,
  });
  await refuseMoved({ path: dir, branch }, head);
  await lastCheck();
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: to a card's open PR, a rebased
  // branch goes with a lease on origin's branch as the worktree last fetched it, and the PR stays as it is; a PR found
  // open on GitHub has its branch fetched first.
  if (found) git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  const from = open ? git(dir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`).out : null;
  const pushed = open ? git(dir, 'push', '--quiet', `--force-with-lease=refs/heads/${branch}:${from}`, 'origin', `HEAD:refs/heads/${branch}`)
    : git(dir, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
  if (!pushed.ok) fail(`could not push ${branch} to origin: ${pushed.err}`);
  // docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md: the body the build kept
  // (--body-file), read above, opens the PR, or replaces an open one's; with none kept, a new PR's body is text.
  if (open) {
    // Rebase-only: no more commits on base than the PR had, so the run replayed the PR's commits and added none of its own.
    const ahead = (tip) => Number(git(dir, 'rev-list', '--count', `refs/remotes/origin/${base}..${tip}`).out);
    await recordRebase(site, key, { from, to: git(dir, 'rev-parse', 'HEAD').out, replayed: ahead('HEAD') <= ahead(from) });
    await endFixRun(site, key);
    if (other) await leavePRTree(site, key);
    const set = await setItem(site, key, { pr: other ? `${other.repo}#${open}` : open });
    await appendMessage(site, key, { text });
    if (other) return { said: `pushed ${branch} to PR ${other.repo}#${open}`, lines: set.lines };
    const replaced = [title && 'title', body && 'body'].filter(Boolean).join(' and ');
    if (!replaced) return { said: `pushed ${branch} to PR #${open}`, lines: set.lines };
    const edited = ghSync(['pr', 'edit', String(open), '--repo', github, ...(title ? ['--title', title] : []), ...(body ? ['--body', body] : [])], { cwd: dir });
    if (edited.status !== 0) return { said: `pushed ${branch} to PR #${open}, but its ${replaced} wasn't replaced: ${(edited.stderr || `gh exited ${edited.status}`).trim().split('\n')[0]}`, lines: set.lines };
    if (body) await dropPRBody(site, key);
    return { said: `pushed ${branch} to PR #${open} and replaced its ${replaced}`, lines: set.lines };
  }
  if (!github) {
    const set = await setItem(site, key, { pushed: branch });
    await appendMessage(site, key, { text });
    return { said: `pushed ${branch} for its merge`, lines: set.lines };
  }
  const created = ghSync(['pr', 'create', '--draft', '--repo', github, '--base', base, '--head', branch, '--title', title, '--body', body ?? text], { cwd: dir });
  // gh prints the new PR's URL alone on stdout. One gh wouldn't open, since the branch has a PR opened after the read
  // above, moves the card to that PR.
  const number = created.status === 0 ? Number(path.posix.basename(created.stdout.trim())) : openPROf(github, branch, dir);
  if (!number) {
    const { reason, whole } = ghFailure(created);
    throw Object.assign(new BoardError(`could not open a draft PR for ${branch}: ${reason}`), { whole, limited: created.limited });
  }
  const set = await setItem(site, key, { pr: number });
  await appendMessage(site, key, { text });
  await dropPRBody(site, key);
  // The PR is announced on the card's ticket once, when this finish opened it, not when it found one already open.
  if (created.status === 0) {
    const { item } = await loadToChange(site, key);
    const posted = await commentTicket(await boardSource(site), item, { lead: 'PR opened', title, url: `https://github.com/${github}/pull/${number}` }, { repo: github });
    if (posted) set.lines.push(wordsOf((await appendStatus(site, key, posted.kind, posted.inputs)).line));
  }
  return { said: `draft PR #${number} opened`, lines: set.lines };
}

// The number of the PR open in github from branch, whatever its base, or null when there is none or gh can't say.
function openPROf(github, branch, dir) {
  const listed = ghSync(['pr', 'list', '--repo', github, '--head', branch, '--state', 'open', '--json', 'number', '--jq', '.[0].number'], { cwd: dir });
  return (listed.status === 0 && Number(listed.stdout.trim())) || null;
}
