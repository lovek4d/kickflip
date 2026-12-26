// [One line runs from an agent's brief to its merge](../docs/adr/2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md)
// Where each run on a task is: working, verifying or paused. Its row in the thread, the task's live line and the
// board's row in the sidebar (needs.mjs) all read it from here. It writes nothing and reads only what it is given.
import { BRIEF_KINDS, beside, briefingWords, builds, liveWords, plans, runsBeside } from './agent-kinds.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { newestBuild } from './land-records.mjs';
import { VERIFYING } from './landing-line.mjs';
import { sectionOf } from './resumed-rows.mjs';
import { stopOf } from './stop-words.mjs';
import { saying, withRefs } from '../shared/refs.mjs';

/** @typedef {{run: string, started: string, state: 'working' | 'verifying' | 'paused', words?: any, since: string}} RunStep
 * run is its row's (resumed-rows.mjs sectionOf); words, a Said, say the step or what pauses it, since when */

// The build stage of a stored status line, which keeps the phase it was written with. A builder's look over its own
// diff is its work; the board's test run in that phase is the quick check.
/** @param {{phase?: string, test?: string, live?: boolean}} line */
export const stageOf = ({ phase, test, live }) => (!phase ? null : phase === 'reading' ? 'reading'
  : phase === 'landing' || (phase === 'checking' && (test || live)) ? 'verifying' : 'working');
// docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md
// The stage the card's latest build reached: its newest phased line's since that build started, kept after the build
// ends, never a planner's.
/** @param {any[]} agents @param {any[]} [lines] */
export function reachedPhaseOf(agents, lines = []) {
  const since = agents.filter(builds).map((a) => String(a.started || '')).filter(Boolean).sort().pop();
  if (since === undefined) return null;
  return stageOf(lines.filter((m) => m.kind === 'status' && m.phase && !m.planner && String(m.ts) >= since).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop() ?? {});
}

const REVIEW = "the orchestrator's check";
// What pauses a planner, by its pause's cause (thread-words.mjs PAUSE_CLEARS).
/** @type {Record<string, string>} */
const PLANNER_PAUSES = { held: 'blocked', usage: 'usage limit' };
// A planner stopped for a pause has a closed record and resumes from it (briefs-due.mjs stoppedRuns), but the task's own
// one only while the task is still being planned.
const resumes = (it, a) => plans(a) && !stopOf(a) && a.pause?.paused && (beside(a) || (it.lane === 'todo' && !STAGED_PHASES.includes(it.storedPhase)));

// The newest build once it closed, by the task's land and what the task waits on.
function closedBuild(it, build) {
  const line = it.landLine;
  if (line) {
    if (line.tone === 'danger') return null;
    return { state: line.tone === 'quiet' ? 'paused' : it.land.state === 'fixing' ? 'working' : 'verifying', words: line.step, since: line.since };
  }
  return it.waitsOn === 'checking' && !it.stalled ? { state: 'verifying', words: REVIEW, since: build.handed_back ?? build.done } : null;
}
function openRun(it, a, build) {
  // Stopped, its record left open, or briefed, and its agent not started.
  if (stopOf(a) || (a.unlaunched && plans(a))) return null;
  if (a.pause?.paused) return { state: 'paused', words: a.pause.words, since: a.pause.paused };
  return a === build && it.builder?.held ? { state: 'paused', since: it.builder.at } : { state: 'working' };
}
const closedRun = (it, a, build) => (a === build ? closedBuild(it, build)
  : resumes(it, a) ? { state: 'paused', words: PLANNER_PAUSES[a.pause.cause], since: a.pause.paused } : null);

// Each run under way on built task it.
/** @param {any} it @returns {RunStep[]} */
export function runSteps(it) {
  const agents = (it.agents ?? []).filter((a) => a.started);
  const build = newestBuild(agents);
  return agents.flatMap((a) => {
    const step = (a.done ? closedRun : openRun)(it, a, build);
    return step ? [{ run: sectionOf(agents, a), started: a.started, since: a.started, ...step }] : [];
  });
}

// The live line of a task whose finished build is at the orchestrator's check, {words, since}, or null.
/** @param {any} it @param {RunStep[]} steps */
export function reviewLine(it, steps) {
  const step = !it.landLine && steps.find((s) => s.state === 'verifying');
  return step ? { words: VERIFYING(step.words), since: step.since } : null;
}

// The live words of the agents on built task it beyond its own status line, from its runs' steps and its thread's lines:
// planning is the owed brief of the agent whose work the task is, which reads as that line, or null, and besides a row for
// each other owed brief and each planner working beside, oldest first. Each is {since, words, briefing?}, briefing that
// of a brief. A run that has said what it is doing reads that in place of its ellipsis.
/** @param {any} it @param {RunStep[]} steps @param {any[]} lines */
export function liveAgents(it, steps, lines) {
  const owed = it.lane === 'done' ? [] : (it.briefs ?? []).filter((b) => BRIEF_KINDS.includes(b.kind) && !b.brief && !b.stopped);
  const own = it.builder ? undefined : owed.find((b) => !runsBeside(b.kind, it));
  const briefing = (b) => ({ since: b.at, words: briefingWords(b.kind), briefing: true });
  const agents = (it.agents ?? []).filter((a) => a.started);
  const working = new Set(steps.filter((s) => s.state === 'working').map((s) => s.run));
  const said = (a) => lines.findLast((m) => m.kind === 'status' && m.run === a.started && !m.fault);
  const row = (a) => {
    const line = said(a);
    return { since: a.started, words: line ? withRefs(line.text.replace(': ', ' · '), line.refs) : liveWords(a) };
  };
  const rows = [
    ...owed.filter((b) => b !== own).map(briefing),
    ...agents.filter((a) => plans(a) && beside(a) && working.has(sectionOf(agents, a))).map(row),
  ];
  return { planning: own ? briefing(own) : null, beside: rows.sort((a, b) => String(a.since).localeCompare(String(b.since))) };
}

// A task's thread as the page draws it, the lines of each run under way marked running and with its step, whose words
// are all its row says of it: "verifying · full tests 3/10 files".
/** @param {any[]} thread @param {RunStep[]} steps */
export function withSteps(thread, steps) {
  const of = new Map(steps.map(({ run, state, words, since }) => [run, { state, words: words ? saying(words, (at) => `${state} · ${at}`) : state, since }]));
  return of.size ? thread.map((m) => (of.has(m.run) ? { ...m, running: true, step: of.get(m.run) } : m)) : thread;
}
