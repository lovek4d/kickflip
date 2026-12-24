// [Each message keeps one stored state until it is answered](../docs/adr/2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)
// data/messages.json {since, messages: {<event id>: {read, taken, answered: {at, by} | null}}}: the stored state of each
// message message-state.mjs keepsState names, whose recordOf and pendingState read it. handOver, takeUp and answer write
// it, as the orchestrator reads, takes up and answers. since is when the board began to keep it (migrations.mjs
// storeMessages); a board without it reads its messages from the older stamps.
import path from 'node:path';
import { routeRecord } from '../hub/routes.mjs';
import { OUTSIDE, outsideOf } from './ask-from.mjs';
import { editJSON, itemSources, readEvents, readJSON } from './files.mjs';
import { readAskLinks, readOwner, readThreadLog, replyFilesOf, threadFile } from './cards.mjs';
import { closeBound } from './domain.mjs';
import { markDelivered, readDelivered } from './marks.mjs';
import { handedAt, keepsState, recordOf } from './message-state.mjs';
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

// The events ids handed to the orchestrator now: each message among them is read, and the rest wait to be taken up in
// data/delivered.json. The records of messages whose event or card left the board go. The records are written first: a
// message stamped with none reads answered.
export async function handOver(site, ids) {
  const at = new Date().toISOString();
  const stored = await editMessages(site, async (messages) => {
    const events = new Map((await readEvents(site)).map((e) => [e.id, e]));
    const { items, cardOf } = await eventCards(site);
    const delivered = await readDelivered(site);
    for (const id of Object.keys(messages)) {
      const key = events.has(id) && cardOf(events.get(id));
      if (!key || (!key.startsWith('ask:') && !items.has(key))) delete messages[id];
    }
    const mine = ids.filter((id) => events.has(id) && keepsState(events.get(id)));
    for (const id of mine) if (!messages[id] && !recordOf(messages, delivered, id).read) messages[id] = { read: at, taken: null, answered: null };
    return mine;
  });
  await markDelivered(site, ids, ids.filter((id) => !stored.includes(id)));
}

// The messages read and not answered, on a card of the board, oldest first: [{id, key, taken}]. One folded into another
// card, or from before its card's last reopening once that closed again, owes none.
export async function owedMessages(site) {
  const { messages } = await readMessages(site);
  if (!Object.values(messages || {}).some((m) => !m.answered)) return [];
  const delivered = await readDelivered(site);
  const { items, cardOf, folded } = await eventCards(site);
  return (await readEvents(site)).filter(keepsState).flatMap((e) => {
    const { read, taken, answered } = recordOf(messages, delivered, e.id);
    const key = cardOf(e);
    const item = items.get(key);
    if (!read || answered || !item || folded(e)) return [];
    if (item.lane === 'done' && closeBound(item.closed_at, item.last_reopened_at) > String(e.ts)) return [];
    return [{ id: e.id, key, taken }];
  });
}

// The messages owed on cards keys are taken up at `at`, or when they were read if that came later: words read while their
// card is already the topic are thought about from then.
export async function takeUp(site, keys, at) {
  const ids = (await owedMessages(site)).filter((m) => !m.taken && keys.includes(m.key)).map((m) => m.id);
  if (!ids.length) return;
  await editMessages(site, (messages) => { for (const id of ids) messages[id].taken ||= [at, messages[id].read].sort().pop(); });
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
    return since && keepsState(e) ? Boolean(recordOf(messages, delivered, e.id).answered) || Object.hasOwn(links, e.id) : String(e.ts) < said;
  };
  const open = [];
  for (const e of events) {
    const outside = outsideOf(e);
    if (answered(e, outside) || (await replyFilesOf(path.join(site, 'data', 'replies'), e.id)).length) continue;
    open.push({ id: e.id, from: outside ? [OUTSIDE[outside.source].name, outside.by].filter(Boolean).join(' · ') : 'board' });
  }
  return open;
}

// The command by, started at `at`, answers the messages on cards keys read before it, or with only, the reply's event,
// that one alone.
export async function answer(site, keys, { at, by, only = null }) {
  const delivered = await readDelivered(site);
  const { cardOf } = await eventCards(site);
  const mine = (await readEvents(site)).filter((e) => keepsState(e) && (only ? e.id === only : keys.includes(cardOf(e))));
  if (!mine.length) return;
  await editMessages(site, (messages) => {
    for (const e of mine) {
      const { answered } = recordOf(messages, delivered, e.id);
      const read = messages[e.id]?.read || handedAt(delivered, {}, e.id, e.ts);
      if (answered || !read || read > at) continue;
      messages[e.id] = { read, taken: messages[e.id]?.taken || read, answered: { at, by } };
    }
  });
}
