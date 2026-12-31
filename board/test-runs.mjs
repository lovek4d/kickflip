// A worktree's or checkout's test runs: the node test runner or the repo's test script, cut off with all it started at
// its limit, the rerun of failing files on the base, the host's turns and busy wait, and passTests' verdict, for lands
// (land.mjs), hand-backs (finish.mjs), `board.mjs test` (commands.mjs) and the nightly suite (hub/nightly-suite.mjs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { BoardError, landRefusal } from './checks.mjs';
import { nodeBin } from '../bin/install.mjs';
import { affectedTests, browserTests, checkTests, ownTests } from './affected.mjs';
import { releaseVersion } from './commit-message.mjs';
import { stopAll } from '../shared/process-tree.mjs';
import { hostTmpEnv, isDeadRunDir, makeRunDir } from '../shared/run-dir.mjs';
import { readMachineState } from '../shared/machine-gate.mjs';
import { besideTheLine, holdFile, holdingTurn, turnArgv, turnEnv } from './turn-line.mjs';
import { saying, spoken } from '../shared/refs.mjs';
import { buildScriptError, scriptFileOf, scriptHomeOf } from './build-script.mjs';
import { startKept } from './kept.mjs';
import { withinLimit } from './test-watch.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { cloneNodeModules } from './node-modules-clone.mjs';
import { tapFailures } from './tap-failures.mjs';
import { gitAsync } from './git.mjs';

const fail = (msg) => { throw new BoardError(msg); };

function testFiles(dir) {
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === '.repos' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (e.name.endsWith('.test.mjs')) found.push(path.join(d, e.name));
    }
  };
  walk(dir);
  return found.sort();
}

const EXIT_WITH_RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'exit-with-run.mjs');
const TEST_FILE_TIMES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'test-file-times.cjs');

// The test files a run starts at once: half the host's cores, at least two, so a suite and the builders' own test runs
// don't pile their files up on a loaded Mac (docs/adr/2026-11-12-1600-the-test-runner-caps-concurrency-to-half-the-cores.md,
// docs/adr/2026-11-18-0400-builds-run-at-background-priority.md).
export const testConcurrency = () => Math.max(2, Math.floor(os.availableParallelism() / 2));

const EXIT_WITH_STARTER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'exit-with-starter.cjs');

// The `node --test` arguments of a run over files, whose runner writes their starts and ends (test-file-times.cjs) and
// exits once the run's starter is gone (exit-with-starter.cjs).
export const testArgs = (testLimit, files) => ['--test', `--require=${EXIT_WITH_STARTER}`, `--require=${TEST_FILE_TIMES}`, '--test-reporter=tap', `--test-concurrency=${testConcurrency()}`, `--test-timeout=${testLimit}`, ...files];

// The worktree's tests, as a promise, at Hub settings' Builds and test suites priority (startRun): files, repo-relative, else every
// *.test.mjs file in it, testConcurrency() of them at once. NODE_TEST_CONTEXT is dropped, since a run started from inside a test would otherwise report to that test's runner instead of exiting with its own result,
// and KICKFLIP_BROWSER_TESTS, since which tests a run leaves out is for its own env to say. KICKFLIP_TAILSCALE is a failing
// stub, so a test's hub never reaches the host's Tailscale; a test with its own stub names it. The run's keeper kills it
// with everything it started once this process is gone (startRun); a node process of it that made itself a daemon, which
// the keeper can't find, exits by itself (exit-with-run.mjs). Each test fails once it runs past
// testLimit; each test file's process ends once fileLimit passes with no test of it finishing, failed by name with the
// tests it is in, what holds it open and the commands it waits on, whether a handle its tests left holds it open, a
// child it awaits runs on, or it is stuck before its tests start, which testLimit never bounds
// (docs/adr/2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md). One that can't end itself is
// killed by the runner (test-file-times.cjs). watch, when given, holds the
// whole run to its repo's time limit (test-watch.mjs). A run it stops is killed with everything it started, so a
// hung file's child dies with it, and → {hung: {after, why, files}} naming the files still running, with the partial output and
// those processes saved to the log (docs/adr/2026-11-05-0725-land-suites-run-side-by-side-under-a-time-limit.md). One
// watch's signal stops throws the signal's reason instead, with no result reported and no log.
// Whatever the run's tests left running is killed as the run exits, and the temp folder its TMPDIR names is removed. A
// test file's headless Chromes end with the file (docs/adr/2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md).
/** @param {string} dir @param {{files?: string[], testLimit?: number, fileLimit?: number, watch?: import('./test-watch.mjs').Watch, report?: any, every?: number, env?: any}} [opts] @returns {Promise<any>} */
async function runFiles(dir, { files: chosen, testLimit = 5 * 60 * 1000, fileLimit = 10 * 60 * 1000, watch, report, every = REPORT_EVERY, env: added } = {}) {
  const files = chosen ? chosen.map((f) => path.join(dir, f)) : testFiles(dir);
  if (!files.length) return { ok: true, pass: 0, fail: 0 };
  watch?.covers(files.map((f) => path.relative(dir, f)), chosen ? testFiles(dir).length : files.length);
  const began = Date.now();
  const said = [report?.start(chosen ? `${files.length} test files` : `full suite, ${files.length} test files`)];
  // Without KICKFLIP_HOST_TMPDIR a land a test starts keeps the run's TMPDIR (shared/run-dir.mjs hostTmpEnv).
  const { NODE_TEST_CONTEXT: _, KICKFLIP_HOST_TMPDIR: __, KICKFLIP_BROWSER_TESTS: ___, ...rest } = process.env;
  // A run started from inside a run's test has an import already, maybe another checkout's copy: this run's replaces it.
  const exitWithRun = `--import=${JSON.stringify(EXIT_WITH_RUN)}`;
  const options = [rest.NODE_OPTIONS?.replace(/\s*--import="[^"]*\/exit-with-run\.mjs"/g, '').trim(), exitWithRun].filter(Boolean).join(' ');
  // The run's own temp folder, its TMPDIR, removed as it ends: a test file killed outright leaves its temp dirs there.
  // A run that is itself killed leaves it to the hub's sweep (docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md).
  const tmp = makeRunDir();
  const env = { ...rest, TMPDIR: tmp, KICKFLIP_TAILSCALE: '/usr/bin/false', KICKFLIP_TEST_RUN: String(process.pid), KICKFLIP_TEST_FILE_LIMIT: String(fileLimit), KICKFLIP_TEST_TIMES: path.join(tmp, TIMES_FILE), NODE_OPTIONS: options, ...added };
  let ended = null;
  const timed = () => ended ?? fileTimes(path.join(tmp, TIMES_FILE), dir);
  const run = await startRun([nodeBin(), ...testArgs(testLimit, files)], { cwd: dir, env, watch, running: () => timed().running, times: () => timed().times });
  // The runner's TAP lists every test of every file at the top level, each with its own "ok" or "not ok" line, and
  // names no total before the run ends, so progress counts the tests that have run.
  const testsDone = (tap) => [...tap.matchAll(new RegExp(TEST_DONE, 'gm'))].map((m) => Boolean(m[1]));
  const ticker = report && setInterval(() => { // poll: test-progress
    const done = testsDone(run.stdout);
    said.push(report.update(`${done.length} tests run, ${done.filter(Boolean).length} failing`));
  }, every);
  return run.closed.then(async ({ status, signal }) => {
    ended = timed();
    const { stdout, stderr, left } = run;
    clearInterval(ticker);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
    const count = (name) => Number(stdout.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? 0);
    const result = { ok: status === 0, pass: count('pass'), fail: count('fail') + count('cancelled') };
    const failed = result.ok ? [] : tapFailures(stdout, dir);
    const seconds = Math.round((Date.now() - began) / 1000);
    if (!watch?.signal?.aborted) said.push(report?.end(`${result.pass} passed, ${result.fail} failed in ${minutes(seconds)}`, { failed: result.fail }));
    await Promise.all(said);
    watch?.signal?.throwIfAborted();
    if (result.ok) return result;
    Object.assign(result, saveLog(stdout + stderr, left, 'tap'));
    // The runner's own args name every file, so only its children's name the files still running.
    const children = left?.filter((line) => Number.parseInt(line, 10) !== run.pid);
    if (left) result.hung = { ...watch.stopped(), files: files.filter((f) => children.some((p) => p.includes(f))).map((f) => path.relative(dir, f)) };
    const firstErr = stderr.trim().split('\n')[0];
    result.error = `${signal ? `test runner killed by ${signal}` : `test runner exited ${status}`}${firstErr ? `: ${firstErr}` : ''}`;
    // Each failing test with its file, by the location the runner reports for it.
    result.failed = failed.map((f) => ({ ...f, file: files.map((file) => path.relative(dir, file)).find((rel) => f.location?.includes(`/${rel}:`)) }));
    return result;
  });
}

// nodeTests' answer for a failed run of runFiles.
function failedRun({ failed, ...result }) {
  // Sorted: the runner reports files in the order they end.
  const failedFiles = [...new Set(failed.map((f) => f.file).filter(Boolean))].sort();
  const of = (rel) => failed.filter((f) => f.file === rel);
  return {
    ...result,
    failures: failed.map((f) => f.text),
    // The failing tests' names, without a parent that failed over its own subtests.
    failedTests: failed.map((f) => f.name).filter((name, _, names) => !names.some((n) => n.startsWith(`${name} > `))),
    // The test files holding a failing test, each with its failures' keys.
    failedFiles,
    signatures: Object.fromEntries(failedFiles.map((rel) => [rel, of(rel).map((f) => f.key)])),
    // The failing files with a failure before their checks ran (tapFailures setup).
    setupFiles: failedFiles.filter((rel) => of(rel).some((f) => f.setup)),
  };
}

// [A test file that loses its Chrome runs once more](../docs/adr/2026-12-25-2359-a-test-file-that-loses-its-chrome-runs-once-more.md)
// runFiles' run, and one more of each file that failed only as its Chrome was lost, with no check failing. The second
// run's results stand for those files, and chromeLost is [{files, log}], what ran again and the first run's output.
/** @type {typeof runFiles} */
export async function nodeTests(dir, opts = {}) {
  const first = await runFiles(dir, opts);
  if (first.ok) return first;
  const lost = [...new Set(first.failed.filter((f) => f.chromeLost && f.file).map((f) => f.file))]
    .filter((rel) => first.failed.every((f) => f.file !== rel || f.chromeLost || f.follows));
  if (first.hung || !lost.length) return failedRun(first);
  const { report } = opts;
  const again = await runFiles(dir, { ...opts, files: lost, report: report && { ...report, start: (_, of) => report.start(`${lost.join(', ')} again, with a new Chrome`, of) } });
  const others = first.failed.filter((f) => !lost.includes(f.file));
  const gone = first.failed.length - others.length;
  const chromeLost = [{ files: lost, log: first.log }];
  const counts = { pass: first.pass + gone - again.fail, fail: first.fail - gone + again.fail };
  if (again.ok && !others.length) return { ok: true, ...counts, chromeLost };
  return failedRun({ ...first, ...(again.ok ? {} : again), ...counts, chromeLost, failed: [...others, ...(again.failed ?? [])] });
}
// What a run's lines say of a file that ran again (nodeTests chromeLost).
export const chromeLostWords = ({ files, log }) => `${files.join(', ')} lost Chrome with no check failing, so ran once more with a new one${log ? `; the first output: ${log}` : ''}`;
// A test's line in the runner's TAP, once it finished: "ok" or "not ok", its number and name.
const TEST_DONE = /^(not )?ok \d+ /m;
// How often a run's progress is reported.
const REPORT_EVERY = 2 * 60 * 1000;
// The file in the run's temp folder where the test runner writes each test file's start and end (test-file-times.cjs).
const TIMES_FILE = 'test-file-times';
// file read so far, for a run in dir: → {times: each ended test file's seconds, one under a second left out, and each
// running one's so far, running: the files that began and haven't ended}, repo-relative
function fileTimes(file, dir) {
  const began = new Map();
  const times = {};
  const shown = (f) => path.relative(f.startsWith(`${dir}/`) ? dir : fs.realpathSync(dir), f);
  const took = (f, ms) => { if (ms >= 1000) times[shown(f)] = Math.round(ms / 100) / 10; };
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []) {
    const { file: test, state, at } = JSON.parse(line);
    // A test file that a test started itself, in a scratch folder, is no file of the run.
    if (shown(test).startsWith('..')) continue;
    if (state === 'began') { began.set(test, at); continue; }
    took(test, at - began.get(test));
    began.delete(test);
  }
  for (const [test, at] of began) took(test, Date.now() - at);
  return { times, running: [...began.keys()].map(shown) };
}
const minutes = (seconds) => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

// A test run's argv run at Hub settings' Builds and test suites priority (turn-line.mjs turnArgv) in dir, under a keeper
// (kept.mjs). Everything it started (shared/process-tree.mjs) is killed as it exits, once this process is gone, or when
// watch stops the run (test-watch.mjs), which is given what running() still runs and the seconds times() of its test files.
// → {pid, stdout, stderr, both, left, closed}: pid, the run's own first process, null until it has started; the output so
// far, stdout and stderr each and both as they came; left, null unless the run was stopped, the processes killed then,
// each its pid and command; closed, a promise of {status, signal} once nothing of the run is left. A run that couldn't
// start exits 127, as a shell's does, and says why on its stderr.
/** @param {string[]} argv @param {{cwd: string, env: any, watch?: import('./test-watch.mjs').Watch, running: () => string[], times?: () => Record<string, number>}} opts */
async function startRun(argv, { cwd, env, watch, running, times = () => ({}) }) {
  const wrapped = await turnArgv(argv);
  const turn = await turnEnv();
  const unread = (why) => console.error(`ending a test run: ${why}`);
  const { child, started, ended } = startKept(wrapped, { cwd, env: { ...env, ...turn }, stdio: ['pipe', 'pipe', 'pipe'], hold: holdFile(), grace: 0, unread });
  /** @type {{pid: number | null, stdout: string, stderr: string, both: string, left: string[] | null, closed?: Promise<{status: number, signal: string}>}} */
  const run = { pid: null, stdout: '', stderr: '', both: '', left: null };
  started.then((pid) => { run.pid = pid; });
  let closed = false;
  child.stdout.setEncoding('utf8').on('data', (d) => { run.stdout += d; run.both += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { run.stderr += d; run.both += d; });
  const outputEnds = new Promise((resolve) => { child.once('close', resolve); });
  const result = ended.then(({ code, signal }) => ({ status: code, signal }), (e) => {
    const why = `${argv[0]} couldn't start: ${e.message}\n`;
    run.stderr += why;
    run.both += why;
    return { status: 127, signal: null };
  });
  let cut;
  const stop = () => {
    if (closed) return;
    run.left = [];
    cut = started.then((pid) => (pid ? stopAll([pid], { grace: 0, unread }) : [])).then((killed) => { run.left = killed.map((p) => `${p.pid} ${p.args}`); });
    // A daemon, which left the run's session and lost its parent, can still hold the output pipes open.
    result.then(() => { child.stdout.destroy(); child.stderr.destroy(); });
  };
  run.closed = Promise.all([result, outputEnds]).then(async ([answer]) => {
    closed = true;
    await cut;
    return answer;
  });
  watch?.attach({ stop, output: () => run.both, running, times });
  return run;
}

// A failed run's output, with the processes still running when it was stopped, saved to ~/.claude/kickflip/logs as
// land-<uuid>.tap or .log. → {log: the file} or {logError}
function saveLog(output, left, extension) {
  const logs = logsDir();
  try {
    fs.mkdirSync(logs, { recursive: true });
    const log = path.join(logs, `land-${randomUUID()}.${extension}`);
    fs.writeFileSync(log, output + (left ? `\n# processes still running at the cutoff\n${left.join('\n')}\n` : ''), { mode: 0o600 });
    return { log };
  } catch (e) { return { logError: `Could not save the full test output: ${e.message}` }; }
}

// docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md
// A repo's tests as passTests' runTests, for a run in a worktree or checkout: the board's test script, found as its
// release script is (build-script.mjs scriptFileOf: kickflip's for the board's repo, else the run's `.kickflip/test`), run
// whole and handed base when there is one; else nodeRun, the node test files the change since base affects
// (affectedRun), or every one with no base; else a refusal naming where the script goes. A script that exits 0 having
// run nothing opts a repo out.
/** @param {{site?: any, base?: string, say?: any, nodeRun?: any}} opts */
export const repoRun = ({ site, base, say = console.log, nodeRun = base ? affectedRun(base, say) : (dir, opts) => nodeTests(dir, opts) }) => async (dir, opts = {}) => {
  const file = scriptFileOf(site, 'test', dir);
  if (fs.existsSync(file)) {
    say(`testing with ${testShown(site)}${base ? `, handed ${base}` : ''}`);
    return scriptTests(dir, { site, file, args: base ? [base] : [], ...opts });
  }
  if (!testFiles(dir).length) {
    const name = path.basename(path.dirname((await gitAsync(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')).out));
    fail(`no test command for ${name}: add an executable .kickflip/test, or write kickflip's with board.mjs script set test, handed the base; one that exits 0 lands untested`);
  }
  return nodeRun(dir, opts);
};
// How a run's lines name the board's test script.
const testShown = (site) => (scriptHomeOf(site, 'test') === 'kickflip' ? 'scripts/test in kickflip' : '.kickflip/test');
const SCRIPT_LINES = 20;

// The board's test script file run in dir with args and no shell, checked as a build script is (build-script.mjs
// buildScriptError), as commandTests runs it.
/** @param {string} dir @param {{site: any, file: string, args: string[], watch?: import('./test-watch.mjs').Watch, report?: any}} opts */
function scriptTests(dir, { site, file, args, watch, report }) {
  const shown = testShown(site);
  const invalid = buildScriptError(file);
  if (invalid) fail(invalid.replace(/^Build script( \S+(?= must))?/, shown));
  watch?.covers(null, 0);
  return commandTests(dir, { argv: [file, ...args], shown, watch, report });
}

// argv run in dir with no shell, under nodeTests' watch and process-group kill, at Hub settings' Builds and test suites priority;
// shown names it in its lines. report, when given, is told its start and result, the result ending with its last line.
// → {ok, status, pass: 0, fail: 0, passed: the words a pass says}, and on a failure {failures: its exit and last lines, log,
// logError, hung: {after, why, files: [shown]}, error}. A failure names no test file, so passTests never reruns it on the base.
/** @param {string} dir @param {{argv: string[], shown: string, watch?: import('./test-watch.mjs').Watch, report?: any}} opts
 *  @returns {Promise<any>} */
export async function commandTests(dir, { argv, shown, watch, report }) {
  const began = Date.now();
  await report?.start(shown);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const run = await startRun(argv,{ cwd: dir, env: hostTmpEnv(env), watch, running: () => [shown] });
  const { status, signal } = await run.closed;
  watch?.signal?.throwIfAborted();
  const printed = run.both.split('\n').map((line) => line.trimEnd()).filter(Boolean);
  const last = printed.at(-1) ?? '';
  const ok = status === 0 && !run.left;
  const head = `${shown} ${ok ? 'passed' : 'failed'} in ${minutes(Math.round((Date.now() - began) / 1000))}`;
  await report?.end(last ? `${head}: ${last}` : head, { failed: ok ? 0 : 1 });
  if (ok) return { ok, pass: 0, fail: 0, passed: last ? `${shown} passed: ${last}` : `${shown} passed` };
  const exit = signal ? `${shown} was killed by ${signal}` : `${shown} exited ${status}`;
  return {
    ok, status, pass: 0, fail: 0, error: exit, failures: [exit, ...printed.slice(-SCRIPT_LINES)],
    ...(run.left ? { hung: { ...watch.stopped(), files: [shown] } } : {}),
    ...saveLog(run.both, run.left, 'log'),
  };
}

// The tests the change in a worktree since base affects (affected.mjs affectedTests' answer), saying the packages it
// leaves out, with early, those a run starts with: the repo's whole-repo checks (checkTests) and the tests the change
// adds or edits (ownTests); stage names early in a live line and what in a sentence.
function stagedTests(dir, base, say) {
  const { files, full, touched, skipped } = affectedTests(dir, base);
  for (const pkg of skipped) say(`not testing ${pkg}: its dependencies aren't installed in the worktree`);
  const own = ownTests(dir, base).filter((f) => files.includes(f));
  const checks = checkTests(dir).filter((f) => files.includes(f));
  const early = files.filter((f) => own.includes(f) || checks.includes(f));
  const [stage, what] = !checks.length ? ['own tests', "the change's own tests"]
    : own.length ? ['checks and own tests', "the repo's checks and the change's own tests"] : ['checks', "the repo's checks"];
  return { files, full, touched, early, stage, what };
}
// One stage's files run (nodeTests), its report's start led by the stage's name, for the card's live line.
const runStage = (dir, stage, files, { report, watch, env = undefined }) => nodeTests(dir, {
  files, watch, env, report: report && { ...report, start: (words, opts) => report.start(`${stage}, ${words}`, opts) },
});

// The tests the change in a worktree since base affects, as passTests' runTests, saying which run.
// [A land runs the repo-wide checks with the change's own tests first](../docs/adr/2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md):
// the early ones (stagedTests) run first, the rest only once they pass, answering as one (counts summed, else the
// failing run's). A first run that fails answers with rest(), the other files' run, for passTests to start once it
// excuses the failure.
// [A land leaves the browser tests it didn't edit to the nightly](../docs/adr/2026-12-25-2330-a-land-leaves-the-browser-tests-it-didnt-edit-to-the-nightly.md):
// the files the change doesn't add or edit run without their browser tests, but for a release's, which ships what the
// base holds. The answer's env is what its run had, for a rerun on the base, and release says it was a release's.
/** @param {string} base @param {(line: string) => void} [say] @returns {(dir: string, opts?: {report?: any, watch?: any}) => Promise<any>} */
export const affectedRun = (base, say = console.log) => async (dir, { report, watch } = {}) => {
  const { files, full, touched, early, stage, what } = stagedTests(dir, base, say);
  const others = files.filter((f) => !early.includes(f));
  const release = Boolean(releaseVersion((await gitAsync(dir, 'log', '-1', '--format=%s')).out));
  const left = release ? 0 : browserTests(dir, others).length;
  const leaving = left ? `, ${left} without ${left === 1 ? 'its' : 'their'} browser tests, which the nightly runs` : '';
  const env = left ? { KICKFLIP_BROWSER_TESTS: 'off' } : undefined;
  if (!early.length || !others.length) {
    say(`${full ? `testing every test file, as ${full}` : `testing the ${files.length} test files the change affects`}${leaving}`);
    return { ...await nodeTests(dir, { files, report, watch, env }), touched, env, release };
  }
  say(`testing ${what} first, ${early.length} test files`);
  const first = await runStage(dir, stage, early, { report, watch });
  const rest = async () => {
    say(`${full ? `testing every other test file, as ${full}` : `testing the other ${others.length} test files the change affects`}${leaving}`);
    const second = await runStage(dir, 'other tests', others, { report, watch, env });
    return { ...second, pass: first.pass + second.pass, fail: first.fail + second.fail, touched, env, release, chromeLost: [...(first.chromeLost ?? []), ...(second.chromeLost ?? [])] };
  };
  return first.ok ? rest() : { ...first, touched, release, rest };
};
// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
// affectedRun's first stage alone, as passTests' runTests: the early tests (stagedTests), the rest left to the land.
/** @param {string} base @param {(line: string) => void} [say] @returns {(dir: string, opts?: {report?: any, watch?: any}) => Promise<any>} */
export const checksRun = (base, say = console.log) => async (dir, { report, watch } = {}) => {
  const { touched, early, stage, what } = stagedTests(dir, base, say);
  if (!early.length) return { ok: true, passed: "no repo check and no test of the change's own to run; the land runs the tests it affects" };
  say(`testing ${what}, ${early.length} test files; the land runs the rest`);
  return { ...await runStage(dir, stage, early, { report, watch }), touched };
};
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
// What a repo with its own test script runs before its land: nothing, as the script can't be split.
export const LEFT_TO_LAND = "this repo's own test script runs as the task lands and in the nightly suite, not before";
// The tests of a build before it lands, a hand-back's or a push's, as passTests' runTests: checksRun, or none in a repo
// with its own test script. A repo with neither script nor tests refuses, as its land would (repoRun).
/** @param {{site?: any, base: string, say?: any}} opts */
export const beforeLandRun = ({ site, base, say = console.log }) => async (dir, opts = {}) => (fs.existsSync(scriptFileOf(site, 'test', dir))
  ? { ok: true, passed: LEFT_TO_LAND } : repoRun({ site, base, say, nodeRun: checksRun(base, say) })(dir, opts));
// docs/adr/2026-11-14-1530-a-land-reruns-an-untouched-failing-test-on-main.md
// Runs test files on base's commit in a checkout of its own (onCheckout). → {failedFiles: the files among them that
// fail there too, signatures: each one's failures' keys, setupFiles: those that failed before their checks (nodeTests)}.
/** @param {string} repo @param {string} base @param {string[]} files @param {{watch?: import('./test-watch.mjs').Watch, env?: any}} [of] the run they failed in */
export function failingOnBase(repo, base, files, { watch, env } = {}) {
  return onCheckout(repo, base, `to rerun ${files.join(', ')}`, async (dir) => {
    const rerun = await nodeTests(dir, { watch, env, files: files.filter((f) => fs.existsSync(path.join(dir, f))) });
    return rerun.ok ? { failedFiles: [], signatures: {}, setupFiles: [] } : { failedFiles: rerun.failedFiles, signatures: rerun.signatures, setupFiles: rerun.setupFiles };
  });
}

// Removes repo's base checkouts no running process holds: each is a run folder (shared/run-dir.mjs), so one whose process
// is gone was left by a killed run.
async function pruneLeftBaseCheckouts(repo) {
  const folders = (await gitAsync(repo, 'worktree', 'list', '--porcelain')).out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  for (const folder of folders) {
    if (!isDeadRunDir(folder)) continue;
    await gitAsync(repo, 'worktree', 'remove', '--force', folder);
    await fs.promises.rm(folder, { recursive: true, force: true });
  }
  await gitAsync(repo, 'worktree', 'prune');
}

// fn(dir) on a detached checkout of ref in repo, in a run folder of its own removed once fn settles (and, as it starts, those a
// killed run left); refuses when ref can't be checked out, naming why it was wanted ("to rerun …"). → fn's answer
export async function onCheckout(repo, ref, why, fn) {
  await pruneLeftBaseCheckouts(repo);
  const dir = makeRunDir();
  const added = await gitAsync(repo, 'worktree', 'add', '--quiet', '--detach', dir, ref);
  if (!added.ok) { fs.rmSync(dir, { recursive: true, force: true }); fail(`could not check out ${ref} ${why}: ${added.err}`); }
  try {
    await cloneNodeModules(dir);
    return await fn(dir);
  } finally {
    // Not holding the event loop: removing a copy of node_modules takes seconds when it is large.
    await gitAsync(repo, 'worktree', 'remove', '--force', dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Resolves once the host doesn't read busy by the rule that holds new work (shared/machine-gate.mjs readMachineState:
// the sidebar's Hub row and a launch's hold), saying HOST_BUSY once, to say and to report's live line, when it has to
// wait. Every heavy job waits here before it starts, bumped or not
// ([A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)),
// but a task's on Force run (forced(), asked again at each read, so one turned on meanwhile ends the wait).
// wait(ms) is the pause between reads, which ends as signal aborts: the wait then throws the signal's reason.
// → whether it had to wait
export const HOST_BUSY = 'waiting: the host is busy';
const HOST_RECHECK_MS = 30_000;
/** @param {{say?: any, report?: any, wait?: any, forced?: () => Promise<boolean>, signal?: AbortSignal}} [opts] */
export async function untilHostEases({ say = console.log, report, wait = sleep, forced = async () => false, signal } = {}) {
  const held = async () => readMachineState().state === 'busy' && !await forced();
  if (!await held()) return false;
  say(HOST_BUSY);
  await report?.update(HOST_BUSY, { busy: true, hostBusy: true });
  do {
    try { await wait(HOST_RECHECK_MS, undefined, { signal }); } finally { signal?.throwIfAborted(); }
  } while (await held());
  return true;
}

// [Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// The one way tests get to run on the host: a land's and the nightly suite's hold its turn (turn-line.mjs holdingTurn,
// whose ask, the card's place in the line, the rest of the options is). outside: they are a change's own few test files,
// a builder's, a hand-back's or a PR push's, which take no turn and wait only for a benchmark (besideTheLine). Without an onWait of its own each wait, and each change of the card's place, is said, to
// say and to report's live line.
/** @param {string} card @param {() => any} fn
 *  @param {{say?: any, report?: any, onWait?: any, onTurn?: any, asked?: number, site?: any, key?: any, first?: any, check?: boolean, blocked?: boolean, kind?: string, outside?: boolean, signal?: AbortSignal}} [opts] */
export function testTurn(card, fn, { say = console.log, report, onWait, outside = false, ...ask } = {}) {
  const tell = (_, place) => {
    const words = saying(place, (at) => `waiting: ${at}`);
    return Promise.all([say(spoken(words)), report?.update(words, { busy: true })]);
  };
  return (outside ? besideTheLine : holdingTurn)(card, fn, { onWait: onWait ?? tell, ...ask });
}

// What became of a run stopped past its time limit, in a refusal's and the nightly's words, from its result's hung.
/** @param {{after: string, why: string, fix?: string, files: string[]}} hung */
export const stoppedTests = ({ after, why, files }) => `tests stopped past their time limit of ${after} in ${files.join(', ') || 'the test runner'} (${why})`;

// Runs the worktree's tests (runTests, else the full suite) at once, the caller having waited for its turn (testTurn)
// and the host (untilHostEases), refusing on a failure with each failing test, or on a run stopped past its time limit
// with the files still running, and outcome, what the refusal left undone.
// report, when given, is told the run's start, progress and result ({start, update, end}, each taking words; nodeTests).
// onBaseRun, when given, runs the failing test files on base (failingOnBase's answer) once the run fails
// (docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md). When every one fails there too,
// and each is one the change doesn't reach (the run's touched; a run with none touched every file) or fails there with
// the same failures (signatures), the run passes, answering {failingOnBase: those files}, and the land goes on, the
// failure left to main's fix (found), not the card.
// When every one fails there too but a touched one fails differently, the refusal carries failsOnBase, the failing
// files, so the land waits on main's fix rather than the card's. A release's (the run's release) does for any failure
// the base shares: it ships what the base holds.
// A file that failed before its checks ran, in the run or on base (setupFiles), excuses nothing: a check that never ran
// on main can't say the change kept it, so the run refuses as the change's own failure
// (docs/adr/2026-12-10-0511-a-land-excuses-only-a-main-failure-whose-test-reached-its-checks.md).
// whose, when given, is whose run it is, held to its repo's time limit from here to the verdict (test-watch.mjs
// withinLimit). signal, when it aborts, stops that run and its rerun on base; passTests then throws its reason, whatever
// the tests came to.
/** @param {string} dir @param {{say?: any, runTests?: any, outcome: string, report?: any, onBaseRun?: any, whose?: import('./test-watch.mjs').Whose, signal?: AbortSignal}} opts */
export async function passTests(dir, { say = console.log, runTests = nodeTests, outcome, report, onBaseRun, whose, signal }) {
  await cloneNodeModules(dir);
  signal?.throwIfAborted();
  // What a run's failure comes to once its failing files are rerun on the base.
  const judge = async (tests, watch) => {
    if (tests.ok || tests.hung || !onBaseRun || !tests.failedFiles?.length) return { tests };
    const onBase = await onBaseRun(tests.failedFiles, { watch, env: tests.env });
    if (watch?.stopped()) return { tests: { ...tests, hung: { ...watch.stopped(), files: tests.failedFiles } } };
    if (!tests.failedFiles.every((f) => onBase.failedFiles.includes(f))) return { tests };
    const unchecked = tests.failedFiles.filter((f) => tests.setupFiles?.includes(f) || onBase.setupFiles?.includes(f));
    if (unchecked.length) return { tests, unchecked };
    const same = (f) => tests.touched?.includes(f) === false
      || JSON.stringify([...tests.signatures[f]].sort()) === JSON.stringify([...onBase.signatures[f]].sort());
    return !tests.release && tests.failedFiles.every(same) ? { tests, excused: tests.failedFiles } : { tests, failsOnBase: tests.failedFiles };
  };
  /** @param {import('./test-watch.mjs').Watch} [watch] @returns {Promise<any>} */
  const verdict = async (watch) => {
    const first = await judge(await runTests(dir, { report, watch }), watch);
    // An excused first stage left the other files unrun (affectedRun): they still have to pass.
    if (!first.excused || !first.tests.rest) return first;
    const others = await judge(await first.tests.rest(), watch);
    if (!others.tests.ok && !others.excused) return others;
    return { tests: others.tests, excused: [...first.excused, ...(others.excused ?? [])] };
  };
  const { tests, failsOnBase, excused, unchecked = [] } = await withinLimit(dir, whose, verdict, (v) => v.tests.ok && !v.excused, signal);
  signal?.throwIfAborted();
  for (const lost of tests.chromeLost ?? []) say(chromeLostWords(lost));
  if (excused) {
    say(`${excused.join(', ')} fail on the base too, so the change didn't break them`);
    return { failingOnBase: excused };
  }
  const log = tests.log ? [`Full test output: ${tests.log}`] : tests.logError ? [tests.logError] : [];
  if (tests.hung) fail([`${stoppedTests(tests.hung)}; ${outcome}`, ...(tests.hung.fix ? [`The orchestrator says what to fix: ${tests.hung.fix}`] : []), ...log].join('\n'));
  if (!tests.ok) landRefusal('tests', [
    `tests failed in ${dir}${tests.fail ? ` (${tests.fail} failing)` : ''}; ${outcome}`,
    ...(tests.failures?.length ? tests.failures : [tests.error || 'test runner failed without test diagnostics']),
    ...unchecked.map((f) => `${f} fails on the base too, but before its checks ran, so it doesn't excuse the change`),
    ...log,
  ].join('\n'), {
    hit: tests.failedTests?.length ? { tests: tests.failedTests } : { error: tests.error || 'the test runner gave no reason' },
    ...(failsOnBase ? { failsOnBase, log: tests.log } : {}),
  });
  say(tests.passed ?? `tests passed: ${tests.pass}`);
}
