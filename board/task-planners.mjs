// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// The agents a Start on a Todo task would stop: none runs, waits to launch or is being briefed on a staged or ready one.
import { plans, rowOf } from './agent-kinds.mjs';
import { visualWait } from './visual-requests.mjs';

// What the owner calls an agent: a skill's run by the /name they typed.
const nameOf = ({ kind, skill }) => {
  if (skill) return `/${skill}`;
  const { name } = rowOf({ kind });
  return name[0].toUpperCase() + name.slice(1);
};

// Those of built Todo card it, its runs first: each {name, state, since}, state working for one that runs, waiting for one
// whose brief is written or that is to resume, and briefing for one the orchestrator still owes its brief. The owner's
// Visual requests no reader has are one.
/** @param {any} it @returns {{name: string, state: string, since: string}[]} */
export function plannersOf(it) {
  const runs = it.agents.filter((a) => plans(a) && a.started && (!a.done || a.pause) && !a.stopped);
  const visual = visualWait(it);
  return [
    ...runs.map((a) => ({ name: nameOf(a), state: a.pause || a.unlaunched ? 'waiting' : 'working', since: a.started })),
    ...it.briefs.map((b) => ({ name: nameOf(b), state: b.brief ? 'waiting' : 'briefing', since: b.at })),
    ...(visual ? [{ name: 'Visual', state: 'briefing', since: visual.since }] : []),
  ];
}
