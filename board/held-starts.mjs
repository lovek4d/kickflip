// docs/adr/2026-12-01-2300-a-busy-host-refusal-is-not-an-unfinished-lander-exit.md
// data/held-starts.json {<key>: iso}: when a busy host last refused a start made inside a run the board launched on that
// card (actor.mjs actorNow). It is a file of its own, as a launch pass writes landers.json and rebases.json whole.
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { actorNow } from './actor.mjs';
import { BoardError } from './checks.mjs';
import { runLimit } from '../shared/run-log.mjs';
import { holdKindOf, pauseReasonFor } from '../shared/usage-gate.mjs';

const fileOf = (site) => path.join(site, 'data', 'held-starts.json');

// The refusal of a start of kind that gate holds, with the hold's kind, which a Todo card's pull or tap waits out
// (runs.mjs leaveReady).
export const holdError = (why, gate, kind) => Object.assign(new BoardError(why), { hold: holdKindOf(gate, kind) });

// Refuses a start of kind that gate holds. A busy host's refusal marks the run this command runs in as held; a start made
// outside a launched run marks nothing.
export async function refuseHeld(site, gate, kind) {
  const refusal = holdError(pauseReasonFor(gate, kind), gate, kind);
  const key = actorNow().run?.key;
  if (refusal.hold === 'busy' && site && key) await editJSON(fileOf(site), (held) => { held[key] = new Date().toISOString(); });
  throw refusal;
}

export const heldStarts = (site) => readJSON(fileOf(site), {});

// Whether the lander or rebase run of entry (landers.json, rebases.json), whose process has gone, was stopped by the usage
// limit or by a busy host's refusal since its launch (at): nothing failed, so it spends no relaunch.
export const stoppedByHold = (held, key, entry) => Boolean(entry.limited || (entry.log && runLimit(entry.log)) || held[key] > entry.at);
