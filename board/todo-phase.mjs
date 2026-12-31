// [One module moves a Todo task between its phases](../docs/adr/2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md)
// The phase of a task in Todo, and what a task carries for being in it: when it was staged or readied, the briefs it
// owes, its marks as newly filed and the owner's mark. A task is staged or ready only with its go-ahead (go-ahead.mjs),
// which any other phase takes off; whether it may move there otherwise is its caller's to check. A move between lanes is
// cards.mjs placeIn's, and the owner's words move backlog to discussing in lane-of.mjs talk. Which agent a task is with
// is no phase: its briefs, its agents' records and its questions say (planner-turn.mjs).
import { BRIEF_KINDS, READER, VISUAL, kindNow, plannerWord } from './agent-kinds.mjs';
import { fail } from './checks.mjs';
import { requestVisual, takeRequests } from './visual-requests.mjs';
import { sortedPhase } from './ask-from.mjs';
import { letStart, refuseNoStart } from './go-ahead.mjs';
import { conversation, talk } from './lane-of.mjs';
import { noteAct } from './unseen-acts.mjs';

// Each stored phase, New being none: time, the field that holds since when the task is in it, which the two phases that
// take its go-ahead have; owes, whose briefs with no words yet stay on a task that moves there, anyone's or only the
// owner's own requests.
/** @type {Record<string, {time?: 'staged_at' | 'ready_at', owes: 'anyone' | 'owner'}>} */
export const TODO_PHASES = {
  triaging: { owes: 'anyone' },
  backlog: { owes: 'owner' },
  discussing: { owes: 'owner' },
  staging: { time: 'staged_at', owes: 'anyone' },
  ready: { time: 'ready_at', owes: 'anyone' },
};

// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
// Refuses a --phase that names an agent's work. key is the task's, where it has one.
export function refuseAgentPhase(phase, key = '<task>') {
  const kind = BRIEF_KINDS.find((k) => plannerWord(k) === phase);
  if (kind) fail(`--phase takes no ${phase}: a task's briefs and agents say who it is with. Pass --phase discussing, then write its brief with item brief ${key} --kind ${kind} --file <draft.md>`);
}

// Moves item, a Todo task, to phase `to`, and takes off it what `to` doesn't carry. discussing is the conversation,
// which reads backlog until the task is talked about (lane-of.mjs talk). A task already in `to` keeps the time it entered
// it and its ask for the owner's tap, which any other phase ends (owner-ask.mjs). No move owes a brief. dropAsked: one
// back in its conversation owes not even the owner's own requests. dropped takes the briefs entries the move took off,
// whose caller ends their requests (dropped-requests.mjs). waitsOn (implement | close): it waits there on that tap of the
// owner's. by: what lets the task start with this move, one of go-ahead.mjs CAUSES; without it a move to staging or ready
// needs the go-ahead it has.
// → whether an ask left New or Triaging, so its caller posts its held links once it is written (postHeldLinks).
/** @param {any} item @param {string} to @param {{at?: string, dropAsked?: boolean, dropped?: any[], waitsOn?: string, by?: string}} [how] */
export function moveTodo(item, to, { at = new Date().toISOString(), dropAsked = false, dropped, waitsOn, by } = {}) {
  if (!Object.hasOwn(TODO_PHASES, to)) throw new Error(`${item.id} can't move to "${to}", which is no phase a Todo task is stored in`);
  const phase = to === 'discussing' ? conversation(item) : to;
  const row = TODO_PHASES[phase];
  if (by) letStart(item, by, at);
  if (by === 'tap') noteAct(item, 'start', at);
  if (row.time) refuseNoStart(item.id ?? 'the new task', item);
  else delete item.go_ahead;
  const entered = item.phase !== phase;
  const left = sortedPhase(phase) && leaveNew(item, at);
  item.phase = phase;
  for (const { time } of Object.values(TODO_PHASES)) if (time && time !== row.time) delete item[time];
  if (row.time && entered) item[row.time] = at;
  delete item.unfiled;
  delete item.filed_held;
  if (row.owes === 'owner') {
    const off = dropOwed(item, { keepAsked: !dropAsked });
    dropped?.push(...off);
  }
  if (entered) delete item.waits_on_owner;
  if (waitsOn) item.waits_on_owner = { on: waitsOn, at };
  return left;
}

// Takes item, a Todo task, back to be talked over, at `at`: a grill or prototype was asked for, or a question put on it
// while it was staged or ready. It reads discussing from then on, one in Backlog too, the ask for the owner's tap ends, and
// so does the investigation its triage owes (reader-waits.mjs), which the grill, prototype or question now is.
/** @param {any} item @param {string} [at] */
export function talkOver(item, at = new Date().toISOString()) {
  delete item.waits_on_owner;
  if (item.triaged) item.triaged.investigated_at ??= at;
  talk(item, at);
  if (item.phase !== 'discussing') moveTodo(item, 'discussing', { at });
}

// item, whose work other tasks now do (split.mjs, replace.mjs), waits on the owner's Done. One in Todo leaves staging or
// ready, so nothing builds it. → the briefs entries it took off
export function offerDone(item) {
  /** @type {any[]} */
  const dropped = [];
  if (item.lane && item.lane !== 'todo') item.waits_on_owner = { on: 'close', at: new Date().toISOString() };
  else moveTodo(item, 'discussing', { dropAsked: true, dropped, waitsOn: 'close' });
  return dropped;
}

// docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md: the card an ask became records when the
// orchestrator first sorted it, which the New strip's line to the card reads.
function leaveNew(item, at) {
  if (!item.from_ask || sortedPhase(item.phase) || item.sorted_at) return false;
  item.sorted_at = at;
  return true;
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// A card's briefs, item.briefs [{kind, at, ask?, asks?, skill?, brief?: {heading, text, at}}], kind one of BRIEF_KINDS. A
// reader's with skill runs that skill of the owner's, whose words are its brief (skills.mjs skillEntry).
// An entry with no brief is owed: the orchestrator writes it (item brief, writeBrief). One with a brief waits for the
// board server to launch its agent (domain.mjs briefsDue), which takes the entry off the card onto the agent's record
// (startPlanner, startBeside). An owner's request it answers is {text?, files?, question?, note?, choice?}: a prototype
// entry keeps each in asks, every one its own round; any other entry keeps the newest as ask. A kind owed again
// keeps its first time, and one a stop gave back (stopped-brief.mjs giveBack) is asked for again beside what it was asked,
// both in asks.
// (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md)
// request is the owner's own request, {event, question?}, which marks the entry as theirs (tap); its requests keeps every
// one, and what the agent hands back ends them (hand-back.mjs).
// Each change to a stored card's briefs is an editItem, so two at once both stay.
/** @param {any} item @param {string} kind @param {any} [ask] @param {string} [at] @param {import('./stored.d.ts').BriefRequest | null} [request] */
export function owe(item, kind, ask = {}, at = new Date().toISOString(), request = null) {
  const briefs = item.briefs || [];
  const owed = briefs.find((b) => b.kind === kind && !b.brief);
  const keepsAll = kind === 'prototype' || owed?.stopped || owed?.asks;
  const requested = Object.keys(ask).length ? withAsks(kind, [...(keepsAll ? asksOf(owed) : []), ask]) : {};
  const asked = { ...requested, ...(request ? { tap: true, requests: [...requestsOf(owed), request] } : {}) };
  if (!owed) { item.briefs = [...briefs, { kind, at, ...asked }]; return; }
  const { stopped, ...kept } = owed;
  if (requested.asks) delete kept.ask;
  item.briefs = briefs.map((b) => (b === owed ? { ...kept, ...asked } : b));
}
// The requests a briefs entry holds, oldest first.
/** @param {any} entry @returns {any[]} */
export const asksOf = (entry) => entry?.asks ?? (entry?.ask ? [entry.ask] : []);
// The owner's requests a briefs entry answers, oldest first. One written before requests were stored has the questions its
// asks name.
/** @param {any} entry @returns {import('./stored.d.ts').BriefRequest[]} */
export const requestsOf = (entry) => entry?.requests ?? asksOf(entry).filter((a) => a.question).map(({ question }) => ({ question }));
// asks as an entry of kind holds them.
/** @param {string} kind @param {any[]} asks @returns {{ask?: any, asks?: any[]}} */
export const withAsks = (kind, asks) => (!asks.length ? {} : kind === 'prototype' || asks.length > 1 ? { asks } : { ask: asks[0] });
// The kind of agent an ask's request names, or VISUAL, or undefined.
export const requestOf = ({ data }) => (data?.request === VISUAL ? VISUAL : kindNow(data?.request));
// ask's request on item, the card it becomes, with words and its files, as a card's tap has them: a Visual request, or a
// kind's brief owed (docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md).
export function oweRequest(item, ask, words) {
  const request = requestOf(ask);
  const sent = { ...(words ? { text: words } : {}), ...(ask.data?.files?.length ? { files: ask.data.files } : {}) };
  if (request === VISUAL) requestVisual(item, { id: ask.id, at: ask.ts, ...sent });
  else if (BRIEF_KINDS.includes(request)) owe(item, request, sent, ask.ts, { event: ask.id });
  // A task filed for a reader needs no sorting, and the read is its own work.
  if (request === READER) {
    item.briefs[0].own = true;
    talkOver(item, item.created);
  }
}
// The asks a brief of kind written at `at` on item holds with the Visual requests it takes (visual-requests.mjs) after
// owed's, the entry it goes on; {} when it takes none. report is a reader's.
export function withVisuals(item, { kind, report, at, owed }) {
  const taken = takeRequests(item, { kind, report, at, tapped: owed?.tap });
  return taken.length ? { ask: undefined, ...withAsks(kind, [...asksOf(owed), ...taken]) } : {};
}
// Takes the unwritten briefs off item; the written ones stay for their launch. With keepAsked the owner's own requests
// (tap, and those for a visual, visual-requests.mjs) stay too
// (docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md). → the entries it took off
export function dropOwed(item, { keepAsked = false } = {}) {
  if (!keepAsked) delete item.visual_requests;
  const briefs = item.briefs ?? [];
  const kept = briefs.filter((b) => b.brief || (keepAsked && b.tap));
  if (kept.length) item.briefs = kept;
  else delete item.briefs;
  return briefs.filter((b) => !kept.includes(b));
}
