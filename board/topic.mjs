// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md
// The orchestrator's topic: the one card it is working on, the only card that reads thinking…. data/topic.json
// {key, since, text?, kept?} holds it, {} when there is none. Only the orchestrator's own commands move it, at
// runCommand's seam: a command on a card takes it (topicAfter), as does a read that hands its words over, its answer there
// releases it to the next card with a message read and not answered, and a command that would take another card before
// that answer is refused (refuseLeaving). A planner's, builder's or reviewer's write never touches it. The Stop hook holds
// the turn's end on the same answer (unansweredTopic). What each command does to its card's messages is message-state.mjs
// effectOf's, applied here and nowhere else.
import path from 'node:path';
import { editJSON, itemSources, readJSON, readEvents } from './files.mjs';
import { actorNow } from './actor.mjs';
import { outsideOf } from './ask-from.mjs';
import { cardName, parseKey, replyFilesOf } from './cards.mjs';
import { ANSWERS_WAIT_FOR_REPLY_FROM } from './domain.mjs';
import { fail } from './checks.mjs';
import { turnBegan } from './left-idle.mjs';
import { kindNow, plans } from './agent-kinds.mjs';
import { readDelivered } from './marks.mjs';
import { ACT, ANSWERS, BUILD_RUN, REPLY, TAKES, WORDS, effectOf, endsOn } from './message-state.mjs';
import { answer, endAsked, eventCards, owedMessages, takeUp } from './messages.mjs';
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
// Whether owed, messages.mjs owedMessages' answer, holds one on card key that words end: the ones a topic is held for.
const owesWords = (owed, key) => owed.some((m) => m.rule === WORDS && m.key === key);

// The topic while its card can still take an answer: null once the card left the board, or closed after it was taken
// (a land or a merge) with no message of the owner's left to answer. A card already Done when it was taken, on the
// owner's message there, still holds it.
export async function heldTopic(site) {
  const topic = await readTopic(site);
  if (!topic?.key.includes('/') || topic.key.startsWith('ask:')) return null;
  const item = await itemOf(site, topic.key);
  if (!item || (over(item, topic.since) && !owesWords(await owedMessages(site), topic.key))) return null;
  return { ...topic, from_ask: item.from_ask };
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
// Ends the topic when it is one of keys.
async function releaseTopic(site, keys) {
  if (!keys.includes((await readTopic(site))?.key)) return;
  await editJSON(topicFile(site), (topic) => { for (const k of Object.keys(topic)) delete topic[k]; });
}

// The cards on the board, or asks not filed as one yet, with an event of the owner's words that waits, the oldest's
// first. Another person's words (Slack, Linear, GitHub) are none of them.
async function cardsWith(site, waits) {
  const events = (await readEvents(site)).filter((e) => ownerWords(e) && !(e.kind === 'ask' ? outsideOf(e) : outsideOf(e)?.by) && waits(e));
  if (!events.length) return [];
  const { items, cardOf } = await eventCards(site);
  const onBoard = (e) => { const key = cardOf(e); return key?.startsWith('ask:') || (items.has(key) && (endsOn(e) === WORDS || !over(items.get(key), e.ts))); };
  return [...new Set(events.filter(onBoard).map(cardOf))];
}
// What the orchestrator's read of every card, started at began, takes: the held topic's card when the read handed over
// its words, nothing else while one is held, else the first card it printed.
async function readTakes(site, held, began) {
  const { events: handed = {} } = await readDelivered(site);
  const keys = await cardsWith(site, (e) => handed[e.id] >= began);
  if (!held) return keys.slice(0, 1);
  return keys.filter((k) => k === held.key);
}
// What the orchestrator's item thread of card key, started at began, takes: that card when it handed over words there,
// as an inbox read of it does, and nothing when it handed over none or another topic is held, since it is also how the
// orchestrator looks at another task.
async function threadTakes(site, key, held, began) {
  if (held && held.key !== key) return [];
  const { events: handed = {} } = await readDelivered(site);
  const { cardOf } = await eventCards(site);
  return (await readEvents(site)).some((e) => ownerWords(e) && handed[e.id] >= began && cardOf(e) === key) ? [key] : [];
}
// Once no topic is held, the card with the oldest message read and not answered becomes it, whichever wake the message
// came with. A tap with the owner's words, or their own from outside, counts while it was read this turn and not taken up.
async function takeNext(site, owed) {
  const from = turnBegan(await readJSON(path.join(site, 'data', 'watcher.json'), null)) || '';
  const ids = new Set(owed.filter((m) => m.rule === WORDS || (!m.taken && m.read >= from)).map((m) => m.id));
  const [key] = await cardsWith(site, (e) => ids.has(e.id));
  if (!key) return;
  await takeUp(site, key, new Date().toISOString(), [WORDS, ACT, REPLY]);
  await takeTopic(site, key);
}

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
  return event && (await eventCards(site)).cardOf(event);
}
// Whether a reply to id answers its card's messages, as a line there does: one to a task, or to an ask, which goes on the
// task it became. One to any other event answers that one alone.
const answersCard = async (site, id) => id.includes('/') || (await readEvents(site)).find((e) => e.id === id)?.kind === 'ask';
// docs/adr/2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md
// When a command that started at began takes card key's messages up: at since when it is held, the topic before this
// command, else at began, so the lines it wrote draw below them.
const takenAt = (held, key, began) => (held?.key === key ? held.since : began);
// The kind of run a builder start with flags f is the agent's own check-in for (message-state.mjs askedRun), or null: a
// dispatch only opens the record, and a helper or a lander does no card's asked work.
function startedRun(f) {
  if (f.dispatch || f.dir !== undefined) return null;
  return plans({ kind: f.kind }) ? kindNow(f.kind) : (f.agent ?? 'main') === 'main' ? BUILD_RUN : null;
}

// Refuses, before it runs, the orchestrator's command that would take another card while the topic has no answer.
// acts(…) gives the cards it would act on. Folding the topic into another card is work on the topic, so it passes. While
// the topic is held with --keep other commands act without taking their card, so --working, which only takes, is refused.
export async function refuseLeaving(site, name, args, f, acts) {
  // item triage sorts a New task without working on it, so intake never waits for the topic's answer.
  if (actorNow().role !== 'orchestrator' || (effectOf(name, f) !== TAKES && !f.keep) || name === 'item triage') return;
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
// (message-state.mjs handedAt).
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
  const { cardOf } = await eventCards(site);
  const mine = (await readEvents(site)).filter((e) => e.kind === 'owner-answer' && String(e.ts) >= ANSWERS_WAIT_FOR_REPLY_FROM && cardOf(e) === args[0]);
  const submissions = Map.groupBy(mine, (e) => e.ts);
  const replies = path.join(site, 'data', 'replies');
  for (const [first, ...rest] of submissions.values()) {
    if ((await Promise.all([first, ...rest].map((e) => replyFilesOf(replies, e.id)))).some((files) => files.length)) continue;
    const flags = [f.implement && ' --implement', f.close && ' --close', f.questions !== undefined && ` --questions ${f.questions}`].filter(Boolean).join('');
    fail(`${await cardName(site, args[0])} has the owner's answers (event ${first.id}) with no reply under them, and only a reply ends their waiting: run reply ${first.id} --text "<your line>"${flags} instead of thread`);
  }
}

// After command name, started at began, ran with args and flags f, acting on the cards actedOn. A run's own start does what
// a tap asked for, whoever runs it; the rest is the orchestrator's alone, by the command's effect. Any of its commands
// takes up what its cards hold of the messages words don't end, and ends those any act does. Its answer ends the ones
// words end too, or the one it replies to; the topic ends with it unless a message there is still owed words, and passes
// to the next. Any other command takes the last of the cards, a read what readTakes or threadTakes says. A topic held
// with --keep stays while other cards are acted on, and the owner's words read on it owe an answer again.
// docs/adr/2026-12-23-2011-reading-the-owners-words-takes-their-task.md
export async function topicAfter(site, name, args, f, actedOn, began) {
  const run = name === 'builder start' ? startedRun(f) : null;
  if (run) await endAsked(site, args[0], run, { at: began, by: name });
  if (actorNow().role !== 'orchestrator') return;
  const held = await heldTopic(site);
  const keys = name === 'inbox read' && !args.length ? await readTakes(site, held, began)
    : name === 'item thread' ? await threadTakes(site, args[0], held, began) : await cardsOf(site, name, args, actedOn);
  // A triage beside a held topic takes nothing up, so the New task's words still wait their turn.
  const beside = name === 'item triage' && Boolean(held) && !keys.includes(held.key);
  const effect = effectOf(name, f);
  const answers = effect === ANSWERS;
  if (!beside) for (const key of keys) await takeUp(site, key, takenAt(held, key, began), answers ? [WORDS, ACT, REPLY] : [ACT, REPLY]);
  const words = answers && (name !== 'reply' || await answersCard(site, args[0])) ? keys : [];
  await answer(site, { at: began, by: name, words, acts: [...actedOn, ...words], replied: answers && name === 'reply' ? args[0] : null });
  if (!keys.length || beside) return;
  if (effect !== TAKES && !f.keep) {
    if (held && !keys.includes(held.key)) return;
    const owed = await owedMessages(site);
    if (held && owesWords(owed, held.key)) return;
    await releaseTopic(site, keys);
    return takeNext(site, owed);
  }
  const key = keys.at(-1);
  if (held?.kept && held.key !== key) return;
  await takeUp(site, key, takenAt(held, key, began), [WORDS]);
  await takeTopic(site, key, { again: held?.key === key, text: name === 'item set' ? f.working?.trim() : undefined, kept: f.keep ? true : ['inbox read', 'item thread'].includes(name) ? false : undefined });
}
