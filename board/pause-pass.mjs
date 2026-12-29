// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// One pass of the card pauses (domain.mjs pauseWork) over a board's built items and the usage gate, each card's as it
// stands for it (usage-gate.mjs gateFor): each running build one now holds is asked to pause, a pause that cleared before
// its builder stopped comes off, and a build still running PAUSE_HARD_STOP after it was asked is marked paused and
// stopped, once ps answers.
import { confirmedDrops, pauseWork } from './domain.mjs';
import { dropPause, launchedBuilds, markPaused, requestPause } from './runs.mjs';
import { stopAll } from '../shared/process-tree.mjs';
import { gateFor, pauseReasonFor, pausedWords, pausesRunning } from '../shared/usage-gate.mjs';

// io is the server's {log, stale, reread: () => the items built again}. → whether a pause stands or is on its way, which
// keeps the server's minute check on this pass
export async function pausePass(site, items, gate, { log, stale, reread }) {
  const opts = { usageHeld: (kind, forced) => pausesRunning(gateFor(gate, forced), kind) };
  const work = pauseWork(items, opts);
  // docs/adr/2026-11-10-1400-the-auto-pass-re-reads-a-pause-before-dropping-it.md
  if (work.drop.length) { stale(); work.drop = confirmedDrops(work.drop, await reread(), opts); }
  for (const key of work.ask) {
    const own = gateFor(gate, items.find((i) => i.key === key).forcedAt);
    if (await requestPause(site, key, { cause: 'usage', words: pausedWords(own) })) log({ call: 'pause', key, result: 'asked', reason: pauseReasonFor(own, 'claude'), inputs: { gate: own } });
  }
  for (const key of work.drop) {
    await dropPause(site, key);
    log({ call: 'pause', key, result: 'dropped', reason: 'Its cause cleared before its builder reached a stopping point.', inputs: {} });
  }
  for (const key of work.stop) {
    const agents = await launchedBuilds(site, key);
    if (!agents) continue;
    await markPaused(site, key);
    const stopped = agents[0] ? await stopAll([agents[0].pid]) : [];
    log({ call: 'pause', key, result: 'hard stop', reason: 'Its builder reached no stopping point within 15 minutes of the pause.', inputs: { stopped: stopped.map((p) => p.pid) } });
  }
  if (work.ask.length || work.drop.length || work.stop.length) stale();
  return work.ask.length > 0 || items.some((i) => i.builder?.pause || i.plannerQueued);
}
