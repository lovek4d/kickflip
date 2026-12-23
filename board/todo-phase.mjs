// [One module moves a Todo task between its phases](../docs/adr/2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md)
// The phase of a task in Todo, and what a task carries for being in it: when it was staged or readied, the briefs it
// owes, its marks as newly filed and the owner's mark. Whether a task may move there is its caller's to check. A move
// between lanes is cards.mjs placeIn's, and the owner's words move backlog to discussing in lane-of.mjs talk.
import { plannerOfPhase } from './agent-kinds.mjs';
import { sortedPhase } from './ask-from.mjs';
import { markedState } from './domain.mjs';
import { conversation } from './lane-of.mjs';

// Each stored phase, New being none: time, the field that holds since when the task is in it; owes, whose briefs with no
// words yet stay on a task that moves there, anyone's or only the owner's own requests.
/** @type {Record<string, {time?: 'staged_at' | 'ready_at', owes: 'anyone' | 'owner'}>} */
export const TODO_PHASES = {
  triaging: { owes: 'anyone' },
  backlog: { owes: 'owner' },
  discussing: { owes: 'owner' },
  grilling: { owes: 'anyone' },
  prototyping: { owes: 'anyone' },
  reading: { owes: 'anyone' },
  staging: { time: 'staged_at', owes: 'anyone' },
  ready: { time: 'ready_at', owes: 'anyone' },
};

// Moves item, a Todo task, to phase `to`, and takes off it what `to` doesn't carry. discussing is the conversation,
// which reads backlog until the owner wrote on the task. A task already in `to` keeps the time it entered it. owes: a
// task that newly enters a planner's phase owes that planner's brief. dropAsked: one back in its conversation owes not
// even the owner's own requests. waitsOn (implement | close): it waits there on that tap of the owner's.
// → whether an ask left New or Triaging, so its caller posts its held links once it is written (postHeldLinks).
/** @param {any} item @param {string} to @param {{at?: string, owes?: boolean, dropAsked?: boolean, waitsOn?: string}} [how] */
export function moveTodo(item, to, { at = new Date().toISOString(), owes = false, dropAsked = false, waitsOn } = {}) {
  if (!Object.hasOwn(TODO_PHASES, to)) throw new Error(`${item.id} can't move to "${to}", which is no phase a Todo task is stored in`);
  const phase = to === 'discussing' ? conversation(item) : to;
  const row = TODO_PHASES[phase];
  const entered = item.phase !== phase;
  const left = sortedPhase(phase) && leaveNew(item, at);
  item.phase = phase;
  for (const { time } of Object.values(TODO_PHASES)) if (time && time !== row.time) delete item[time];
  if (row.time && entered) item[row.time] = at;
  delete item.unfiled;
  delete item.filed_held;
  if (row.owes === 'owner') dropOwed(item, { keepAsked: !dropAsked });
  const planner = plannerOfPhase(phase);
  if (owes && entered && planner) owe(item, planner, {}, at);
  if (waitsOn) item.waits_on_owner = ownerMark(item, waitsOn, at);
  return left;
}

// docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md: the card an ask became records when the
// orchestrator first sorted it, which the New strip's line to the card reads.
function leaveNew(item, at) {
  if (!item.from_ask || sortedPhase(item.phase) || item.sorted_at) return false;
  item.sorted_at = at;
  return true;
}

// The orchestrator's mark that item waits on the owner's tap `on`: it holds the phase and lane it is made in
// (domain.mjs markedState).
export const ownerMark = (item, on, at = new Date().toISOString()) => ({ on, at, ...markedState(item) });

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// A card's briefs, item.briefs [{kind, at, ask?, asks?, brief?: {heading, text, at}}], kind one of BRIEF_KINDS or SKILL.
// An entry with no brief is owed: the orchestrator writes it (item brief, writeBrief). One with a brief waits for the
// board server to launch its agent (domain.mjs briefsDue), which takes the entry off the card onto the agent's record
// (startPlanner, startBeside). An owner's request it answers is {text?, files?, question?, note?, choice?}: a prototype
// entry keeps each in asks, every one its own round; any other entry keeps the newest as ask. A kind owed again
// keeps its first time.
// (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md)
// Each change to a stored card's briefs is an editItem, so two at once both stay.
export function owe(item, kind, ask = {}, at = new Date().toISOString(), tap = false) {
  const briefs = item.briefs || [];
  const owed = briefs.find((b) => b.kind === kind && !b.brief);
  const requested = !Object.keys(ask).length ? {} : kind === 'prototype' ? { asks: [...(owed?.asks || []), ask] } : { ask };
  const asked = { ...requested, ...(tap ? { tap } : {}) };
  item.briefs = owed ? briefs.map((b) => (b === owed ? { ...b, ...asked } : b)) : [...briefs, { kind, at, ...asked }];
}
// Takes the unwritten briefs off item; the written ones stay for their launch. With keepAsked the owner's own requests
// (tap) stay too (docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md).
export function dropOwed(item, { keepAsked = false } = {}) {
  if (!item.briefs) return;
  item.briefs = item.briefs.filter((b) => b.brief || (keepAsked && b.tap));
  if (!item.briefs.length) delete item.briefs;
}
