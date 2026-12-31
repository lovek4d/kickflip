// [A quiet run is asked about at 30 minutes, then hourly once left](../docs/adr/2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md)
// When a card's running agents last showed activity, which of them have gone quiet and what each one's stale wait says.
// reads is what the snapshot (snapshot.mjs readSnapshot) says of them:
// - sessions {<log name>: {movedAt, gone}}: when each open run's log was last written (ms, or null) and whether its
//   process is gone;
// - movedAt: when the transcript of the card's newest worktree last moved (ms, or null);
// - landerLog: the log of the card's lander, whose record names none;
// - inLine: whether a command of the card's waits or runs in the host's line, or its land or hand-back runs.
import path from 'node:path';
import { LANDER_AGENT, beside, kindNow, plans } from './agent-kinds.mjs';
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

// How long a run may show no activity before it reads quiet, and how long one the orchestrator left is let be.
const QUIET_AFTER = 30 * 60000;
const LEFT_AFTER = 60 * 60000;
// Whether runs, quiet since silentSince, have been quiet too long at now. One the orchestrator left (leave.mjs) since
// they were last active is let be for LEFT_AFTER from then. A build whose processes are all gone, which the board is to
// launch again, has the time the board has for any step, REMIND_AFTER.
/** @param {any[]} runs @param {string} silentSince @param {number} now @param {Reads} reads */
export function tooQuiet(runs, silentSince, now, reads) {
  const since = Date.parse(silentSince);
  if (reads.inLine) return false;
  if (runs.every((r) => processGone(r, reads))) return now - since >= REMIND_AFTER;
  const left = runs.filter((r) => r.left?.silentSince === silentSince).map((r) => Date.parse(r.left.at) + LEFT_AFTER);
  return now >= Math.max(since + QUIET_AFTER, ...left);
}

// The runs beside a card's work (a reader, a skill, a planner past Todo), each judged by its own lines and log, the
// card's builder line passing them by: when it was last active, and whether it is gone or too quiet (stale). One the
// board has yet to launch is no run.
/** @param {any[]} agents @param {any[]} lines @param {number} now @param {Reads} reads */
export function besideRuns(agents, lines, now, { sessions, inLine }) {
  return agents.filter((a) => beside(a) && a.started && !a.done && !a.unlaunched).map((run) => {
    const said = lines.filter((m) => m.kind === 'status' && m.run === run.started).map((m) => String(m.ts)).sort().pop() ?? run.started;
    const silentSince = lastActivity([run], said, { sessions });
    const gone = processGone(run, { sessions });
    return { kind: run.kind, name: run.name, skill: run.skill, silentSince, gone, stale: gone || tooQuiet([run], silentSince, now, { sessions, inLine }) };
  });
}

const QUIET = `no activity for ${QUIET_AFTER / 60000} minutes`;
// How the orchestrator ends the run of agent name on card key (stop.mjs stopAgent), and how it leaves a quiet one that
// still works, each named so that whatever runs beside it goes on.
/** @param {string} key @param {{name: string}} run */
export const endRun = (key, { name }) => `agent stop ${key} --agent ${name}`;
/** @param {string} key @param {{name: string}} run */
const leaveRun = (key, { name }) => `agent leave ${key} --agent ${name}`;
// A quiet planner's stale wait: run {kind, name, skill?, silentSince, gone} on card key.
/** @param {string} key @param {{kind: string, name: string, skill?: string, silentSince: string, gone: boolean}} run */
export function plannerStale(key, { kind, name, skill, silentSince, gone }) {
  const word = `${skill ? `/${skill}` : kindNow(kind)} agent`;
  return { kind: 'stale', since: silentSince, next: gone
    ? `Its ${word}'s process is gone: read its log, then ${skill ? 'tell the owner in the thread' : 'brief it again'} once the board has closed its run`
    : `Its ${word} shows ${QUIET}: read its log first, and leave it with ${leaveRun(key, { name })} when it still works; when it is stuck, ${endRun(key, { name })}` };
}

// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
const RESTART_NEXT ='restart it once from its worktree with a thread line; if the restarted run goes stale too, item stall it with the reason';
// A stale build's wait: one whose process runs is looked at, and one stopped or gone is restarted. A planner's, its run's.
/** @param {{key: string, builder: any, agents: any[]}} card */
export function buildStale({ key, builder, agents }) {
  if (builder.planner) return plannerStale(key, { ...builder, gone: Boolean(builder.gone), name: agents.find((a) => plans(a) && a.started && !a.done && !beside(a)).name });
  const main = { name: 'main' };
  const wait = { kind: 'stale', since: builder.silentSince };
  if (builder.alive) return { ...wait, next: `Its builder shows ${QUIET} and its process still runs: read its log first, and leave it with ${leaveRun(key, main)} when it still works; when it is stuck, ${endRun(key, main)}, then ${resumeWith(key, 'what to carry on with')}` };
  if (builder.stopped) return { ...wait, next: `${builder.stopped}: ${RESTART_NEXT}, or drop the task` };
  const leave = builder.gone ? ', then ' : `: ${leaveRun(key, main)} when it still works, else `;
  return { ...wait, next: `Find out why the builder went silent${leave}finish its run or ${RESTART_NEXT}` };
}
