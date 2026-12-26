// [Each message keeps one stored state until it is answered](../docs/adr/2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)
// data/messages.json {since, messages: {<event id>: {read, taken, answered: {at, by} | null, text_read?}}}: the stored
// state of each message a thread draws (message-state.mjs endsOn), whose recordOf and pendingState read it. handOver,
// takeUp and answer write it, as the orchestrator is handed it, takes it up and answers, endAsked, as a run starts, and
// readText, as it is handed an ask's edited text. A no-reply mark, a
// fold and a close end a message too, and are read from its card. since is when the board began to keep it
// (migrations.mjs storeMessages); a board without it reads its messages from the older stamps.
import path from 'node:path';
import { routeRecord } from '../hub/routes.mjs';
import { OUTSIDE, outsideOf } from './ask-from.mjs';
import { editJSON, itemSources, readEvents, readJSON } from './files.mjs';
import { readAskLinks, readOwner, readThreadLog, replyFilesOf, threadFile } from './cards.mjs';
import { closeBound } from './domain.mjs';
import { markDelivered, readDelivered } from './marks.mjs';
import { ACT, BUILD_RUN, REPLY, WORDS, askedRun, endsOn, handedAt, recordOf } from './message-state.mjs';
import { orchestratorLine } from './orchestrator-words.mjs';

const messagesFile = (site) => path.join(site, 'data', 'messages.json');
export const readMessages = (site) => readJSON(messagesFile(site), {});
export const editMessages = (site, edit) => editJSON(messagesFile(site), (file) => edit(file.messages ||= {}, file));

// The board's cards and what each event is on: items, each card's item by its key; cardOf(event), the card its thread
// entry is on, an answer's its question's, an ask's the card it became or was folded into, and any other event's its
// data.key; folded(event), whether it is an ask folded into another card.
export async function eventCards(site) {
  const links = await readAskLinks(site);
  const cardOfAsk = new Map(Object.entries(links));
  const items = new Map();
  for (const { slug, file } of await itemSources(site)) {
    for (const it of (await readJSON(file, null))?.items || []) {
      items.set(`${slug}/${it.id}`, it);
      if (it.from_ask) cardOfAsk.set(it.from_ask, `${slug}/${it.id}`);
    }
  }
  const topics = new Map(((await readOwner(site, {})).items || []).map((q) => [q.id, String(q.topic || '').replace(/^item:/, '')]));
  const cardOf = ({ id, kind, data }) => {
    const key = kind === 'ask' ? `ask:${id}` : kind === 'ask-edited' ? `ask:${data?.id}` : kind === 'owner-answer' ? topics.get(data?.id) : data?.key;
    return cardOfAsk.get(/^ask:(.+)$/.exec(key || '')?.[1]) ?? key;
  };
  return { items, cardOf, folded: (e) => e.kind === 'ask' && items.get(cardOf(e))?.from_ask !== e.id && Object.hasOwn(links, e.id) };
}

// Ask id's latest text was read at `at`: kept in its record, beside whatever state it is in.
function markTextRead(messages, delivered, ask, at) {
  messages[ask.id] = { ...recordOf(messages, delivered, ask.id, endsOn(ask)), text_read: at };
}
// The orchestrator was handed ask id's edited text now, by a refusal that printed it.
export async function readText(site, id) {
  const ask = (await readEvents(site)).find((e) => e.id === id);
  if (!ask) return;
  const delivered = await readDelivered(site);
  await editMessages(site, (messages) => markTextRead(messages, delivered, ask, new Date().toISOString()));
}

// The events ids handed to the orchestrator now, by its read or its watcher's print: each message among them is read, as
// is the text of each ask an edit among them changed, and every one is stamped in data/delivered.json. The records of messages whose event or card left the board go. The records
// are written first: a message stamped with none reads answered. → those of ids the board's log holds, which leaves out one
// the owner took back first
export async function handOver(site, ids) {
  if (!ids.length) return [];
  const at = new Date().toISOString();
  const held = await editMessages(site, async (messages) => {
    const events = new Map((await readEvents(site)).map((e) => [e.id, e]));
    const { items, cardOf } = await eventCards(site);
    const delivered = await readDelivered(site);
    for (const id of Object.keys(messages)) {
      const key = events.has(id) && cardOf(events.get(id));
      if (!key || (!key.startsWith('ask:') && !items.has(key))) delete messages[id];
    }
    const mine = ids.filter((id) => events.has(id) && endsOn(events.get(id)));
    for (const id of mine) if (!recordOf(messages, delivered, id).read) messages[id] = { ...messages[id], read: at, taken: null, answered: null };
    for (const id of ids) {
      const ask = events.get(id)?.kind === 'ask-edited' && events.get(events.get(id).data?.id);
      if (ask) markTextRead(messages, delivered, ask, at);
    }
    return ids.filter((id) => events.has(id));
  });
  await markDelivered(site, ids);
  return held;
}

// The messages read and not answered, on a card of the board, oldest first: [{id, key, rule, read, taken}], rule what ends
// it (message-state.mjs endsOn). One folded into another card, but for one only a reply ends, one marked as needing no
// reply, or one from before its card's last reopening once that closed again, owes none.
export async function owedMessages(site) {
  const { messages } = await readMessages(site);
  if (!Object.values(messages || {}).some((m) => !m.answered)) return [];
  const delivered = await readDelivered(site);
  const { items, cardOf, folded } = await eventCards(site);
  return (await readEvents(site)).flatMap((e) => {
    const rule = endsOn(e);
    if (!rule) return [];
    const { read, taken, answered } = recordOf(messages, delivered, e.id, rule);
    const key = cardOf(e);
    const item = items.get(key);
    if (!read || answered || !item || (rule !== REPLY && folded(e)) || Object.hasOwn(item.no_reply || {}, e.id)) return [];
    if (item.lane === 'done' && closeBound(item.closed_at, item.last_reopened_at) > String(e.ts)) return [];
    return [{ id: e.id, key, rule, read, taken }];
  });
}

// The messages owed on card key that one of rules ends are taken up at `at`, or when they were read if that came later:
// words read while their card is already the topic are thought about from then.
export async function takeUp(site, key, at, rules) {
  const untaken = (await owedMessages(site)).filter((m) => !m.taken && m.key === key && rules.includes(m.rule));
  if (!untaken.length) return;
  await editMessages(site, (messages) => {
    for (const { id, read } of untaken) (messages[id] ??= { read, taken: null, answered: null }).taken ||= [at, read].sort().pop();
  });
}

// docs/adr/2026-11-21-1700-a-replys-route-follows-the-message-it-names.md
// The messages on card key nobody has answered, each {id, from}: its ask and the owner's or Slack's messages on it with no
// reply file, whose record has no answer; a Slack one with no no-reply mark whatever followed
// (docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md); a Linear or GitHub one, or any on a board
// that keeps no records yet, with no later plain orchestrator message. from reads "Slack · <name>", "Linear · <name>" (a
// woken Linear comment, whose reply posts on its issue) or "board".
export async function unansweredOn(site, key, item) {
  const links = await readAskLinks(site);
  const events = (await readEvents(site))
    .filter((e) => (e.kind === 'ask' && (e.id === item.from_ask || routeRecord(links, e.id) === key) && !e.data?.asked) || (e.kind === 'item-message' && e.data?.key === key && e.data?.intent !== 'build'));
  const said = (await readThreadLog(threadFile(site, key))).filter((m) => orchestratorLine(m) && !m.kind && !m.command).map((m) => String(m.ts)).sort().pop() || '';
  const { since, messages } = await readMessages(site);
  const delivered = await readDelivered(site);
  const answered = (e, outside) => {
    if (outside?.source === 'slack') return Object.hasOwn(item.no_reply || {}, e.id);
    return since && endsOn(e) === WORDS ? Boolean(recordOf(messages, delivered, e.id).answered) || Object.hasOwn(links, e.id) : String(e.ts) < said;
  };
  const open = [];
  for (const e of events) {
    const outside = outsideOf(e);
    if (answered(e, outside) || (await replyFilesOf(path.join(site, 'data', 'replies'), e.id)).length) continue;
    open.push({ id: e.id, from: outside ? [OUTSIDE[outside.source].name, outside.by].filter(Boolean).join(' · ') : 'board' });
  }
  return open;
}

// The orchestrator's command by, started at `at`, answers what it ends of the messages read before it: those words end on
// cards words, those any act ends on cards acts, and the one its reply names (replied, its event), with the rest of its
// submission when that is one of the owner's answers.
export async function answer(site, { at, by, words = [], acts = [], replied = null }) {
  const events = await readEvents(site);
  const { cardOf } = await eventCards(site);
  const to = replied && events.find((e) => e.id === replied);
  const isReplied = (e) => Boolean(to) && (e.id === to.id || (to.kind === 'owner-answer' && e.kind === to.kind && e.ts === to.ts));
  const on = { [WORDS]: words, [ACT]: acts, [REPLY]: [] };
  await markAnswered(site, events.filter((e) => endsOn(e) && (isReplied(e) || on[endsOn(e)].includes(cardOf(e)))), { at, by });
}
// A run of kind run started on card key at `at`, which is what the taps and agents' asks sent before it asked for
// (message-state.mjs askedRun). One nobody read yet ends too, but for a Start, whose words the orchestrator still reads.
export async function endAsked(site, key, run, { at, by }) {
  const { cardOf } = await eventCards(site);
  const mine = (await readEvents(site)).filter((e) => askedRun(e) === run && cardOf(e) === key && String(e.ts) <= at);
  await markAnswered(site, mine, { at, by }, { unread: run !== BUILD_RUN });
}
// Each of events still owed an answer and read by `at` is answered then, by the command by; unread takes those nobody
// read, as read then.
async function markAnswered(site, events, { at, by }, { unread = false } = {}) {
  if (!events.length) return;
  const delivered = await readDelivered(site);
  await editMessages(site, (messages) => {
    for (const e of events) {
      const { answered } = recordOf(messages, delivered, e.id, endsOn(e));
      const read = messages[e.id]?.read || handedAt(delivered, e.id, e.ts) || (unread ? at : null);
      if (answered || !read || read > at) continue;
      messages[e.id] = { ...messages[e.id], read, taken: messages[e.id]?.taken || read, answered: { at, by } };
    }
  });
}
