// [A run with no activity for 10 minutes is stale, its process alive or not](../docs/adr/2026-12-24-1323-a-run-with-no-activity-for-10-minutes-is-stale-its-process-alive-or-not.md)
// When a card's running agents last showed activity, and which of them have gone quiet. reads is what the snapshot
// (snapshot.mjs readSnapshot) says of them:
// - sessions {<log name>: {movedAt, gone}}: when each open run's log was last written (ms, or null) and whether its
//   process is gone;
// - movedAt: when the transcript of the card's newest worktree last moved (ms, or null);
// - landerLog: the log of the card's lander, whose record names none;
// - inLine: whether a command of the card's waits or runs in the host's line, or its land or hand-back runs.
import path from 'node:path';
import { LANDER_AGENT, beside, kindNow } from './agent-kinds.mjs';
import { resumeWith } from './builder-message-next.mjs';
import { REMIND_AFTER } from './wait-step.mjs';

/** @typedef {{sessions?: Record<string, {movedAt: number | null, gone: boolean}>, movedAt?: number | null, landerLog?: string | null, inLine?: boolean}} Reads */

/** @param {any} run @param {Reads} reads */
const sessionOf = (run, { sessions = {}, landerLog }) => sessions[run.name === LANDER_AGENT && landerLog ? path.basename(landerLog) : run.log];
/** @param {any} run @param {Reads} reads */
export const processGone = (run, reads) => Boolean(sessionOf(run, reads)?.gone);

// When runs last showed activity: said, their newest word on the board (an ISO time), or a later move of a log or
// transcript.
/** @param {any[]} runs @param {string} said @param {Reads} reads */
export function lastActivity(runs, said, reads) {
  const moved = Math.max(reads.movedAt ?? 0, ...runs.map((r) => sessionOf(r, reads)?.movedAt ?? 0));
  return moved > Date.parse(said) ? new Date(moved).toISOString() : said;
}
// Whether a run quiet since silentSince has been quiet too long at now.
/** @param {string} silentSince @param {number} now @param {Reads} reads */
export const tooQuiet = (silentSince, now, { inLine = false }) => !inLine && now - Date.parse(silentSince) >= REMIND_AFTER;

// The runs beside a card's work (a visual agent, a skill, a planner past Todo) that are gone or too quiet, each judged by
// its own lines and log: the card's builder line passes them by. One the board has yet to launch is no run.
/** @param {any[]} agents @param {any[]} lines @param {number} now @param {Reads} reads */
export function quietBeside(agents, lines, now, { sessions, inLine }) {
  return agents.filter((a) => beside(a) && a.started && !a.done && !a.unlaunched).map((run) => {
    const said = lines.filter((m) => m.kind === 'status' && m.run === run.started).map((m) => String(m.ts)).sort().pop() ?? run.started;
    const silentSince = lastActivity([run], said, { sessions });
    const gone = processGone(run, { sessions });
    return { kind: run.kind, pid: run.pid, silentSince, gone, stale: gone || tooQuiet(silentSince, now, { inLine }) };
  }).filter((run) => run.stale);
}

const QUIET = `no activity for ${REMIND_AFTER / 60000} minutes`;
// How the orchestrator ends run {kind, pid} on card key, a planner's or a helper's, which builder stop alone doesn't.
/** @param {string} key @param {{kind: string, pid?: number | null}} run */
export const endRun = (key, { kind, pid }) => (kind === 'skill' ? `builder stop ${key} --skill` : pid ? `end its process (${pid}), and the board closes its run` : 'close its run');
// A quiet planner's stale wait: run {kind, pid, silentSince, gone} on card key.
/** @param {string} key @param {{kind: string, pid?: number | null, silentSince: string, gone: boolean}} run */
export function plannerStale(key, { kind, pid, silentSince, gone }) {
  const word = `${kindNow(kind)} agent`;
  const end = endRun(key, { kind, pid });
  return { kind: 'stale', since: silentSince, next: gone
    ? `Its ${word}'s process is gone: read its log, then ${kind === 'skill' ? 'tell the owner in the thread' : 'brief it again'} once the board has closed its run`
    : `Its ${word} shows ${QUIET}: read its log first, and leave it when it still works; when it is stuck, ${end}` };
}
// A build's whose process still runs.
/** @param {string} key @param {{silentSince: string}} builder */
export const liveStale = (key, { silentSince }) => ({ kind: 'stale', since: silentSince,
  next: `Its builder shows ${QUIET} and its process still runs: read its log first, and leave it when it still works; when it is stuck, builder stop ${key}, then ${resumeWith(key, 'what to carry on with')}` });
