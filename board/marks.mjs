// The marks a board keeps of its session's work: when each event was handed to it (data/delivered.json) and the
// orchestrator's last command on each card (data/acted-on.json), written through files.mjs. Where a message stands is
// its own record's (messages.mjs).
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { routeRecord } from '../hub/routes.mjs';

// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
// data/delivered.json {since, events: {<event id>: ts}}: when each event was first handed to the session, the owner's
// words by board.mjs inbox read and every other waking kind by bin/wait-events.mjs's print
// (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md); since is the board's
// first stamp, written by a watcher's start with no events, so an event sent before it counts as handed when sent
// (message-state.mjs handedAt).
const deliveredFile = (site) => path.join(site, 'data', 'delivered.json');
export async function readDelivered(site) {
  return readJSON(deliveredFile(site), {});
}
export async function markDelivered(site, eventIds) {
  const at = new Date().toISOString();
  if (!eventIds.length && (await readDelivered(site)).since) return;
  await editJSON(deliveredFile(site), (file) => {
    const events = file.events ||= {};
    for (const id of eventIds) if (!routeRecord(events, id)) events[id] = at;
    file.since ||= at;
  });
}

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
// data/acted-on.json {cards: {<file>/<id>: ts}}: when the last command on each card ran (each command's acts,
// command-record.mjs), which paces its waits. It ends no message: that is the message's own record's (messages.mjs), but
// on a board that keeps none yet.
const actedOnFile = (site) => path.join(site, 'data', 'acted-on.json');
export async function readActedOn(site) {
  return (await readJSON(actedOnFile(site), {})).cards || {};
}
export async function markActedOn(site, keys) {
  if (!keys.length) return;
  const at = new Date().toISOString();
  await editJSON(actedOnFile(site), (file) => { file.cards = { ...file.cards, ...Object.fromEntries(keys.map((key) => [key, at])) }; });
}
