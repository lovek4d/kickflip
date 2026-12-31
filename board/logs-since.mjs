// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The board server's reads of the logs its pages show: a run's activity, a build's output and a script's.
import path from 'node:path';
import { buildLogFile } from './build-script.mjs';
import { readOutput } from './build-output.mjs';
import { BoardError } from './checks.mjs';
import { activitySince, growing, runLogFile } from './run-read.mjs';
import { logsDir, readTail } from '../shared/run-log.mjs';

// A page keeps this much of a build's or a script's output, its newest whole lines, as public/ui-live-logs.js trims it;
// scrolling up reads what came before it.
export const OUTPUT_KEPT = 64 * 1024;
// The most logs one request names.
const ASKED = 60;

const LOG_NAME = /^[\w-][\w.-]*\.log$/;
const place = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

function heldOf(text) {
  let held;
  try { held = JSON.parse(text); } catch { held = null; }
  const lists = ['runs', 'builds', 'scripts'].map((name) => held?.[name] ?? []);
  if (!held || !lists.every((list) => Array.isArray(list) && list.every(Array.isArray)) || lists.flat().length > ASKED) throw new BoardError(`Send held, {runs, builds, scripts}, at most ${ASKED} in all.`);
  return lists;
}

// What the logs a page holds gained since. The page names where its copy of each ends, so the board keeps no list of what
// it sent and a restart loses nothing. held, JSON, is {runs, builds, scripts}, each a list, and the answer has the same
// lists in the same order, null for a log the board doesn't have:
//   runs     [key, run, at]             → run-read.mjs activitySince's answer
//   builds   [key, line, started, live] → the newest OUTPUT_KEPT of its output (build-output.mjs readOutput), from `line`
//                                         on where the page's copy is of the build that began at `started`
//   scripts  [file, line, live]         → the same of a script's log (run-log.mjs readTail)
// line is where the last line of the page's copy begins, as an earlier answer gave it, null with no copy, and live whether
// the page's board has it still running. Each log that still grows is watched from then on (grown-logs.mjs).
async function logsSince(text, { site, home, built, watching }) {
  const [runs, outputs, scripts] = heldOf(text);
  const { cardRuns, items } = await built();
  const builds = buildsOf(items);
  // Watched before it is read, so nothing written between the two is missed.
  const watch = (file, live) => { if (live) watching.watch([{ file, output: true, from: 0 }]); else watching.drop(file); };
  const [ran, built_, scripted] = await Promise.all([
    Promise.all(runs.map(async ([key, run, at]) => {
      const logs = Object.hasOwn(cardRuns, key) && Object.hasOwn(cardRuns[key], run) ? cardRuns[key][run].logs : [];
      if (!logs.length) return null;
      watching.watch(growing(logs, at || ''));
      const answer = await activitySince(logs, at || '');
      watching.watch(growing(logs, answer.at));
      if (!answer.live) for (const [log] of logs) watching.drop(runLogFile(log));
      return answer;
    })),
    Promise.all(outputs.map(async ([key, line, started, live]) => {
      if (!builds.has(key)) return null;
      watch(buildLogFile(site, key), live);
      const got = await readOutput(site, key, OUTPUT_KEPT, { from: place(line) });
      // One started again since: the place is of the last one's output.
      return got && place(line) !== null && (got.started ?? null) !== started ? readOutput(site, key, OUTPUT_KEPT) : got;
    })),
    Promise.all(scripts.map(async ([name, line, live]) => {
      if (!LOG_NAME.test(String(name))) return null;
      const file = path.join(logsDir(home), name);
      watch(file, live);
      return readTail(file, OUTPUT_KEPT, { from: place(line) });
    })),
  ]);
  return { runs: ran, builds: built_, scripts: scripted };
}
const buildsOf = (items) => new Set(['main', ...items.map((i) => i.key)]);

// An output as its page asks for it, read(bytes, options) being readTail's or readOutput's: what came before the byte
// `before`, at most OUTPUT_KEPT of it, for a sheet scrolled up to the start of its copy, or without one its end.
async function output(read, before, none) {
  if (before !== null && !/^\d+$/.test(before)) throw new BoardError('before takes a byte of the log.');
  const tail = await (before === null ? read() : read(OUTPUT_KEPT, { before: Number(before) }));
  return tail ? [200, tail] : [404, { error: none }];
}

// Each path's answer to its query, [status, body].
export const LOG_READS = {
  '/api/logs': async (asked, board) => [200, await logsSince(asked.get('held'), board)],
  '/api/log': (asked, { home }) => {
    const name = asked.get('file') || '';
    if (!LOG_NAME.test(name)) throw new BoardError('file takes a log file’s name.');
    return output((...at) => readTail(path.join(logsDir(home), name), ...at), asked.get('before'), 'No such log.');
  },
  '/api/try/log': async (asked, { site, built }) => {
    const key = asked.get('key');
    const known = buildsOf((await built()).items).has(key);
    return output(async (...at) => (known ? readOutput(site, key, ...at) : null), asked.get('before'), 'No build output.');
  },
};

// built() → the board's shared build, with its cardRuns (run-read.mjs cardRunsOf). watching: grown-logs.mjs grownLogs'.
/** @param {string} p @param {URLSearchParams} asked @param {{site: string, home?: string, built: () => Promise<any>, watching: ReturnType<typeof import('./grown-logs.mjs').grownLogs>}} board @returns {Promise<[number, any]>} */
export async function answerLogs(p, asked, board) {
  try { return await LOG_READS[p](asked, board); } catch (e) {
    if (e instanceof BoardError) return [400, { error: e.message }];
    throw e;
  }
}
