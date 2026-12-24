// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md
// The orchestrator's topic: the one card it is working on, the only card that reads thinking…. data/topic.json
// {key, since, text?, kept?} holds it, {} when there is none. Only the orchestrator's own commands move it, at
// runCommand's seam: a command on a card takes it (topicAfter), as does its read of every card's words, its answer there
// releases it to the next card whose words it read this turn, and a command that would take another card before that
// answer is refused (refuseLeaving). A planner's, builder's or reviewer's write never touches it. The Stop hook holds the
// turn's end on the same answer (unansweredTopic).
import path from 'node:path';
import { editJSON, itemSources, readJSON, readEvents } from './files.mjs';
import { actorNow } from './actor.mjs';
import { outsideOf } from './ask-from.mjs';
import { cardName, parseKey, readAskLinks, readOwner, replyFilesOf } from './cards.mjs';
import { ANSWERS_WAIT_FOR_REPLY_FROM } from './domain.mjs';
import { fail } from './checks.mjs';
import { turnBegan } from './left-idle.mjs';
import { markTaken, readDelivered } from './marks.mjs';
import { ownerWords, unreadWords } from '../bin/event-lines.mjs';

const topicFile = (site) => path.join(site, 'data', 'topic.json');
export const readTopic = async (site) => {
  const topic = await readJSON(topicFile(site), {});
  return topic.key ? topic : null;
};

// Card key's item, or undefined once it left the board.
async function itemOf(site, key) {
  const { file, id } = parseKey(key);
  const source = (await itemSources(site)).find((s) => s.slug === file);
  return source && (await readJSON(source.file, null))?.items?.find((it) => it.id === id);
}
// Whether card item, or its leaving the board, leaves nothing to answer on what reached it at since.
const over = (item, since) => !item || (item.lane === 'done' && String(item.closed_at) > since);

// The topic while its card can still take an answer: null once the card left the board, or closed after it was taken
// (a land or a merge). A card already Done when it was taken, on the owner's message there, still holds it.
export async function heldTopic(site) {
  const topic = await readTopic(site);
  if (!topic?.key.includes('/') || topic.key.startsWith('ask:')) return null;
  const item = await itemOf(site, topic.key);
  return over(item, topic.since) ? null : { ...topic, from_ask: item.from_ask };
}
// The topic the orchestrator still owes an answer, else null: a line with --keep answered it and holds it on purpose.
export async function unansweredTopic(site) {
  const topic = await heldTopic(site);
  return topic?.kept ? null : topic;
}

// Card key becomes the topic, releasing any other; again (key is the topic already) keeps its since. text says what the
// orchestrator does there (item set --working), read as working… <text>; none keeps what it said. kept true marks its
// line's --keep, false drops the mark, undefined leaves it.
function takeTopic(site, key, { again = false, text = undefined, kept = undefined } = {}) {
  return editJSON(topicFile(site), (topic) => {
    if (!again) { for (const k of Object.keys(topic)) delete topic[k]; Object.assign(topic, { key, since: new Date().toISOString() }); }
    if (text) topic.text = text;
    if (kept) topic.kept = true;
    else if (kept === false) delete topic.kept;
  });
}
// Ends the topic when it is one of keys. → whether it did
async function releaseTopic(site, keys) {
  if (!keys.includes((await readTopic(site))?.key)) return false;
  await editJSON(topicFile(site), (topic) => { for (const k of Object.keys(topic)) delete topic[k]; });
  return true;
}

// The cards with words of the owner's handed over since from and not taken up, the oldest words' first. Another
// person's words (Slack, Linear, GitHub) are none of them.
async function untakenCards(site, from) {
  const { events: handed = {}, taken = {} } = await readDelivered(site);
  const waiting = (await readEvents(site)).filter((e) => ownerWords(e) && taken[e.id] === null && handed[e.id] >= from
    && !(e.kind === 'ask' ? outsideOf(e) : outsideOf(e)?.by));
  if (!waiting.length) return [];
  const cardOf = await cardFinder(site);
  const keys = [];
  for (const e of waiting) {
    const key = cardOf(e);
    if (key && !keys.includes(key) && (key.startsWith('ask:') || !over(await itemOf(site, key), e.ts))) keys.push(key);
  }
  return keys;
}
// What the orchestrator's read of every card, started at began, takes: the held topic's card when the read handed over
// its words, nothing else while one is held, else the first card it printed.
async function readTakes(site, held, began) {
  const keys = await untakenCards(site, began);
  if (!held) return keys.slice(0, 1);
  return keys.filter((k) => k === held.key);
}
// Once the topic is answered, the oldest card whose words were read in this turn and have no answer takes its place.
async function takeNext(site) {
  const watcher = await readJSON(path.join(site, 'data', 'watcher.json'), null);
  const [key] = await untakenCards(site, turnBegan(watcher) || '');
  if (!key) return;
  await takeUpMessages(site, [key], null, new Date().toISOString());
  await takeTopic(site, key);
}

// The orchestrator's commands that answer the card: its line or reply there (unless --keep), a brief for a board agent,
// a question to the owner, its words to the card's builder, its verification, and a lane or phase change that carries
// words to the thread. Notes alone answer nothing: the owner reads no line for them. item set --done and --working ""
// end its work there too.
const ANSWERS = new Set(['thread', 'reply', 'item brief', 'question add', 'builder answer', 'builder defer', 'builder verified']);
const ANSWERS_WITH_TEXT = new Set(['item set', 'item reopen', 'item review']);
const releases = (name, f) => (ANSWERS.has(name) && !f.keep) || (ANSWERS_WITH_TEXT.has(name) && f.text !== undefined)
  || (name === 'item set' && (f.done !== undefined || f.working?.trim() === ''));

// The cards command name acts on as the topic reads it: actedOn (its record's acts), but a reply to an event acts on
// the event's card, and an inbox read of a card's words on that card.
async function cardsOf(site, name, args, actedOn) {
  if (name === 'inbox read') return args.slice(0, 1);
  if (name !== 'reply' || args[0].includes('/')) return actedOn;
  return [await cardOfEvent(site, args[0])].filter((k) => typeof k === 'string');
}
// The card event id's thread entry is on, or undefined.
export async function cardOfEvent(site, id) {
  const event = (await readEvents(site)).find((e) => e.id === id);
  return event && (await cardFinder(site))(event);
}
// → the function that gives the card an event's thread entry is on: an answer's is its question's, an ask's the card it
// became or was folded into, and any other event's its data.key.
async function cardFinder(site) {
  const cardOfAsk = new Map(Object.entries(await readAskLinks(site)));
  for (const { slug, file } of await itemSources(site)) {
    for (const it of (await readJSON(file, null))?.items || []) if (it.from_ask) cardOfAsk.set(it.from_ask, `${slug}/${it.id}`);
  }
  const topics = new Map(((await readOwner(site, {})).items || []).map((q) => [q.id, String(q.topic || '').replace(/^item:/, '')]));
  return ({ id, kind, data }) => {
    const key = kind === 'ask' ? `ask:${id}` : kind === 'ask-edited' ? `ask:${data?.id}` : kind === 'owner-answer' ? topics.get(data?.id) : data?.key;
    return cardOfAsk.get(/^ask:(.+)$/.exec(key || '')?.[1]) ?? key;
  };
}
// docs/adr/2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md
// The messages handed over on keys and not taken up yet are taken up now: at since when their card is held, the topic
// before this command, else at began, when the command started, so the lines it wrote draw below them.
async function takeUpMessages(site, keys, held, began) {
  const { taken = {} } = await readDelivered(site);
  const untaken = new Set(Object.keys(taken).filter((id) => !taken[id]));
  if (!untaken.size) return;
  const cardOf = await cardFinder(site);
  const mine = (await readEvents(site)).filter((e) => untaken.has(e.id)).map((e) => [e.id, cardOf(e)]).filter(([, key]) => keys.includes(key));
  await markTaken(site, mine.map(([id, key]) => [id, held?.key === key ? held.since : began]));
}

// Refuses, before it runs, the orchestrator's command that would take another card while the topic has no answer.
// acts(…) gives the cards it would act on. Folding the topic into another card is work on the topic, so it passes. While
// the topic is held with --keep other commands act without taking their card, so --working, which only takes, is refused.
export async function refuseLeaving(site, name, args, f, acts) {
  // item triage sorts a New task without working on it, so intake never waits for the topic's answer.
  if (actorNow().role !== 'orchestrator' || releases(name, f) || name === 'item triage') return;
  const topic = await heldTopic(site);
  const names = name === 'item set' && f.working !== undefined;
  if (!topic || (topic.kept && !names) || [topic.key, topic.from_ask].includes(args[0])) return;
  const keys = await cardsOf(site, name, args, acts ? await acts(site, args, f) : []);
  if (!keys.length || keys.includes(topic.key)) return;
  if (topic.kept) fail(`${await cardName(site, topic.key)} is held with --keep, so --working can't take another task: post thread ${topic.key} --text "<your answer>" first`);
  fail(`${await cardName(site, topic.key)} has no answer yet: you took it up, so answer it before another task. Run thread ${topic.key} --text "<your answer, or: checking ${await cardName(site, keys.at(-1))} first, back after>", or a reply or item brief on it, then run this again; --keep on that line holds it as your topic meanwhile`);
}

// docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md
// Refuses, before it runs, the orchestrator's thread line or reply on a card with words it hasn't read, so its answer
// never crosses a message. On a board with no delivery stamp yet, every message counts as handed over when sent
// (domain.mjs handedAt).
export async function refuseUnread(site, name, args, f) {
  if (actorNow().role !== 'orchestrator' || !(name === 'reply' || (name === 'thread' && (f.who ?? 'claude') === 'claude'))) return;
  if (!(await readDelivered(site)).since) return;
  for (const key of await cardsOf(site, name, args, [args[0]])) {
    if ((await unreadWords(site, key)).length) fail(`${await cardName(site, key)} has a message you haven't read: run inbox read ${key}, then answer it together with this`);
  }
}

// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md
// Refuses, before it writes, the orchestrator's thread line on a card where a submission of the owner's answers has no
// reply under it: only a reply ends that wait, so a line would leave it reading waiting after the card moved on. The
// refusal names the reply command, with the flags the line had. A line with --keep, one in another's name and a script
// offer pass.
export async function refuseUnrepliedAnswer(site, name, args, f) {
  if (actorNow().role !== 'orchestrator' || name !== 'thread' || (f.who ?? 'claude') !== 'claude' || f.via !== undefined || f.keep || f.script !== undefined) return;
  const cardOf = await cardFinder(site);
  const mine = (await readEvents(site)).filter((e) => e.kind === 'owner-answer' && String(e.ts) >= ANSWERS_WAIT_FOR_REPLY_FROM && cardOf(e) === args[0]);
  const submissions = Map.groupBy(mine, (e) => e.ts);
  const replies = path.join(site, 'data', 'replies');
  for (const [first, ...rest] of submissions.values()) {
    if ((await Promise.all([first, ...rest].map((e) => replyFilesOf(replies, e.id)))).some((files) => files.length)) continue;
    const flags = [f.implement && ' --implement', f.close && ' --close', f.questions !== undefined && ` --questions ${f.questions}`].filter(Boolean).join('');
    fail(`${await cardName(site, args[0])} has the owner's answers (event ${first.id}) with no reply under them, and only a reply ends their waiting: run reply ${first.id} --text "<your line>"${flags} instead of thread`);
  }
}

// After command name, started at began, ran with args and flags f, acting on the cards actedOn: their messages are taken
// up, whoever ran it, since a planner's command ends a message's wait too (acted-on.json), and the orchestrator's
// releases those cards or takes the last of them, its read of every card what readTakes says. A topic held with --keep
// stays while other cards are acted on, and the owner's words read on it owe an answer again.
// docs/adr/2026-12-23-2011-reading-the-owners-words-takes-their-task.md
export async function topicAfter(site, name, args, f, actedOn, began) {
  const orchestrator = actorNow().role === 'orchestrator';
  const readsAll = orchestrator && name === 'inbox read' && !args.length;
  const held = await heldTopic(site);
  const keys = readsAll ? await readTakes(site, held, began) : await cardsOf(site, name, args, actedOn);
  // A triage beside a held topic takes nothing up, so the New task's words still wait their turn.
  if (!keys.length || (name === 'item triage' && held && !keys.includes(held.key))) return;
  await takeUpMessages(site, keys, held, began);
  if (!orchestrator) return;
  if (releases(name, f)) return (await releaseTopic(site, keys)) ? takeNext(site) : undefined;
  const key = keys.at(-1);
  if (held?.kept && held.key !== key) return;
  await takeTopic(site, key, { again: held?.key === key, text: name === 'item set' ? f.working?.trim() : undefined, kept: f.keep ? true : name === 'inbox read' ? false : undefined });
}
