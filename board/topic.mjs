// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md
// The orchestrator's topic: the one card it is working on, the only card that reads thinking…. data/topic.json
// {key, since, text?, kept?} holds it, {} when there is none. Only the orchestrator's own commands move it, at
// runCommand's seam: a command on a card takes it (topicAfter), its answer there releases it, and a command that would
// take another card before that answer is refused (refuseLeaving). A planner's, builder's or reviewer's write never
// touches it. The Stop hook holds the turn's end on the same answer (unansweredTopic).
import path from 'node:path';
import { editJSON, itemSources, readJSON, readEvents } from './files.mjs';
import { actorNow } from './actor.mjs';
import { cardName, parseKey } from './cards.mjs';
import { fail } from './checks.mjs';

const topicFile = (site) => path.join(site, 'data', 'topic.json');
export const readTopic = async (site) => {
  const topic = await readJSON(topicFile(site), {});
  return topic.key ? topic : null;
};

// The topic while its card can still take an answer: null once the card left the board, or closed after it was taken
// (a land or a merge). A card already Done when it was taken, on the owner's message there, still holds it.
async function heldTopic(site) {
  const topic = await readTopic(site);
  if (!topic?.key.includes('/') || topic.key.startsWith('ask:')) return null;
  const { file, id } = parseKey(topic.key);
  const source = (await itemSources(site)).find((s) => s.slug === file);
  const item = source && (await readJSON(source.file, null))?.items?.find((it) => it.id === id);
  return !item || (item.lane === 'done' && String(item.closed_at) > topic.since) ? null : { ...topic, from_ask: item.from_ask };
}
// The topic the orchestrator still owes an answer, else null: a line with --keep answered it and holds it on purpose.
export async function unansweredTopic(site) {
  const topic = await heldTopic(site);
  return topic?.kept ? null : topic;
}

// Card key becomes the topic, releasing any other; again (key is the topic already) keeps its since. text says what the
// orchestrator does there (item set --working), read as working… <text>; none keeps what it said. kept true marks its
// line's --keep, false drops the mark, undefined leaves it.
function takeTopic(site, key, { again, text, kept }) {
  return editJSON(topicFile(site), (topic) => {
    if (!again) { for (const k of Object.keys(topic)) delete topic[k]; Object.assign(topic, { key, since: new Date().toISOString() }); }
    if (text) topic.text = text;
    if (kept) topic.kept = true;
    else if (kept === false) delete topic.kept;
  });
}
// Ends the topic when it is one of keys.
async function releaseTopic(site, keys) {
  if (!keys.includes((await readTopic(site))?.key)) return;
  await editJSON(topicFile(site), (topic) => { for (const k of Object.keys(topic)) delete topic[k]; });
}

// The orchestrator's commands that answer the card: its line or reply there (unless --keep), a brief for a board agent,
// a question to the owner, its words to the card's builder, its verification, and a lane or phase change that carries
// words to the thread. Notes alone answer nothing: the owner reads no line for them. item set --done and --working ""
// end its work there too.
const ANSWERS = new Set(['thread', 'reply', 'item brief', 'question add', 'builder answer', 'builder defer', 'builder verified']);
const ANSWERS_WITH_TEXT = new Set(['item set', 'item reopen', 'item review']);
const releases = (name, f) => (ANSWERS.has(name) && !f.keep) || (ANSWERS_WITH_TEXT.has(name) && f.text !== undefined)
  || (name === 'item set' && (f.done !== undefined || f.working?.trim() === ''));

// The cards command name acts on as the topic reads it: actedOn (commands.mjs ACTS), but a reply to an event acts on
// the event's card, and an inbox read of a card's words on that card.
async function cardsOf(site, name, args, actedOn) {
  if (name === 'inbox read') return args.slice(0, 1);
  if (name !== 'reply' || args[0].includes('/')) return actedOn;
  return [(await readEvents(site)).find((e) => e.id === args[0])?.data?.key].filter((k) => typeof k === 'string');
}

// Refuses, before it runs, the orchestrator's command that would take another card while the topic has no answer.
// acts(…) gives the cards it would act on. Folding the topic into another card is work on the topic, so it passes. While
// the topic is held with --keep other commands act without taking their card, so --working, which only takes, is refused.
export async function refuseLeaving(site, name, args, f, acts) {
  if (actorNow().role !== 'orchestrator' || releases(name, f)) return;
  const topic = await heldTopic(site);
  const names = name === 'item set' && f.working !== undefined;
  if (!topic || (topic.kept && !names) || [topic.key, topic.from_ask].includes(args[0])) return;
  const keys = await cardsOf(site, name, args, acts ? await acts(site, args, f) : []);
  if (!keys.length || keys.includes(topic.key)) return;
  if (topic.kept) fail(`${await cardName(site, topic.key)} is held with --keep, so --working can't take another task: post thread ${topic.key} --text "<your answer>" first`);
  fail(`${await cardName(site, topic.key)} has no answer yet: you took it up, so answer it before another task. Run thread ${topic.key} --text "<your answer, or: checking ${await cardName(site, keys.at(-1))} first, back after>", or a reply or item brief on it, then run this again; --keep on that line holds it as your topic meanwhile`);
}

// After command name ran with args and flags f, acting on the cards actedOn: the orchestrator's command releases those
// cards or takes the last of them. A topic held with --keep stays while other cards are acted on, and the owner's words
// read on it owe an answer again.
export async function topicAfter(site, name, args, f, actedOn) {
  if (actorNow().role !== 'orchestrator') return;
  const keys = await cardsOf(site, name, args, actedOn);
  if (!keys.length) return;
  if (releases(name, f)) return releaseTopic(site, keys);
  const key = keys.at(-1);
  const held = await heldTopic(site);
  if (held?.kept && held.key !== key) return;
  await takeTopic(site, key, { again: held?.key === key, text: name === 'item set' ? f.working?.trim() : undefined, kept: f.keep ? true : name === 'inbox read' ? false : undefined });
}
