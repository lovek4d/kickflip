// Asks: an ask is a task card from the moment it arrives. Filing, titling, answering, relating, triaging, moving and
// handing off an ask, a board's asks to other boards, replies to events (writeReply), and the session's reviews of
// incoming PRs. Written through files.mjs (docs/adr/2026-11-17-1137-cards-questions-asks-and-settings-leave-store-mjs.md).
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { ANSWERS_WAIT_FOR_REPLY_FROM, ASK_REQUESTS, BRIEF_KINDS, LANES, PLANNER_PHASE, boardAsksOf, builds, filedFromOf, implementAsk, slackSourced, slashAsk } from './domain.mjs';
import { appendEvent, isListening, listBoards, samePath } from '../hub/boards.mjs';
import { currentRoute, routeRecord } from '../hub/routes.mjs';
import { appendLine, boardConfig, eventId as newEventId, itemSources, readJSON, readLog, remove, replace, writeJSON } from './files.mjs';
import { readOutbox } from '../hub/peers.mjs';
import { notePassed } from '../hub/routed-log.mjs';
import { HUB, hubText } from './hub-lines.mjs';
import { postReview, prHead, reviewsSince, CLAUDE_MARK } from '../hub/pr-report.mjs';
import { githubSignOffLine } from '../hub/slack.mjs';
import { hasPR, parsePRRef, prKeyOf } from '../shared/card-prs.mjs';
import { refsIn } from './cites.mjs';
import { BoardError, fail, needSite, text, cardTitle, domId } from './checks.mjs';
import { settingsOf, boardRepoOf, boardTarget } from './settings.mjs';
import { freeNotesName, writeNotesFile, ownerMark, owe, dropOwed, resolveAnsweredOn, itemNotes, leadNotes, askedOriginal, placeBrief } from './questions.mjs';
import { threadFile, ownerFile, parseKey, loadItemFile, loadItem, readAgents, replyFilesOf, freshenPush, uploadsDir, uploadMeta, STORED, appendStatus, appendMessage, messageText, askLinksFile, readAskLinks, cardName, askCardOf, askTaskOf, checkAsk, placeIn, leftTodo, depKey, depList, parentKey, relatedKeys, UNSOURCED, SPLIT_NEEDS_PARENT, refuseAskedSplit, refuseUnborn, replyFirst, refuseUnlinked, askWordsOf, originalAsk, refuseUnplaced, linkedWith, linksOf, postLinkLines, nextTaskId, ticketWrite, setItem, blockLines, refuseCites, boardTasks, threadWords } from './cards.mjs';

const readLines = async (f) => { try { return (await fs.readFile(f, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// docs/adr/2026-12-04-2350-a-slack-reply-draws-only-on-its-own-task.md
// Refuses md, bound for card key's Slack thread, when it names a PR or ticket that isn't the card's: its ticket, its
// PRs, or one its ask or thread names. allowRefs, reply --allow-ref's values, each keep one more.
async function refuseOtherRefs(site, key, md, allowRefs) {
  const { tasks } = await boardTasks(site);
  const own = tasks.find((t) => t.key === key);
  const { tickets } = settingsOf(await boardConfig(site));
  const teams = [...new Set([tickets?.source === 'linear' ? tickets.team : null,
    ...tasks.flatMap((t) => [t.ticket, ...t.linear].map((id) => /^([A-Z][A-Z\d]*)-\d+$/.exec(id || '')?.[1]))].filter(Boolean))];
  const read = (words, repo = own.repo) => refsIn(words, { repo, teams });
  const refsOfTask = (t) => [...read([t.ticket, ...t.linear].filter(Boolean).join(' '), t.repo).map((r) => r.id), ...t.prs.map((p) => prKeyOf(p).toLowerCase())];
  const allowed = allowRefs.map((value) => {
    const said = /^\d+$/.test(value.trim()) ? `#${value.trim()}` : value.trim();
    const [ref, ...more] = read(said);
    if (!ref || more.length || ref.said !== said) fail(`--allow-ref takes a PR or ticket the reply names, such as '#12', owner/repo#12 or its URL, not "${value}"`);
    return ref.id;
  });
  const owned = [...refsOfTask(own), ...(await threadWords(site, key)).flatMap((words) => read(words).map((r) => r.id))];
  const kept = new Set([...owned, ...allowed]);
  // A #n names no repo, so any of the card's own refs with that number covers it.
  const numbers = new Set(owned.map((id) => Number(id.split('#')[1])));
  const others = new Map(read(md).filter((r) => !kept.has(r.id) && !numbers.has(r.number)).map((r) => [r.id, r]));
  if (!others.size) return;
  const each = [...others.values()].map((r) => {
    const holders = tasks.filter((t) => refsOfTask(t).includes(r.id)).map((t) => `${t.key}'s`);
    return `${r.said} is ${holders.length ? holders.join(' and ') : "not this task's"}`;
  });
  const them = others.size > 1 ? 'them' : 'it';
  fail(`the reply posts to ${key}'s Slack thread, so it draws only on that task: ${each.join('; ')}. Leave ${them} out, or keep ${them} with ${[...others.values()].map((r) => `--allow-ref '${r.said}'`).join(' ')}`);
}

// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md: a reply to the
// owner's answers from ANSWERS_WAIT_FOR_REPLY_FROM on goes under their submission, the first of the answers sent
// together, and each of notes, [{question, answer}], quotes that question's note in the submission above its answer.
// docs/adr/2026-12-05-0723-a-reply-to-the-owners-answers-answers-every-note.md: the first reply under a submission
// needs one for every note in it, and then md may be empty.
export async function writeReply(site, eventId, md, title, notes = [], allowRefs = []) {
  needSite(site);
  domId(eventId, 'the event id');
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  let event = events.find((e) => e.id === eventId);
  if (!event) fail(`no event "${eventId}" in this site's data/events.jsonl`);
  if (event.kind === 'owner-answer') {
    // Its submission is the answers sent with it to the same task's questions, as the task's thread folds them.
    const questions = new Map(((await readJSON(ownerFile(site), { items: [] })).items || []).map((q) => [q.id, q]));
    const topicOf = (e) => questions.get(e.data?.id)?.topic;
    const submission = events.filter((e) => e.kind === 'owner-answer' && e.ts === event.ts && topicOf(e) === topicOf(event));
    // One from the cutoff on is answered as a whole, under its first answer; an older answer keeps its own reply.
    if (String(event.ts) >= ANSWERS_WAIT_FOR_REPLY_FROM) [event] = submission;
    eventId = event.id;
    const noted = submission.filter((e) => e.data?.note);
    const quoted = notes.map(({ question, answer }) => {
      const answered = noted.find((e) => e.data.id === question);
      if (!answered) fail(`${question} has no note in this submission; its notes are on ${noted.map((e) => e.data.id).join(', ') || 'no question'}`);
      return `${answered.data.note.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${text(answer, 'the note\'s answer')}`;
    });
    const replied = (await replyFilesOf(path.join(site, 'data', 'replies'), eventId)).length > 0;
    const unanswered = replied ? [] : noted.filter((e) => !notes.some((n) => n.question === e.data.id));
    if (unanswered.length) fail(`every note in these answers needs its own --note "<question id>: <answer>"; unanswered: ${unanswered.map((e) => `${e.data.id} "${questions.get(e.data.id)?.question}" (note ${JSON.stringify(e.data.note)})`).join('; ')}`);
    md = [...(md || !quoted.length ? [text(md, 'the reply')] : []), ...quoted].join('\n\n');
  } else if (notes.length) fail(`--note answers a note in the owner's answers; "${eventId}" is not one`);
  // A reply to a Slack message posts into Slack, so it cites no task key (cards.mjs refuseCites).
  if (slackSourced(event)) await refuseCites(site, [md]);
  // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: a reply to an ask answers the card
  // it became, which alone takes --title.
  const card = event.kind === 'ask' ? await askCardOf(site, eventId) : null;
  const key = card ? card.key : event.kind === 'ask' ? `ask:${eventId}` : event.kind === 'item-message' && typeof event.data?.key === 'string' ? event.data.key : null;
  // docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md: the reply posts to a Slack thread
  // when its message came from Slack and its task isn't Done. A folded ask's task is the one it was folded into; its
  // reply goes to the ask's own thread.
  const task = event.kind === 'ask' ? await askTaskOf(site, eventId) : null;
  const taskKey = task ? task.key : key;
  const posts = Boolean(taskKey) && !taskKey.startsWith('ask:') && slackSourced(event) && (task?.item || (await loadItem(site, taskKey)).item).lane !== 'done';
  if (posts) await refuseOtherRefs(site, taskKey, md, allowRefs);
  else if (allowRefs.length) fail(`--allow-ref goes on a reply that posts to a Slack thread; the reply to "${eventId}" doesn't`);
  if (card && answerable(card.item)) {
    text(md, 'the reply');
    await markAnswered(site, card, title);
  } else if (title !== undefined) fail(`reply --title titles the New or answered task an ask became; "${eventId}" is not one`);
  const dir = path.join(site, 'data', 'replies');
  const earlier = await replyFilesOf(dir, eventId);
  const file = path.join(dir, earlier.length ? `${eventId}~${earlier.at(-1).n + 1}.md` : `${eventId}.md`);
  await replace(file, text(md, 'the reply'));
  // slack is the reply for the caller to queue to its Slack thread (slack-store.mjs queueSlackReply), or null.
  const thread = event.kind === 'ask' ? event.data?.routed?.slack : event.data?.slack?.thread;
  const slack = posts ? { key: taskKey, name: path.basename(file, '.md'), ...(thread ? { thread: { channel: thread.channel, thread_ts: thread.thread_ts } } : {}) } : null;
  const lines = taskKey ? await freshenPush(site, taskKey, md) : [];
  // docs/adr/2026-11-01-1813-an-answered-question-stops-waiting-once-claude-acts-on-its-card.md
  if (card) lines.push(...await resolveAnsweredOn(site, `item:${card.key}`, 'Acted on: replied'));
  return { file, lines, slack };
}

// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
// reply <eventId> --no-reply: a Slack message on a task that needs no words (a thanks) is marked on its card's no_reply
// {<event id>: when}, which ends its slack wait as a reply would, posting nothing. Refuses any other message, one
// already replied to and one on a Done task, which owes nothing. → {file, lines}
export async function markNoReply(site, eventId) {
  needSite(site);
  domId(eventId, 'the event id');
  const event = (await readLog(path.join(site, 'data', 'events.jsonl'))).find((e) => e.id === eventId);
  if (!event) fail(`no event "${eventId}" in this site's data/events.jsonl`);
  if (!slackSourced(event)) fail(`reply --no-reply marks a Slack message that needs no words; "${eventId}" did not come from Slack: answer it with reply ${eventId} --text`);
  const key = event.kind === 'ask' ? (await askTaskOf(site, eventId))?.key : event.data.key;
  if (!key) fail(`the Slack ask "${eventId}" has no task yet; triage it first`);
  if ((await replyFilesOf(path.join(site, 'data', 'replies'), eventId)).length) fail(`"${eventId}" already has a reply, which answered it`);
  const { source, itemFile, item } = await loadItem(site, key);
  if (item.lane === 'done') fail(`${key} is Done, so its Slack messages owe nothing`);
  item.no_reply = { ...item.no_reply, [eventId]: new Date().toISOString() };
  await writeJSON(source.file, itemFile);
  return { file: source.file, lines: [], key };
}

// Whether the card an ask became is still New: nothing has sorted, answered or started it.
const stillNew = (item) => !item.phase && !item.answered_at && !leftTodo(item) && !hasPR(item) && !item.filed_held;
// docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md: the card an ask became, given its first
// phase, records when the orchestrator ingested it, which the New strip's line to the card reads (domain.mjs ingested).
// Call it before the phase is set. → whether the card left New, so its caller posts its held links once it is written
// (postHeldLinks).
export function leaveNew(item) {
  if (!item.from_ask || item.phase || item.sorted_at) return false;
  item.sorted_at = new Date().toISOString();
  return true;
}
// An ask's words: its latest edit's, else its own.
function askText(ask, events) {
  const edit = events.filter((e) => e.kind === 'ask-edited' && e.data?.id === ask.id && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  return String(edit ? edit.data.text : ask.data?.text || '').trim();
}
// An ask's title as its card takes it: the first line of its words, a slash command's question's for a /research ask,
// else its files' names.
function askTitle(ask, events) {
  const words = askText(ask, events);
  return (slashAsk(words)?.rest ?? words).split('\n')[0].trim() || (ask.data?.files || []).map((f) => f?.name).filter(Boolean).join(', ') || 'Ask';
}

// Files ask eventId as a New T-<n> card in the board's first item file: from_ask, titled by its first line, no phase,
// no thread line (its thread opens with the ask; domain.mjs threadOf). The board server runs it as an ask arrives, with
// pending, the ask event it is about to write, filed first so the watcher's line names its card. → its key, or null
// when the ask already has a card or isn't New: deleted, moved, folded or answered (askNotNew). An ask the orchestrator
// filed (askItem) goes in the item file it names and is born with the links it carries.
export const fileAsk = (site, eventId, pending, options) => ticketWrite(site, async () => {
  needSite(site);
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  const ask = pending || events.find((e) => e.id === eventId && e.kind === 'ask') || fail(`no ask "${eventId}" in this site's data/events.jsonl`);
  if (await askCardOf(site, eventId) || await askNotNew(site, eventId, events)) return null;
  const { source, itemFile } = await askFile(site, ask.data?.file);
  const item = await newAskCard(site, source, ask, askTitle(ask, events), events);
  itemFile.items.push(item);
  await writeJSON(source.file, itemFile);
  const key = `${source.slug}/${item.id}`;
  await postAskLinks(site, key, ask.data, options);
  // docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md: a /research ask's question is its
  // research brief, from which the board launches the planner with no triage.
  const slash = slashAsk(askText(ask, events));
  if (slash) await placeBrief(site, key, slash.command, slash.rest);
  return key;
});

// docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md
// item add --ask: the orchestrator's plain-text request filed as an ask on its own board, as the owner's New task is,
// so the task it becomes waits in intake and is triaged, investigated and answered like theirs. The ask event carries
// asked {by, key?, ref?}, who asked (the orchestrator, or the builder or planner of the task it comes from), which
// opens its thread (domain.mjs askedLine); request, the agent it asks for (newAskCard); file, the item file its card
// goes in; and links {parent?, via?, related?, deps?, before?}, as keys, which its card is born with (askLinks). Every
// link is checked before the event is written. Filed at once, as handoff files on a board that may be down. → its card's key.
// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md: it names where it came from,
// a --parent or a --relate, and links every task its request names. via is split for --split, else from: a task
// filed with a Parent is born from it.
export const ASKERS = ['orchestrator', 'builder', 'planner'];
export async function askItem(site, file, { text: asking, request, parent, split, relate, deps, before, from, by = 'orchestrator', replyOn }, options) {
  needSite(site);
  if (file.includes('/')) fail(`item add --ask files a task keyed by the board's next number; pass the item file alone, ${file.split('/')[0]}`);
  const words = text(asking, '--ask');
  if (request !== undefined && !ASK_REQUESTS.includes(request)) fail(`--request takes ${ASK_REQUESTS.join(', ')}`);
  if (!ASKERS.includes(by)) fail('--by takes orchestrator, builder or planner');
  if (by !== 'orchestrator' && parent === undefined) fail(`--by ${by} names the task whose ${by} asked: pass --parent <that task>`);
  if (split && parent === undefined) fail(SPLIT_NEEDS_PARENT);
  if (from !== undefined && by !== 'orchestrator') fail('--from names the task the orchestrator filed this from; --by builder and --by planner take --parent');
  if (parent === undefined && relate === undefined) fail(`${UNSOURCED}: pass --parent <the task it came from> or --relate <the tasks it touches>`);
  await loadItemFile(site, file);
  const links = {};
  if (parent !== undefined) Object.assign(links, { parent: await parentKey(site, file, null, parent) || fail('--parent takes a task, such as <file>/<id>'), via: split ? 'split' : 'from' });
  if (split) await refuseAskedSplit(site, file, links.parent);
  if (relate !== undefined) links.related = await relatedKeys(site, file, relate, '--relate');
  if (deps !== undefined) links.deps = (await depList(site, file, deps)).map((d) => depKey(file, d));
  if (before !== undefined) links.before = (await depList(site, file, before)).map((d) => depKey(file, d));
  const linked = [links.parent, ...links.related || [], ...links.deps || [], ...links.before || []];
  await refuseUnlinked(site, 'the request', words, linked);
  await refuseUnplaced(site, 'the request', words, { links: linked.filter(Boolean), repo: boardRepoOf(site, (await loadItemFile(site, file)).itemFile) });
  await refuseUnborn(site, words);
  // The reply goes before the ask's event, which a running board may file, and post its link lines, at once.
  await (await replyFirst(site, linked.filter(Boolean), replyOn))();
  const source = from === undefined ? undefined : depKey(file.split('/')[0], String(from).trim());
  if (source) await loadItem(site, source);
  // --from links the two cards even with no --relate.
  if (source && source !== links.parent && !links.related?.includes(source)) links.related = [...links.related || [], source];
  const asked = by === 'orchestrator' ? { by, ...(source ? { from: source, ref: await cardName(site, source) } : {}) } : { by, key: links.parent, ref: await cardName(site, links.parent) };
  const id = await appendEvent(boardTarget(site), 'ask', { text: words, asked, file, ...(request ? { request } : {}), ...(Object.keys(links).length ? { links } : {}) });
  // A running board may file it first, as it takes the event.
  const key = await fileAsk(site, id, undefined, options) || (await askCardOf(site, id)).key;
  return { key, lines: [] };
}
// The links an ask carries, set on its card as it is made: its Parent, with a split's gates, its Related to and its
// deps, a dep in the card's own item file by its id alone.
async function askLinks(site, item, slug, links = {}) {
  if (links.parent) item.parent = links.parent;
  if (links.via === 'split') {
    const { gates } = (await loadItem(site, links.parent)).item;
    if (gates) item.gates = { ...gates };
  }
  if (links.related?.length) item.related = links.related;
  if (links.deps?.length) item.deps = links.deps.map((k) => (parseKey(k).file === slug ? parseKey(k).id : k));
}
// Once its card is written: the tasks it blocks gain it as a dep, and each link posts its line in both threads, but
// for a Related to line on another card, held while the card is New. An orchestrator's ask reads Filed on the card it
// came from (domain.mjs filedFromOf) in place of Related to, as the card's own line is drawn from its ask.
async function postAskLinks(site, key, { links = {}, asked } = {}, options) {
  const { item } = await loadItem(site, key);
  const filed = asked?.by === 'orchestrator' ? filedFromOf(asked, links) : undefined;
  await blockLines(site, key, links.before || [], item.deps || [], options);
  await postLinkLines(site, key, { related: new Set(), parent: null }, await linksOf(site, key), { spunOut: true, held: inIntake(item), filed });
}

// The item file an ask's card goes in, {source, itemFile}: the one named slug, else the first there is; a file-items
// board starts its one file.
// A board over ~/.claude/waves with no item file yet has nowhere to file it, and filing never makes one, so the ask is refused.
async function askFile(site, slug) {
  const sources = await itemSources(site);
  for (const source of sources.filter((s) => slug === undefined || s.slug === slug)) {
    const itemFile = await readJSON(source.file, null);
    if (!itemFile) continue;
    if (!Array.isArray(itemFile.items)) fail(`${source.file} is not an item file with items[]`);
    return { source, itemFile };
  }
  if ((await boardConfig(site)).items === 'waves') fail('this board has no wave yet to file a new task in; start a wave first');
  await fs.mkdir(sources[0].dir, { recursive: true });
  return { source: sources[0], itemFile: { items: [] } };
}
// A New T-<n> card for ask, with its notes file, headed by its title over the ask's own notes. An ask with a request
// (its Prototype, Grill, Visual or Review) owes that kind's brief, with its words and files, as the tap on a card does
// (docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md). A /research ask is sorted at once into
// researching, owing its research brief (fileAsk writes it). Run under the tickets lock.
async function newAskCard(site, source, ask, title, events) {
  const created = new Date().toISOString();
  const item = { id: await nextTaskId(site), title, created, lane: 'todo', lane_at: created, from_ask: ask.id };
  await askLinks(site, item, source.slug, ask.data?.links);
  const words = askText(ask, events);
  const slash = slashAsk(words);
  const request = slash?.command ?? ask.data?.request;
  if (BRIEF_KINDS.includes(request)) {
    const asked = slash?.rest ?? words;
    owe(item, request, { ...(asked ? { text: asked } : {}), ...(ask.data.files?.length ? { files: ask.data.files } : {}) }, ask.ts, true);
  }
  if (slash) Object.assign(item, { phase: PLANNER_PHASE[slash.command], sorted_at: created });
  item.plan = freeNotesName(source.dir, item.id);
  await writeNotesFile(path.join(source.dir, item.plan), `# ${item.title}\n${ask.data?.notes ? `\n${ask.data.notes}` : ''}`);
  return item;
}

// docs/adr/2026-11-09-2000-old-asks-migrate-into-cards-and-the-ask-only-records-retire.md
// Files every ask with no card of its own, in asked order: one not deleted, not folded or merged (data/ask-links.json,
// which also holds an archived card's own ask), not moved to another board (its thread's ask-moved line), and no live
// card's from_ask. One Claude answered before every ask was a card (a reply, a Claude line in its thread, a done mark in
// the retired data/ask-progress.json, or the owner's retired ask-done) becomes a Done card closed at its answer time:
// its newest reply or Claude line, else that mark. One still New becomes its New card, as fileAsk files it. Each takes
// the title triage gave it in the retired data/ask-titles.json, else its first line, and its item:ask:<id> questions
// move to its card's topic. Then the two retired files go. The board server runs it as it starts and when its built
// board lists an unfiled ask. → the keys it filed.
export const fileAsks = (site) => ticketWrite(site, async () => {
  needSite(site);
  const data = (...p) => path.join(site, 'data', ...p);
  const events = await readLog(data('events.jsonl'));
  const links = await readAskLinks(site);
  // Each ask's card by its id: a live card it became, else the card it went into.
  const carded = new Map(Object.entries(links));
  for (const s of await itemSources(site)) for (const it of (await readJSON(s.file, {})).items || []) if (it.from_ask) carded.set(it.from_ask, `${s.slug}/${it.id}`);
  const withdrawn = new Set(events.filter((e) => e.kind === 'ask-withdrawn').map((e) => e.data?.id));
  const asks = events.filter((e) => e.kind === 'ask' && !withdrawn.has(e.id) && !carded.has(e.id))
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const marks = (await readJSON(data('ask-progress.json'), {})).asks || {};
  const titles = (await readJSON(data('ask-titles.json'), {})).titles || {};
  const dones = new Map(events.filter((e) => e.kind === 'ask-done').map((e) => [e.data?.id, String(e.ts)]));
  const filed = [];
  let target;
  for (const ask of asks) {
    const thread = await readLog(threadFile(site, `ask:${ask.id}`));
    if (thread.some((m) => m.line === 'ask-moved')) continue;
    const replies = await Promise.all((await replyFilesOf(data('replies'), ask.id)).map((f) => fs.stat(data('replies', f.name)).then((st) => st.mtime.toISOString())));
    const said = thread.filter((m) => (m.who || 'claude') === 'claude' && m.kind !== 'status').map((m) => String(m.ts));
    const answeredAt = [...replies, ...said].sort().pop() || [routeRecord(marks, ask.id)?.at, dones.get(ask.id)].filter(Boolean).sort().pop();
    target ||= await askFile(site);
    const item = await newAskCard(site, target.source, ask, routeRecord(titles, ask.id) || askTitle(ask, events), events);
    item.created = ask.ts;
    if (answeredAt) placeIn(item, 'done', answeredAt);
    target.itemFile.items.push(item);
    // Each card is written as it is made, so the next one's number counts it.
    await writeJSON(target.source.file, target.itemFile);
    carded.set(ask.id, `${target.source.slug}/${item.id}`);
    await postAskLinks(site, carded.get(ask.id), ask.data);
    filed.push(carded.get(ask.id));
  }
  const cardOf = (topic) => carded.get(/^item:ask:(.+)$/.exec(topic || '')?.[1]);
  const owner = await readJSON(ownerFile(site), null);
  if (owner?.items?.some((q) => cardOf(q.topic))) {
    for (const q of owner.items) if (cardOf(q.topic)) q.topic = `item:${cardOf(q.topic)}`;
    await writeJSON(ownerFile(site), owner);
  }
  for (const f of ['ask-progress.json', 'ask-titles.json']) await remove(data(f));
  return filed;
});

// Retitles the New card ask eventId became from the ask's latest text, as an edit changes it. → its key, or null.
export const retitleAskCard = (site, eventId) => ticketWrite(site, async () => {
  const card = await askCardOf(needSite(site), eventId);
  if (!card || !stillNew(card.item)) return null;
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  card.item.title = askTitle(events.find((e) => e.id === eventId && e.kind === 'ask'), events);
  await writeJSON(card.source.file, card.itemFile);
  return card.key;
});

// Takes card out of its item file with its notes and thread file, keeping the task number it had as the file's
// last_task, so nextTaskId never issues it again. → the thread lines it had.
async function dropCard(site, { source, itemFile, item, key }) {
  itemFile.items = itemFile.items.filter((i) => i !== item);
  const n = Number(/^T-([1-9]\d*)$/.exec(item.id)?.[1] || 0);
  if (n > (Number(itemFile.last_task) || 0)) itemFile.last_task = n;
  await writeJSON(source.file, itemFile);
  if (item.plan) await remove(path.join(source.dir, item.plan));
  const thread = threadFile(site, key);
  const lines = await readLog(thread);
  await remove(thread);
  return lines;
}

// docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
// Whether card's build has started: it left Todo, has a PR, or an implementer's builder record ever opened on it (a
// planner's is no build).
async function buildStarted({ source, item }) {
  if (leftTodo(item) || hasPR(item)) return true;
  const records = Object.values(routeRecord(await readAgents(path.join(source.dir, 'agents'), new Set([item.id])), item.id) || {});
  return records.some(builds);
}
// The owner's Delete of ask eventId, refused once its card's build has started, as the board server answers it. → the
// refusal's words, or null.
export async function withdrawRefused(site, eventId) {
  const card = await askCardOf(needSite(site), eventId);
  return card && (await buildStarted(card)) ? `A build has already started on ${await cardName(site, card.key)}. Block it to stop the build.` : null;
}
// The owner deleted ask eventId's message: its card goes, with no Done row, at any stage until its build starts. → its
// key, or null.
export const dropAskCard = (site, eventId) => ticketWrite(site, async () => {
  const card = await askCardOf(needSite(site), eventId);
  if (!card || (await buildStarted(card))) return null;
  await dropCard(site, card);
  return card.key;
});

// docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md
// docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md: the orchestrator answers the card an ask became
// (reply <file>/<id>, or reply <ask event id>), which starts its discussion: md is a message in its thread unless the
// reply file holds it, title retitles the card, and the card reads discussing in Todo. A discussing card answers again.
const answerable = (item) => [undefined, 'discussing'].includes(item.phase) && !leftTodo(item) && !hasPR(item);
// waitsOn (implement | close) marks it waiting on the owner in the phase the answer leaves it in.
async function markAnswered(site, card, title, waitsOn) {
  const { item, key } = card;
  if (!item.from_ask) fail(`${key} is not a task an ask became; write in its thread with thread ${key} --text`);
  if (!answerable(item)) fail(`${key} is sorted (${item.phase || LANES[item.lane]}), so it is work: write in its thread with thread ${key} --text`);
  if (title !== undefined) item.title = cardTitle(title);
  leaveNew(item);
  item.phase = 'discussing';
  dropOwed(item, { keepAsked: true });
  delete item.unfiled;
  delete item.filed_held;
  if (waitsOn) item.waits_on_owner = ownerMark(item, waitsOn);
  await writeJSON(card.source.file, card.itemFile);
}
// Refuses filing ask eventId onto a card other than key when the board already filed it as its own.
export async function refuseFiled(site, eventId, key) {
  const card = await askCardOf(site, eventId);
  if (card && card.key !== key) fail(`ask "${eventId}" is already task ${card.key}: sort it with item set ${card.key} --phase, or merge it with item relate-ask ${eventId} <task>`);
}
// docs/adr/2026-11-21-1700-a-replys-route-follows-the-message-it-names.md
// The messages on card key nobody has answered, each {id, from}: its ask and the owner's or Slack's messages on it,
// with no reply file and no plain orchestrator message after it, a Slack one with no no-reply mark whatever came after
// it (docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md). from reads "Slack · <name>" or "board".
async function unansweredOn(site, key, item) {
  const links = await readAskLinks(site);
  const events = (await readLog(path.join(site, 'data', 'events.jsonl')))
    .filter((e) => (e.kind === 'ask' && (e.id === item.from_ask || routeRecord(links, e.id) === key) && !e.data?.asked) || (e.kind === 'item-message' && e.data?.key === key && !e.data?.intent));
  const said = (await readLog(threadFile(site, key))).filter((m) => (m.who || 'claude') === 'claude' && !m.kind && !m.command).map((m) => String(m.ts)).sort().pop() || '';
  const open = [];
  for (const e of events) {
    const slack = slackSourced(e);
    if ((slack ? Object.hasOwn(item.no_reply || {}, e.id) : String(e.ts) < said) || (await replyFilesOf(path.join(site, 'data', 'replies'), e.id)).length) continue;
    const from = slack ? ['Slack', e.data.slack?.by || e.data.routed?.by].filter(Boolean).join(' · ') : 'board';
    open.push({ id: e.id, from });
  }
  return open;
}
export async function answerCard(site, key, md, title, { waitsOn } = {}) {
  needSite(site);
  const { source, itemFile, item } = await loadItem(site, key);
  // A reply by task key names no message, so it can't know whether to post to Slack: refused while a Slack message waits,
  // with every unanswered message listed. A task with only board messages waiting has one route, the board.
  const open = await unansweredOn(site, key, item);
  if (open.some((m) => m.from !== 'board')) fail(`${key} has ${open.length === 1 ? 'a message' : 'messages'} nobody has answered, and a reply goes where the message it answers came from: name the one you answer with reply <id>: ${open.map((m) => `${m.id} (${m.from})`).join(', ')}`);
  const card = { source, itemFile, item, key };
  messageText(md);
  if (title !== undefined) cardTitle(title);
  await markAnswered(site, card, title, waitsOn);
  return appendMessage(site, key, { text: md });
}

export async function relateAsk(site, eventId, key, summary) {
  needSite(site);
  domId(eventId, 'the event id');
  const known = (await readLog(path.join(site, 'data', 'events.jsonl'))).some((e) => e.id === eventId && e.kind === 'ask');
  if (!known) fail(`no ask "${eventId}" in this site's data/events.jsonl`);
  await refuseMoved(site, eventId);
  await loadItem(site, key);
  text(summary, '--summary');
  // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: a New card the ask became merges
  // into key: it goes, its thread lines move to the ask's thread, which key's thread shows, and a card-merged line there
  // names key. A card already sorted is work of its own.
  const card = await askCardOf(site, eventId);
  if (card && card.key === key) fail(`ask "${eventId}" is ${key} already`);
  if (card && !stillNew(card.item)) fail(`ask "${eventId}" became ${card.key}, which is sorted; to fold that task's notes into ${key}, use item notes ${key} --from ${card.key}, then close it`);
  if (card) {
    const moved = await ticketWrite(site, () => dropCard(site, card));
    const askThread = threadFile(site, `ask:${eventId}`);
    for (const line of moved) await appendLine(askThread, line);
    // The New strip shows the merged card's title (domain.mjs merges).
    await appendLine(askThread, { ts: new Date().toISOString(), who: 'claude', kind: HUB, line: 'card-merged', text: hubText('card-merged', { card: await cardName(site, key) }),
      into: key, title: card.item.title, link: `#selectedCard=${encodeURIComponent(key)}` });
  }
  const links = await readAskLinks(site);
  await writeJSON(askLinksFile(site), { links: { ...links, [eventId]: key } });
  await appendMessage(site, key, { text: summary });
  return askLinksFile(site);
}

// docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
// The orchestrator's first move on a card still in intake (a New card an ask became, or one an agent added unfiled),
// from what it knows of the board: one call sets its title, phase and links, which sorts it and ends its intake wait,
// and posts nothing in its thread: the owner's message stays alone there, reading thinking until the first real reply.
// visual sorts it discussing, for the visual's brief. foldInto, for a duplicate, merges the New card into that task as
// item relate-ask does, a line on both.
export const TRIAGE_PHASES = ['discussing', 'grilling', 'prototyping', 'researching', 'visual'];
export const inIntake = (item) => (item.from_ask ? stillNew(item) : Boolean(item.unfiled) && !item.phase);
// Every command that writes to a card refuses while it is still in intake: item triage is the one that sorts it.
// A name without a "/" is an ask's event id: the card the ask became is the one written to, if it has one.
export async function refuseInIntake(site, keys) {
  for (const name of keys) {
    const card = name.includes('/') ? { key: name, ...(await loadItem(site, name)) } : await askCardOf(needSite(site), name);
    if (!card) continue;
    const { key, item } = card;
    if (inIntake(item)) fail(`${key} is still in New: sort it first with item triage ${key} --title "<type>(<scope>): <summary>" --phase ${TRIAGE_PHASES.join('|')} --summary "<your understanding of the task>", or --fold-into <task>; the owner's Implement (a Quick build ask) takes item triage ${key} --title with no --phase, which stages it`);
  }
}
export async function triageItem(site, key, { title, phase, summary, relate, parent, split, deps, ticket, text: said, foldInto, replyOn }, options) {
  needSite(site);
  const { item } = await loadItem(site, key);
  if (!inIntake(item)) fail(`${key} is sorted (${item.phase || LANES[item.lane]}), so item triage has nothing to do; change it with item set ${key}`);
  if (said !== undefined) messageText(said);
  if (foldInto !== undefined) {
    if ([title, phase, summary, relate, parent, split, deps, ticket, replyOn].some((v) => v !== undefined)) fail('--fold-into closes the task into another; it takes only --text');
    if (!item.from_ask) fail(`${key} is no New task an ask became, so there is nothing to fold; file it with item triage ${key} --title --phase, then close it with item set ${key} --done`);
    const folded = `Triaged: folded in ${await cardName(site, key)} "${item.title}"${said === undefined ? '' : `; ${said}`}`;
    await relateAsk(site, item.from_ask, foldInto, folded);
    return { lines: [] };
  }
  // docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: the owner's Implement stages the task it asked for,
  // so its triage takes no phase but staging, and the orchestrator judges it from there as any staged task.
  const implement = item.from_ask !== undefined && implementAsk(await readLog(path.join(site, 'data', 'events.jsonl')), item.from_ask);
  if (implement && ((phase ?? 'staging') !== 'staging' || title === undefined)) fail(IMPLEMENT_STAGES(key));
  if (!implement && (title === undefined || phase === undefined)) fail(`item triage needs --title "<type>(<scope>): <summary>" and --phase ${TRIAGE_PHASES.join('|')}, or --fold-into <task> for a duplicate`);
  if (!implement && !TRIAGE_PHASES.includes(phase)) fail(`item triage --phase takes ${TRIAGE_PHASES.join(', ')}; ready follows the investigation, with item set ${key} --phase ready`);
  if (said !== undefined) fail('item triage --text goes only with --fold-into, whose line it joins; a triaged task shows no Triaged line, so put what you know in its notes (item notes)');
  if (summary === undefined) fail('item triage needs --summary "<your understanding of the task>": a few lines that head its notes as Orchestrator triage');
  text(summary, '--summary');
  if (item.from_ask) {
    const file = parseKey(key).file;
    const links = new Set(await linkedWith(site, key));
    for (const k of [parent, ...String(relate ?? '').split(','), ...String(deps ?? '').split(',')]) if (k !== undefined && k.trim()) links.add(depKey(file, k.trim()));
    await refuseUnplaced(site, 'the ask', await askWordsOf(site, item.from_ask), { links: [...links], ticket: ticket ?? item.ticket, repo: boardRepoOf(site, (await loadItemFile(site, file)).itemFile), canTicket: true });
  }
  const sorted = await setItem(site, key, { title, phase: implement ? 'staging' : phase === 'visual' ? 'discussing' : phase, relate, parent, split, deps, ticket, replyOn, triaged: true }, options);
  // docs/adr/2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md
  const asked = item.from_ask && await originalAsk(site, item.from_ask);
  await leadNotes(site, key, { original: askedOriginal(asked || { asked: 'Added by an agent, with no ask; its title', words: item.title }), summary });
  return sorted;
}
const IMPLEMENT_STAGES = (key) => `${key} came with the owner's Implement, which stages it: run item triage ${key} --title "<type>(<scope>): <summary>" --summary "<your understanding of the task>" with its links and no --phase, then judge it as any staged task: item set ${key} --phase ready --text "<what you checked>", or --phase grilling or prototyping with a thread line saying why`;
export const IMPLEMENT_NOT_FILED = (ask) => `ask "${ask}" came with the owner's Implement, which stages its task: item triage stages its New card, never a --from-ask filing`;

// Moves a folded ask back out of the card it was folded into, to a card of its own.
export async function unfoldAsk(site, eventId) {
  await checkAsk(site, eventId, 'the ask');
  const links = await readAskLinks(site);
  if (routeRecord(links, eventId) === undefined) fail(`ask "${eventId}" is not folded into a task`);
  delete links[eventId];
  await writeJSON(askLinksFile(site), { links });
  return askLinksFile(site);
}

// The ask-moved line moveAsk wrote in ask eventId's thread when it sent the ask to another board, or undefined: the
// ask lives there now, at the line's link.
const movedLine = async (site, eventId) => (await readLog(threadFile(site, `ask:${eventId}`))).find((m) => m.line === 'ask-moved');
export async function refuseMoved(site, eventId) {
  const moved = await movedLine(site, eventId);
  if (moved) fail(`ask "${eventId}" was moved to ${moved.link}; it lives there now`);
}

// Why an ask is no longer New on this board, or null. An ask that became work items is New to moveAsk while none of
// them has started; it returns them as `items`.
async function askNotNew(site, eventId, events) {
  const named = `ask "${eventId}"`;
  if (events.some((e) => e.kind === 'ask-withdrawn' && e.data?.id === eventId)) return { why: `${named} was deleted by the owner` };
  const moved = await movedLine(site, eventId);
  if (moved) return { why: `${named} was already moved to ${moved.link}` };
  const folded = routeRecord(await readAskLinks(site), eventId);
  if (folded) return { why: `${named} is folded into ${folded}; run ask unfold ${eventId} first` };
  const items = [];
  for (const s of await itemSources(site)) {
    const itemFile = await readJSON(s.file, null);
    for (const it of Array.isArray(itemFile?.items) ? itemFile.items : []) if (it.from_ask === eventId) items.push({ key: `${s.slug}/${it.id}`, it });
  }
  const started = items.find(({ it }) => hasPR(it) || leftTodo(it) || it.answered_at || it.phase === 'discussing');
  if (started) return { why: `${named} became ${started.key}, which has started or been answered` };
  return items.length ? { items: items.map((i) => i.key) } : null;
}

// A copy of an upload in another site's data/uploads under a fresh stored name, or the file's name alone when this
// site no longer has it, so the other board never shows a broken link.
export async function copyUpload(from, to, f) {
  const file = /^uploads\/([\w.-]+)$/.exec(f?.url || '')?.[1];
  const src = STORED.test(file || '') ? path.join(uploadsDir(from), file) : null;
  if (!src || !(await fs.stat(src).then((s) => s.isFile(), () => false))) return { name: String(f?.name || file || 'file') };
  await fs.mkdir(path.dirname(uploadMeta(to, 'x')), { recursive: true });
  const safe = file.replace(/^\d+-/, '');
  let name;
  for (let t = Date.now(); ; t++) {
    name = `${t}-${safe}`;
    const copied = await fs.copyFile(src, path.join(uploadsDir(to), name), fsConstants.COPYFILE_EXCL).then(() => true, (e) => (e.code === 'EEXIST' ? false : Promise.reject(e)));
    if (copied) break;
  }
  const meta = await readJSON(uploadMeta(from, file), null);
  if (meta) await writeJSON(uploadMeta(to, name), meta);
  return { ...f, url: `uploads/${name}`, path: path.join(uploadsDir(to), name) };
}

// An ask the orchestrator filed stays its words when it moves: the one it arrives as is its orchestrator's, from route.
// An ask carrying the owner's own text stays the owner's.
const keptAsked = (ask, route) => (ask.data?.asked?.by === 'orchestrator' ? { asked: { by: 'orchestrator', route } } : {});

// What an ask asks for beside its words, which goes with it to another board: its request and its quick.
const intentOf = (ask) => Object.fromEntries(['request', 'quick'].filter((k) => ask.data[k] !== undefined).map((k) => [k, ask.data[k]]));

// Sends a New ask to another board in the hub's manifest: there, an `ask` event with the owner's latest text, intent,
// copies of its uploads and `from {route, title, id}`, which wakes that board's session; here, an ask-moved line in the ask's
// thread linking to its card there, which says it lives there now (movedLine). Cards the ask became, none of them started, are dropped, leaving
// no Done row (docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md).
// note, from handoff, is the sender's words, which the other board quotes under the ask.
export async function moveAsk(site, eventId, route, { note, command = 'ask move' } = {}) {
  needSite(site);
  domId(eventId, 'the event id');
  const target = targetBoard(site, route, command);
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  const ask = events.find((e) => e.id === eventId && e.kind === 'ask') || fail(`no ask "${eventId}" in this site's data/events.jsonl`);
  const state = await askNotNew(site, eventId, events);
  if (state?.why) fail(state.why);
  const edits = events.filter((e) => e.kind === 'ask-edited' && e.data?.id === eventId && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const edited = edits.at(-1);
  const files = [];
  for (const f of [...(ask.data?.files || []), ...edits.flatMap((e) => e.data.files || [])]) files.push(await copyUpload(site, target.dir, f));
  const from = { route: path.basename(site), title: (await boardConfig(site)).title, id: eventId };
  const body = edited ? edited.data.text : ask.data?.text || '';
  const id = await appendEvent(target, 'ask', { text: body, ...(files.length ? { files } : {}), ...intentOf(ask), from, ...keptAsked(ask, from.route), ...noteOf(note) });
  const link = `/${route}/#selectedCard=${encodeURIComponent(`ask:${id}`)}`;
  await appendStatus(site, `ask:${eventId}`, 'ask-moved', { board: target.title }, { link });
  for (const key of state?.items || []) {
    const { source, itemFile, item } = await loadItem(site, key);
    await ticketWrite(site, () => dropCard(site, { source, itemFile, item, key }));
  }
  return { file: path.join(target.dir, 'data', 'events.jsonl'), lines: [`moved to ${link}`, ...(state?.items || []).map((k) => `dropped: ${k}`)] };
}
// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
// Passes a New ask the hub's router filed here (its `routed {id, next}`) on to the next board in Haiku's ranking, for
// reason: there, an `ask` event with the owner's latest text, intent and copies of its uploads, its routed carrying the
// rest of the ranking and passed, the boards that passed it, so its thread reads "Passed on by /<this board>: <reason>";
// here, an ask-moved line linking to it, and its unstarted cards dropped, as moveAsk does. With no board left in the
// ranking (or none still in the manifest) it goes back to the hub, its line reading "Moved to the hub.", where Haiku
// answers it (hub/router.mjs answerUnplaced). Either way the hub's routed log follows it (notePassed).
const PASS_REASON_LIMIT = 76;
export async function passAsk(site, eventId, reason, { boards = listBoards() } = {}) {
  needSite(site);
  domId(eventId, 'the event id');
  const why = String(reason || '').replace(/\s+/g, ' ').trim();
  if (!why) fail('ask move --next needs "<why this board passes>"; the next board and the hub page show it');
  if (why.length > PASS_REASON_LIMIT) fail(`--next runs to ${why.length} characters, past ${PASS_REASON_LIMIT}`);
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  const ask = events.find((e) => e.id === eventId && e.kind === 'ask') || fail(`no ask "${eventId}" in this site's data/events.jsonl`);
  const routed = ask.data?.routed;
  if (!routed?.id) fail(`ask "${eventId}" wasn't routed by the hub, so it has no next board; send it on with ask move ${eventId} --to <route>`);
  const state = await askNotNew(site, eventId, events);
  if (state?.why) fail(state.why);
  const here = boards.find((b) => samePath(b.dir, site))?.route || path.basename(site);
  const passed = { route: here, reason: why };
  const next = (routed.next || []).filter((n) => n.route !== here && boards.some((b) => b.route === n.route));
  let link = '/';
  let lines;
  if (next.length) {
    const target = boards.find((b) => b.route === next[0].route);
    const edits = events.filter((e) => e.kind === 'ask-edited' && e.data?.id === eventId && typeof e.data?.text === 'string')
      .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    const files = [];
    for (const f of [...(ask.data?.files || []), ...edits.flatMap((e) => e.data.files || [])]) files.push(await copyUpload(site, target.dir, f));
    const id = await appendEvent(target, 'ask', { text: edits.at(-1)?.data.text ?? ask.data.text ?? '', ...(files.length ? { files } : {}), ...intentOf(ask), ...keptAsked(ask, here),
      routed: { ...routed, reason: next[0].reason, at: new Date().toISOString(), next: next.slice(1), passed: [...(routed.passed || []), passed] } });
    link = `/${target.route}/#selectedCard=${encodeURIComponent(`ask:${id}`)}`;
    await appendStatus(site, `ask:${eventId}`, 'ask-moved', { board: target.title }, { link });
    await notePassed(routed.id, passed, { route: target.route, eventId: id });
    lines = [`passed on to ${link}`];
  } else {
    await appendStatus(site, `ask:${eventId}`, 'ask-moved', { board: 'the hub' }, { link });
    await notePassed(routed.id, passed, null);
    lines = ['no board left in the ranking: back on the hub, where Haiku answers it'];
  }
  for (const key of state?.items || []) {
    const { source, itemFile, item } = await loadItem(site, key);
    await ticketWrite(site, () => dropCard(site, { source, itemFile, item, key }));
  }
  return { file: path.join(site, 'data', 'events.jsonl'), lines: [...lines, ...(state?.items || []).map((k) => `dropped: ${k}`)] };
}

// The board at route in the hub's manifest, other than this one, that command sends work to. named is how a refusal
// names the route the command was given.
function targetBoard(site, route, command, named = `--to ${route}`) {
  if (typeof route !== 'string' || !route.trim()) fail(`${command} needs --to <route>, the board to move it to`);
  const boards = listBoards();
  const target = boards.find((b) => b.route === currentRoute(route))
    || fail(`${named}: no board at /${route} in the hub's manifest; the boards are ${boards.map((b) => b.route).join(', ') || 'none'}`);
  if (samePath(target.dir, site)) fail(`${named}: that is this board`);
  return target;
}

// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
// docs/adr/2026-11-18-2200-a-board-asks-a-board-on-another-of-your-hubs-while-its-online.md
// docs/adr/2026-11-18-2250-asks-between-hubs-wait-in-an-outbox-while-the-other-hub-is-offline-or-older.md
// A question this board put to another board, one line each in data/board-asks.jsonl {id, to, text, key?, at}: `to` is
// a route in this hub or <hub>/<route> on another of the owner's hubs, and key the card it was asked from. id is the
// board-ask event's on the board at a route here; for another hub's board this board names it, and that board's
// board-ask keeps it as from.id, so the answer, whenever the question went, comes back under it. Its answer comes back
// as a board-answer {id, from, key?, question, text} event in this board's log (answerBoardAsk in this hub,
// takePeerAnswer from another).
const boardAsksFile = (site) => path.join(site, 'data', 'board-asks.jsonl');
// How a line names the board at `to`: /<route> in this hub, <hub>/<route> on another.
const named = (to) => (to.includes('/') ? to : `/${to}`);
const PEER_ROUTE = /^([^/\s]+)\/([^/\s]+)$/;
// One request to this hub's loopback /_hub/peers/<what> (hub.mjs), which relays it to another of the owner's hubs:
// GET with no body, else a JSON POST. → its JSON answer; throws its refusal, or that this hub doesn't answer.
async function viaHub(what, body) {
  let r;
  try {
    r = await fetch(`http://127.0.0.1:${process.env.KICKFLIP_HUB_PORT || 4500}/_hub/peers/${what}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30_000),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (e) { fail(`this hub doesn't answer (${e.cause?.code || e.cause?.message || e.name}), so nothing went to another hub`); }
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) fail(answer.error || `this hub answered ${r.status}`);
  return answer;
}
// Asks the board at route a one-line question: there, a board-ask {text, from {route, title, key?, ref?}} event, which
// wakes its orchestrator, shows in its New strip and waits on it until answered (domain.mjs boardAskWaits); while no
// orchestrator listens there, the event waits in its log. A route <hub>/<route> is a board on another of the owner's
// hubs: the question goes through this hub to that one (takePeerAsk there); while that hub is offline or older, this
// hub queues it and sends it once it can. It is refused when this hub can't send it at all. Here, the record, and on
// card from, if given, the quiet "Asked <route>: <question>" line, "Asked <route>, queued: <why>: …" for one queued.
export async function askBoard(site, route, question, { from } = {}) {
  needSite(site);
  const words = text(question, 'ask');
  if (/\n/.test(words)) fail('ask takes one line; ask each question on its own');
  const peer = PEER_ROUTE.exec(String(route ?? ''));
  const target = peer ? null : targetBoard(site, route, 'ask', `ask ${route}`);
  if (from !== undefined) await loadItem(site, from);
  const asker = { route: path.basename(site), title: (await boardConfig(site)).title, ...(from !== undefined ? { key: from, ref: await cardName(site, from) } : {}) };
  let id, listening, queued;
  if (peer) {
    id = newEventId();
    ({ listening, queued } = await viaHub('ask', { hub: peer[1], route: peer[2], text: words, from: { ...asker, id } }));
  } else {
    id = await appendEvent(target, 'board-ask', { text: words, from: asker });
    listening = isListening(target);
  }
  await appendLine(boardAsksFile(site), { id, to: route, text: words, ...(from !== undefined ? { key: from } : {}), at: new Date().toISOString() });
  if (from !== undefined) await appendStatus(site, from, 'board-asked', { route, question: words, ...(queued ? { queued } : {}) });
  if (queued) return { id, lines: [`queued: ${queued}, so the question goes once it's back`] };
  return { id, lines: listening ? [] : [`queued: ${named(route)}'s orchestrator isn't listening, so it answers once it is`] };
}

// Another of the owner's hubs asking a board here (hub.mjs /_hub/peer/ask): body {route, text, from {hub, host, route,
// title, key?, ref?, id?}}, filed as askBoard files a question within this hub, from naming the asking hub as well;
// from.id is the asking board's name for it. The same question sent again, as the asking hub's outbox does after a
// reply that didn't come back, is the one already filed. → {id, listening}
export async function takePeerAsk(body) {
  const words = text(body?.text, 'ask');
  if (/\n/.test(words)) fail('ask takes one line; ask each question on its own');
  const { route, from } = body;
  if (![from?.hub, from?.host, from?.route].every((v) => typeof v === 'string' && v)) fail('an ask from another hub names its hub, host and route');
  const boards = listBoards();
  const target = boards.find((b) => b.route === currentRoute(route)) || fail(`no board at /${route}; the boards are ${boards.map((b) => b.route).join(', ') || 'none'}`);
  const asker = { hub: from.hub, host: from.host, route: from.route, title: String(from.title || from.route), ...(from.key ? { key: String(from.key), ref: String(from.ref || from.key) } : {}), ...(from.id ? { id: String(from.id) } : {}) };
  const filed = asker.id && boardAsksOf(await readLog(path.join(target.dir, 'data', 'events.jsonl'))).find((a) => a.from.hub === asker.hub && a.from.id === asker.id);
  return { id: filed ? filed.id : await appendEvent(target, 'board-ask', { text: words, from: asker }), listening: isListening(target) };
}

// The orchestrator's answer to question id another board asked this one: here, a board-ask-answered {id, text} event,
// record-only, which ends its wait and its New strip entry; on the asking board, the answer as an ordinary message
// on the card it was asked from, written as this board's route with via board, and a board-answer event, which wakes
// that board's orchestrator. A question from another hub's board goes back through this hub to that one
// (takePeerAnswer there), under the asking board's id for it, or waits in this hub's outbox while that hub is offline
// or older. The record here goes last, so an answer neither delivered nor queued still waits.
export async function answerBoardAsk(site, id, answer) {
  needSite(site);
  const words = messageText(answer);
  const ask = boardAsksOf(await readLog(path.join(site, 'data', 'events.jsonl'))).find((a) => a.id === id)
    || fail(`no question "${id}" from another board on this board; the waits lines name each one`);
  if (ask.answer) fail(`question ${id} is already answered`);
  const here = { route: path.basename(site), title: (await boardConfig(site)).title };
  let queued;
  if (ask.from.hub) ({ queued } = await viaHub('answer', { hub: ask.from.hub, id: ask.from.id || id, route: ask.from.route, text: words, from: here }));
  else {
    const asker = listBoards().find((b) => b.route === currentRoute(ask.from.route))
      || fail(`/${ask.from.route}, which asked question ${id}, is no longer in the hub's manifest`);
    await deliverAnswer(asker, { id, key: ask.from.key, question: ask.text, text: words, from: here });
  }
  await appendEvent(boardTarget(site), 'board-ask-answered', { id, text: words });
  return { route: ask.from.hub ? `${ask.from.hub}/${ask.from.route}` : ask.from.route, lines: queued ? [`queued: ${queued}, so the answer goes once it's back`] : [] };
}
// On the asking board: the answer on the card it was asked from, named for the answering board (<hub>/<route> from
// another hub), and the board-answer event.
async function deliverAnswer(asker, { id, key, question, text: words, from }) {
  if (key) await appendMessage(asker.dir, key, { text: words, who: from.hub ? `${from.hub}/${from.route}` : from.route, via: 'board' });
  await appendEvent(asker, 'board-answer', { id, from, ...(key ? { key } : {}), question, text: words });
}
// Another of the owner's hubs answering a question a board here asked it (hub.mjs /_hub/peer/answer): body {id, route,
// text, from {hub, route, title}}, route the asking board. The card and the question come from the asking board's own
// record of what it asked whom. An answer that already landed, sent again as the answering hub's outbox does after a
// reply that didn't come back, lands nothing more. → {}
export async function takePeerAnswer(body) {
  const words = messageText(body?.text);
  const { id, route, from } = body;
  if (![id, from?.hub, from?.route].every((v) => typeof v === 'string' && v)) fail('an answer from another hub names its question, hub and route');
  const asker = listBoards().find((b) => b.route === currentRoute(route)) || fail(`no board at /${route}, which asked question ${id}`);
  const to = `${from.hub}/${from.route}`;
  const asked = (await readLines(boardAsksFile(asker.dir))).find((a) => a.id === id && a.to === to)
    || fail(`/${route} asked ${to} no question ${id}`);
  if ((await readLog(path.join(asker.dir, 'data', 'events.jsonl'))).some((e) => e.kind === 'board-answer' && e.data?.id === id)) return {};
  await deliverAnswer(asker, { id, key: asked.key, question: asked.text, text: words, from: { hub: from.hub, route: from.route, title: String(from.title || from.route) } });
  return {};
}

// This hub's boards and each of the owner's other hubs' (through this hub's /_hub/peers/boards). → {lines}: "<route>:
// <title>" for each board here, then each other hub's as <hub>/<route>, or the line saying why a hub, or all of them,
// can't be listed.
export async function listAllBoards() {
  const here = listBoards().map((b) => `${b.route}: ${b.title}`);
  let hubs;
  try { ({ hubs } = await viaHub('boards')); } catch (e) { if (e instanceof BoardError) return { lines: [...here, `other hubs: ${e.message}`] }; throw e; }
  return { lines: [...here, ...hubs.flatMap((h) => (h.error ? [`${h.hub}: ${h.error}`] : h.boards.map((b) => `${h.hub}/${b.route}: ${b.title}`)))] };
}

// → {lines}: each question this board asked, then its answer, or whether the other board's orchestrator is listening
// for it; for another hub's board, "queued: <why>" while it waits in this hub's outbox, and "not sent: <why>" once
// that hub refused it, which waits on nothing more. With wait it blocks until none waits, giving up after timeout
// minutes, polling every ms, as builder asks --wait does (listAsks).
export async function listBoardAsks(site, { wait = false, timeout = 9, every = 2000, now = Date.now } = {}) {
  needSite(site);
  const minutes = Number(timeout);
  if (!(minutes > 0)) fail('--timeout takes minutes, a number above 0');
  const deadline = now() + minutes * 60_000;
  for (;;) {
    const asks = await readLines(boardAsksFile(site));
    if (!asks.length) return { lines: ['no asks yet'] };
    const answers = new Map((await readLog(path.join(site, 'data', 'events.jsonl'))).filter((e) => e.kind === 'board-answer').map((e) => [e.data?.id, e.data?.text]));
    const boards = listBoards();
    const route = path.basename(site);
    const outbox = new Map((await readOutbox()).filter((s) => s.what === 'ask' && currentRoute(s.body.from?.route) === route).map((s) => [s.body.from.id, s]));
    const refused = (a) => outbox.get(a.id)?.refused;
    const state = (a) => {
      if (answers.has(a.id)) return `answered: ${answers.get(a.id)}`;
      const unsent = outbox.get(a.id);
      if (unsent) return unsent.refused ? `not sent: ${unsent.refused}` : `queued: ${unsent.queued}`;
      // Another hub's board is read only when it's asked, so its orchestrator reads as awaited.
      if (PEER_ROUTE.test(a.to)) return `waiting on ${a.to}'s orchestrator`;
      const board = boards.find((b) => b.route === currentRoute(a.to));
      return board && isListening(board) ? `waiting on /${a.to}'s orchestrator` : `queued: /${a.to}'s orchestrator isn't listening`;
    };
    const lines = asks.flatMap((a) => [`${a.id} ${named(a.to)}: ${a.text}`, `  ${state(a)}`]);
    const waiting = asks.filter((a) => !answers.has(a.id) && !refused(a));
    if (!wait || !waiting.length) return { lines };
    if (now() >= deadline) fail(`${waiting.map((a) => a.id).join(', ')} still waiting on ${[...new Set(waiting.map((a) => named(a.to)))].join(', ')} after ${minutes} minutes; run asks --wait again`);
    // poll: board-asks-wait
    await new Promise((resolve) => setTimeout(resolve, every));
  }
}
const noteOf = (note) => (String(note ?? '').trim() ? { note: String(note).trim() } : {});

// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
// Hands ref, a card's key or an ask's event id, to the board at route. A New ask, or a card still New from one, moves as
// moveAsk does. Any other card is filed there as an ask, its title and a link to its notes here, with `from {route,
// title, key, ref}` and note, and filed into its task there at once; here its thread gets a grey Handed to line linking
// that task, and it stays open as a pointer, unless done, a full handoff, closes it with the existing done.
export async function handoff(site, ref, { to, note, done } = {}) {
  needSite(site);
  if (!String(ref).includes('/')) return moveAsk(site, ref, to, { note, command: 'handoff' });
  const target = targetBoard(site, to, 'handoff');
  const { item } = await loadItem(site, ref);
  const events = await readLog(path.join(site, 'data', 'events.jsonl'));
  if (item.from_ask && (await askNotNew(site, item.from_ask, events))?.items?.includes(ref)) return moveAsk(site, item.from_ask, to, { note, command: 'handoff' });
  // Refused here, before anything is sent, when the other board has nowhere to file the task.
  await askFile(target.dir);
  const route = path.basename(site);
  const notes = item.plan ? `\n\nNotes: /${route}/notes.html?item=${encodeURIComponent(ref)}` : '';
  const from = { route, title: (await boardConfig(site)).title, key: ref, ref: await cardName(site, ref) };
  const id = await appendEvent(target, 'ask', { text: `${item.title}${notes}`, from, asked: { by: 'orchestrator', route }, ...noteOf(note) });
  // A running board files the ask as it takes the event; one that is down, here.
  await fileAsk(target.dir, id);
  const made = await askCardOf(target.dir, id);
  const handed = { route: to, ref: await cardName(target.dir, made.key) };
  const link = `/${to}/#selectedCard=${encodeURIComponent(made.key)}`;
  await appendStatus(site, ref, 'handed-to', handed, { link });
  const closed = done ? await setItem(site, ref, { done: true, closing: ['handed-closed', handed] }) : null;
  return { file: path.join(target.dir, 'data', 'events.jsonl'), lines: [`handed to ${link}`, ...(closed?.lines || [])] };
}

// docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md
// data/reviews.json {<number>: {number, title, author, url, touches, asked, head, state: posted|needs, text, review_url?,
// at}}: the session's review of an incoming PR, at the head the hub's poll last listed for it in data/incoming.json, or
// at the head its last review saw once the PR has left that list (board/auto-review.mjs reviewsOf).
export async function recordReview(site, number, { state, text } = {}) {
  needSite(site);
  if (!['posted', 'needs'].includes(state)) fail('review record needs --state posted or --state needs');
  if (!String(text ?? '').trim()) fail('review record needs the review text, as --text or --file');
  return saveReview(site, await incomingPR(site, number, 'review record'), { state, text });
}

// The incoming PR number as the hub last listed it in data/incoming.json, else as its last review saw it, with the repo
// it is in: incoming.json's, else the board's.
async function incomingPR(site, number, command) {
  if (!/^[1-9]\d{0,6}$/.test(String(number))) fail(`${command} takes the PR number, such as 437, not "${number}"`);
  const incoming = await readJSON(path.join(site, 'data', 'incoming.json'), {});
  const listed = (incoming?.prs || []).find((p) => p.number === Number(number));
  const pr = listed || (await readJSON(path.join(site, 'data', 'reviews.json'), {}))[number] || fail(`PR #${number} is not an incoming PR on this board`);
  return { ...pr, repo: incoming?.repo || boardRepoOf(site, {}) };
}

// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
// The PR ref names (its link, owner/repo#n, or n in the board's repo) when task key names it, by link or owner/repo#n,
// in its title, notes, asks or messages, as a teammate's "can you take a look at <link>" does: its repo, number and
// head, read from GitHub as login. → {repo, number, head}
async function taskPR(site, ref, key, login) {
  const link = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/.exec(String(ref).trim());
  const parsed = link ? { repo: link[1], number: Number(link[2]) } : parsePRRef(ref) || fail(`review post takes the PR's link, owner/repo#n or its number, not "${ref}"`);
  const { source, itemFile, item } = await loadItem(site, key);
  const repo = parsed.repo || boardRepoOf(site, itemFile) || fail('review post needs a board on GitHub for a bare PR number; pass owner/repo#n');
  const asks = new Set([item.from_ask, ...Object.entries(await readAskLinks(site)).filter(([, k]) => k === key).map(([id]) => id)]);
  const said = (await readLog(path.join(site, 'data', 'events.jsonl')))
    .filter((e) => (e.kind === 'ask' && asks.has(e.id)) || (e.kind === 'ask-edited' && asks.has(e.data?.id)) || (e.kind === 'item-message' && e.data?.key === key))
    .map((e) => String(e.data?.text ?? ''));
  const words = [item.title, await itemNotes(source.dir, item), ...said].filter(Boolean).join('\n').toLowerCase();
  const names = [`github.com/${repo}/pull/${parsed.number}`, `${repo}#${parsed.number}`].map((n) => n.toLowerCase());
  if (!names.some((n) => new RegExp(`${n.replace(/[.]/g, '\\.')}(?!\\d)`).test(words))) fail(`${repo}#${parsed.number} is not named on ${key}: its title, notes, asks and messages name no link to it`);
  return { repo, number: parsed.number, head: await prHead({ repo, pr: parsed.number, login }) };
}

async function saveReview(site, { number, title, author, url, touches = [], asked = false, head }, { state, text, review_url }) {
  const file = path.join(site, 'data', 'reviews.json');
  const records = await readJSON(file, {});
  records[number] = { number: Number(number), title, author, url, touches, asked, head, state, text, ...(review_url ? { review_url } : {}), at: new Date().toISOString() };
  await writeJSON(file, records);
  return { file, lines: [] };
}

// `review post`: the session's words as one Comment review on an incoming PR at its listed head, as the board's
// github-login, under the board's header and the claude-bridge marker, then recorded as posted with the review's link.
// It refuses, posting nothing, when another review landed after readAt, which it requires. With task, a task's key,
// the PR is any one that task names (taskPR), at its head as GitHub reads it now, and nothing is recorded: the reply to
// the task's message carries the review's link. → {lines}
export async function postIncomingReview(site, number, { words, readAt, task }) {
  needSite(site);
  const login = settingsOf(await boardConfig(site)).github_login;
  const pr = task === undefined ? await incomingPR(site, number, 'review post') : null;
  const text = String(words ?? '').trim() || fail('review post needs the review text, as --file');
  const header = `Claude review from the ${(await boardConfig(site)).title} board`;
  if (text.split('\n').at(-1) === githubSignOffLine() || text.includes('Claude review from') || text.includes(CLAUDE_MARK)) fail('review post adds the header, the signature and the claude-bridge marker itself; pass only your words');
  if (Number.isNaN(Date.parse(readAt))) fail('--read-at takes the time you read the PR, such as 2026-11-05T09:30:00Z');
  try {
    const target = pr || await taskPR(site, number, task, login);
    const repo = target.repo || fail('review post needs a board on GitHub; this board has no repo there');
    const newer = await reviewsSince({ repo, pr: target.number, since: readAt });
    if (newer.length) fail(`PR #${target.number} got ${newer.length === 1 ? `a ${newer[0].kind}` : `${newer.length} reviews and comments`} after ${readAt} (${newer.map((r) => `${r.login} at ${r.at}`).join(', ')}); reread the PR and review again`);
    const review_url = await postReview({ repo, pr: target.number, head: target.head, body: `${header}\n\n${text}\n${githubSignOffLine()}\n\n${CLAUDE_MARK}`, login });
    if (pr) await saveReview(site, pr, { state: 'posted', text, review_url });
    return { lines: [`posted review on PR #${target.number}: ${review_url}${pr ? '' : `; reply to ${task}'s message with it`}`] };
  } catch (e) { if (e instanceof BoardError) throw e; fail(e.message); }
}

// The held review of PR number, from data/reviews.json: the one `review record --state needs` wrote and the owner has not
// answered. Refuses a PR with no held review.
export async function heldReview(site, number) {
  const rec = (await readJSON(path.join(site, 'data', 'reviews.json'), {}))[number];
  if (rec?.state !== 'needs') fail(`PR #${number} has no held review to answer`);
  return rec;
}

// The owner's Post it or Skip on a held review, applied without the orchestrator: Skip records the review posted, as
// `review record` does, and Post posts the held text as `review post` does, read at the time the review was held.
// → {lines}
export async function applyReviewAnswer(site, number, answer) {
  const held = await heldReview(site, number);
  if (answer === 'post') return postIncomingReview(site, number, { words: held.text, readAt: held.at });
  if (answer !== 'skip') fail(`a review answer is post or skip, not "${answer}"`);
  return recordReview(site, number, { state: 'posted', text: held.text });
}
