// [A step the board doesn't take in 15 minutes is the orchestrator's](../docs/adr/2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md)
// Which waits are on a step the board could take right now. Each carries free, the Next it gets once owed, which
// wait-step.mjs waitsStep times: owed once the step has been free for REMIND_AFTER. A held step carries none, so its
// time starts over when the hold ends.
import { heldFor } from '../shared/usage-gate.mjs';
import { REMIND_AFTER } from './wait-step.mjs';

// The launches due (domain.mjs launchesDue) that no other wait speaks for, by what the board has yet to start. A pull is
// passed-over.mjs's, a restart the unowned wait's, and a rerun the resuming or land-fix wait's.
const LAUNCHES = {
  planner: 'a queued planner',
  brief: 'an agent from its brief',
  unlaunched: 'an agent whose launch was never made',
  rebase: 'a rebase run',
  fix: 'a CI fix run',
  resume: "its paused build's resume",
  helper: 'a helper',
  relaunch: "its build's relaunch",
};
// A card with one of these waits has its stuck launch said already.
const SAID = new Set(['resuming', 'stale', 'unowned', 'refused']);

const overdue = (key, step, hand) => `The board hasn't ${step} in ${REMIND_AFTER / 60000} minutes, though nothing holds it: find why in audit ${key}, ${hand}, fix what kept the board from it, and file the cause with item add`;

// The card wait w with free, when the step it waits on is the board's to take now.
function freed(w, card, gate) {
  if (w.owed !== null) return w;
  const { land } = card;
  if (w.kind === 'checking' && land?.free) return { ...w, free: overdue(w.key, 'taken this land', `take it by hand with land run ${w.key}`) };
  const waiting = w.kind === 'land-fix' ? card.agents.some((a) => a.rerun) : w.kind === 'unowned' && Boolean(card.stuckSince);
  if (!waiting || card.blocked || card.busyHold || heldFor(gate, 'claude', Boolean(card.bumpedAt))) return w;
  return { ...w, free: w.kind === 'unowned' ? overdue(w.key, 'restarted its builder', 'set its Next when nothing should build it')
    : overdue(w.key, 'resumed its builder', `resume it by hand with builder resume ${w.key} --text "<what to carry on with>"`) };
}

// The waits on the launches in due that the board could make now, one for a card.
function launchWaits(waits, cards, due, gate) {
  const said = new Set(waits.filter((w) => w.free || SAID.has(w.kind)).map((w) => w.key));
  const out = [];
  for (const d of due) {
    const card = cards.get(d.key);
    if (!Object.hasOwn(LAUNCHES, d.run) || !card || said.has(d.key) || card.lane === 'done' || card.stalled) continue;
    if (heldFor(gate, d.kind, d.bumped, d.planner) || (d.run === 'rebase' && card.builder?.stopped)) continue;
    said.add(d.key);
    const what = LAUNCHES[d.run];
    out.push({ key: card.key, ref: card.ref, title: card.title, kind: 'launch', since: String(d.from ?? card.progressSince ?? card.readiedAt ?? card.created), owed: null, picked: null, bumpedAt: card.bumpedAt || null,
      next: `The board is due to start ${what}`,
      free: overdue(d.key, `started ${what}`, `start it by hand where a command does (builder resume ${d.key} --text "<what to carry on with>" for a build)`) });
  }
  return out;
}

// waits (wait-order.mjs orchestratorWaits) on built items, those on a step the board could take now marked free, with a
// wait added for each launch in due that the board could make. gate is the usage gate.
export function boardSteps(waits, items, due, gate) {
  const cards = new Map(items.map((i) => [i.key, i]));
  const marked = waits.map((w) => (cards.has(w.key) ? freed(w, cards.get(w.key), gate) : w));
  return [...marked, ...launchWaits(marked, cards, due, gate)];
}
