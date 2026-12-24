// [Each message keeps one stored state until it is answered](../docs/adr/2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)
// Where the owner's message to the orchestrator stands, and what each command does to it, read by the thread, the reply
// wait, the topic, the Stop hook and handoffs alike. data/messages.json (messages.mjs) holds the record of each message
// typed in a thread and each New task's ask; the owner's taps and submitted answers, and words from Slack, Linear and
// GitHub, are read from the older stamps still.
import { OUTSIDE, outsideOf } from './ask-from.mjs';
import { answersOwner } from './orchestrator-words.mjs';
import { routeRecord } from '../hub/routes.mjs';

// Whether event e is a message whose state is stored: the owner's words in a thread but for a Start, which is a tap, or a
// New task's ask, neither from outside the board nor filed by an agent.
export const keepsState = (e) => ((e.kind === 'item-message' && e.data?.intent !== 'build') || (e.kind === 'ask' && !e.data?.asked)) && !outsideOf(e);

// When event id, sent at ts, was handed to the session: its stamp in data/delivered.json (marks.mjs markDelivered), else
// its working mark. An event sent before the board kept stamps (delivered.since) counts as handed when sent; a later one
// with neither is not handed yet (null).
export const handedAt = (delivered, working, id, ts) => routeRecord(delivered.events || {}, id) || routeRecord(working, id)
  || (!delivered.since || String(ts) < delivered.since ? String(ts) : null);

// Message id's record: {read, taken, answered: {at, by} | null}, read when the orchestrator read it, taken when its task
// was taken up with it, answered the start and name of the command that answered it. stored is data/messages.json's
// messages. A message read with no record was answered: its record went with its task (messages.mjs handOver), or it was
// answered before the board kept them.
export function recordOf(stored, delivered, id) {
  const read = routeRecord(delivered.events || {}, id) || null;
  return routeRecord(stored || {}, id) || { read, taken: routeRecord(delivered.taken || {}, id) || null, answered: read && { at: read, by: null } };
}

// What each of the orchestrator's commands does to its card's messages:
// - answers: its words to the owner or to the task's builder, a question, or an agent it briefs. A move answers when it
//   carries words.
// - ends: work on the card is over, which ends a topic that had no message, and answers none.
// - takes: anything else.
export const ANSWERS = 'answers', ENDS = 'ends', TAKES = 'takes';
const EFFECTS = {
  thread: ANSWERS, 'item brief': ANSWERS, 'question add': ANSWERS, 'builder answer': ANSWERS, 'builder resume': ANSWERS,
  reply: (f) => (f['no-reply'] ? ENDS : ANSWERS),
  'question resolve': (f) => (f.close || f.implement ? ANSWERS : TAKES),
  'item set': (f) => (f.text !== undefined ? ANSWERS : f.done !== undefined || f.working?.trim() === '' ? ENDS : TAKES),
  'item reopen': (f) => (f.text !== undefined ? ANSWERS : TAKES),
  'item review': (f) => (f.text !== undefined ? ANSWERS : TAKES),
  'builder defer': ENDS, 'builder verified': ENDS,
};
export function effectOf(name, f) {
  const effect = routeRecord(EFFECTS, name) ?? TAKES;
  return typeof effect === 'function' ? effect(f) : effect;
}

// docs/adr/2026-11-16-1900-every-pending-thread-message-reads-its-state-from-one-seam.md
// Where a thread entry the orchestrator owes a response to stands, for every kind the owner sends (a reply, an ask, a
// submitted set of answers, a request line, a tap's status line): replied once its reply is in; answered once cleared
// (its record answered, acted on, linked, the card closed) or once the orchestrator wrote (answeredAt) after it was handed
// over; else working once picked up, and waiting before. The page's view passes the topic (topic.mjs), or null when its
// card isn't it
// (docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md).
// public/ui-threads.js PICK_UP draws it.
export function pendingState({ replied = false, cleared = false, handed = '', answeredAt = '', picked = '', topic = undefined }) {
  if (replied) return { state: 'replied' };
  if (cleared || (handed && String(answeredAt) > String(handed))) return { state: 'answered' };
  if (!picked || topic === null) return { state: 'waiting' };
  return { state: 'working', since: topic ? topic.since : picked };
}

// The owner's word the card owes an answer: the first of its messages since the card last closed (closed) that has none,
// as {at, from, picked}: picked is the latest one's read once every such message was read; null when none is owed. One
// whose state is stored is owed until its record is answered; any other until an orchestrator line in thread follows its
// handover (threadOf's handed) or a reply to its own event.
export function ownerWordOf(said, thread, closed) {
  const spoke = thread.filter(answersOwner).map((m) => String(m.ts)).sort().pop() || '';
  const answered = (m) => m.reply || (m.record ? m.record.answered : m.handed && spoke > m.handed);
  const words = said.filter((m) => m.kind === 'item-message' && String(m.ts) > closed && !answered(m))
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  // docs/adr/2026-11-30-1200-a-cards-waiting-messages-make-one-wait-read-whole.md: one wait for every waiting message,
  // picked up only once the last of them is read, when it was.
  // It is the board's while any of them was written there, else from outside it (wait-order.mjs).
  return words.length ? { at: String(words[0].ts), from: words.some((m) => !OUTSIDE[m.via]) ? 'board' : 'outside', picked: words.every((m) => m.since) ? words.map((m) => m.since).sort().pop() : null } : null;
}

// docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md
// Each owner's-last-word wait (kind reply) in previous, the stored list, that current, this check's waits, no longer
// holds, for data/limbo-waits.jsonl: its card, the owner's message time, the orchestrator line in the card's thread
// (built.threadViews) that ended it, or null when its card closed or left the board, and how long it waited.
// → [{key, ref, messageAt, endedAt, endedBy: {who, kind?, line?, command?, text} | null, minutes}]
export function ownerWordEnds(previous, current, built, now) {
  const holds = new Set(current.filter((w) => w.kind === 'reply').map((w) => `${w.key} ${w.since}`));
  return previous.filter((w) => w.kind === 'reply' && !holds.has(`${w.key} ${w.since}`)).map((w) => {
    const thread = built.threadViews?.[w.key] || [];
    const replies = thread.filter((m) => m.reply?.at).map((m) => ({ ts: m.reply.at, who: 'claude', kind: 'reply', text: m.reply.md ?? m.reply.html ?? JSON.stringify(m.reply.json ?? '') }));
    // The line that ended it is the first its answering command wrote, or came after the message was handed over.
    const message = thread.find((m) => m.who !== 'claude' && String(m.ts) === w.since);
    const from = message?.record?.answered?.at || message?.handed || w.since;
    const line = [...thread.filter(answersOwner), ...replies].filter((m) => String(m.ts) > from)
      .sort((a, b) => String(a.ts).localeCompare(String(b.ts)))[0];
    const endedAt = line ? String(line.ts) : now.toISOString();
    const endedBy = line ? Object.fromEntries(['who', 'kind', 'line', 'command', 'text'].filter((k) => line[k] !== undefined).map((k) => [k, k === 'text' ? String(line.text).slice(0, 200) : line[k]])) : null;
    return { key: w.key, ref: w.ref, messageAt: w.since, endedAt, endedBy, minutes: Math.round((Date.parse(endedAt) - Date.parse(w.since)) / 60000) };
  });
}
