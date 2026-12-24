// docs/adr/2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md
// Each card's thread, threadOf's answer, kept for the board server's life and computed again only when something it
// reads changed. buildBoard calls the cache in threadOf's place (snapshot.threadOf), with the same arguments.
import { createHash } from 'node:crypto';
import { threadOf as computeThread } from './domain.mjs';
import { waitsOver } from './hub-lines.mjs';
import { routeRecord } from '../hub/routes.mjs';

// threadOf's inputs, each with the part of the cache key that covers it (thread-cache.test.mjs holds this list to
// threadOf's parameters, so a new input fails until it has its part):
// - lines: a frozen line by its identity, any other by its content. files.mjs readLog parses a thread file again only
//   when its stamp (inode, size, mtime) moves, and hands back the same frozen line objects until then, so the same
//   frozen line is the same content; a line cards.mjs readThreadLog marks over is a new copy each read. The processes of
//   the wait lines, which waitsOver asks whether they still run, are keyed by the lines waitsOver ends.
// - events, owner, index: buildBoard passes index, which threadOf reads its events and the owner's questions through:
//   the events of the card and of its asks (byKey, asks) in log order with their replies, its topic's answers, its
//   script events, and the edits of its events; and of its topic's questions the fields threadOf reads (questionKey),
//   as their other fields (a take's preview, an option's description) are most of owner.json.
// - delivered, messages: each of those events' stamp and record, delivered.since, and whether messages.since is.
// - cards: every card's ref, since a line may name any card; hashed once per build, so each thread's key holds the
//   SHA-256 of their text and not the text.
// - the rest whole: topic, actedAt, clearedAt, noReply, fromAsk, sorted, links, agents, subagents, landUnderWay, moved.
export const THREAD_INPUTS = ['lines', 'events', 'owner', 'index', 'delivered', 'messages', 'topic', 'cards',
  'actedAt', 'clearedAt', 'noReply', 'fromAsk', 'sorted', 'links', 'agents', 'subagents', 'landUnderWay', 'moved'];

const ids = new WeakMap();
let nextId = 0;
const lineKey = (line) => {
  if (!Object.isFrozen(line)) return line;
  if (!ids.has(line)) ids.set(line, nextId++);
  return ids.get(line);
};
// A question's fields threadOf reads: its number and words (numbered), url (leans), round_of, its resolution (actedBy,
// ownerQuestion's state) and its options' ids and labels (actionText).
const questionKey = (q) => [q.id, q.question, q.url, q.round_of, q.resolved, q.resolved_as, q.resolved_at, (q.options || []).map((o) => [o.id, o.label])];
// The thread and each message frozen, not what a message shares with the snapshot (an event's files).
const frozen = (msgs) => Object.freeze(msgs.map((m) => Object.freeze(m)));

// The key's part from every input but agents, subagents and topic.
/** @param {string} key @param {any} thread threadOf's @param {string} cardsKey */
function sharedKey(key, { lines = [], index, delivered = {}, messages = {}, actedAt = '', clearedAt = '', noReply = {}, fromAsk = null, sorted = false, links = [], moved = [] }, cardsKey) {
  const askIds = key.startsWith('ask:') ? [key.slice(4)] : [fromAsk, ...moved].filter(Boolean);
  const own = [key, ...askIds.map((id) => `ask:${id}`)].flatMap((k) => index.byKey.get(k) || []).sort((a, b) => index.order.get(a) - index.order.get(b));
  const events = [...own, ...(index.answers.get(`item:${key}`) || []), ...askIds.map((id) => index.asks.get(id)).filter(Boolean)];
  const marks = events.map((e) => [routeRecord(delivered.events || {}, e.id), routeRecord(messages.messages || {}, e.id)]);
  return JSON.stringify([key, lines.map(lineKey), [...waitsOver(lines)], events, marks, delivered.since, Boolean(messages.since),
    (index.questions.get(`item:${key}`) || []).map(questionKey), index.scripts.get(key), events.map((e) => [index.edits.get(e.id), index.editFiles.get(e.id)]),
    cardsKey, actedAt, clearedAt, noReply, fromAsk, sorted, links, moved]);
}
// What buildBoard's two threads of a card share: they differ only in agents, subagents, landUnderWay and topic.
const OWN = ['agents', 'subagents', 'landUnderWay', 'topic'];
const SHARED = THREAD_INPUTS.filter((n) => !OWN.includes(n));

// → threadOf(key, thread) that answers from the cache. Each build passes one cards map to all its threads, so a new map
// starts a build: what the build before it did not read is dropped then. A call with the shared inputs of the call before
// it, buildBoard's second thread of a card, reuses that call's shared part of the key. A kept thread and its messages
// are frozen, as every build after shares them, so a write into one is an error rather than a mark the next build keeps.
export function threadCache(compute = computeThread) {
  let kept = new Map(), last = new Map(), cards = null, cardsKey = '', before = null;
  return (key, thread) => {
    if (thread.cards !== cards) {
      [last, kept] = [kept, new Map()];
      cards = thread.cards;
      cardsKey = createHash('sha256').update(JSON.stringify([...cards])).digest('base64');
    }
    const shared = before?.key === key && SHARED.every((n) => before.thread[n] === thread[n]) ? before.shared : sharedKey(key, thread, cardsKey);
    before = { key, thread, shared };
    // A thread with no topic named (undefined) reads apart from one whose card isn't the topic (null).
    const k = `${shared}\n${JSON.stringify([thread.topic === undefined ? 'unnamed' : thread.topic, thread.agents || {}, thread.subagents || {}, Boolean(thread.landUnderWay)])}`;
    const msgs = kept.get(k) ?? last.get(k) ?? frozen(compute(key, thread));
    kept.set(k, msgs);
    return msgs;
  };
}
