// [The hub stays one process, and logs what stalls it](../docs/adr/2026-12-31-1015-the-hub-stays-one-process-and-logs-what-stalls-it.md)
// A line in the hub's log each time its one thread was held, when nothing it serves is answered: a heartbeat due every
// BEAT_MS that comes more than LATE_MS late writes how late, the processor time and major page faults of the gap, the
// host's load, and the clock jobs and requests that were under way in it. Processor time near the gap's length is the hub's
// own work; little of it is a wait for the disk or a core, or the Mac's sleep.
import os from 'node:os';

const BEAT_MS = 200;
const LATE_MS = 1000;

// now() → ms, usage() → process.resourceUsage()'s figures and load() → the host's one-minute load, which a test stands in for.
// → {job(name, work), request(req, res), beat(), start()}: job runs work and gives its answer, under way until that settles;
// a request is under way until its answer's head is sent, so an open stream isn't; start() → the heartbeat's timer. Nothing
// is noted before it.
export function stallWatch({ log, now = () => performance.now(), usage = () => process.resourceUsage(), load = () => os.loadavg()[0] }) {
  // What is under way, each {name, over()}. One that ended goes only at the next beat, which names what ran in its gap.
  const underWay = new Set();
  let last = null;
  function job(name, work) {
    const entry = { name, ended: false, over: () => entry.ended };
    if (last) underWay.add(entry);
    const answer = work();
    if (typeof answer?.finally === 'function') answer.finally(() => { entry.ended = true; });
    else entry.ended = true;
    return answer;
  }
  function request(req, res) {
    if (last) underWay.add({ name: `${req.method} ${req.url.split('?')[0]}`, over: () => res.headersSent || res.destroyed });
  }
  function beat() {
    const at = now();
    const used = usage();
    const late = last ? at - last.at - BEAT_MS : 0;
    if (late > LATE_MS) {
      const cpu = (used.userCPUTime + used.systemCPUTime - last.used.userCPUTime - last.used.systemCPUTime) / 1e6;
      const counts = new Map();
      for (const { name } of underWay) counts.set(name, (counts.get(name) ?? 0) + 1);
      const names = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
      log(`stalled ${(late / 1000).toFixed(1)} s: processor ${cpu.toFixed(1)} s, major page faults ${used.majorPageFault - last.used.majorPageFault}, load ${load().toFixed(1)}; under way: ${names.join(', ') || 'nothing named'}`);
    }
    for (const entry of underWay) if (entry.over()) underWay.delete(entry);
    last = { at, used };
  }
  function start() {
    beat();
    return setInterval(beat, BEAT_MS); // poll: stall-beat
  }
  return { job, request, beat, start };
}
