// [A task's thread is one module that knows no lane](../docs/adr/2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md)
// A task's thread, made from the board's stored data by its key alone (threadsOf). It takes no lane, phase or "archived"
// and imports nothing that works a lane out (thread.test.mjs), so a task has one thread wherever it is: what it reads of
// the task's item entry are facts that stay true in any lane, such as when it closed.
import { routeRecord } from '../hub/routes.mjs';
import { add, groupBy } from '../shared/group.mjs';
import { actorWord } from './actor.mjs';
import { ANSWER, BRIEF_KINDS, READER, REPORT, REVIEWER, SKILL, VISUAL, builds, kindNow, plans } from './agent-kinds.mjs';
import { agentModelFor } from '../shared/hub-settings.mjs';
import { agentName, ranAt } from './agent-names.mjs';
import { askedCard, authorOf, byOf, handedLine, outsideOf, routedLine, sourceOf } from './ask-from.mjs';
import { agentsOf } from './card-agents.mjs';
import { HUB, asDrawn, faultOf, hubLineOf, hubText, reasonOf } from './hub-lines.mjs';
import { closedAt, landUnderWay, lastClosedAt } from './land-records.mjs';
import { waitsOver } from './landing-line.mjs';
import { ACT, REPLY, WORDS, endsOn, handedAt, pendingState, recordOf } from './message-state.mjs';
import { claudeAtOf, orchestratorLine } from './orchestrator-words.mjs';
import { isSent } from './page-enums.mjs';
import { PICK_URL, PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { forceStands } from './forced.mjs';
import { actedBy, ownerQuestion } from './question-state.mjs';
import { recommendStates } from './recommend-state.mjs';
import { sendOf, sendsAway, typedText } from './requests.mjs';
import { agentOfLine, markRunning, resumeOf, reviewerRun, sectionOf, sectionRuns, withMerged } from './resumed-rows.mjs';
import { scriptLogName } from './scripts.mjs';
import { ACTION_LABELS, ANSWERS_SUBMITTED, ANSWERS_WAIT_FOR_REPLY_FROM, BUILDER_ASK, COMMANDS, COMMAND_TONES, INTENT_LABELS, ITEM_EVENTS, MOVE, REQUEST_COMMANDS, REQUEST_EVENTS, SCRIPT_EVENTS, SKILL_RUN, keyRef, refOf } from './thread-words.mjs';

// The asks folded into each card (data/ask-links.json askLinks), by card key.
const foldedAsks = (askLinks) => groupBy(Object.keys(askLinks), (id) => askLinks[id]);
// The asks whose threads are in the thread of key, a card with item file entry item or an ask, by event id: an ask's own;
// a card's the one it was made from (fromAsk), then those folded into it (moved). An archived card's own ask is linked to
// it as well (cards.mjs archiveCards), and counts once, as its fromAsk.
function asksIn(key, item, folded) {
  if (key.startsWith('ask:')) return { fromAsk: key.slice(4), moved: [] };
  const fromAsk = item?.from_ask || null;
  return { fromAsk, moved: (folded.get(key) || []).filter((id) => id !== fromAsk) };
}
// The keys whose thread files the threads of entries hold, for their reader (snapshot.mjs): [[key, item]], each a card with
// its item file entry, or an ask with none.
export function threadKeys(entries, askLinks) {
  const folded = foldedAsks(askLinks);
  return [...new Set(entries.flatMap(([key, item]) => {
    const { fromAsk, moved } = asksIn(key, item, folded);
    return [key, ...[fromAsk, ...moved].filter(Boolean).map((id) => `ask:${id}`)];
  }))];
}
// Whether an event is one that the threads of keys (threadKeys) read, for a reader of those threads alone: their own, their
// asks, the answers to their questions in owner, and each edit or withdrawal, which names the event it changes.
export function inThreads(keys, owner) {
  const held = new Set(keys);
  const asked = new Set((owner.items || []).filter((q) => held.has(q.topic?.slice('item:'.length))).map((q) => q.id));
  return (e) => ['ask-edited', 'ask-withdrawn'].includes(e.kind) || held.has(e.data?.key) || held.has(`ask:${e.id}`) || (e.kind === 'owner-answer' && asked.has(e.data?.id));
}

// The board's threads, from its stored data (snapshot.mjs): files, the item files with the cards' run records; threads,
// the stored lines by key; events with their replies; owner; delivered; messages; actedOn; askLinks; offBoard, the refs of
// the archived cards (cards.mjs archivedRefs); tickets; subagents, each run's tally; reports, each reader's markdown; and threadOf, a thread-cache.mjs
// cache in this module's own threadOf's place.
// - read(key), of a card in files or an ask (ask:<event id>) → {thread, lines, events}: its thread, in which a message the
//   orchestrator picked up reads working (onTopic draws it for the page), and the stored lines and the events in it, for
//   what else the board reads of them.
// - index: threadIndex's, and cards: {key: {ref}}, every card a line may name.
/** @param {Record<string, any>} stored */
export function threadsOf(stored) {
  const { files = [], threads = {}, events = [], owner = {}, delivered = {}, messages = {}, actedOn = {}, askLinks = {}, subagents, reports, tickets, threadOf: draw = threadOf } = stored;
  const index = threadIndex(events, owner);
  const entries = new Map(files.flatMap(({ slug, itemFile, agents }) => itemFile.items.map((item) => [`${slug}/${item.id}`, { item, itemFile, agents: routeRecord(agents, item.id) || {} }])));
  const cards = new Map();
  for (const [key, ref] of Object.entries(stored.offBoard || {})) cards.set(key, { ref });
  for (const [key, { item, itemFile }] of entries) cards.set(key, { ref: refOf(itemFile, item, tickets) });
  const withdrawn = new Set(events.filter((e) => e.kind === 'ask-withdrawn').map((e) => e.data?.id));
  // When the owner's Done was tapped on each card, which closes it before the board stores the close.
  const doneTaps = new Map();
  for (const e of events) if (e.kind === 'card-done' && !(String(doneTaps.get(e.data?.key) ?? '') > String(e.ts))) doneTaps.set(e.data?.key, e.ts);
  // The cards an ask became (their from_ask) or was related to.
  const linksOf = (id) => [...entries].flatMap(([key, { item }]) => (item.from_ask === id ? [{ key, ref: cards.get(key).ref, became: true }] : askLinks[id] === key ? [{ key, ref: cards.get(key).ref, became: false }] : []))
    .sort((a, b) => Number(b.became) - Number(a.became));
  const foldedInto = foldedAsks(askLinks);
  function read(key) {
    const { item = {}, agents = {} } = entries.get(key) ?? {};
    const own = key.startsWith('ask:');
    const { fromAsk, moved } = asksIn(key, item, foldedInto);
    // An ask no longer in the events log keeps its lines in the thread.
    const folded = moved.filter((id) => !withdrawn.has(id));
    const askIds = own ? [] : [fromAsk, ...folded].filter((id) => id && !withdrawn.has(id));
    const keys = [key, ...askIds.map((id) => `ask:${id}`)];
    const lines = recommendStates(keys.flatMap((k) => routeRecord(threads, k) || []), item.recommends);
    const tap = doneTaps.get(key);
    const closed = closedAt(item) ?? (tap && String(tap) > String(item.reopened_at ?? '') ? tap : null);
    const thread = draw(key, { lines, events, owner, delivered, messages, index, cards, agents, subagents: routeRecord(subagents, key) || {}, reports: routeRecord(reports, key) || {}, landUnderWay: !closed && landUnderWay(item),
      actedAt: routeRecord(actedOn, key) || '', closed, clearedAt: closeBound([closedAt(item), tap].filter(Boolean).map(String).sort().pop(), item.reopened_at ?? item.last_reopened_at),
      lastClose: lastClosedAt(item, tap),
      noReply: item.no_reply || {}, fromAsk, moved: folded, links: own ? linksOf(fromAsk) : [],
      // An ask the orchestrator sorted (todo-phase.mjs), or whose card left Todo or closed before it was.
      sorted: Boolean(item.sorted_at || item.todo_phase || item.closed_at) });
    const merged = withMerged(thread, item, agents);
    return { thread: closed ? merged : withBriefs(merged, item.briefs, (forceStands(item) ? stored.forced : stored)?.plannersHeld, stored.agentModel), lines, events: [...inLogOrder(index, keys.map((k) => index.byKey.get(k))), ...askIds.flatMap((id) => index.asks.get(id) ?? [])] };
  }
  return { index, cards, read };
}

// [One line is an agent's whole run, from its brief to its end](../docs/adr/2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md)
// thread with the line of each run whose agent hasn't started, from the task's briefs (todo-phase.mjs owe): briefing while
// the orchestrator owes one, briefed once written. held, {until: ISO or null}, is the pause that keeps planners from
// starting, which a briefed run waits out, one whose record is open and not launched (threadOf) too. A brief a stop gave
// back may be answered in the thread instead, and the owner's skill is briefed by nobody: neither has a line. agentModel
// is Hub settings' Agents, whose model a run will take: on Auto it is known once the brief is written.
function withBriefs(thread, briefs = [], held = null, agentModel = 'auto') {
  const waits = held ? { held } : {};
  const runs = briefs.filter((b) => !b.skill && !b.stopped).map(({ at, brief, ...b }) => {
    const kind = kindNow(b.kind);
    const agent = agentName({ kind, model: brief || agentModel !== 'auto' ? brief?.resume?.model ?? agentModelFor(agentModel, brief?.model) : null });
    const state = brief ? 'briefed' : 'briefing';
    return { ts: brief?.at ?? at, who: 'claude', kind: 'agent', text: `${agent} ${state}`, agent, run: brief?.at ?? at, finished: false, ...voiceOf({ kind }), running: true, brief: state, ...(brief ? { briefedAt: brief.at, ...waits } : {}) };
  });
  return runs.length || (held && thread.some((m) => m.brief)) ? [...thread.map((m) => (m.brief ? { ...m, ...waits } : m)), ...runs] : thread;
}

// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// A thread as the page draws it, by topic, the orchestrator's topic (topic.mjs) when it is this card, else null: a message
// picked up reads working only on the topic, since it was taken, and waiting on any other card.
// A brief the orchestrator owes reads briefing from when it was picked up, so it has a line only on the topic.
export const onTopic = (thread, topic) => thread.filter((m) => topic || m.brief !== 'briefing').map((m) => {
  if (m.brief === 'briefing') return topic.since > m.ts ? { ...m, ts: topic.since } : m;
  if (!stateEntries(m).some(([, state]) => state === 'working')) return m;
  const state = (s) => (s === 'working' && !topic ? 'waiting' : s);
  const { since, ...rest } = m;
  return { ...rest, state: state(m.state), ...(since && topic ? { since: topic.since } : {}), ...(m.answers ? { answers: m.answers.map((a) => ({ ...a, state: state(a.state) })) } : {}) };
});

const SCRIPT_VALUES = Object.values(SCRIPT_EVENTS);
// An offer's state from its events, the card's offer lines (offers, the newest last) and when the card last closed
// (lastClose, land-records.mjs lastClosedAt): finished or failed once its result is in, declined, running from the Run
// tap, replaced by a newer offer, closed when made before that close or in its same millisecond, else waiting.
// docs/adr/2026-12-24-1800-a-tasks-close-ends-its-waiting-script.md
// → {state, since?, exit?, output?, timedOut?, log?, ms?}
export function scriptStateOf(offer, events, offers, lastClose) {
  const mine = events.filter((e) => e.data?.id === offer.id);
  const result = mine.find((e) => e.kind === SCRIPT_EVENTS.result);
  if (result) {
    const { exit, output, timedOut, died, log, ms } = result.data;
    return { state: exit === 0 ? 'finished' : 'failed', exit, output: output ?? '', timedOut: Boolean(timedOut), died: Boolean(died), log: log ?? null, ms: ms ?? null };
  }
  if (mine.some((e) => e.kind === SCRIPT_EVENTS.decline)) return { state: 'declined' };
  const ran = mine.find((e) => e.kind === SCRIPT_EVENTS.run);
  if (ran) return { state: 'running', since: ran.ts, log: scriptLogName(offer.id) };
  const newest = offers.at(-1);
  if (offer.id !== newest.script.id) return { state: 'replaced' };
  return { state: String(newest.ts) <= lastClose ? 'closed' : 'waiting' };
}

// docs/adr/2026-11-28-1200-a-close-leaves-an-unanswered-message-waiting.md
// Closes from this time on leave an unanswered message waiting; an earlier close keeps answering every message before it.
const CLOSE_KEEPS_WAITS_FROM = '2026-11-29T00:00:00.000Z';
// The time before which a card's closing answers its messages: a close from CLOSE_KEEPS_WAITS_FROM on answers those from
// before the card's previous close (its last reopen, its stored last_reopened_at once Done again, none if never reopened);
// an earlier close answers every message before it.
export const closeBound = (closedAt, reopenedAt) => (!closedAt ? '' : String(closedAt) >= CLOSE_KEEPS_WAITS_FROM ? String(reopenedAt || '') : String(closedAt));

// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// A planner run that ended from this time on waits on the orchestrator until it answers the run's output; one that ended
// before waits on nobody, as it did.
export const RUN_WAITS_FROM = '2026-12-07T01:00:00.000Z';
// Whether raw thread line m answers an agent run that ended before it: the orchestrator's own message, a command it ran,
// its answer to a builder's ask, or the questions it published. No agent's, board's or owner's does.
const answersRun = (m) => orchestratorLine(m) && (m.command ? true : !m.kind || m.kind === BUILDER_ASK.answer || m.line === 'questions-added');
// When the orchestrator replied to the card's events (reply <event id>), which live on the events, not in the thread.
export const repliedAt = (events) => events.flatMap((e) => [e?.reply, ...(e?.replies || [])]).map((r) => r?.at).filter(Boolean).map(String);
// Whether planner run a, among the card's agents, waits on the orchestrator: ended since RUN_WAITS_FROM with no answering
// line (answersRun), reply (repliedAt) or other agent's start after its end, the owner's skill answering none. A build's
// hand-back has its own waits (calls, checking), and a run somebody stopped, or that is to resume, has none; nor has a skill of the past kind
// (agent-kinds.mjs SKILL), whose answer went to the owner alone.
const unanswered = (end, agents, lines, replies) => !lines.some((m) => String(m.ts) > String(end) && answersRun(m))
  && !replies.some((t) => t > String(end))
  && !agents.some((x) => !x.skill && x.started && String(x.started) > String(end));
export const runWaits = (a, agents, lines, replies, closed) => plans(a) && a.kind !== SKILL && Boolean(a.done) && !a.stopped && !a.pause && String(a.done) >= RUN_WAITS_FROM && !endedBy(closed, a.started) && unanswered(a.done, agents, lines, replies);
// Whether the task's closing (closed, its time, null while it is open) ended a run that started at started, and what the
// run waited on: each one from before it. A task that landed and still owes something can run another since.
const endedBy = (closed, started) => Boolean(closed) && String(started || '') < String(closed);

// [A task's sends go in the order written](../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
// When the owner wrote a line's source, where it says so: the page draws and item thread prints by it, and every other
// reader goes by ts, when it arrived.
const madeOf = (source) => (source.made ? { made: source.made } : {});
const intentLabel = (e) => INTENT_LABELS[e.data.intent];
const actionText = (e, asked) => {
  if (e.kind === SKILL_RUN) return typedText(e.data);
  if (!REQUEST_EVENTS.includes(e.kind) || !asked.has(e.data.question)) return e.data.text || (e.data.files?.length ? '' : routeRecord(ACTION_LABELS, e.kind)) || '';
  const q = asked.get(e.data.question);
  const o = (q.options || []).find((x) => x.id === e.data.choice);
  return [numbered(asked, q), o && `${o.id}. ${o.label}`, e.data.note].filter(Boolean).join('\n→ ');
};
// docs/adr/2026-11-05-2331-a-sent-answer-is-resolved-in-place-until-the-page-reloads.md
// A question's number on its card: its place among the card's questions in owner.json, which only appends, so a new
// round's questions number on after the earlier ones. asked: the card's questions by id, in owner.json order.
const numberOf = (asked, id) => [...asked.keys()].indexOf(id) + 1;
const numbered = (asked, q) => `Question ${numberOf(asked, q.id)} · ${q.question}`;
// An ask no person sent, from its event's asked {by, key?, ref?}: who asked, by name, under its message, and a blue From
// line a moment before it, linked to the task whose builder, planner or land asked (ask-item.mjs askItem).
// A schedule's fire (schedules.mjs fireSchedules) is asked {by: 'schedule', schedule: its id}, and a new board's first
// tasks (onboarding.mjs) {by: 'onboarding'}. The overnight triage's task (overnight-triage.mjs checkTriage) is {by: 'triage', date}.
// An orchestrator's ask sent from another board (asked.route, set by handoff and carried by moveAsk) is that board's.
// An attached session's request the hub's router filed is asked {by: 'external'}
// ([Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)).
function askedLine(e, cards) {
  const asked = e.data?.asked;
  // A handed ask's Handed from line already names its source.
  if (!asked || asked.route) return [];
  const base = { ts: new Date(Date.parse(e.ts) - 1).toISOString(), who: 'claude', kind: HUB, line: 'asked-from' };
  // A task's card is named as a line naming a card is (namedLine), so its ref is the one it has when the line shows;
  // a task's builder, planner or land follows it: From <ref>'s builder.
  const named = askedCard(e);
  if (named) {
    const after = asked.by === 'orchestrator' ? '' : `'s ${asked.by}`;
    const m = naming({ ...base, text: '' }, asked.by === 'orchestrator' ? 'Filed from' : 'From', named, cards);
    return [{ ...m, ...hubLineOf(m), text: m.text + after, ...(after ? { after } : {}), html: null, via: null }];
  }
  // A schedule's fire links its last fire's task.
  const from = asked.by === 'schedule' ? e.data.links?.related?.[0] : null;
  const m = { ...base, text: hubText('asked-from', { phrase: asked.by === 'schedule' ? `From schedule ${asked.schedule}` : asked.by === 'nightly' ? 'Filed by the nightly suite' : asked.by === 'triage' ? 'Filed by the overnight triage' : asked.by === 'onboarding' ? 'Filed by onboarding' : asked.by === 'external' ? 'Filed by an external session' : 'Filed by the orchestrator' }) };
  return [{ ...m, ...hubLineOf(m), html: null, link: from ? `#selectedCard=${encodeURIComponent(from)}` : null, via: null }];
}
// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md: a message from outside the
// board (outsideOf) reads under its sender's name (the owner's own without one), via its source, linking to it.
const viaOf = (e) => {
  const outside = outsideOf(e);
  return outside ? { via: outside.source, link: outside.link, ...(outside.by ? { by: outside.by } : {}) } : {};
};
// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
// A line that names a card carries its key (card) and the words before it (words); board/public/ui-links.js cardRef
// draws the reference when the line shows, at the ref the card has then, linked, with its lane ring. Its text and ref
// read the same words and the card's ref (keyRef), for a card the page no longer has.
const naming = (m, words, key, cards) => ({ ...m, card: key, words, ref: keyRef(key, cards), text: `${words} ${keyRef(key, cards)}`, link: `#selectedCard=${encodeURIComponent(key)}` });
// A link's line (cards.mjs postLinkLines) names the other card by its stored key, under the command's words. A card's
// Created ticket line (hub-lines.mjs ticket-made) names the card itself, so it reads the ticket the card has now, unless it
// keeps its issue's url (m.ticket), which the page links as every ticket line does.
const namedLine = (m, key, cards) => (m.card ? naming(m, COMMANDS[m.command], m.card, cards)
  : m.kind === HUB && m.line === 'ticket-made' && !m.ticket ? naming(m, hubLineOf(m).mark, key, cards) : m);
// A thread line a button wrote: its words can vary (Blocked until a time), so it names its mark.
// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md: a tag the orchestrator put on reads by Orchestrator.
// An agent the orchestrator asked for (written-briefs.mjs placeBrief) is a quiet line: it only marks where the run began.
const commandLine = (command, who = 'claude', actor = null) => ({ kind: 'command', command, request: true, mark: COMMANDS[command], tone: actor?.role === 'orchestrator' && BRIEF_KINDS.includes(command) ? 'grey' : COMMAND_TONES[command],
  ...(command === 'tagged' && who === 'claude' ? { by: 'Orchestrator' } : {}) });
// A Grill or Prototype request: bare (the request line) or carrying the owner's text, files or question (a message with
// its status); a thread message has its button's label as its status (intentLabel).
const requestOf = (e, asked) => {
  if (e.kind === 'item-message') return INTENT_LABELS[e.data.intent] ? { status: intentLabel(e) } : {};
  const command = { request: true, command: REQUEST_COMMANDS[e.kind] };
  if (!REQUEST_EVENTS.includes(e.kind)) return e.kind === 'reask-request' ? command : {};
  return (e.data.question ? asked.has(e.data.question) : String(e.data.text || '').trim() || e.data.files?.length) ? { status: ACTION_LABELS[e.kind] } : command;
};
// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md
// The event log and owner questions grouped once per build, so each card's thread picks its own instead of scanning
// them all: byKey the item events by card key, answers the owner-answer events by their question's topic, asks the
// ask events by id, edits each ask-edited event's text and editFiles their files by the event they edit, questions
// owner.json's questions by topic, and order each event's place in the log. Each list keeps the log's order.
export function threadIndex(events, owner = {}) {
  const questions = new Map();
  const topicOf = new Map();
  for (const q of owner.items || []) { add(questions, q.topic, q); topicOf.set(q.id, q.topic); }
  const byKey = new Map(), answers = new Map(), asks = new Map(), edits = new Map(), editFiles = new Map(), order = new Map(), scripts = new Map();
  events.forEach((e, i) => {
    order.set(e, i);
    if (e.data?.key && ITEM_EVENTS.includes(e.kind)) add(byKey, e.data.key, e);
    if (e.data?.key && SCRIPT_VALUES.includes(e.kind)) add(scripts, e.data.key, e);
    if (e.kind === 'owner-answer' && topicOf.has(e.data?.id)) add(answers, topicOf.get(e.data.id), e);
    if (e.kind === 'ask') asks.set(e.id, e);
  });
  for (const e of events.filter((x) => x.kind === 'ask-edited').sort((a, b) => String(a.ts).localeCompare(String(b.ts)))) {
    edits.set(e.data?.id, e.data?.text);
    for (const f of e.data?.files || []) add(editFiles, e.data?.id, f);
  }
  return { byKey, answers, asks, edits, editFiles, questions, order, scripts };
}
// The events of several of an index's lists in the log's order.
export const inLogOrder = (index, lists) => {
  const found = lists.filter((l) => l?.length);
  return found.length > 1 ? found.flat().sort((a, b) => index.order.get(a) - index.order.get(b)) : [...(found[0] || [])];
};
// On a tie in threadOf a message sorts above the status line it causes.
const isStatusLine = (m) => Boolean(m.request) || [MOVE, HUB, 'status', 'ask-link'].includes(m.kind);
// The lines of an agent whose launch failed (runs.mjs abandonPlanner).
const START_FAILED = ['planner-failed', 'helper-failed'];
const isReader = (a) => kindNow(a.kind) === READER;
const voiceOf = (a) => (a.kind === REVIEWER ? { reviewer: a.target } : plans(a) ? { planner: true, ...(a.skill && { skill: a.skill }) } : {});
// A thread drawn from its parts, which threadsOf alone gathers, and thread-cache.mjs keys: Claude's and GitHub's lines,
// the owner's messages, taps and answers, oldest first.
// Each owner message has a state: replied (Claude replied to its event), answered (a Claude line, or the reply to
// the thread's ask, came after it), working (read, neither yet) or waiting. An item-message still working or
// waiting can be deleted or edited, and shows its latest ask-edited text (docs/adr/2026-10-29-1639-a-pending-ask-can-be-deleted-or-bumped.md)
// with the files each edit sent after its own. An ask's thread
// (key ask:<event id>), and a work item's whose fromAsk names an ask, opens with that ask. links [{key, ref, became}] are the
// work items an ask's thread links to: each adds a link line after the ask, and a linked ask counts as answered.
// moved lists the asks folded into this work item (data/ask-links.json): each shows at its own time, marked moved and
// answered. A work item's thread also takes the owner's messages from its asks' threads, and lines holds their lines.
// agents is the item's builder records by agent name: each adds a line when it started and one when it finished,
// which, like status lines, answer no message.
// closed is when the task closed, null while it is open, which ends its runs (endedBy); the messages it answers are those
// from before clearedAt (closeBound).
export function threadOf(key, { lines = [], events = [], owner = {}, delivered = {}, messages = /** @type {import('./stored.d.ts').MessagesFile} */ ({}), actedAt = '', closed = null, clearedAt = '', lastClose = '', noReply = {}, fromAsk = null, sorted = false, links = [], agents = {}, subagents = {}, reports = {}, landUnderWay = false, moved = [], cards = new Map(), index = threadIndex(events, owner) }) {
  // A wait line draws grey once its wait is over (landing-line.mjs waitsOver).
  const waitsEnded = waitsOver(lines);
  const askIds = key.startsWith('ask:') ? [key.slice(4)] : [fromAsk, ...moved].filter(Boolean);
  const keys = [...new Set([key, ...askIds.map((id) => `ask:${id}`)])];
  const asked = new Map((index.questions.get(`item:${key}`) || []).map((q) => [q.id, q]));
  const answers = index.answers.get(`item:${key}`) || [];
  // An answer is acted on, and waits on Claude no more, once its question is resolved after it, a later prototype
  // round names its question (round_of), or a build starts on the card after it. Send's own resolution
  // (questions.mjs resolveSentAnswers) acts on nothing: the answer waits until the orchestrator's next line, as a reply does.
  const rounded = new Set([...asked.values()].map((q) => q.round_of).filter(Boolean));
  const buildsFrom = agentsOf(agents, true).filter(builds).map((a) => String(a.started || '')).filter(Boolean);
  const acted = new Set(answers
    .filter((e) => actedBy(asked.get(e.data.id), e.ts) || rounded.has(e.data.id) || buildsFrom.some((s) => s > String(e.ts))).map((e) => e.id));
  // docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md: a submission from
  // ANSWERS_WAIT_FOR_REPLY_FROM on is answered only by a reply under it, to any of its answers (they share a ts).
  const repliedSubmits = new Set(answers.filter((e) => e.reply).map((e) => String(e.ts)));
  // A run still open as the task closes ends with it (runs.mjs closeBuilders).
  const agentList = agentsOf(agents, true).map((a) => (a.started && !a.done && endedBy(closed, a.started) ? { ...a, done: closed } : a));
  const replies = repliedAt([...inLogOrder(index, keys.map((k) => index.byKey.get(k))), ...askIds.map((id) => index.asks.get(id))]);
  // docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md: open until each is sent.
  const requests = (index.byKey.get(key) || []).filter(sendsAway);
  const isOpen = (id) => asked.has(id) && !isSent(ownerQuestion(asked.get(id), answers, requests));
  // A script offer carries its state (scriptStateOf); the card's newest offer is the one that can still wait.
  const scriptEvents = index.scripts.get(key) || [];
  const offers = lines.filter((m) => m.script);
  const scriptView = (s) => ({ id: s.id, body: s.body, sha: s.sha, host: s.host, user: s.user, ...scriptStateOf(s, scriptEvents, offers, lastClose) });
  const msgs = [
    // First, so a start sorts above the status line `builder start` writes at the same moment.
    // A planner's lines are marked planner, which the thread draws in the owner's blue; a past reviewer's carry what it
    // reviewed instead, drawn grey (docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md).
    ...agentList.flatMap((a) => [
      // Its started line carries its subagents' tally (snapshot.mjs subagentCounts); its finished line, whether it waits
      // on the orchestrator (runWaits).
      ...(a.started ? [{ ts: a.started, who: 'claude', kind: 'agent', text: `${agentName(a)} started`, agent: agentName(a), run: sectionOf(agentList, a), finished: false, eta: a.done ? null : a.eta, ...ranAt(a), ...voiceOf(a), ...(a.briefedAt && { briefedAt: a.briefedAt, ...(a.unlaunched && { brief: 'briefed' }) }),...(subagents[a.started] && { subagents: subagents[a.started] }),
        // A lander's start on the build's run resumes it.
        ...(sectionOf(agentList, a) !== a.started && { resume: resumeOf({ from: 'lander', notes_from: null }) }) }] : []),
      ...(a.done ? [{ ts: a.done, who: 'claude', kind: 'agent', text: `${agentName(a)} finished`, agent: agentName(a), run: sectionOf(agentList, a), finished: true, waiting: runWaits(a, agentList, lines, replies, closed), eta: null, ...ranAt(a), ...voiceOf(a), ...(a.stopped && { stopped: true }), ...(isReader(a) && a.no_report && { failed: true }) }] : []),
      // docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md: a finished build's summary, the
      // Builder's message at its finish, directly above its judgment calls.
      ...(a.done && a.summary ? [{ ts: a.done, who: 'builder', kind: 'builder-summary', text: a.summary, run: sectionOf(agentList, a) }] : []),
      // Its judgment calls, one entry under its lines: at its finish, or at its newest call while it runs
      // (docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md).
      ...(a.calls.length ? [{ ts: a.done || a.calls.at(-1).at, who: 'claude', kind: 'calls', text: agentName(a), calls: a.calls.map((c) => c.text), verified: a.verified, run: sectionOf(agentList, a) }] : []),
    ]),
    // why: what kept a run's agent from starting, which its row reads.
    ...lines.filter((m) => !m.live).map((m) => (m.run && START_FAILED.includes(m.line) ? { ...asDrawn(m), why: reasonOf(m) } : asDrawn(m))).map((m) => namedLine(m, key, cards)).map((m) => ({ ts: m.ts, ...madeOf(m), who: m.who, ...(m.run && m.resume ? { resume: resumeOf(m.resume) } : {}), ...(m.kind === 'status' ? { kind: 'status', ...(m.planner ? { planner: true } : {}), ...faultOf(m), ...agentOfLine(agentList, m) } : {}), ...([ANSWER, REPORT, VISUAL, PROTOTYPE_LINE, MOVE].includes(m.kind) ? { kind: m.kind } : {}), ...(m.kind === REPORT ? { agent: agentOfLine(agentList, m).agent, report: reports[m.run] ?? null } : {}), ...(m.kind === REVIEWER ? { kind: m.kind, findings: m.findings || [], ...reviewerRun(agentList, m) } : {}), ...(m.kind === HUB ? { kind: HUB, line: m.line, ...(m.run ? { run: m.run } : {}), ...(m.why ? { why: m.why } : {}), ...(m.line === 'planner-ended' ? { waiting: !endedBy(closed, m.run ?? m.ts) && unanswered(m.ts, agentList, lines, replies) &&!agentList.some((a) => a.kind === SKILL && a.started === m.run) } : {}), ...hubLineOf(m), ...(waitsEnded.has(m.ts) ? { tone: 'grey' } : {}), ...(m.detail ? { detail: m.detail } : {}), ...(m.questions ? { questions: m.questions, open: m.questions.some(isOpen), ...(m.questions.some(isOpen) ? { tone: 'orange' } : {}) } : {}) } : {}), ...(m.command ? { ...commandLine(m.command, m.who, m.actor), ...sendOf({ data: m }) } : {}), ...(m.card ? { card: m.card, words: m.words, ref: m.ref } : {}),
      ...(Object.values(BUILDER_ASK).includes(m.kind) ? { kind: m.kind, ask: m.ask, ...(m.deferred ? { deferred: true } : {}), ...(m.summary ? { summary: m.summary } : {}) } : {}), text: m.text, ...(m.refs ? { refs: m.refs } : {}), html: m.html || null, link: m.link || null, ...(m.files ? { files: m.files } : {}),...(m.replaces ? { replaces: m.replaces } : {}), ...(m.ticket ? { ticket: m.ticket } : {}), via: m.via || null, ...(m.by ? { by: m.by } : {}), ...(m.script ? { script: scriptView(m.script) } : {}), ...(m.recommend ? { recommend: m.recommend } : {}),
      // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: for "by"; an older line has none.
      ...(m.actor ? { actedBy: actorWord(m.actor, key), byRun: !!m.actor.run } : {}) })),
    ...inLogOrder(index, keys.map((k) => index.byKey.get(k)))
      // An event the orchestrator wrote (who: claude, as its visual requests before item brief did) is Claude's; others are the owner's.
      .map((e) => ({ ts: e.ts, ...madeOf(e), who: e.data.who === 'claude' ? 'claude' : 'love', via: 'site', kind: e.kind, text: actionText(e, asked), files: e.data.files || [], eventId: e.id, reply: e.reply, replies: e.replies,
        ...sendOf(e), ...requestOf(e, asked), ...byOf(e), ...viaOf(e) })),
    ...answers.map((e) => {
      const answer = [e.data.label || e.data.choice, e.data.note].filter(Boolean).join(' · ');
      return { ts: e.ts, ...madeOf(e), who: 'love', via: 'questions', kind: e.kind, text: `${numbered(asked, asked.get(e.data.id))}\n→ ${answer}`, files: e.data.files || [], eventId: e.id, reply: e.reply, replies: e.replies, status: ANSWERS_SUBMITTED,
        notes: e.data.note ? [{ id: e.data.id, question: asked.get(e.data.id).question, note: e.data.note }] : [],
        ...(PICK_URL.test(asked.get(e.data.id).url || '') ? { leans: true } : {}), ...(e.data.sendId ? { sendId: e.data.sendId } : {}), ...byOf(e) };
    }),
    ...inLogOrder(index, [...new Set(askIds)].map((id) => (index.asks.has(id) ? [index.asks.get(id)] : [])))
      // The message is under its author (ask-from.mjs authorOf), an asked one below its From line.
      .flatMap((e) => [...routedLine(e), ...handedLine(e), ...askedLine(e, cards), { ts: e.ts, ...madeOf(e), via: 'ask', kind: e.kind, text: typedText(e.data ?? {}), files: e.data?.files || [], eventId: e.id, reply: e.reply, replies: e.replies, ...(e.data?.sendId ? { sendId: e.data.sendId } : {}), ...(moved.includes(e.id) ? { moved: true } : {}), ...authorOf(e), ...viaOf(e),
        ...(sourceOf(e) ? { from: sourceOf(e) } : {}), ...(typeof e.data?.note === 'string' ? { note: e.data.note } : {}), ...(e.data?.request ? { status: COMMANDS[e.data.request] } : {}) },
        ...links.map((l) => naming({ ts: e.ts, who: 'claude', kind: 'ask-link', html: null, via: null }, l.folded ? 'Moved to' : l.became ? 'Became' : 'Added to', l.key, new Map([[l.key, l]])))]),
  ].sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || Number(isStatusLine(a)) - Number(isStatusLine(b)));
  // A message's state is its stored record's (message-state.mjs), by what ends it (rule), once the board keeps them.
  // Before that it is the older stamps': the last action on the card (actedAt) ends the working of a message handed over
  // before it (handedAt), as a later Claude line does.
  const rules = new Map([...keys.flatMap((k) => index.byKey.get(k) || []), ...answers, ...askIds.flatMap((id) => index.asks.get(id) || [])].map((e) => [e.id, endsOn(e)]));
  const lastClaude = [claudeAtOf(msgs), String(actedAt || '')].sort().pop();
  const { edits, editFiles } = index;
  for (const m of msgs) {
    if (!m.eventId) continue;
    if ((m.kind === 'ask' || m.kind === 'item-message') && typeof edits.get(m.eventId) === 'string') {
      Object.assign(m, { text: edits.get(m.eventId), edited: true, files: [...m.files, ...(editFiles.get(m.eventId) || [])] });
    }
    const rule = rules.get(m.eventId);
    const linked = m.kind === 'ask' && (links.length > 0 || Boolean(m.moved));
    const closed = String(clearedAt || '') > String(m.ts);
    const sortedAsk = sorted && m.eventId === fromAsk;
    const replied = owesReply(m) ? repliedSubmits.has(String(m.ts)) : Boolean(m.reply);
    // What ends it beside its record: an ask's fold, an agent's ask sorted, a skill run, and the card's close.
    // docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md: a Slack message ends at its reply, its
    // no-reply mark (noReply, the card's no_reply) or the close alone, and a submission of answers at its reply.
    const cleared = m.via === 'slack' ? Boolean(routeRecord(noReply, m.eventId)) || closed
      : rule !== REPLY && (linked || closed || m.kind === SKILL_RUN || (rule === ACT && sortedAsk));
    const record = recordOf(messages.messages, delivered, m.eventId, rule);
    m.handed = record.read || handedAt(delivered, m.eventId, m.ts);
    // Where it draws: when it was taken up, else its handover.
    m.placed = record.taken || m.handed;
    // A message words end carries its record, for the reply wait (ownerWordOf).
    if (messages.since) Object.assign(m, rule === WORDS && { record }, pendingState({ replied, cleared: cleared || Boolean(record.answered), picked: record.read }));
    else {
      Object.assign(m, pendingState({ replied, cleared: cleared || (rule !== REPLY && (sortedAsk || acted.has(m.eventId))), ...(rule !== REPLY && { handed: m.handed, answeredAt: lastClaude }),
        picked: record.read }));
    }
  }
  return foldSubmits(sectionRuns(markRunning(msgs, agentList, { records: agents, landUnderWay, landing: lines.findLast((m) => m.kind === 'status')?.phase === 'landing' }), replies));
}
// docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
// One submit of several answers is one write, so its owner-answer events share a ts: they fold into one message at the
// first answer's place, with each answer's block in submit order, its first event id, and answers listing every member
// {eventId, state, reply}. The message is as pending as its most pending member.
const STATE_ORDER = ['waiting', 'working', 'answered', 'replied'];
function foldSubmits(msgs) {
  const submits = new Map();
  for (const m of msgs) if (m.kind === 'owner-answer') submits.set(m.ts, [...(submits.get(m.ts) || []), m]);
  return msgs.flatMap((m) => {
    if (m.kind !== 'owner-answer') return [m];
    const group = submits.get(m.ts);
    if (group.length === 1) return [m];
    if (group[0] !== m) return [];
    return [{ ...m, text: group.map((a) => a.text).join('\n\n'), files: group.flatMap((a) => a.files),
      state: group.map((a) => a.state).sort((a, b) => STATE_ORDER.indexOf(a) - STATE_ORDER.indexOf(b))[0],
      reply: undefined, notes: group.flatMap((a) => a.notes), ...(group.some((a) => a.leans) ? { leans: true } : {}), answers: group.map((a) => ({ eventId: a.eventId, state: a.state, reply: a.reply, replies: a.replies, text: a.text })) }];
  });
}
// Whether thread message m is a submission of the owner's answers that only a reply under it answers.
export const owesReply = (m) => m.kind === 'owner-answer' && String(m.ts) >= ANSWERS_WAIT_FOR_REPLY_FROM;
// The states of the events a message stands for: each answer of a folded submit, else the message itself.
export const stateEntries = (m) => (m.answers || [m]).filter((a) => a.eventId).map((a) => [a.eventId, a.state]);
