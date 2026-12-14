// docs/adr/2026-12-10-2345-a-ready-card-the-pull-passes-over-waits-on-the-orchestrator.md
// The ready cards the pull passes over, as waits on the orchestrator beside the cards' own (domain.mjs orchestratorWaits).
import path from 'node:path';
import { pullOf } from './domain.mjs';
import { readJSON, writeJSON } from './files.mjs';
import { heldFor } from '../shared/usage-gate.mjs';

// How long the pull may leave a card it could take before the card waits on the orchestrator.
export const PASSED_OVER_AFTER = 10 * 60000;

// One check at now (a Date) of built items, with cap the slots the board could fill (build-turns.mjs boardCap), hold
// the cards an unanswered overnight triage names, and gate the usage gate: the cards the pull would take now
// (pullOf's pulls: ready, not blocked or refused, held by no triage, in a free slot), less those the gate holds, each
// seen since its time in seen ({key: ISO}, the last check's) or now. Each seen PASSED_OVER_AFTER or longer is a passed-over
// wait, naming what the pull read for it; a card the pull takes, or that stops being one it would, drops out and its
// wait ends. A task stored ready whose prototypes have no take picked reads prototyping, so no pull would take it; it
// waits the same way, naming that (docs/adr/2026-12-14-0040-an-unpicked-prototype-is-gated-when-a-task-is-readied.md).
// → {seen, waits: [{key, ref, title, kind, since, picked, next, bumpedAt}]}
export function passedOverStep(seen, items, { cap, hold = [], gate, now }) {
  const { pulls, held, free } = pullOf(items, { cap, hold });
  const byKey = new Map(items.map((i) => [i.key, i]));
  const unpicked = items.filter((i) => i.unpicked && i.storedPhase === 'ready' && !i.blocked).map((i) => i.key);
  const due = [...pulls.filter((key) => !heldFor(gate, 'claude', Boolean(byKey.get(key).bumpedAt))), ...unpicked];
  const next = Object.fromEntries(due.map((key) => [key, seen[key] || now.toISOString()]));
  const waits = due.filter((key) => now - Date.parse(next[key]) >= PASSED_OVER_AFTER).map((key) => {
    const card = byKey.get(key);
    return { key, ref: card.ref, title: card.title, kind: 'passed-over', since: next[key], picked: null, bumpedAt: card.bumpedAt || null,
      next: unpicked.includes(key)
        ? `Ready, but no take picked on its prototypes, so no pull takes it: move it back with item set ${key} --phase prototyping, which owes the next round's brief, and where the owner's Implement builds what's there`
        : `Ready, not blocked, held by no triage or pause, with ${free} of ${cap} slots free and ${held} held, yet no pull has taken it for ${PASSED_OVER_AFTER / 60000} minutes: read the pull's audit lines on its thread, fix what keeps the pull off it, or take it out of ready` };
  });
  return { seen: next, waits };
}

// One check of passedOverStep with its seen times kept in data/passed-over.json under the board's data dir, written
// only when they change. → its waits
export async function passedOverWaits(data, items, opts) {
  const file = path.join(data, 'passed-over.json');
  const seen = await readJSON(file, {});
  const step = passedOverStep(seen, items, opts);
  if (JSON.stringify(step.seen) !== JSON.stringify(seen)) await writeJSON(file, step.seen, { told: false });
  return step.waits;
}
