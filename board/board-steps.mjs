// [A step the board doesn't take in 15 minutes is the orchestrator's](../docs/adr/2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md)
// Which waits are on a step the board could take right now. Each carries free, the Next it gets once owed, which
// wait-step.mjs waitsStep times: owed once the step has been free for REMIND_AFTER. A held step carries none, so its
// time starts over when the hold ends.
import { gateFor, heldFor } from '../shared/usage-gate.mjs';
import { markedRun } from './land-records.mjs';
import { REMIND_AFTER } from './wait-step.mjs';

// The launches due (domain.mjs launchesDue), by what the board has yet to start. A pull is passed-over.mjs's.
const LAUNCHES = {
  planner: 'a queued planner',
  brief: 'an agent from its brief',
  unlaunched: 'an agent whose launch was never made',
  rebase: 'a rebase run',
  fix: 'a CI fix run',
  resume: "its paused build's resume",
  rerun: "its builder's resume",
  helper: 'a helper',
  relaunch: "its build's relaunch",
  restart: "its builder's restart",
};
// A card that owes one of these waits has its stuck launch said already.
const SAID = new Set(['resuming', 'stale', 'unowned', 'refused']);

const overdue = (key, step, hand) => `The board hasn't ${step} in ${REMIND_AFTER / 60000} minutes, though nothing blocks or pauses it: find why in audit ${key}, ${hand}, fix what kept the board from it, and file the cause with item add`;

const RESUME_WORDS = '--text "<what to carry on with>"';
const rerunOf = (card) => markedRun(card)?.rerun ?? null;
// The Next of card's marked resume that lasts: what it waits on, when its earlier run is still going (earlier-run.mjs).
const resumeOverdue = ({ key }, { waits_on: pid }) => (pid
  ? `Its resume has waited ${REMIND_AFTER / 60000} minutes on its last run (pid ${pid}), which handed back and is still going: read that run's log, then agent stop ${key} --agent main ends both, and builder resume ${key} ${RESUME_WORDS} starts it again`
  : overdue(key, 'resumed its builder', `resume it by hand with builder resume ${key} ${RESUME_WORDS}`));

// The card wait w with free, when the step it waits on is the board's to take now.
function freed(w, card, gate) {
  if (w.owed !== null) return w;
  const { land } = card;
  if (w.kind === 'checking' && land?.free) return { ...w, free: overdue(w.key, 'taken this land', `take it by hand with land run ${w.key}`) };
  const rerun = w.kind === 'land-fix' ? rerunOf(card) : null;
  const waiting = rerun ? !rerun.failed : w.kind === 'unowned' && Boolean(card.stuckSince);
  if (!waiting || card.blocked || card.busyHold || heldFor(gateFor(gate, card.forcedAt), 'claude', true)) return w;
  return { ...w, free: rerun ? resumeOverdue(card, rerun) : overdue(w.key, 'restarted its builder', 'set its Next when nothing should build it') };
}

// The waits on the launches in due that the board could make now, one for a card, and on each resume marked on a card
// out of In Progress, which no launch pass takes (launchesDue).
function launchWaits(waits, cards, due, gate) {
  const said = new Set(waits.filter((w) => w.free || (SAID.has(w.kind) && w.owed !== null)).map((w) => w.key));
  const untaken = [...cards.values()].filter((c) => ['todo', 'review'].includes(c.lane) && !c.blocked && c.agents && rerunOf(c))
    .map((c) => ({ run: 'rerun', key: c.key, untaken: true, from: rerunOf(c).at }));
  const out = [];
  for (const d of [...due, ...untaken]) {
    const card = cards.get(d.key);
    if (!Object.hasOwn(LAUNCHES, d.run) || !card || said.has(d.key) || card.lane === 'done' || card.stalled || d.finishing) continue;
    if ((!d.untaken && heldFor(gateFor(gate, card.forcedAt), d.kind, d.builds)) || (d.run === 'rebase' && card.builder?.stopped)) continue;
    said.add(d.key);
    const what = LAUNCHES[d.run];
    out.push({ key: card.key, ref: card.ref, title: card.title, kind: 'launch', since: String(d.from ?? card.progressSince ?? card.readiedAt ?? card.created), owed: null, picked: null, bumpedAt: card.bumpedAt || null,
      next: `The board is due to start ${what}`,
      free: d.run === 'rerun' ? resumeOverdue(card, rerunOf(card))
        : overdue(d.key, `started ${what}`, `start it by hand where a command does (builder resume ${d.key} ${RESUME_WORDS} for a build)`) });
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
