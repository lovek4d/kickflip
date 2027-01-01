// [The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
// What a stop of a card's run (stop.mjs) says, by who asked for it: the orchestrator, or the owner, whose stop is stored
// with BY_OWNER beside it. After the owner's nothing starts the run again until they say so.
import { buildsCard, HELPER } from './agent-kinds.mjs';
import { readLand } from './land-state.mjs';

export const BY_OWNER = 'owner';

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The words for what the orchestrator did to a card's run (build, land), as its status line and thread line read:
// "merge stopped by orchestrator" for a land, which the owner knows as the merge.
const ownerName = (run) => (run === 'land' ? 'merge' : run);
export const orchestratorDid = (run, act) => `${ownerName(run)} ${act} by orchestrator`;
// The owner's stop reads "You stopped the build".
/** @param {string} run @param {string} [by] @param {string} [name] how the owner's words name it */
export const stoppedWords = (run, by, name = `the ${ownerName(run)}`) => (by === BY_OWNER ? `You stopped ${name}` : orchestratorDid(run, 'stopped'));

// The stop a run's record, or its card's agent, stands on: one made since it last started, or null.
export const stopOf = ({ stopped, started }) => (stopped && String(stopped.at) >= String(started) ? stopped : null);

// The fields a stopped land fails with (land-state.mjs), reason the one after the orchestrator's stop.
/** @param {string} [by] */
export const landStopped = (by, reason = 'its merge was stopped') => (by === BY_OWNER ? { reason: 'you stopped it', stopped_by: BY_OWNER } : { reason });

// The newest of the owner's stops that still stand, of what the orchestrator would else carry on with: {at, run, build},
// build whether one of them is of the card's build or land. From its card's item file entry, agents and stored thread
// lines, the one at refusedAt saying why the Todo card's build didn't start. A planner's stop stands until another
// run or the owner's Start, and a build's until a build starts or its land moves on. A helper's is its spawner's to read, and a skill was
// the owner's own.
/** @param {any} item @param {any[]} agents @param {any[]} lines @param {string | null} refusedAt @returns {{at: string, run: string, build: boolean} | null} */
export function ownerStopOf(item, agents, lines, refusedAt) {
  const land = readLand(item);
  const since = (time, stop) => String(time ?? '') > String(stop.at);
  const stops = [
    ...agents.filter((a) => stopOf(a)?.by === BY_OWNER && a.kind !== HELPER && !a.skill).map((a) => ({ at: a.stopped.at, run: a.stopped.run, build: buildsCard(a) })),
    ...(land?.stopped_by === BY_OWNER ? [{ at: land.since, run: 'land', build: true }] : []),
    ...lines.filter((m) => m.ts === refusedAt && m.stopped_by === BY_OWNER).map((m) => ({ at: m.ts, run: 'build', build: true })),
  ].filter((stop) => !(!stop.build && since(item.go_ahead?.at, stop)) && !agents.some((a) => a.kind !== HELPER && (buildsCard(a) || !stop.build) && since(a.started, stop))
    && !(stop.build && land && !land.stopped_by && since(land.since, stop)));
  const newest = stops.sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
  return newest ? { ...newest, build: stops.some((stop) => stop.build) } : null;
}

// The orchestrator's wait after it, until it writes on the task (wroteAt).
/** @param {ReturnType<typeof ownerStopOf>} stop @param {string | null} wroteAt */
export const ownerStopWait = (stop, wroteAt) => stop && !(wroteAt && wroteAt > stop.at) && { kind: 'stopped', since: stop.at,
  next: `The owner stopped its ${stop.run}: act on their words in the thread, or ask them there what comes next. Never brief, resume or land it again unasked` };
