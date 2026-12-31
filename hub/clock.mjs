// The hub's clock (shared/polls.mjs CLOCKS): each job runs every so many ticks of its clock, as its registry
// entry says (docs/adr/2026-11-17-0330-every-poll-is-in-one-registry-and-the-hub-runs-on-two-clocks.md).
import { POLLS, CLOCKS, dueOn } from '../shared/polls.mjs';

// Every clock job in the registry needs its run in jobs, {<id>: run()}.
export function requireJobs(jobs) {
  for (const p of POLLS) if (p.clock && !jobs[p.id]) throw new Error(`shared/polls.mjs names ${p.id} on the hub's ${p.clock} clock, which runs no such job`);
}

// Starts each clock: begin() before a tick's jobs, and each job through stall (stall.mjs), named by its id. → the timers
export function startClocks({ jobs, begin, stall }) {
  return Object.entries(CLOCKS).map(([clock, ms]) => {
    let n = 0;
    return setInterval(() => { n++; begin(); for (const p of dueOn(clock, n)) stall.job(p.id, jobs[p.id]); }, ms); // poll: none, each job names its own
  });
}
