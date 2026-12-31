// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// Each repo's test time limits, one for lands (a land, a hand-back, a PR push, `board test`) and one for the nightly
// suite, and the runs now past one, in ~/.claude/kickflip/test-limits.json (stored.d.ts TestLimits), shared by every
// board of the repo. A limit moves by two rules alone: up when the orchestrator calls a run past it normal, and down once
// the last KEPT_RUNS passing runs were all well under it. test-watch.mjs holds a run to its limit.
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BoardError } from './checks.mjs';
import { gitAsync } from './git.mjs';
import { alive } from './land-queue.mjs';
import { LINE_WORDS } from './line-length.mjs';
import { boardAt, readJSON, samePath, saveJSON } from '../hub/boards.mjs';
import { boardRepo } from '../hub/board-repo.mjs';
import { withFileLock } from '../hub/locks.mjs';

/** @typedef {import('./stored.d.ts').TestLimits} TestLimits */
/** @typedef {import('./stored.d.ts').TestLimit} TestLimit */
/** @typedef {import('./stored.d.ts').TimedRun} TimedRun */
/** @typedef {import('./stored.d.ts').PastRun} PastRun */

const fail = (msg) => { throw new BoardError(msg); };

// The minutes a repo's limits start at, before any run moves them.
export const START_MINUTES = 5;
export const KEPT_RUNS = 10;
export const CHOICES = ['normal', 'leave', 'stop'];

const limitsFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'test-limits.json');
/** @returns {TestLimits} */
const readLimits = () => ({ repos: {}, past: {}, ...readJSON(limitsFile(), {}) });
// edit(limits) → its answer, the file read and written under its lock. A run past its limit whose process died before it
// ended goes with the next write.
/** @template T @param {(limits: TestLimits) => T} edit @returns {Promise<T>} */
const change = (edit) => withFileLock(limitsFile(), () => {
  const limits = readLimits();
  for (const [id, run] of Object.entries(limits.past)) if (!isOpen(run)) delete limits.past[id];
  const answer = edit(limits);
  saveJSON(limitsFile(), limits);
  return answer;
});
/** @param {PastRun} run */
const isOpen = (run) => Boolean(run.ended) || alive(run.pid);

// The name a repo's limits are kept under: its GitHub name, else its remote, else its folder. source is boardRepo's.
export const repoKey = (source) => source.github || source.remote || source.copy || source.repo;
// The repo a run in dir for the board at site is of: the board's, or for a site off the manifest the checkout's own.
/** @returns {Promise<string>} */
export async function repoOf(site, dir) {
  const board = boardAt(site);
  return board ? repoKey(boardRepo(board.route)) : path.dirname((await gitAsync(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')).out);
}

/** @returns {TestLimit} */
const fresh = () => ({ minutes: START_MINUTES, runs: [] });
// A repo's limit for suite, land or nightly.
/** @param {string} repo @param {'land' | 'nightly'} suite @returns {TestLimit} */
export const limitOf = (repo, suite) => readLimits().repos[repo]?.[suite] ?? fresh();
/** @param {TestLimits} limits @param {{repo: string, suite: 'land' | 'nightly'}} of */
const storedLimit = (limits, { repo, suite }) => ((limits.repos[repo] ??= {})[suite] ??= fresh());

const wholeMinutes = (seconds) => Math.max(1, Math.ceil(seconds / 60));
const longestOf = (runs) => Math.max(...runs.map((r) => r.seconds));
/** @param {TestLimit} limit @param {TimedRun} run */
const keep = (limit, run) => { limit.runs = [...limit.runs, run].slice(-KEPT_RUNS); };
/** @param {TestLimit} limit @param {number} to @param {any} why */
const move = (limit, to, why) => {
  limit.changed = { at: new Date().toISOString(), from: limit.minutes, ...why };
  limit.minutes = to;
};
// A run called normal takes the limit to its length plus 25%, and is kept as one of the runs the limit follows, so the
// next pass doesn't lower it again. The ended runs the new limit covers have nothing left to answer. id is the one the
// run had past its limit.
/** @param {TestLimits} limits @param {string} id @param {PastRun} past @param {TimedRun} run @param {string} reason */
function raise(limits, id, past, run, reason) {
  const limit = storedLimit(limits, past);
  // One that passed before its answer may have been kept as it ended.
  // [A kept test run is told apart by its id](../docs/adr/2026-12-30-1700-a-kept-test-run-is-told-apart-by-its-id.md)
  if (!limit.runs.some((r) => r.id === id)) keep(limit, run);
  const to = wholeMinutes(run.seconds * 1.25);
  if (to > limit.minutes) move(limit, to, { why: 'raised', seconds: run.seconds, reason, site: past.site, key: past.key });
  for (const [id, other] of Object.entries(limits.past)) {
    if (other.ended && other.repo === past.repo && other.suite === past.suite && other.ended.seconds <= limit.minutes * 60) delete limits.past[id];
  }
}
// Once each of the last KEPT_RUNS runs took less than 75% of the limit, it comes down to the longest of them plus 10%.
/** @param {TestLimit} limit */
function lower(limit) {
  const longest = longestOf(limit.runs);
  const to = wholeMinutes(longest * 1.1);
  if (limit.runs.length === KEPT_RUNS && longest < limit.minutes * 60 * 0.75 && to < limit.minutes) move(limit, to, { why: 'lowered', seconds: longest });
}

// A run past its limit is stored, for its board's orchestrator to answer. → its id
/** @param {Omit<PastRun, 'at' | 'pid'>} run @returns {Promise<string>} */
export async function markPast(run) {
  const id = `run-${randomUUID().slice(0, 8)}`;
  await change((limits) => { limits.past[id] = { ...run, at: new Date().toISOString(), pid: process.pid }; });
  return id;
}
/** @param {string} id @returns {PastRun | undefined} */
export const pastRun = (id) => readLimits().past[id];

// A run of repo's suite ended after seconds, files its test files' own times. passed: with nothing failing. whole: it
// ran enough of the repo's tests to say how long they take. id names it when it went past its limit: one called normal
// raises the limit, and one that passed with no answer yet keeps waiting for it, since a run just over the limit ends
// before anybody can answer it.
/** @param {{repo: string, suite: 'land' | 'nightly', id?: string | null, seconds: number, files: Record<string, number>, passed: boolean, whole: boolean, stopped: boolean}} ended */
export const endRun = ({ repo, suite, id = null, seconds, files, passed, whole, stopped }) => change((limits) => {
  const run = { at: new Date().toISOString(), seconds, files, ...(id ? { id } : {}) };
  const past = id ? limits.past[id] : undefined;
  if (id) delete limits.past[id];
  if (stopped) return;
  if (past?.answer?.choice === 'normal') return raise(limits, id, past, run, past.answer.reason);
  if (!passed) return;
  if (whole) {
    const limit = storedLimit(limits, { repo, suite });
    keep(limit, run);
    lower(limit);
  }
  if (past && !past.answer) limits.past[id] = { ...past, ended: run };
});

// The runs past their limit on the board at site, the oldest first: those still running, and those that ended before
// they were answered. → [{id, …PastRun}]
/** @param {string} site @param {TestLimits} [limits] */
export const pastRunsOf = (site, limits = readLimits()) => Object.entries(limits.past)
  .filter(([, run]) => isOpen(run) && samePath(run.site, site))
  .map(([id, run]) => ({ id, ...run })).sort((a, b) => a.at.localeCompare(b.at));

// Answers the newest run past its limit named by target, a task's key or a run's id: choice is one of CHOICES. A run
// still going reads its answer itself (test-watch.mjs) and can be answered again; one that ended is settled here.
// → the run as it was before the answer
/** @param {string} site @param {string} target @param {string} choice @param {string} reason @param {string} [fix] a stop's, what its builder should fix */
export const answerRun = (site, target, choice, reason, fix) => change((limits) => {
  const run = pastRunsOf(site, limits).findLast((r) => r.key === target || r.id === target);
  if (!run) fail(`${target} has no tests past their time limit`);
  if (run.answer?.choice === 'stop') fail(`${run.name}'s tests are being stopped already`);
  if (!run.ended) {
    limits.past[run.id].answer = { choice, reason, ...(fix ? { fix } : {}), at: new Date().toISOString() };
    return run;
  }
  if (choice === 'stop') fail(`${run.name}'s tests ended already; answer normal or leave`);
  delete limits.past[run.id];
  if (choice === 'normal') raise(limits, run.id, run, run.ended, reason);
  return run;
});

// The test files of times, each file's seconds in this run, that grew the most against the median of the runs that ran
// them. from is null for a file no kept run took a second over. → [{file, from, to}], the most first
/** @param {TimedRun[]} runs @param {Record<string, number>} times */
export function grownFiles(runs, times) {
  const before = (file) => {
    const seen = runs.flatMap((r) => r.files?.[file] ?? []).sort((a, b) => a - b);
    return seen.length ? seen[Math.floor(seen.length / 2)] : null;
  };
  return Object.entries(times).map(([file, to]) => ({ file, from: before(file), to }))
    .filter((f) => f.to - (f.from ?? 0) >= 1)
    .sort((a, b) => (b.to - (b.from ?? 0)) - (a.to - (a.from ?? 0))).slice(0, GREW_SHOWN);
}
const GREW_SHOWN = 5;

// A length in seconds, as "45s" or "3m 5s".
export const lengthWords = (seconds) => {
  const s = Math.round(seconds);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const NIGHTLY_REF = { land: 'tests', nightly: 'nightly suite' };
/** @param {PastRun & {id: string}} run */
function nextOf(run) {
  const target = run.key ?? run.id;
  const grew = run.grew.map((f) => `${f.file} ${f.from === null ? 'under 1s' : lengthWords(f.from)} → ${lengthWords(f.to)}`);
  const facts = [
    run.ended ? `Its tests passed in ${lengthWords(run.ended.seconds)}, past their ${run.minutes} minute limit`
      : `Its tests are past their ${run.minutes} minute limit and still running: ${run.running.join(', ') || 'no test file'}`,
    `last runs: ${run.last.map(lengthWords).join(', ') || 'none kept yet'}`,
    grew.length && `grew the most: ${grew.join(', ')}`,
    !run.ended && run.tail && `output ends: ${run.tail}`,
  ].filter(Boolean).join('. ');
  return `${facts}. Look for a bad pattern in what grew (a timer wait, a server each test starts that they could share) and file a task for one you find. `
    + `Then answer with test answer ${target} <choice> --text "<why, ${LINE_WORDS}>": normal when it is only slow, so the limit becomes its length plus 25%, `
    + (run.ended ? 'or leave to keep the limit as it is' : 'leave to let this run go on and keep the limit, or stop to end it, with --fix "<what the builder should fix>". With no answer it is stopped once you have been idle 15 minutes');
}
// The board's runs past their limit that nobody answered, as waits on the orchestrator, ahead of every other but the
// owner's words and the messages from outside the board (wait-order.mjs): such a run holds the host's test turn. items are the built board's.
/** @param {string} site @param {any[]} items */
export const pastLimitWaits = (site, items) => pastRunsOf(site).filter((run) => !run.answer).map((run) => {
  const card = items.find((i) => i.key === run.key);
  return { key: run.key ?? run.id, ref: card?.ref ?? NIGHTLY_REF[run.suite], title: card?.title ?? run.name, kind: 'tests', since: run.at, picked: null, next: nextOf(run), bumpedAt: card?.bumpedAt || null };
});

// A board's own saved minutes (its old test_minutes_<suite>) become its repo's starting limit: the larger of two
// boards' numbers, and never one the repo's runs have already moved.
/** @param {string} repo @param {'land' | 'nightly'} suite @param {number} minutes */
export const startLimit = (repo, suite, minutes) => change((limits) => {
  const limit = storedLimit(limits, { repo, suite });
  if (limit.changed ? limit.changed.why === 'moved' && minutes > limit.minutes : !limit.runs.length) move(limit, minutes, { why: 'moved' });
});
