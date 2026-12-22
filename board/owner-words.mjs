// [An agent names the owner's message by its event id](../docs/adr/2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md)
// The owner's own messages on a board, and the one an agent names by its event id where a command needs the owner's
// word: `build --asked`, `merge --confirmed`, `item implement --quote` and `builder resume --quote`. Who wrote a message
// is read from its event's stored fields, and the words are the event's own, never the agent's copy of them.
import { ITEM_EVENTS, outsideOf } from './domain.mjs';
import { authorOf } from './ask-from.mjs';
import { shownEvents } from './snapshot.mjs';
import { fail, needSite } from './checks.mjs';

// Whether the owner wrote event e: not an ask a session, a schedule or an agent filed, an event the orchestrator wrote,
// or another person's message from outside the board.
export const ownerWrote = (e) => authorOf(e).who === 'love' && e.data?.who !== 'claude' && !outsideOf(e)?.by;

// The owner's messages among events: each ask, thread message and answer they wrote, as {event, ts, text}, its text as
// last edited and ts when it was last written. An answer's text is its note.
function messagesOf(events) {
  const edits = new Map(events.filter((e) => e.kind === 'ask-edited' && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map((e) => [e.data.id, e]));
  return events.filter((e) => (['ask', 'owner-answer', ...ITEM_EVENTS].includes(e.kind)) && ownerWrote(e)).map((event) => {
    const last = edits.get(event.id) ?? event;
    return { event, ts: String(last.ts), text: String((event.kind === 'owner-answer' ? event.data?.note : last.data?.text) ?? '').trim() };
  });
}
export const ownerMessages = async (site) => messagesOf(await shownEvents(site));

// The owner's message event id names, for the command flag that takes it; an edit's id names the message it edited.
// → {event, ts, text}; refuses an id that names none.
export async function ownerMessage(site, id, flag) {
  const events = await shownEvents(needSite(site));
  const edit = events.find((e) => e.id === id && e.kind === 'ask-edited');
  return messagesOf(events).find((m) => m.event.id === (edit ? edit.data?.id : id))
    ?? fail(`${flag} takes the event id of a message the owner wrote on this board, as item thread prints it after "love"; "${id}" names none`);
}

// The words of the message id names; refuses one with none, such as an answer with no note.
export async function ownerWords(site, id, flag) {
  const { text } = await ownerMessage(site, id, flag);
  return text || fail(`${flag}: the owner's message ${id} has no words to go on`);
}

// [A task serves only on its button](../docs/adr/2026-12-21-1655-a-task-serves-only-on-its-button.md)
// The owner's words a session's run of the task's build script goes on.
export async function askedGate(site, key, asked) {
  needSite(site);
  if (asked === undefined) fail(`only the owner's Serve / Build starts a task run; pass --asked <event id>, the owner's message that asked for ${key}'s run`);
  return ownerWords(site, asked, '--asked');
}
