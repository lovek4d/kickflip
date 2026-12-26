// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// Holds one test run to its repo's time limit (test-limits.mjs), on the run's whole time from its start: every stage of
// it and the rerun of its failing files on the base. Past the limit the run goes on, its board's orchestrator is asked,
// and the run reads the answer here. With none, it is stopped once ANSWER_MS have passed since it asked and since the
// orchestrator was last active.
import { appendStatus, appendWaitOver } from './cards.mjs';
import { UsageError } from './command-flags.mjs';
import { CHOICES, answerRun, endRun, grownFiles, limitOf, markPast, pastRun, repoOf } from './test-limits.mjs';
import { boardAt } from '../hub/boards.mjs';
import { lastTurn } from '../hub/session-activity.mjs';

export const ANSWER_MS = 15 * 60_000;
// How often a run past its limit looks for its answer.
export const LOOK_MS = 5000;
const REAL_CLOCK = { setTimeout, clearTimeout, now: () => Date.now() };
const TAIL_LINES = 5;

// When the orchestrator of the board at site last wrote to its session's transcript (ms), or null when none can be read.
function lastActiveAt(site) {
  const owner = boardAt(site)?.owner;
  return owner ? lastTurn(owner.repo, owner.session) : null;
}

/** @typedef {{stop: () => void, output: () => string, running: () => string[], times: () => Record<string, number>}} Part
 *  a process of the run: what kills it, its output so far, what of it still runs, and its test files' seconds */
/** @typedef {{attach: (part: Part) => void, covers: (files: string[] | null, of: number) => void, stopped: () => {after: string, why: string, fix?: string} | null, signal?: AbortSignal}} Watch
 *  signal is withinLimit's: a run it stopped throws its reason, and has no result */
/** @typedef {{site: string, key?: string | null, name: string, suite?: 'land' | 'nightly', clock?: any, lastActive?: () => number | null}} Whose */

// fn(watch) run under the limit of whose suite, in dir; passed(its answer) says whether it passed. whose: the board, the
// task's key when it is a task's, and the name its waits and refusals give it; none runs fn with no limit, as nobody
// could answer for it. clock and lastActive are a test's own.
// fn attaches each process it starts, and says which test files it covers: null for a script, which is the whole suite.
// signal, when it aborts, stops the run as the limit does, whatever the run's time, with no line in the task's thread;
// before fn is called, its reason is thrown and fn never runs.
/** @template T @param {string} dir @param {Whose | undefined} whose @param {(watch?: Watch) => Promise<T>} fn @param {(answer: T) => boolean} passed @param {AbortSignal} [signal] @returns {Promise<T>} */
export async function withinLimit(dir, whose, fn, passed, signal) {
  if (!whose) return fn();
  const { site, key = null, name, suite = 'land', clock = REAL_CLOCK, lastActive = () => lastActiveAt(site) } = whose;
  const repo = await repoOf(site, dir);
  signal?.throwIfAborted();
  const { minutes, runs } = limitOf(repo, suite);
  const began = clock.now();
  /** @type {Part[]} */
  const parts = [];
  const ran = new Set();
  let whole = false;
  let id = null;
  let asked = 0;
  let line = null;
  let stopped = null;
  let ended = false;
  let timer;
  let step = Promise.resolve();
  const times = () => Object.assign({}, ...parts.map((p) => p.times()));

  const ask = async () => {
    const now = parts.at(-1);
    id = await markPast({
      repo, suite, site, key, name, minutes, running: now?.running() ?? [], last: runs.map((r) => r.seconds), grew: grownFiles(runs, times()),
      tail: (now?.output() ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-TAIL_LINES).join(' | '),
    });
    asked = clock.now();
    if (key) line = (await appendStatus(site, key, 'tests-past-limit', { minutes }, { pid: process.pid })).line.ts;
  };
  /** @param {string} why @param {string} [fix] */
  const stop = (why, fix) => {
    stopped = { after: `${minutes} minute${minutes === 1 ? '' : 's'}`, why, ...(fix ? { fix } : {}) };
    parts.at(-1)?.stop();
  };
  const look = async () => {
    const answer = pastRun(id)?.answer;
    if (answer) {
      if (answer.choice === 'stop') stop(answer.reason, answer.fix);
      return;
    }
    if (clock.now() - Math.max(asked, lastActive() ?? 0) < ANSWER_MS) return;
    const why = `nobody answered in ${ANSWER_MS / 60_000} minutes`;
    stop(why);
    if (key) await appendStatus(site, key, 'tests-stopped', { why });
  };
  // A step that fails, such as on a held lock, leaves the run going and is tried again at the next.
  const after = (ms) => {
    timer = clock.setTimeout(() => {
      step = (id ? look() : ask()).catch((e) => console.error(`test time limit of ${name}: ${e.message}`)).then(() => { if (!ended && !stopped) after(LOOK_MS); });
    }, ms);
  };
  after(minutes * 60_000);
  const cancel = () => {
    clock.clearTimeout(timer);
    stop(signal.reason.message);
  };
  signal?.addEventListener('abort', cancel);

  let ok = false;
  try {
    const answer = await fn({
      signal,
      attach: (part) => { parts.push(part); if (stopped) part.stop(); },
      covers: (files, of) => {
        for (const f of files ?? []) ran.add(f);
        whole ||= !files || ran.size * 2 >= of;
      },
      stopped: () => stopped,
    });
    ok = passed(answer);
    return answer;
  } finally {
    ended = true;
    signal?.removeEventListener('abort', cancel);
    clock.clearTimeout(timer);
    await step;
    // Keeping the run's length never decides what became of its tests.
    await endRun({ repo, suite, id, seconds: Math.round((clock.now() - began) / 1000), files: times(), passed: ok, whole, stopped: Boolean(stopped) })
      .catch((e) => console.error(`test time limit of ${name}: ${e.message}`));
    if (line) await appendWaitOver(site, key, line);
  }
}

// The orchestrator's answer to a run past its limit (`test answer`), target its task's key or the run's id: reason is
// the thread line's, and a stop's fix, what the builder should fix, goes in the refusal the builder gets, which its notes keep.
/** @param {string} site @param {string} target @param {string} choice @param {string} reason @param {string} [fix] */
export async function answerTests(site, target, choice, reason, fix) {
  if (!CHOICES.includes(choice)) throw new UsageError(`"${choice}" is no answer to a run past its limit: normal, leave or stop`);
  if (fix !== undefined && choice !== 'stop') throw new UsageError('--fix goes with stop: only a stopped run has something for its builder to fix');
  const run = await answerRun(site, target, choice, reason, fix);
  if (run.key) await appendStatus(site, run.key, choice === 'stop' ? 'tests-stopped' : `tests-${choice}`, { why: reason });
  const done = {
    normal: run.ended ? 'its limit follows its length' : 'its limit follows its length once it ends',
    leave: run.ended ? 'the limit stays' : 'it runs on, and the limit stays',
    stop: 'it stops within a few seconds',
  }[choice];
  return { lines: [`${run.name}'s tests: ${choice}; ${done}`] };
}
// The owner's Stop on the thread's line.
export const stopTests = (site, key) => answerTests(site, key, 'stop', 'the owner tapped Stop');
