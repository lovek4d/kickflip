// docs/adr/2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md
// Each card's thread, threadOf's answer, kept for the board server's life and computed again only when something it
// reads changed. threadsOf (thread.mjs) calls the cache in threadOf's place (its stored.threadOf), with the same
// arguments.
import { createHash } from 'node:crypto';
import { frozen } from './files.mjs';
import { waitsOver } from './landing-line.mjs';
import { threadOf as computeThread } from './thread.mjs';
import { routeRecord } from '../hub/routes.mjs';

// threadOf's inputs, each with the part of the cache key that covers it (thread-cache.test.mjs holds this list to
// threadOf's parameters, so a new input fails until it has its part):
// - lines: a frozen line by its identity, any other by its content. files.mjs readLog parses a thread file again only
//   when its stamp (files.mjs keeper) moves, and hands back the same frozen line objects until then, so the same
//   frozen line is the same content; a line cards.mjs readThreadLog marks over is a new copy each read. The processes of
//   the wait lines, which waitsOver asks whether they still run, are keyed by the lines waitsOver ends.
// - events, owner, index: threadsOf passes index, which threadOf reads its events and the owner's questions through:
//   the events of the card and of its asks (byKey, asks) in log order with their replies, its topic's answers, its
//   script events, and the edits of its events; and of its topic's questions the fields threadOf reads (questionKey),
//   as their other fields (an option's diagram and description) are most of owner.json.
// - delivered, messages: each of those events' stamp and record, delivered.since, and whether messages.since is.
// - cards: every card's ref, since a line may name any card; hashed once per build, so each thread's key holds the
//   SHA-256 of their text and not the text.
// - agents: each record as a line is, a frozen one by its identity, which files.mjs readKept keeps until its file's stamp
//   moves.
// - the rest whole: actedAt, closed, clearedAt, noReply, fromAsk, sorted, links, subagents, reports, landUnderWay, moved.
export const THREAD_INPUTS = ['lines', 'events', 'owner', 'index', 'delivered', 'messages', 'cards',
  'actedAt', 'closed', 'clearedAt', 'lastClose', 'noReply', 'fromAsk', 'sorted', 'links', 'agents', 'subagents', 'reports', 'landUnderWay', 'moved'];

const ids = new WeakMap();
let nextId = 0;
// The key of a stored line or record: its identity while it is frozen, else its content.
const storedKey = (value) => {
  if (!Object.isFrozen(value)) return value;
  if (!ids.has(value)) ids.set(value, nextId++);
  return ids.get(value);
};
// A question's fields threadOf reads: its number and words (numbered), url (leans), round_of, its resolution and
// withdrawn requests (actedBy, ownerQuestion's state) and its options' ids and labels (actionText).
const questionKey = (q) => [q.id, q.question, q.url, q.round_of, q.resolved, q.resolved_as, q.resolved_at, q.withdrawn, (q.options || []).map((o) => [o.id, o.label])];

/** @param {string} key @param {any} thread threadOf's @param {string} cardsKey */
function keyOf(key, { lines = [], index, delivered = {}, messages = {}, actedAt = '', closed = null, clearedAt = '', lastClose = '', noReply = {}, fromAsk = null, sorted = false, links = [], agents = {}, subagents = {}, reports = {}, landUnderWay = false, moved = [] }, cardsKey) {
  const askIds = key.startsWith('ask:') ? [key.slice(4)] : [fromAsk, ...moved].filter(Boolean);
  const own = [key, ...askIds.map((id) => `ask:${id}`)].flatMap((k) => index.byKey.get(k) || []).sort((a, b) => index.order.get(a) - index.order.get(b));
  const events = [...own, ...(index.answers.get(`item:${key}`) || []), ...askIds.map((id) => index.asks.get(id)).filter(Boolean)];
  const marks = events.map((e) => [routeRecord(delivered.events || {}, e.id), routeRecord(messages.messages || {}, e.id)]);
  return JSON.stringify([key, lines.map(storedKey), [...waitsOver(lines)], events, marks, delivered.since, Boolean(messages.since),
    (index.questions.get(`item:${key}`) || []).map(questionKey), index.scripts.get(key), events.map((e) => [index.edits.get(e.id), index.editFiles.get(e.id)]),
    cardsKey, actedAt, closed, clearedAt, lastClose, noReply, fromAsk, sorted, links, Object.entries(agents).map(([name, record]) => [name, storedKey(record)]), subagents, reports, landUnderWay, moved]);
}

// → threadOf(key, thread) that answers from the cache. Each build passes one cards map to all its threads, so a new map
// starts a build: what the build before it did not read is dropped then. A kept thread is frozen all the way down, with
// what its messages share with the snapshot (an event's files), as every build after shares them and the sync takes a
// message that is the same object to read the same (sync.mjs): a write into one is an error.
export function threadCache(compute = computeThread) {
  let kept = new Map(), last = new Map(), cards = null, cardsKey = '';
  return (key, thread) => {
    if (thread.cards !== cards) {
      [last, kept] = [kept, new Map()];
      cards = thread.cards;
      cardsKey = createHash('sha256').update(JSON.stringify([...cards])).digest('base64');
    }
    const k = keyOf(key, thread, cardsKey);
    const msgs = kept.get(k) ?? last.get(k) ?? frozen(compute(key, thread));
    kept.set(k, msgs);
    return msgs;
  };
}
