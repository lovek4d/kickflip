// The marks a board keeps on the events handed to its session: working (data/working.json), delivered
// (data/delivered.json) and the orchestrator's last command on each card (data/acted-on.json), written through files.mjs.
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { routeRecord } from '../hub/routes.mjs';

// An event handed to the session, such as an ask or a thread message, reads "Working on it" until Claude replies to it
// (or, in a thread, writes a later line); domain.mjs decides which. The owner's words are handed over by board.mjs inbox
// read, other kinds by the watcher's print
// (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md).
const workingFile = (site) => path.join(site, 'data', 'working.json');
export async function readWorking(site) {
  return (await readJSON(workingFile(site), {})).events || {};
}

// The kinds marked working as they are handed to the session (docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md).
export const WORKING_KINDS = ['ask', 'item-message', 'overnight-triage', 'board-ask'];
export async function markWorking(site, eventIds) {
  if (!eventIds.length) return;
  const at = new Date().toISOString();
  await editJSON(workingFile(site), (file) => { const events = file.events ||= {}; for (const id of eventIds) events[id] = routeRecord(events, id) || at; });
}

// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
// data/delivered.json {since, events: {<event id>: ts}}: when each event was first handed to the session, the owner's
// words by board.mjs inbox read and every other waking kind by bin/wait-events.mjs's print
// (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md); since is the board's
// first stamp, written by a watcher's start with no events, so an event sent before it counts as handed when sent
// (message-state.mjs handedAt).
// docs/adr/2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md
// Its taken, {<event id>: ts or null}, is when the event's card was taken up with it, where its thread draws it: null
// from the handover until then (topic.mjs topicAfter, markTaken). An event handed over before the board kept it has none,
// nor has a message whose record holds its own (messages.mjs), which untaken leaves out.
const deliveredFile = (site) => path.join(site, 'data', 'delivered.json');
export async function readDelivered(site) {
  return readJSON(deliveredFile(site), {});
}
export async function markDelivered(site, eventIds, untaken = eventIds) {
  const at = new Date().toISOString();
  if (!eventIds.length && (await readDelivered(site)).since) return;
  await editJSON(deliveredFile(site), (file) => {
    const events = file.events ||= {};
    const taken = file.taken ||= {};
    for (const id of eventIds) if (!routeRecord(events, id)) { events[id] = at; if (untaken.includes(id)) taken[id] = null; }
    file.since ||= at;
  });
}
// Stamps each event taken up at its time, [[event id, ts]], or at its handover when that came later: words handed over
// while their card is already the topic are thought about from then.
export async function markTaken(site, stamps) {
  if (!stamps.length) return;
  await editJSON(deliveredFile(site), (file) => {
    for (const [id, at] of stamps) file.taken[id] ||= [at, file.events[id]].sort().pop();
  });
}

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
// data/acted-on.json {cards: {<file>/<id>: ts}}: when the orchestrator's last command on each card ran (each
// command's acts, command-record.mjs). It ends the working of the owner's taps on the card before it, as a later thread
// line of Claude's does (domain.mjs threadOf); a message's state is its own record's (messages.mjs).
const actedOnFile = (site) => path.join(site, 'data', 'acted-on.json');
export async function readActedOn(site) {
  return (await readJSON(actedOnFile(site), {})).cards || {};
}
export async function markActedOn(site, keys) {
  if (!keys.length) return;
  const at = new Date().toISOString();
  await editJSON(actedOnFile(site), (file) => { file.cards = { ...file.cards, ...Object.fromEntries(keys.map((key) => [key, at])) }; });
}

// The asks whose text the session was just handed again, an edit inbox read printed or a sorting command's refusal,
// have their working mark moved to now: that is when the session read their latest text.
export async function restampWorking(site, askIds) {
  if (!askIds.length) return;
  const at = new Date().toISOString();
  await editJSON(workingFile(site), (file) => { file.events = { ...file.events, ...Object.fromEntries(askIds.map((id) => [id, at])) }; });
}
