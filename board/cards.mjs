// Cards: a board's item files and each card in them, its thread (status lines, messages, uploads, the owner's reads and
// pushes), its lane, phase, deps, links and PRs, the one write that changes a card (setItem) and the one that adds one
// (addItem), merges, and the Done archive. A site is a directory under ~/.claude/kickflip/sites; `site` null means a
// board over ~/.claude/waves alone. Written through files.mjs (docs/adr/2026-11-17-1137-cards-questions-asks-and-settings-leave-store-mjs.md).
import fs from 'node:fs/promises';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { nodeBin } from '../bin/install.mjs';
import { gh, limitWords } from '../shared/gh.mjs';
import { squashBody, startTitleFault, subjectFault, withTicket } from './commit-message.mjs';
import { fileURLToPath } from 'node:url';
import { COMMANDS, EVERY_STAGE, PLANNER_PHASE, plannerOfPhase, LANES, MOVE, PHASES, ITEM_EVENTS, SCRIPT_EVENTS, scriptStateOf, handedBackAt, blockWordsOf, threadOf, builds, filedFromOf, mergeBlockers, owesNext, pushTag, refOf, keyRef, threadNames, HELPER, implementAsk, askedBy, outsideOf, liveTags, nextLeft, PR_NOUNS } from './domain.mjs';
import { githubStateFile, appendEvent, listBoards, samePath } from '../hub/boards.mjs';
import { builderRepo } from './worktree.mjs';
import { reviseQueued, pushKindError } from '../hub/push.mjs';
import { AT_RE } from '../hub/duration.mjs';
import { currentRoute, routeRecord } from '../hub/routes.mjs';
import { resolveTicket, ticketWords, ticketIn, ticketNamed, ticketTarget, moveTicket, ticketInputs, cardIdOf } from '../tickets/tickets.mjs';
import { citeFault, renderCites, shortRefFault } from './cites.mjs';
import { fillRefs, isRef, longForm, refLink, refsFault, ticketRef } from '../shared/refs.mjs';
import { validateBranch } from '../hub/repos.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { appendLine, boardConfig, itemSources, readEvents, readJSON, readLog, remove, replace, sitesDir, wavesDir, writeJSON } from './files.mjs';
import { builtCards, shownEvents, withReply } from './snapshot.mjs';
import { recordPost } from './outside-posts.mjs';
import { SCRIPT_LIMIT, runsAs, scriptLogName, scriptSha } from './scripts.mjs';
import { HUB, WAIT_OVER, AUDIT, RECORDS, MESSAGE_LIMIT, hubLineOf, hubLine, hubText, detailOf } from './hub-lines.mjs';
import { fetchPR, reportOf, githubLogin, postToPR, CLAUDE_MARK, signed, marked, commitLink, commitOnPR } from '../hub/pr-report.mjs';
import { githubSignOffLine } from '../hub/slack.mjs';
import { allLanded, cardPRs, hasPR, parsePRRef, prComments, prNames, prRefOf, storedPRs } from '../shared/card-prs.mjs';
import { parseDep, outside } from './deps.mjs';
import { reviewersOf } from './review.mjs';
import { parseCheck, checkText } from '../shared/owner-check.mjs';
import { actorNow } from './actor.mjs';
import { BoardError, fail, needSite, text, optional, cardTitle, pageUrl, domId, VISUAL_PAGE } from './checks.mjs';
import { storedTickets, settingsOf, readBoardSettings, markDescription, refuseSecondProposal, boardRepoOf, boardTarget } from './settings.mjs';
import { askItem, leaveNew, refuseFiled, inIntake, IMPLEMENT_NOT_FILED, refuseMoved } from './asks.mjs';
import { pageServed, publishStaged, cardOfTopic, noteStamp, quoted, askedOriginal, filedNotes, freeNotesName, writeNotesFile, appendNotes, refuseCardNotes, DRAFT_HINT, markWaiting, refuseCloseWhileAsking, ownerMark, readiedText, owe, dropOwed, cardQuestions, resolveAnswered, hasOpenQuestion, setNext, closeQuestions, unpickedPrototype, clip, ownerQuote, planPath } from './questions.mjs';
import { onlyRebased, requestPause, isLanding, clearRefusal, builderFiles, closeBuilders, removeCardWorktrees } from './runs.mjs';

// [Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md):
// whether the read running now is an attached session's, through the board's reader role, which writes nothing.
const externalRead = () => actorNow().role === 'external';

// A route a board was renamed from is its current one's folder.
export async function siteDir(route) {
  if (!/^[\w-]+$/.test(route || '')) fail(`--site takes a route such as ios-orchestrator, not "${route}"`);
  const dir = path.join(sitesDir(), currentRoute(route));
  if (!(await fs.stat(dir).then((s) => s.isDirectory(), () => false))) fail(`no site at ${dir}`);
  return dir;
}

export const threadFile = (site, key) => path.join(site, 'data', 'threads', key.replace(/[^\w.-]+/g, '__') + '.jsonl');
export const ownerFile = (site) => path.join(site, 'data', 'owner.json');
export function parseKey(key) {
  const m = /^([^/\s]+)\/([^/\s]+)$/.exec(key || '');
  return m ? { file: m[1], id: m[2] } : fail(`expected <file>/<id>, not "${key}"`);
}

export async function loadItemFile(site, slug) {
  const source = (await itemSources(site)).find((s) => s.slug === slug) || fail(`this board has no item file "${slug}"`);
  const itemFile = await readJSON(source.file, null);
  if (!itemFile || !Array.isArray(itemFile.items)) fail(`${source.file} is not an item file with items[]`);
  return { source, itemFile };
}

// A card in the archive comes back to its item file for any command that names it (restoreArchived), but an external
// session's reads, which write nothing (externalRead).
export async function loadItem(site, key) {
  const { file: slug, id } = parseKey(key);
  let loaded = await loadItemFile(site, slug);
  if (!loaded.itemFile.items.some((it) => it.id === id) && !externalRead() && await restoreArchived(site, key)) loaded = await loadItemFile(site, slug);
  const item = loaded.itemFile.items.find((it) => it.id === id) || fail(`item file "${slug}" has no item "${id}"`);
  return { ...loaded, item };
}
export const cardTitleOf = async (site, key) => (await loadItem(site, key)).item.title;

// A reply's file, data/replies/<eventId>.<ext>: .md, which `reply` writes; .html, which replies before markdown are; .json.
// An event's thread of replies is append-only: its first reply is <eventId>.<ext>, and each later one is its own file,
// <eventId>~2.<ext>, <eventId>~3.<ext>, … ("~" can't appear in an event id).
export const REPLY_EXTS = ['md', 'html', 'json'];

// Every reply file in dir by event id, from one listing: Map<eventId, [{name, ext, n}]>, each event's replies oldest first
// (n 1 for the first reply).
export async function readReplyIndex(dir) {
  const index = new Map();
  for (const name of await fs.readdir(dir).catch(() => [])) {
    const m = /^(.+?)(?:~(\d+))?\.(md|html|json)$/.exec(name);
    if (!m) continue;
    if (!index.has(m[1])) index.set(m[1], []);
    index.get(m[1]).push({ name, ext: m[3], n: Number(m[2] || 1) });
  }
  for (const [id, files] of index) {
    index.set(id, files.sort((a, b) => a.n - b.n || REPLY_EXTS.indexOf(a.ext) - REPLY_EXTS.indexOf(b.ext)).filter((f, i, all) => f.n !== all[i - 1]?.n));
  }
  return index;
}

// → [{name, ext, n}] of event eventId's reply files in dir, oldest first.
export async function replyFilesOf(dir, eventId) {
  return (await readReplyIndex(dir)).get(eventId) || [];
}

// {<item id>: {<agent>: record}} from dir's <id>.json (agent main) and <id>@<agent>.json (builderFile), of the ids in
// ids, a Set.
export async function readAgents(dir, ids) {
  let files = [];
  try { files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json') && ids.has(path.basename(f, '.json').split('@')[0])); } catch {}
  const records = await Promise.all(files.map(async (f) => { try { return JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')); } catch { return null; } }));
  const out = Object.create(null);
  files.forEach((f, i) => {
    if (!records[i]) return;
    const [id, agent = 'main'] = path.basename(f, '.json').split('@');
    (out[id] ||= Object.create(null))[agent] = records[i];
  });
  return out;
}

// An event handed to the session, such as an ask or a thread message, reads "Working on it" until Claude replies to it
// (or, in a thread, writes a later line); domain.mjs decides which. The owner's words are handed over by board.mjs inbox
// read, other kinds by the watcher's print
// (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md).
const workingFile = (site) => path.join(site, 'data', 'working.json');
export async function readWorking(site) {
  return (await readJSON(workingFile(site), {})).events || {};
}

// The kinds marked working as they are handed to the session (docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md).
export const WORKING_KINDS = ['ask', 'item-message', 'overnight-triage', 'board-ask'];
export async function markWorking(site, eventIds) {
  if (!eventIds.length) return;
  const at = new Date().toISOString();
  const events = await readWorking(site);
  await writeJSON(workingFile(site), { events: { ...events, ...Object.fromEntries(eventIds.map((id) => [id, routeRecord(events, id) || at])) } });
}

// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
// data/delivered.json {since, events: {<event id>: ts}}: when each event was first handed to the session, the owner's
// words by board.mjs inbox read and every other waking kind by bin/wait-events.mjs's print
// (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md); since is the board's
// first stamp, written by a watcher's start with no events, so an event sent before it counts as handed when sent
// (domain.mjs handedAt).
const deliveredFile = (site) => path.join(site, 'data', 'delivered.json');
export async function readDelivered(site) {
  return readJSON(deliveredFile(site), {});
}
export async function markDelivered(site, eventIds) {
  const at = new Date().toISOString();
  const { since, events = {} } = await readDelivered(site);
  if (!eventIds.length && since) return;
  await writeJSON(deliveredFile(site), { since: since || at, events: { ...events, ...Object.fromEntries(eventIds.map((id) => [id, routeRecord(events, id) || at])) } });
}

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
// data/acted-on.json {cards: {<file>/<id>: ts}}: when the orchestrator's last command on each card ran (bin/board.mjs
// ACTS). It ends the working of the card's messages before it, as a later thread line of Claude's does (domain.mjs threadOf).
const actedOnFile = (site) => path.join(site, 'data', 'acted-on.json');
export async function readActedOn(site) {
  return (await readJSON(actedOnFile(site), {})).cards || {};
}
export async function markActedOn(site, keys) {
  if (!keys.length) return;
  const at = new Date().toISOString();
  await writeJSON(actedOnFile(site), { cards: { ...await readActedOn(site), ...Object.fromEntries(keys.map((key) => [key, at])) } });
}
// docs/adr/2026-11-15-2350-text-to-the-owner-names-a-questions-task-not-its-id.md: a question's id is internal, the owner
// sees a question by its words on its task's thread. Text that names the id of any question owner.json or the done
// archive holds is refused, with the task to name instead.
export async function refuseQuestionIds(site, texts) {
  const said = texts.filter((t) => typeof t === 'string' && t);
  if (!said.length) return;
  const owner = await readJSON(ownerFile(site), { items: [] });
  const known = [...(owner.items || []), ...(await readArchive(site)).flatMap((a) => a.questions || [])];
  for (const q of known) {
    const named = new RegExp(`(?<![\\w-])${q.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
    if (!said.some((t) => named.test(t))) continue;
    const task = String(q.topic || '').startsWith('item:') ? q.topic.slice(5) : 'its task';
    fail(`the text names the question "${q.id}"; name its task instead, e.g. "the question on ${task}", and quote its words if needed: the owner sees a question by its words, never its id`);
  }
}
// docs/adr/2026-11-18-2345-a-report-for-the-owner-goes-to-a-visual-never-a-local-path.md
// A thread line names no path on the machine the owner can't open: the session scratchpad (/private/tmp/claude-…), /tmp
// and ~/.claude/jobs. A report goes to a visual on its task instead.
const LOCAL_PATH = /(?<![\w./-])(?:\/private\/tmp\/|\/tmp\/|(?:~|\/Users\/[^/\s]+|\/home\/[^/\s]+)\/\.claude\/jobs\/)/;
export function refuseLocalPaths(texts, key) {
  const found = texts.filter((t) => typeof t === 'string').map((t) => LOCAL_PATH.exec(t)?.[0]).find(Boolean);
  if (found) fail(`the text names a path the owner can't open (${found}…); put a report in a visual (board.mjs visual add ${key || '<task>'} --file <report.md> --title <t>, or item brief ${key || '<task>'} --kind visual) and keep the line to a summary and its link`);
}
// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md
// The board's cards, open and archived, as cites.mjs reads them: {tasks: [{key, id, ticket, cited, prs, landed}]},
// ticket as stored and cited its long form, as text that leaves the board names it (owner/repo#n on GitHub, TEAM-n on
// Linear; as stored on a GitHub board with no repo), with linear, its legacy Linear ids, and repo, the repo its #n names.
export async function boardTasks(site) {
  const { tickets } = settingsOf(await boardConfig(site));
  const repo = boardRepoOf(site, {}) || null;
  const citedOf = (ticket, itemRepo) => {
    const ref = ticketRef(ticket, itemRepo);
    return ref ? longForm(ref) : ticket;
  };
  const taskOf = (key, item, itemRepo) => {
    const ticket = ticketIn(tickets, item.ticket) ? item.ticket : null;
    return { key, id: refOf(null, item, null), ticket, cited: citedOf(ticket, itemRepo), linear: item.linear || [], repo: itemRepo, prs: cardPRs(item, itemRepo), landed: item.landed_sha || null, related: (item.related || []).map((r) => depKey(parseKey(key).file, r)), upstream: item.upstream_merge ? { tag: item.upstream_merge, title: item.title } : null };
  };
  const tasks = [];
  for (const s of await itemSources(site)) {
    const itemFile = await readJSON(s.file, null);
    for (const it of itemFile?.items || []) tasks.push(taskOf(`${s.slug}/${it.id}`, it, boardRepoOf(site, itemFile)));
  }
  const open = new Set(tasks.map((t) => t.key));
  for (const a of await readArchive(site)) if (a.item && !open.has(a.key)) tasks.push(taskOf(a.key, a.item, repo));
  return { tasks };
}
// Refuses texts bound off the board that name a card by its task key, or a PR or issue of the board's repo short,
// naming what to write instead (cites.mjs citeFault, shortRefFault).
export async function refuseCites(site, texts) {
  if (!site || !texts.some((t) => typeof t === 'string' && t)) return;
  const fault = citeFault((await boardTasks(site)).tasks, texts) || shortRefFault(texts, boardRepoOf(site, {}));
  if (fault) fail(fault);
}
// What a land's commit names for the card key: ticket, the card's, which ends its subject, refs, the Refs trailers (its
// ticket, then each related card's, either way round, that has one), each in its long form (boardTasks cited,
// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md), cites(message), why the message
// can't land, and upstream, {tag, title} on a Merge upstream task (fileUpstreamMerge), whose land keeps its merge commit
// (worktree.mjs landUpstreamMerge), else null.
export async function commitRefs(site, key) {
  const { tasks } = await boardTasks(site);
  const card = tasks.find((t) => t.key === key);
  const related = tasks.filter((t) => t.key !== key && (card?.related.includes(t.key) || t.related.includes(key)));
  const refs = [...new Set([card?.cited, ...related.map((t) => t.cited)].filter(Boolean))];
  return { ticket: card?.cited ?? null, refs, cites: (message) => citeFault(tasks, [message]), upstream: card?.upstream ?? null };
}

// The cards owner.json's questions ids are asked on, for the question commands' ACTS entries.
export async function questionCards(site, ids) {
  const owner = await readJSON(ownerFile(site), { items: [] });
  return (owner.items || []).filter((q) => ids.includes(q.id)).map((q) => cardOfTopic(q.topic)).filter(Boolean);
}

// The asks whose text the session was just handed again, an edit inbox read printed or a sorting command's refusal,
// have their working mark moved to now: that is when the session read their latest text.
export async function restampWorking(site, askIds) {
  if (!askIds.length) return;
  const at = new Date().toISOString();
  await writeJSON(workingFile(site), { events: { ...await readWorking(site), ...Object.fromEntries(askIds.map((id) => [id, at])) } });
}
// The asks the ask-edited events among events edit.
export const editedAsks = (events) => [...new Set(events.filter((e) => e?.kind === 'ask-edited' && typeof e.data?.id === 'string').map((e) => e.data.id))];

// docs/adr/2026-11-12-1300-sorting-an-ask-refuses-an-edit-the-orchestrator-hasnt-read.md
// Refuses a command that sorts the ask ref is or became (an ask's event id, or the card key it became) when the owner
// edited the ask after its working mark, or it has an edit and no mark: the session hasn't read that text. The refusal
// prints the new text, which re-stamps the mark, so a rerun goes through. Any other event or card passes.
export async function refuseUnreadEdit(site, ref) {
  needSite(site);
  const id = ref.includes('/') ? (await loadItem(site, ref)).item.from_ask : ref;
  if (!id) return;
  const edit = (await readEvents(site))
    .filter((e) => e.kind === 'ask-edited' && e.data?.id === id && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  if (!edit) return;
  const mark = routeRecord(await readWorking(site), id);
  if (mark && Date.parse(mark) >= Date.parse(edit.ts)) return;
  await restampWorking(site, [id]);
  fail(`task ${id} was edited at ${edit.ts}, after you read it. Its text now:\n${edit.data.text}\nRead it, then run this again, or change the command if the edit changes the plan.`);
}

// Replies ride along on the next push (docs/adr/2026-10-29-1639-replies-ride-along-on-the-next-push.md).
const pushStateFile = (site) => path.join(site, 'data', 'push-state.json');

// Reply files modified after the site's last recorded push and no later than `until`; 0 before its first push.
export async function repliesSincePush(site, until) {
  needSite(site);
  const last = Date.parse((await readJSON(pushStateFile(site), {})).last_push);
  if (Number.isNaN(last)) return 0;
  const dir = path.join(site, 'data', 'replies');
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => REPLY_EXTS.includes(path.extname(n).slice(1)));
  const times = await Promise.all(names.map((n) => fs.stat(path.join(dir, n)).then((st) => st.mtimeMs, () => 0)));
  return times.filter((t) => t > last && t <= until.getTime()).length;
}

export async function recordPush(site, at) {
  await writeJSON(pushStateFile(needSite(site)), { last_push: at.toISOString() });
  return pushStateFile(site);
}

const KICKFLIP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'kickflip.mjs');
function pushCommand() {
  if (!process.env.KICKFLIP_PUSH_CMD) return [nodeBin(), KICKFLIP, 'push'];
  try {
    const cmd = JSON.parse(process.env.KICKFLIP_PUSH_CMD);
    if (Array.isArray(cmd) && cmd.length && cmd.every((a) => typeof a === 'string')) return cmd;
  } catch {}
  throw new BoardError('KICKFLIP_PUSH_CMD must be a JSON array of strings');
}

// Runs kickflip push with {kind, title, body?, url?, tag?, urgent?, now?}, adding "· and N replies" to the body for the
// replies written since the site's last push, and records the push when kickflip push succeeds. → {lines}: what
// kickflip push said. A failure throws a BoardError with its exit code, naming why on its last line.
export async function sendPush(site, f) {
  const refused = pushKindError(f.kind);
  if (refused) fail(refused);
  if (f.title === undefined) fail('push needs --title');
  const at = new Date();
  const body = withReplies(f.body, await repliesSincePush(site, at));
  const flags = { kind: f.kind, title: f.title, body: body || undefined, url: pushUrl(f.url), tag: f.tag };
  const [cmd, ...pre] = pushCommand();
  const args = [...pre, ...Object.entries(flags).flatMap(([k, v]) => (v === undefined ? [] : [`--${k}`, v])), ...(f.urgent ? ['--urgent'] : []), ...(f.now ? ['--now'] : [])];
  const r = await new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8' }, (error, stdout, stderr) => resolve({ error, said: `${stdout || ''}${stderr || ''}`.split('\n').filter((l) => l.trim()) }));
  });
  const code = r.error ? (typeof r.error.code === 'number' ? r.error.code : 1) : 0;
  if (code !== 0) throw Object.assign(new BoardError([...r.said, `kickflip push failed (${typeof r.error.code === 'number' ? `exit ${code}` : r.error.message}); the push was not recorded`].join('\n')), { exitCode: code });
  await recordPush(site, at);
  return { lines: r.said };
}

const REPLIES = /(?:^| · )(and \d+ repl(?:y|ies))$/;
export const withReplies = (body, n) => [body, n && `and ${n} ${n === 1 ? 'reply' : 'replies'}`].filter(Boolean).join(' · ');


export const PUSH_LINE_MAX = 160;
// A message's first non-empty line, cut to PUSH_LINE_MAX characters.
export function pushLine(message) {
  const line = String(message).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  return line.length > PUSH_LINE_MAX ? `${line.slice(0, PUSH_LINE_MAX - 1).trimEnd()}…` : line;
}

// Where a push lands (docs/adr/2026-10-29-1639-a-push-lands-where-the-owner-answers.md). A card or ask link (#selectedCard=) gains
// &reply, so the board opens that thread with its reply box focused. A page other than the board gains from=push, so
// its back arrow goes to its own href, the card or the board, rather than back out of the app (router.js entryOf,
// ui-page-header.js backStep), and a prototype page tied to a question (?q=) sends the owner to the card's thread
// instead once that question has a pick.
export function pushUrl(url) {
  if (!url || !url.startsWith('/')) return url;
  const u = new URL(url, 'http://board');
  if (/^#(?:selectedCard|item)=[^&]+$/.test(u.hash)) u.hash = `${u.hash}&reply`;
  if (/\/[\w-]+\.html$/.test(u.pathname) && !u.pathname.endsWith('/index.html')) u.searchParams.set('from', 'push');
  return u.pathname + u.search + u.hash;
}
const threadUrl = (site, key) => `/${path.basename(site)}/#selectedCard=${encodeURIComponent(key)}&reply`;

// Claude's latest message in a thread becomes the body of that thread's queued push, keeping its "· and N replies",
// and the push now opens that thread at its reply box, whatever page it first linked. It never sends a push: a line
// after the push went shows as the thread's unread mark (docs/adr/2026-10-29-1639-pushes-go-by-kind-and-each-arrives-on-its-own.md).
// → lines for the CLI to print.
export async function freshenPush(site, key, message) {
  const line = pushLine(message);
  if (!line) return [];
  const tag = pushTag(key);
  const body = await reviseQueued(tag, (old) => [line, REPLIES.exec(old)?.[1]].filter(Boolean).join(' · '), threadUrl(site, key));
  return body === null ? [] : [`queued push ${tag} now reads: ${body}`];
}

export const hiddenFile = (site) => path.join(site, 'data', 'hidden.json');
export const readHidden = async (site) => new Set((await readJSON(hiddenFile(site), { events: [] })).events || []);

// The owner deleted an event from the page; it leaves every device's list. Writes run one at a
// time, since overlapping read-modify-writes drop each other's changes.
let hiddenWrites = Promise.resolve();
export function setHidden(site, eventId, hidden) {
  domId(eventId, 'the event id');
  const write = hiddenWrites.then(async () => {
    const ids = await readHidden(site);
    if (hidden) ids.add(eventId); else ids.delete(eventId);
    await writeJSON(hiddenFile(site), { events: [...ids] });
  });
  hiddenWrites = write.catch(() => {});
  return write;
}

// docs/adr/2026-11-05-0910-read-marks-live-on-the-board.md
// The owner's read marks, one set for every device: card key → the newest message time they have seen on it.
export const readMarksFile = (site) => path.join(site, 'data', 'read.json');
export const readMarks = async (site) => (await readJSON(readMarksFile(site), {})).cards || {};

// keys: the cards on the board. Each keeps the later of its mark and marks[key]; a card with no mark yet is read up to
// now, so a card new to the board badges only what comes after it; a key not on the board loses its mark. Writes run
// one at a time, sorted by key, and only when a mark changed.
let readWrites = Promise.resolve();
export function markRead(site, keys, marks = {}) {
  const write = readWrites.then(async () => {
    const old = await readMarks(site);
    const now = new Date().toISOString();
    const later = (a, b) => (String(b || '') > a ? b : a);
    const cards = Object.fromEntries([...new Set(keys)].sort().map((key) => [key, later(old[key] || now, marks[key])]));
    if (JSON.stringify(cards) !== JSON.stringify(old)) await writeJSON(readMarksFile(site), { cards });
  });
  readWrites = write.catch(() => {});
  return write;
}

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const uploadsDir = (site) => path.join(site, 'data', 'uploads');
export const uploadMeta = (site, file) => path.join(uploadsDir(site), '.meta', `${file}.json`);
export const STORED = /^\d+-[\w.-]+$/;
const MIME = /^[\w.+-]+\/[\w.+-]+$/;
const tooLarge = () => Object.assign(new BoardError(`a file can be at most ${UPLOAD_LIMIT / 1024 / 1024} MB`), { status: 413 });

// Streams body (an async iterable of chunks) to data/uploads/<ms>-<safe name>. Past UPLOAD_LIMIT bytes it
// removes the partial file and throws a BoardError with status 413. → {name, url, path, type, size}
export async function saveUpload(site, body, { name, type, length }) {
  needSite(site);
  if (length > UPLOAD_LIMIT) throw tooLarge();
  const shown = String(name || '').trim().slice(0, 200) || 'file';
  const safe = path.basename(shown).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(-80) || 'file';
  const mime = String(type || '').split(';')[0].trim().toLowerCase();
  const kind = MIME.test(mime) ? mime : 'application/octet-stream';
  await fs.mkdir(path.dirname(uploadMeta(site, 'x')), { recursive: true });
  let file, handle;
  for (let t = Date.now(); !handle; t++) {
    file = `${t}-${safe}`;
    handle = await fs.open(path.join(uploadsDir(site), file), 'wx').catch((e) => (e.code === 'EEXIST' ? null : Promise.reject(e)));
  }
  const full = path.join(uploadsDir(site), file);
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > UPLOAD_LIMIT) throw tooLarge();
      await handle.write(chunk);
    }
  } catch (e) {
    await handle.close();
    await fs.rm(full, { force: true });
    throw e;
  }
  await handle.close();
  await writeJSON(uploadMeta(site, file), { name: shown, type: kind, size, at: new Date().toISOString() });
  return { name: shown, url: `uploads/${file}`, path: full, type: kind, size };
}

// A stored upload by its file name under data/uploads, or null for any other name. → {path, name, type, size}
export async function readUpload(site, file) {
  if (!STORED.test(file || '')) return null;
  const full = path.join(uploadsDir(site), file);
  const st = await fs.stat(full).catch(() => null);
  if (!st?.isFile()) return null;
  const meta = await readJSON(uploadMeta(site, file), {});
  return { path: full, name: meta.name || file, type: MIME.test(meta.type || '') ? meta.type : 'application/octet-stream', size: st.size };
}

// Scriptable types run sandboxed, so an uploaded page or SVG can't act as the site.
const SCRIPTABLE = /^(text\/html|image\/svg\+xml|application\/(xhtml\+)?xml|text\/xml)$/;
// Answers a GET or HEAD for a site's stored upload, the file name under its data/uploads: 404 for any other name.
export async function sendUpload(req, res, site, file) {
  const u = await readUpload(site, file);
  if (!u) { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'content-type': u.type.startsWith('text/') ? `${u.type}; charset=utf-8` : u.type,
    'content-length': u.size,
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(u.name)}`,
    'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff',
    ...(SCRIPTABLE.test(u.type) ? { 'content-security-policy': 'sandbox' } : {}),
  });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(u.path).pipe(res);
}

// board: an answer another board's orchestrator wrote (answerBoardAsk), who naming that board's route.
const VIA = ['github', 'slack', 'linear', 'board'];
// docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md
// A thread takes two kinds of line: the board's status lines (appendStatus) and messages (appendMessage), which the
// orchestrator writes in its own words, as do the reviewers it names and GitHub's and Slack's comments brought in.
// Nothing else writes a plain line to a thread; board-threads.test.mjs holds the code to it.
// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: every line is written through appendThreadLine, which
// stamps it with the actor this code runs as (actor.mjs actorNow), so no writer names who acted itself. options are
// files.mjs appendLine's.
export const appendThreadLine = (file, line, options) => appendLine(file, { ...line, actor: actorNow() }, options);
const checkThreadKey = async (site, key) => (String(key).startsWith('ask:') ? checkAsk(site, key.slice(4), 'the ask') : loadItem(site, key));
// A status line of a kind in hub-lines.mjs HUB_LINES, its words from inputs; a fault line freshens the queued push.
// A ticket line's inputs carry the url of the ticket's issue, which the line keeps as ticket {id, url} for the thread to link.
// questions: the ids a questions-added line holds, which colour it (domain.mjs threadOf).
// → {line, lines for the CLI to print}
// wait, on a wait line (hub-lines.mjs WAIT_LINES), is {for: the card it waits on, retry}, kept for its live line (domain.mjs builderOf).
export async function appendStatus(site, key, kind, inputs = {}, { link, questions, pid, wait, run } = {}) {
  needSite(site);
  await checkThreadKey(site, key);
  // run: the started time of the agent record the line belongs to, which folds it into that run's row.
  // refs: the PRs, issues and tickets the line names, which its text holds as {refN} (hub-lines.mjs hubLine).
  const { text, refs } = hubLine(kind, inputs);
  const ticket = isRef(inputs.ticket) ? longForm(inputs.ticket) : inputs.ticket;
  const line = { ts: new Date().toISOString(), who: 'claude', kind: HUB, line: kind, ...(run ? { run } : {}), text, ...(refs.length ? { refs } : {}), ...(detailOf(kind, inputs) ? { detail: detailOf(kind, inputs) } : {}), ...(link ? { link } : {}), ...(inputs.url ? { ticket: { id: ticket, url: inputs.url } } : {}), ...(questions ? { questions } : {}), ...(pid ? { pid } : {}), ...(wait ? { waitFor: wait.for, ...(wait.retry ? { retry: true } : {}) } : {}) };
  await appendThreadLine(threadFile(site, key), line);
  return { line, lines: hubLineOf(line).fault ? await freshenPush(site, key, fillRefs(text, refs)) : [] };
}
// docs/adr/2026-12-07-2300-a-hold-or-skip-writes-a-line-when-it-starts-and-when-it-ends.md
// A hold's start line (HOLD_STARTS) is written when none stands open on the task or the newest open one reads other
// words; its end line when one stands open. The thread's newest hold line says which, so a pass that finds the same
// hold again writes nothing. → the line as appendStatus gives it, or null when nothing changed.
const HOLD_STARTS = ['held', 'planner-held', 'host-busy'];
const newestHold = async (site, key) => (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === HUB && (HOLD_STARTS.includes(m.line) || m.line === 'held-ended')).pop();
export async function appendHold(site, key, kind, inputs = {}) {
  const last = await newestHold(site, key);
  if (last && last.line !== 'held-ended' && last.text === hubText(kind, inputs)) return null;
  return appendStatus(site, key, kind, inputs);
}
export async function appendHoldEnd(site, key) {
  if (!HOLD_STARTS.includes((await newestHold(site, key))?.line)) return null;
  return appendStatus(site, key, 'held-ended');
}
// The end of the wait whose wait line is stamped `of` (hub-lines.mjs WAIT_OVER).
export async function appendWaitOver(site, key, of) {
  needSite(site);
  await checkThreadKey(site, key);
  await appendThreadLine(threadFile(site, key), { ts: new Date().toISOString(), who: 'claude', kind: WAIT_OVER, of });
}
// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md
// A call the code made on its own that names card key ({call, result, reason, inputs}, as the audit log took it), as a
// data-only record on its thread: {ts, kind: AUDIT, call, result, reason, inputs, actor}, with no who, since no one
// speaks it. A record is written when its call's outcome changes: while the call's newest record on the card reads
// the same result and reason, a repeat writes nothing. once: false writes every call however alike, as a denial's.
// Nothing draws a record, so the page isn't told.
export async function appendRecord(site, key, { call, result, reason, inputs }, { now = new Date(), once = true } = {}) {
  const file = threadFile(site, key);
  const last = once && (await readLog(file)).findLast((m) => m.kind === AUDIT && m.call === call);
  if (last && last.result === result && last.reason === reason) return;
  await appendThreadLine(file, { ts: now.toISOString(), kind: AUDIT, call, result, reason, inputs }, { told: false });
}
export const readRecords = async (site, key) => (await readLog(threadFile(site, key))).filter((m) => m.kind === AUDIT);
// The one reader of a thread file for everything that reads it as speech, status and state: its lines without the
// data-only RECORDS, which carry no who, each wait line a wait's end names marked over (hub-lines.mjs waitsOver). Only
// readRecords, appendRecord and a thread's move read the file whole.
export async function readThreadLog(file) {
  const all = await readLog(file);
  const ended = new Set(all.filter((m) => m.kind === WAIT_OVER).map((m) => m.of));
  return all.filter((m) => !RECORDS.includes(m.kind)).map((m) => (ended.has(m.ts) ? { ...m, over: true } : m));
}
// The line a resumed builder posts, "Builder resumed", when something else came after the builder's section: a plain
// message on the thread or an owner event on the card, newer than the newest status or hub line (the builder's, the
// lander's, the board's). Resumes in a row, or right after the builder, post none.
export async function appendBuilderResumed(site, key) {
  const lines = await readThreadLog(threadFile(site, key));
  const events = (await readEvents(site)).filter((e) => e.data?.key === key && ITEM_EVENTS.includes(e.kind));
  const section = lines.filter((m) => m.kind === 'status' || m.kind === HUB).map((m) => String(m.ts)).sort().pop() ?? '';
  const other = [...lines.filter((m) => !m.kind && !m.command), ...events].map((m) => String(m.ts));
  if (other.some((ts) => ts > section)) await appendStatus(site, key, 'builder-resumed');
}
// key is <file>/<id>, or ask:<event id> for an ask's thread.
// A message holds at most MESSAGE_LIMIT characters; a longer one is refused for the orchestrator to rewrite shorter or
// move into a page it links. A comment brought in from GitHub or Slack is kept whole.
// script: a file whose text the message offers for the owner to run on a work card
// (docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md), stored whole on the line with
// its id, hash, and the host and user the board server runs it as.
// refs are the agent's --ref values, kept on the line, whose text keeps their {refN} placeholders
// (docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md).
export async function appendMessage(site, key, { text: body, refs, link, log, who = 'claude', via, close, implement, script: scriptFile }) {
  needSite(site);
  if (close && implement) fail('thread takes --implement or --close, not both');
  if ((close || implement) && (who !== 'claude' || via !== undefined)) fail(`thread --${close ? 'close' : 'implement'} is the orchestrator marking a task: it takes no --who or --via`);
  if (scriptFile !== undefined && (who !== 'claude' || via !== undefined)) fail("--script is the orchestrator's offer: it takes no --who or --via");
  if (scriptFile !== undefined && String(key).startsWith('ask:')) fail('--script goes on a task: name it <file>/<id>');
  await checkThreadKey(site, key);
  if (!/^[^\n]{1,40}$/.test(who.trim())) fail('--who takes claude, love or a commenter\'s name');
  if (via !== undefined && !VIA.includes(via)) fail(`--via takes ${VIA.join(' or ')}`);
  // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: a line in another's name is only a comment brought in
  // from where it was written; the owner's words on the board are their own messages, which the orchestrator quotes.
  if (who.trim() !== 'claude' && via === undefined) fail(`--who ${who.trim()} names the author of a comment brought in, so it takes --via ${VIA.join(', ')}: write the owner's words into your own message, quoted, never in their name`);
  const words = via === undefined ? messageText(body) : text(body, '--text');
  const script = scriptFile === undefined ? undefined : scriptOf(scriptFile);
  const page = optional(link, (v) => pageUrl(v, '--link'));
  if (page !== undefined) await pageServed(site, page, '--link');
  const file = threadFile(site, key);
  if (page !== undefined && VISUAL_PAGE.test(page)) {
    const shown = page.replace(/[?#].*$/, '');
    if ((await readThreadLog(file)).some((m) => m.link?.replace(/[?#].*$/, '') === shown)) fail(`--link names ${shown}, which is already in ${key}'s thread as a line: put it in the questions' url only`);
  }
  const line = { ts: new Date().toISOString(), who: who.trim(), text: words, ...(refs?.length ? { refs } : {}), link: page, log, via, script };
  if (close) await refuseCloseWhileAsking(site, key);
  if (close || implement) await markWaiting(site, key, close ? 'close' : 'implement');
  await appendThreadLine(file, line);
  return { file, lines: line.who === 'claude' && !via ? await freshenPush(site, key, fillRefs(line.text, line.refs)) : [] };
}
// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: the words and the flag
// agree. The orchestrator's reply or thread line asking the owner to tap Implement is refused without --implement, and
// one asking them to tap Done without --close: the flag marks the card, so the board owes the tap and pushes it.
const TAP_WORDS = /\btap\s+(implement|done)\b/i;
export function refuseUnflaggedTap(words, { implement, close }) {
  const asked = TAP_WORDS.exec(String(words ?? ''))?.[1];
  if (!asked) return;
  const flag = asked.toLowerCase() === 'implement' ? 'implement' : 'close';
  if (!(flag === 'implement' ? implement : close)) fail(`the text asks the owner to tap ${asked}: pass --${flag}, which marks the task so its card owes that tap, or reword it`);
}
function scriptOf(file) {
  const body = readFileSync(String(file), 'utf8');
  if (!body.trim()) fail(`--script ${file} is empty: offer the script the owner should run`);
  if (body.length > SCRIPT_LIMIT) fail(`--script runs to ${body.length} characters, past a script's ${SCRIPT_LIMIT}: offer a shorter one`);
  return { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, body, sha: scriptSha(body), ...runsAs() };
}
// The script offer id on card key as the board reads it (domain.mjs scriptStateOf): {offer: the line's script, state}.
export async function readScriptOffer(site, key, id) {
  const offers = (await readThreadLog(threadFile(site, key))).filter((m) => m.script);
  const offer = offers.find((m) => m.script.id === id)?.script;
  if (!offer) fail(`${key} has no script ${id}`);
  const events = (await readEvents(site)).filter((e) => e.data?.key === key && e.data?.id === id);
  return { offer, state: scriptStateOf(offer, events, offers.at(-1).script.id).state };
}
// Closing card key declines the offer still waiting on its Run (the card's newest, never run or declined), so a Done
// card never asks for a run. A script offered after the close waits again.
async function declineWaitingScript(site, key) {
  const offers = (await readThreadLog(threadFile(site, key))).filter((m) => m.script);
  if (!offers.length) return;
  const id = offers.at(-1).script.id;
  const { state } = await readScriptOffer(site, key, id);
  if (state !== 'waiting') return;
  await appendEvent(boardTarget(site), SCRIPT_EVENTS.decline, { key, id });
  await appendCommand(site, key, { command: 'script-declined', text: 'Declined the script: the task closed' });
}
// A finished run of script id on card key ({exit, output, timedOut, ms}) as its script-result event, through the board
// server so it wakes the watcher (hub/boards.mjs appendEvent).
export async function recordScriptResult(site, key, id, result) {
  return appendEvent(boardTarget(site), SCRIPT_EVENTS.result, { key, id, ...result, log: scriptLogName(id) });
}
// A message's words, refused past MESSAGE_LIMIT, which a command checks before it changes anything.
export function messageText(body) {
  const words = text(body, '--text');
  if (words.length > MESSAGE_LIMIT) {
    fail(`--text runs to ${words.length} characters, past a message's ${MESSAGE_LIMIT}: rewrite it shorter, or put the detail in an HTML page (board.mjs visual add, or --link to a page) and link it`);
  }
  return words;
}
// command is a button's key (domain.mjs COMMANDS), which makes the line its status line; card, on a link's line, the other
// card's key, whose ref and title the thread draws when it renders (domain.mjs threadOf).
export async function appendCommand(site, key, { command, text: words = COMMANDS[command], who = 'claude', card, sendId, ts = new Date().toISOString() }) {
  const line = { ts, who, command, text: words, ...(sendId ? { sendId } : {}), ...(card ? { card } : {}) };
  await appendThreadLine(threadFile(site, key), line);
  return { lines: [] };
}

// An ask folded into an existing work item: data/ask-links.json ({links: {<ask event id>: <file>/<id>}}) names the item,
// whose thread then holds the ask, marked moved, and one summary line; the ask has no card of its own
// (docs/adr/2026-10-29-1639-the-plus-makes-a-new-card.md).
export const askLinksFile = (site) => path.join(site, 'data', 'ask-links.json');
export async function readAskLinks(site) {
  return (await readJSON(askLinksFile(site), {})).links || {};
}

// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
// A card's thread as the page shows it, read from the board's files: the card's thread lines with the owner's messages
// and answers, and the asks it came from or folded in (domain.mjs threadOf). The owner's words live in the events log
// and are copied nowhere else.
async function cardThread(site, key) {
  const { item } = await loadItem(site, key);
  const links = await readAskLinks(site);
  const moved = Object.entries(links).filter(([, k]) => k === key).map(([id]) => id);
  const askIds = [item.from_ask, ...moved].filter(Boolean);
  const keys = new Set([key, ...askIds.map((id) => `ask:${id}`)]);
  const owner = await readJSON(ownerFile(site), { items: [] });
  const asked = new Set((owner.items || []).filter((q) => q.topic === `item:${key}`).map((q) => q.id));
  const events = (await shownEvents(site)).filter((e) => (keys.has(e.data?.key) && ITEM_EVENTS.includes(e.kind))
    || (e.kind === 'owner-answer' && asked.has(e.data?.id)) || (e.kind === 'ask' && askIds.includes(e.id)) || e.kind === 'ask-edited');
  const lines = (await Promise.all([...keys].map((k) => readThreadLog(threadFile(site, k))))).flat();
  return threadOf(key, { lines, events: await Promise.all(events.map((e) => withReply(site, e))), owner, noReply: item.no_reply || {}, fromAsk: item.from_ask || null, moved,
    cards: await refsOf(site, threadNames(key, lines, events)) });
}
// A card's thread in order, one {ts, who, via, text} per message and reply.
const replyText = (r) => String(r.md ?? r.html ?? JSON.stringify(r.json) ?? '').trim();
const entriesOf = (thread) => thread.flatMap((m) => [{ ts: m.ts, who: m.who, via: m.via ?? null, text: fillRefs(m.text, m.refs).trim() }, ...(m.replies || []).map((r) => ({ ts: r.at, who: 'claude', via: null, text: replyText(r) }))])
  .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
// The card's thread in order, one "<time> <who>: <text>" line per message and reply.
export async function readThread(site, key) {
  const thread = await cardThread(site, key);
  // Reading the owner's words here hands them over, as inbox read does: a line written after this read answers them.
  // An external session's read hands nothing over: the words still wait on the orchestrator.
  if (!externalRead()) await markDelivered(site, thread.filter((m) => m.who === 'love' && m.eventId).map((m) => m.eventId));
  return entriesOf(thread).map((m) => `${m.ts} ${m.who}: ${m.text}`);
}
// [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)
// The card's thread in order as readThread reads it, {ts, who, via, text} each, handing nothing over: what the hub's
// Linear mirror copies (tickets/linear-comments.mjs).
export const threadEntries = async (site, key) => entriesOf(await cardThread(site, key));

// docs/adr/2026-12-04-2350-a-slack-reply-draws-only-on-its-own-task.md
// The words of card key's ask and thread: its messages and the replies to them, without the lines the board writes
// itself, which name other tasks.
const BOARD_LINES = ['hub', 'status', 'command', 'ask-link', MOVE];
export async function threadWords(site, key) {
  return (await cardThread(site, key)).filter((m) => !BOARD_LINES.includes(m.kind))
    .flatMap((m) => [m.text, ...(m.answers || [m]).flatMap((a) => (a.replies || []).map((r) => r.md))]).filter(Boolean);
}

// docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md
// The refs of the archived cards among keys, by tickets, the board's ticket source: {<key>: <ref>}. The archive is read
// at each call, and only when keys holds one, since a land or an archiving pass writes it under a running server. A
// command with no site (a wave file's builder) has no archive.
export async function archivedRefs(site, keys, tickets) {
  const want = new Set(keys);
  if (!site || !want.size) return {};
  return Object.fromEntries((await readArchive(site)).filter((a) => want.has(a.key)).map((a) => [a.key, refOf(null, a.item, tickets)]));
}
// Each <file>/<id> key's ref, wherever its card is: {key: {ref}} from the live card, else the archived one
// (archivedRefs). A key on neither is left out, and reads by its stored id (domain.mjs keyRef).
export async function refsOf(site, keys) {
  const { tickets } = settingsOf(await boardConfig(site));
  const want = new Set(keys);
  const refs = new Map();
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const it of Array.isArray(itemFile?.items) ? itemFile.items : []) {
      const key = `${source.slug}/${it.id}`;
      if (want.has(key)) refs.set(key, { ref: refOf(itemFile, it, tickets) });
    }
  }
  for (const [key, ref] of Object.entries(await archivedRefs(site, [...want].filter((k) => !refs.has(k)), tickets))) refs.set(key, { ref });
  return refs;
}

// A card as the board labels it, for the one-line summaries board/bin/board.mjs and bin/wait-events.mjs print: a work
// item by its ref, an ask (ask:<event id>) by the card it became or was folded into, else "task <id>",
// the owner's word for an ask (CONTEXT.md New task).
export async function cardName(site, key) {
  const ask = /^ask:(.+)$/.exec(key)?.[1];
  if (ask === undefined) return /^[^/\s]+\/[^/\s]+$/.test(key) ? keyRef(key, await refsOf(site, [key])) : key;
  const { tickets } = settingsOf(await boardConfig(site));
  const sources = await itemSources(site);
  const folded = site ? routeRecord(await readAskLinks(site), ask) : undefined;
  if (folded) return cardName(site, folded);
  for (const s of sources) {
    const itemFile = await readJSON(s.file, null);
    const it = (Array.isArray(itemFile?.items) ? itemFile.items : []).find((i) => i.from_ask === ask);
    if (it) return refOf(itemFile, it, tickets);
  }
  return `task ${ask}`;
}

// The card an event in data/events.jsonl belongs to (cardName), or "the <kind> event" for one about no card.
export async function eventCard(site, eventId) {
  const e = (await readEvents(site)).find((x) => x.id === eventId);
  if (e?.kind === 'ask') return cardName(site, `ask:${eventId}`);
  if (typeof e?.data?.key === 'string') return cardName(site, e.data.key);
  return `the ${e?.kind} event`;
}

// docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md
// The card ask eventId became, {source, itemFile, item, key}, or null.
export async function askCardOf(site, eventId) {
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    const item = (Array.isArray(itemFile?.items) ? itemFile.items : []).find((i) => i.from_ask === eventId);
    if (item) return { source, itemFile, item, key: `${source.slug}/${item.id}` };
  }
  return null;
}
// docs/adr/2026-11-22-2200-a-folded-slack-ask-keeps-its-thread-as-a-reply-target.md
// The task an ask belongs to, {key, item, folded}: the card it became, or the task it was folded into (data/ask-links.json),
// whose folded is true; null when it has neither.
export async function askTaskOf(site, eventId) {
  const card = await askCardOf(site, eventId);
  if (card) return { key: card.key, item: card.item, folded: false };
  const key = routeRecord(await readAskLinks(site), eventId);
  return key ? { key, item: (await loadItem(site, key)).item, folded: true } : null;
}
// → the thread line a session's card run writes once the hub starts it; refuses words the owner didn't write here.
export async function askedGate(site, key, asked) {
  needSite(site);
  if (asked === undefined) fail(`only the owner's Serve / Build and the hub's Auto-build start a task run; pass --asked "<the owner's words>" quoting where the owner asked for ${key}'s run`);
  return `Running at the owner's ask: "${await ownerQuote(site, asked, '--asked')}"`;
}

export async function checkAsk(site, eventId, name = '--from-ask') {
  domId(eventId, name);
  const known = (await readEvents(needSite(site))).some((e) => e.id === eventId && e.kind === 'ask');
  return known ? eventId : fail(`no ask "${eventId}" in this site's data/events.jsonl`);
}

// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// A card's stored lane (todo, progress, review, done), written only here, with lane_at; a move to Done writes closed_at
// and a move out of it reopened_at, which the next move to Done clears; a move to Done drops the briefs it still owes.
// docs/adr/2026-11-11-1200-every-lane-has-phases.md: the card's phase in the lane is written with it (setPhase), phase
// when given, else what the move says: a card coming back to Todo from another lane is ready, as a build left it, one
// staying in Todo keeps its phase, a build's start reads reading, a close merged when one of its PRs merged or it landed
// (landed) and closed otherwise, and In Review's waits for the board's settle pass (domain.mjs movesOf). → the lane it
// left, undefined for a card never placed.
export function placeIn(item, to, now = new Date().toISOString(), phase = movedPhase(item, to)) {
  if (!LANES[to]) throw new Error(`no lane "${to}"`);
  const from = item.lane;
  setPhase(item, to, phase);
  item.lane = to;
  item.lane_at = now;
  if (to === 'done') { if (from !== 'done') item.last_reopened_at = item.reopened_at; item.closed_at = now; delete item.reopened_at; delete item.nothing_landed_at; dropOwed(item); }
  else if (from === 'done') { item.reopened_at = now; delete item.owner_closed; }
  return from;
}
function movedPhase(item, to, landed = false) {
  if (to === 'todo') return leftTodo(item) ? 'ready' : item.phase ?? null;
  if (to === 'progress') return 'reading';
  if (to === 'done') return landed || storedPRs(item).some((p) => p.merged_at) ? 'merged' : 'closed';
  return null;
}
// A card's phase in lane `to`, one of that lane's PHASES; null takes it off, which a new Todo card reads as new.
function setPhase(item, to, phase) {
  if (phase !== null && !PHASES[to].includes(phase)) throw new Error(`no ${LANES[to]} phase "${phase}"`);
  if (phase === null) delete item.phase; else item.phase = phase;
}
// Moves the card at key to lane `to`, with why as a move line in its thread, and phase as its phase there, unless it is
// there already. A card's first placement writes no line, and nor does a phase change within its lane. → the line, or
// null. snapshot, the lane and phase the move was made from ({lane, phase}), skips the move when the file
// reads another: a tap made since the board was built stands, and the next settle builds from it
// (docs/adr/2026-11-09-2100-a-settle-move-never-undoes-a-tap-made-after-its-snapshot.md). The file is read, checked and
// written under its lock, so a tap written while the move waited for the lock is the one it checks
// (docs/adr/2026-11-09-2230-a-settle-move-checks-its-snapshot-under-the-item-files-lock.md).
export async function moveCard(site, key, to, why, phase, snapshot) {
  const { source } = await loadItem(site, key);
  const { id } = parseKey(key);
  const now = new Date().toISOString();
  const moved = await withFileLock(source.file, async () => {
    const itemFile = JSON.parse(await fs.readFile(source.file, 'utf8'));
    const item = itemFile.items.find((it) => it.id === id) || fail(`item file "${source.slug}" has no item "${id}"`);
    if (snapshot && ((item.lane ?? null) !== snapshot.lane || (item.phase ?? null) !== snapshot.phase)) return false;
    if (item.lane === to && (phase === undefined || (item.phase ?? null) === phase)) return false;
    let from;
    if (item.lane === to) setPhase(item, to, phase);
    else from = placeIn(item, to, now, phase);
    await replace(source.file, JSON.stringify(itemFile, null, 2) + '\n');
    // A phase change within the lane and a first placement write no line.
    return from !== undefined;
  });
  if (!moved) return null;
  const line = { ts: now, who: 'claude', kind: MOVE, text: `Moved to ${LANES[to]}: ${text(why, 'why')}` };
  await appendThreadLine(threadFile(site, key), line);
  return line.text;
}
// docs/adr/2026-11-17-2200-card-state-comes-from-one-snapshot-reader.md: the card at key as the board draws it
// (snapshot.mjs builtCards), its lane, blockedBy and finished, one in the archive brought back first (loadItem).
export async function shownCard(site, key) {
  await loadItem(site, key);
  return (await builtCards(site)).get(key);
}
// Whether another open card on the board carries ticket.
async function sharedOpen(site, key, ticket) {
  if (!ticket) return false;
  const open = await openKeys(site);
  for (const s of await itemSources(site)) {
    for (const it of (await readJSON(s.file, null))?.items || []) {
      const own = `${s.slug}/${it.id}`;
      if (own !== key && it.ticket === ticket && open.has(own)) return true;
    }
  }
  return false;
}
// The keys of the open cards the board draws: not finished (domain.mjs workItem's finished).
export const openKeys = async (site) => new Set([...(await builtCards(site)).values()].filter((c) => !c.finished).map((c) => c.key));
// Whether the card has left Todo: it is stored in another lane. A command writing the card's stored lane reads it; a
// guard on the lane reads the card's (shownCard).
export const leftTodo = (item) => Boolean(item?.lane) && item.lane !== 'todo';
// docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md, docs/adr/2026-11-07-0700-staging-then-ready.md,
// docs/adr/2026-11-11-1200-every-lane-has-phases.md, docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md: a Todo
// card's phase. Staging is the board's alone, set on an owner action; --phase takes the rest. --state was its name
// before every lane had phases.
const AGENT_PHASES = ['ready', 'discussing', 'grilling', 'prototyping', 'researching'];
const AGENT_PHASE_LIST = 'ready, discussing, grilling, prototyping or researching';
// The phases a planner works the card in.
const PLANNED = Object.values(PLANNER_PHASE);
function checkPhase(phase, state) {
  if (state !== undefined) fail(`--state is now --phase: pass --phase ${AGENT_PHASES.includes(state) ? state : AGENT_PHASE_LIST}`);
  if (phase === 'staging') fail(`--phase staging is set by the board, on an owner action, or with --parent --split on item add for a split of a staged task; pass ${AGENT_PHASE_LIST}`);
  if (phase !== undefined && !AGENT_PHASES.includes(phase)) fail(`--phase takes ${AGENT_PHASE_LIST}`);
}
const FROM_ASK_PHASE = '--from-ask files a task, which reads New until it has a phase: pass --phase discussing, grilling, prototyping or researching, or --blocked to file it for later';
const NOT_STAGED = "a task goes ready only from staging, which the board sets on the owner's Implement or Reply";
// A Next asking the owner to mark the card ready ("Mark ready", "mark it ready").
const ASKS_READY = /^mark (?:it |this |the (?:task|card) )?ready\b/i;
// docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md: each --pr adds a PR, owner/repo#n or a bare number in the
// board's repo (repo), to the card's list; one it already holds stays as it is. An older pr: <n> moves into the list.
function addPRs(item, refs, repo) {
  const added = [].concat(refs).map((ref) => parsePRRef(ref) || fail(`--pr takes a PR number or owner/repo#<n>, not "${ref}"`));
  const same = (a, b) => a.number === b.number && (a.repo || repo || null) === (b.repo || repo || null);
  const list = storedPRs(item);
  for (const p of added) if (!list.some((q) => same(q, p))) list.push(p);
  delete item.pr;
  item.prs = list;
}
export const depKey =(slug, dep) => (String(dep).includes('/') ? String(dep) : `${slug}/${dep}`);
// A dep is a card, by key or by bare id in item file slug, or one outside the board (deps.mjs). → the keys of the cards
// on this board deps waits on
export const depCards = (slug, deps) => [...new Set((deps || []).filter((d) => !outside(d)).map((d) => depKey(slug, d)))];
// The names of what blocks built card from starting: each dep it waits on, then its blocked-until condition.
export const blockerNames = (card) => [...card.blockedBy.map((d) => d.ref), ...(card.blockedUntil ? [card.blockedUntil] : [])];
// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: a card In Progress is one started with
// none of a PR, a pushed branch or a held Merge, which keep it In Review: a build runs on it, or its build handed back.
// finished is the built card's.
const inProgress = (item, records, finished) => !hasPR(item) && !item.pushed && !item.merge_ready && !finished
  && (Boolean(handedBackAt(records)) || records.some((r) => r?.started && !r.done && builds(r)));
// → the keys of the open cards waiting on key that nothing blocks now: no dep they wait on, no condition and no owner's block.
async function unblockedBy(site, key) {
  return [...(await builtCards(site)).values()]
    .filter((c) => !c.finished && !c.blocked && c.blockers.some((d) => d.key === key)).map((c) => c.key);
}

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md: splitInto for card key, closing as a split: a comma
// list of cards (deps entries), none of them key. → {entries: each card's full key, words: what it split into, "#a, #b",
// waiters: the keys of the open cards with a dep on key}. It refuses a waiter that is one of the cards it splits into,
// which would wait on itself.
async function splitPlan(site, key, splitInto) {
  const slug = parseKey(key).file;
  const entries = depCards(slug, await depList(site, slug, splitInto));
  if (!entries.length) fail('a split close takes the tasks the split filed, <id>,<file>/<id>');
  if (entries.includes(key)) fail(`${key} can't be split into itself`);
  const words = await Promise.all(entries.map((d) => cardName(site, d)));
  const waiters = [];
  const open = await openKeys(site);
  for (const s of await itemSources(site)) {
    for (const it of (await readJSON(s.file, null))?.items || []) {
      const own = `${s.slug}/${it.id}`;
      if (!open.has(own) || !(it.deps || []).some((d) => depKey(s.slug, d) === key)) continue;
      if (entries.includes(own)) fail(`${own} waits on ${key} and is one of the tasks it splits into, so it would wait on itself`);
      waiters.push(own);
    }
  }
  return { entries, words: words.join(', '), waiters };
}

// Each waiter of the split card key (splitPlan) trades its dep on key for the split's entries, each card entry by bare id
// in the waiter's own item file, and gets a line in its thread.
async function moveWaiters(site, key, { entries, words, waiters }) {
  for (const s of await itemSources(site)) {
    const mine = waiters.filter((w) => parseKey(w).file === s.slug);
    if (!mine.length) continue;
    const itemFile = await readJSON(s.file, null);
    for (const it of itemFile.items.filter((x) => mine.includes(`${s.slug}/${x.id}`))) {
      const moved = entries.map((d) => (parseKey(d).file === s.slug ? parseKey(d).id : d));
      it.deps = [...new Set([...it.deps.filter((d) => depKey(s.slug, d) !== key), ...moved])];
    }
    await writeJSON(s.file, itemFile);
  }
  const card = await cardName(site, key);
  for (const w of waiters) await appendStatus(site, w, 'split-moved', { card, to: words });
}

// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
// The one step every way a block ends goes through, once nothing blocks the card: a blocker landing or closing, its
// blocked-until cleared, its blockers edited, the owner's Unblock or a timed block running out. ts is the line that
// says how it ended. It records unblocked_at, from which the waits the block held are owed
// (docs/adr/2026-11-17-2028-a-wait-a-block-held-is-owed-from-the-blocks-end.md, domain.mjs orchestratorWaitsOf), and
// raises card-unblocked {key, until?}. What moves on its own then moves: a staged card's staging wait brings it back to
// the orchestrator, a paused build resumes (domain.mjs pauseWork) and a verified build lands (landSkipOf); anything
// else past Todo opens the unblocked wait. closedBy, the name of a blocker that closed without landing, is kept as
// unblock_check, so that wait asks whether the task still applies, in any lane.
async function blockEnded(site, key, ts, { closedBy = null, until } = {}) {
  const { source, itemFile, item } = await loadItem(site, key);
  item.unblocked_at = ts;
  if (closedBy) item.unblock_check = closedBy; else delete item.unblock_check;
  await writeJSON(source.file, itemFile);
  await appendEvent({ dir: site }, 'card-unblocked', { key, ...(until ? { until } : {}) });
}

// A ready Todo card that a block now holds goes back to staging: a blocked card is never ready, and its block's end
// brings it back to the orchestrator's staging judgment. → whether it moved
function stageBlocked(item, at) {
  if (item.phase !== 'ready' || leftTodo(item)) return false;
  Object.assign(item, { phase: 'staging', staged_at: at });
  delete item.ready_at;
  delete item.ready_main;
  return true;
}

export async function checkNextDeps(site, key, item, next) {
  const mentions = new Set(next.match(/#?[\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)*/g) || []);
  const deps = new Set(depCards(parseKey(key).file, item.deps));
  const open = await openKeys(site);
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const other of itemFile?.items || []) {
      const otherKey = `${source.slug}/${other.id}`;
      if (otherKey === key || deps.has(otherKey) || !open.has(otherKey)) continue;
      const names = [other.id, refOf(itemFile, other), other.ticket].filter(Boolean).flatMap((id) => [id, `${source.slug}/${id}`]);
      if (names.some((name) => mentions.has(name))) fail(`--next names unfinished task ${otherKey}; add it with --blocked-by`);
    }
  }
}

// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-19-1500-readying-no-longer-needs-answers-copied-into-the-notes.md
// Ready means a builder can start from the card alone: it has a size and a notes file. The owner's answers stay in the
// card's thread, which the builder reads, so the notes need not name them.
const NOTES_COMMAND = (key) => `item notes ${key} --heading "<heading>" --file <draft.md>`;
function checkSizeAndNotes(key, item) {
  const starts = 'a builder starts from it, so pass';
  if (!item.size) fail(`${key} has no size; ${starts} --size small or large with --phase ready`);
  if (!item.plan) fail(`${key} has no notes file; a builder starts from it, so add its notes with ${NOTES_COMMAND(key)} before --phase ready`);
}

// docs/adr/2026-10-29-1729-a-device-app-card-carries-an-install-link.md
// iOS installs over the air only from an itms-services:// manifest link, and Android from an https .apk.
function installOf({ install, installSha, installLabel, clearInstall }) {
  if (install === undefined) {
    if (installSha !== undefined || installLabel !== undefined) fail('--install-sha and --install-label go with --install <url>');
    return clearInstall ? null : undefined;
  }
  if (clearInstall) fail('pass --install or --clear-install, not both');
  let url;
  try { url = new URL(String(install).trim()); } catch { url = null; }
  if (!url || !['https:', 'itms-services:'].includes(url.protocol)) fail(`--install takes an https:// or itms-services:// URL, not "${install}"`);
  if (url.protocol === 'itms-services:' && !(url.searchParams.get('action') === 'download-manifest' && /^https:\/\//.test(url.searchParams.get('url') || ''))) {
    fail('--install: an itms-services:// URL needs ?action=download-manifest&url=https://…/manifest.plist');
  }
  const sha = installSha === undefined ? undefined : /^[0-9a-f]{7,40}$/i.test(installSha) ? installSha.toLowerCase() : fail(`--install-sha takes a commit sha of 7 to 40 hex digits, not "${installSha}"`);
  return { url: String(install).trim(), ...(installLabel === undefined ? {} : { label: text(installLabel, '--install-label') }), built_at: new Date().toISOString(), ...(sha ? { sha } : {}) };
}

export async function setMainInstall(site, { install, installSha }) {
  const built = installOf({ install, installSha });
  if (!built) fail('main set needs --install <url>');
  const file = path.join(needSite(site), 'data', 'main.json');
  await writeJSON(file, { install: built });
  return { file, lines: ['main install set'] };
}

// A status line's inputs naming prs, a card's stored PRs: each its ref (prRefOf), and many when there are several.
export const prsInputs = (prs, repo) => ({ prs: prs.map((p) => prRefOf(p, repo)), many: prs.length > 1 });

// docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md
// The thread line closing a card writes as its last: --text, the orchestrator's message, which a close on a site
// needs; or the board's status line, closing ([kind, inputs]) or for a merge the merged line. → {text} or {status}, or null.
function closingLine(site, key, merged, text, repo, closing) {
  if (closing) return { status: closing };
  if (merged && text === undefined) return { status: ['merged', prsInputs(merged, repo)] };
  if (text === undefined && site) fail(`closing ${key} needs its closing text, which becomes the task's last thread line`);
  return text === undefined ? null : { text };
}
// Marks each of merged [{repo?, number, at?}] that the card holds with its merge time, merged_at.
function markMerged(item, merged, repo) {
  const now = new Date().toISOString();
  const same = (a, b) => a.number === b.number && (a.repo || repo || null) === (b.repo || repo || null);
  item.prs = storedPRs(item).map((p) => {
    const m = merged.find((q) => same(p, q));
    return m && !p.merged_at ? { ...p, merged_at: m.at || now } : p;
  });
  delete item.pr;
}

const RISKS = ['low', 'medium', 'high'];
// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// → the item file, and when a dep finishes the items it unblocked as `unblocked: <key>` lines; closing (done) adds a
// `resolved: <id>` line per question it resolved (closeQuestions), and moves the card to Done. merged, a merge's close,
// is the PRs that merged [{repo?, number, at?}], each marked on the card with its merged_at. start, a build's start
// (startBuilder), moves the card to In Progress after the checks a build's start makes; handBack, builder done's with
// judgment calls, closes its open records marked handed_back for the orchestrator's check. A handover (--pr, --pushed,
// --merge-ready) moves it to In Review, and a block on a card In Progress back to Todo.
// text is the closing line (closingLine), the orchestrator's words, or closing the board's ([kind, inputs], a status
// line of hub-lines.mjs); with fromAsk text is the item's first thread line.
// ownerStep is the owner step builder done or land records, and ownerDone the owner's Done, which alone clears it
// (docs/adr/2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md). ownerClosed is
// the owner's own Done, which also clears the Next left on the card and, until a reopen, refuses another
// (docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md). check is the
// step's code check (--check "<name> <args>", "" to remove it), kept as owner_check {check, since, broken?} while the
// step remains (docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md). risk is the builder's judgment of its
// change, low, medium or high, which builder done records and the PR's Slack link shows (slack-store.mjs prLink). replyOn (--reply-on)
// is the orchestrator's reply on a card this call links or unlinks while its owner waits on that reply (replyFirst).
async function changeItem(site, key, { replyOn, risk, ticket, newTicket, status, clearStatus, done, splitInto, merged, landed, start, pulled, handBack, nothingLanded, next, clearNext, pr, pushed, base, mergeReady, ghSince, fromAsk, phase, state, block, unblock, pickUpAt, deps, blockedUntil, blockReason, parent, split: splitOfParent, related, relate, unrelate, install, installSha, installLabel, clearInstall, title, size, model, force, text: said, refs = [], closing, who, command, ownerStep, ownerDone, ownerClosed, check, finishAsk, triaged, release, landedTree, tapLine }, options) {
  if (status !== undefined || clearStatus) fail(`--status${clearStatus ? ' and --clear-status are' : ' is'} gone: a task's lane is stored and moves itself. A task ends with reply --close, which waits for the owner's Done`);
  if (merged) done = true;
  if (related !== undefined && (relate !== undefined || unrelate !== undefined)) fail('pass --related, or --relate and --unrelate, not both');
  // Staging is the board's: here, item triage keeping the owner's Implement (triageItem).
  checkPhase(triaged && phase === 'staging' ? undefined : phase, state);
  if (splitInto !== undefined && said !== undefined) fail('--split-into writes the closing line; drop --text');
  const split = splitInto === undefined ? null : await splitPlan(site, key, splitInto);
  if (split) said = `Split into ${split.words}`;
  if (fromAsk !== undefined && done) fail('--from-ask opens a task; close it in another call');
  if (said !== undefined) messageText(said);
  if (ownerStep !== undefined) text(ownerStep, '--owner-step');
  if (risk !== undefined && !RISKS.includes(risk)) fail(`--risk takes low, medium or high, not "${risk}"`);
  const spec = check === undefined || check === '' ? check : checkSpec(check);
  if (said !== undefined && fromAsk === undefined && !done && phase !== 'ready') fail('--text goes with --from-ask or --phase ready on a staging task');
  if (fromAsk !== undefined && said === undefined) fail('--from-ask needs --text "<first line>", the item\'s first thread line after the ask');
  if (next !== undefined && clearNext) fail('pass --next or --clear-next, not both');
  if (typeof next === 'string' && !next.trim()) [next, clearNext] = [undefined, true];
  const hold = holdOf({ block, unblock, pickUpAt });
  const built = installOf({ install, installSha, installLabel, clearInstall });
  if ([done, start, handBack, nothingLanded, next, clearNext, pr, pushed, base, mergeReady, ghSince, fromAsk, phase, hold, deps, blockedUntil, blockReason, parent, related, relate, unrelate, built, title, size, model, ticket, newTicket, ownerStep, check, risk].every((v) => v === undefined || v === false)) fail('nothing to set: pass --next, --clear-next, --pr, --pushed, --base, --gh-since, --from-ask, --phase, --blocked, --unblocked, --pick-up-at, --blocked-by, --blocked-until, --block-reason, --parent, --related, --relate, --unrelate, --install, --clear-install, --title, --size, --model, --ticket, --new-ticket or --check');
  const ask = fromAsk === undefined ? undefined : await checkAsk(site, fromAsk);
  if (ask) await refuseMoved(site, ask);
  if (ask) await refuseFiled(site, ask, key);
  if (ask && implementAsk(await readEvents(site), ask)) fail(IMPLEMENT_NOT_FILED(ask));
  const { source, itemFile, item } = await loadItem(site, key);
  // The card as the board draws it before this write: the guards read its lane, blockedBy and finished.
  const shown = await shownCard(site, key);
  const file = parseKey(key).file;
  const before = { parent: item.parent, deps: depCards(file, item.deps), wasNew: inIntake(item) };
  // An answered card the orchestrator sorts after all is work: it goes back to Todo in that phase.
  const backToTodo = phase !== undefined && Boolean(item.answered_at) && !item.closed_at;
  if (backToTodo) {
    delete item.answered_at;
    if (leftTodo(item)) placeIn(item, 'todo', undefined, null);
  }
  const lane = backToTodo ? 'todo' : shown.lane;
  if (phase !== undefined && lane !== 'todo') fail(`--phase sets a Todo task's phase; ${key} is ${LANES[lane]}, where the board sets it`);
  // docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: every task goes ready from staging, a Quick build
  // ask's too, which item triage stages.
  if (phase === 'ready' && !['staging', 'ready'].includes(item.phase)) fail(`${key} reads ${item.phase || 'new'}, not staging; ${NOT_STAGED}`);
  if (ask && item.from_ask && item.from_ask !== ask) fail(`${key} came from ask "${item.from_ask}", so ask "${ask}" can't be its from-ask; to fold it in: item relate-ask ${ask} ${key} --summary "<line>"`);
  // docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md
  if (ask && hold && phase !== undefined && !item.phase) fail('a task filed blocked is filed New and takes no --phase; drop --phase, or drop --blocked to file it in a phase');
  if (ask && phase === undefined && !item.phase && !hold) fail(FROM_ASK_PHASE);
  const wasFinished = shown.finished;
  if (next !== undefined && !done && item.lane === 'done' && item.owner_closed) fail(`${key} was closed by the owner's Done, so a Next can't hold it again; only their Reopen takes it back, and a Next set after that keeps it open`);
  if (split && wasFinished) fail(`${key} is already Done, so the tasks waiting on it were unblocked then; move them with item set <key> --blocked-by`);
  if (ownerStep !== undefined && wasFinished) fail(`${key} is already Done, so its ticket closed; an owner step goes on the command that finishes the task: land --owner-step, or item set --owner-step or builder done before the merge`);
  if (ownerStep !== undefined) item.owner_step = text(ownerStep, '--owner-step');
  if (ownerDone) delete item.owner_step;
  if (spec !== undefined && !item.owner_step) fail(`--check goes with an owner step, which ${key} doesn't have: pass --owner-step "<the step>" with it on builder done or land`);
  // Setting the same check again clears its broken mark and keeps when it was attached.
  if (spec) item.owner_check = { check: spec, since: item.owner_check?.check === spec ? item.owner_check.since : new Date().toISOString() };
  if (spec === '' || !item.owner_step) delete item.owner_check;
  const records = await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readJSON(f, null)));
  // docs/adr/2026-11-12-2300-a-finished-ask-waits-in-todo-with-an-orange-close.md: nothing landed for an ask no build
  // ran on, so the board's close of it (item split's) is refused; it waits in Todo for the owner's Done (reply --close).
  if (finishAsk && done && item.from_ask && !merged && !landed && !ownerDone && !closing && !split && !wasFinished
    && !records.some((r) => r && builds(r)) && !item.branch && !hasPR(item) && !item.pushed && !item.merge_ready) {
    fail(`${key} is an ask no build ran on, so nothing landed to mark Done; post the answer with reply ${key} --text "<answer>" --close (or thread ${key} --close) and it waits in Todo for the owner's Done`);
  }
  const owedBefore = owesNext(item, records);
  if (title !== undefined) item.title = cardTitle(title);
  setBuildChoice(item, { size, model });
  if (risk !== undefined) item.risk = risk;
  if (deps !== undefined) {
    const blockers = await blockerList(site, file, deps, item);
    await refuseCircles(site, key, depCards(file, blockers.list).filter((k) => !before.deps.includes(k)));
    setBlockers(item, blockers);
  }
  // docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md: a block waits on cards (deps) or a condition,
  // with one reason for either, which goes when the block does. lifted: the condition this call cleared, if any.
  const lifted = blockedUntil === '' ? item.blocked_until : undefined;
  if (blockedUntil !== undefined) {
    if (blockedUntil === '') delete item.blocked_until; else item.blocked_until = text(blockedUntil, '--blocked-until');
  }
  if (blockReason) {
    if (!item.deps?.length && !item.blocked_until) fail('--block-reason goes with a block: --blocked-by or --blocked-until');
    item.block_reason = text(blockReason, '--block-reason');
  }
  if (blockReason === '' || (!item.deps?.length && !item.blocked_until)) delete item.block_reason;
  if (parent !== undefined) {
    const to = await parentKey(site, parseKey(key).file, key, parent);
    if (to) item.parent = to; else delete item.parent;
  }
  // docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md: a split child keeps the answers its parent's grill got.
  if (splitOfParent && !item.parent) fail(SPLIT_NEEDS_PARENT);
  if (splitOfParent) await copyGates(site, item);
  const linked = parent !== undefined || related !== undefined || relate !== undefined || unrelate !== undefined ? await linksOf(site, key) : null;
  let unlink = related === undefined ? null : await setRelated(site, key, item, related);
  const relating = relate === undefined ? [] : await relatedKeys(site, key, relate, '--relate');
  if (relate !== undefined) item.related = [...new Set([...(item.related || []).map((r) => depKey(file, r)), ...relating])];
  const unrelating = unrelate === undefined ? [] : await relatedKeys(site, key, unrelate, '--unrelate');
  if (unrelate !== undefined) unlink = await unrelateCards(site, key, item, unrelating);
  // The cards that get a line from this call: each it links or unlinks, and, as it leaves New, the ones its held
  // Related to lines go to (postHeldLinks).
  const relatedBefore = [...linked?.related || []];
  const relatedAfter = related !== undefined ? (item.related || []).map((r) => depKey(file, r)) : [...relatedBefore.filter((k) => !unrelating.includes(k)), ...relating];
  // The owner's tap (blockItem) writes its own line (tapLine) where the orchestrator's reply would go: the owner's
  // edit waits on no reply of the orchestrator's.
  const writeReply = tapLine ? () => appendCommand(site, key, tapLine) : await replyFirst(site, [
    ...relatedAfter.filter((k) => !relatedBefore.includes(k)), ...relatedBefore.filter((k) => !relatedAfter.includes(k)),
    ...(item.parent && item.parent !== before.parent ? [item.parent] : []),
    ...depCards(file, item.deps).filter((k) => !before.deps.includes(k)),
    ...(before.wasNew && phase !== undefined ? (await linksOf(site, key)).related : []),
  ], replyOn);
  if (hold !== undefined) setHold(item, hold);
  if (start && item.held) {
    fail(item.pick_up_at ? `${key} is blocked until ${item.pick_up_at}, when the board unblocks it; start it early only with item set ${key} --unblocked`
      : `${key} is blocked by the owner; start it only once they unblock it, with item set ${key} --unblocked`);
  }
  const handover = pr !== undefined || pushed !== undefined || mergeReady !== undefined;
  // A closed card is never still blocked by the owner. Past Todo the owner's block holds what any block holds.
  if (done) clearHold(item);
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: what blocks
  // the card once this call's blockers are written (blockWordsOf's words), which refuses ready and sends a ready card
  // back to staging.
  const openDeps = (deps !== undefined || blockedUntil !== undefined || hold !== undefined || phase === 'ready') && !done
    ? depCards(file, item.deps).filter(((open) => (k) => open.has(k))(site ? await openKeys(site) : new Set())) : null;
  const waitsOn = openDeps && [...await Promise.all(openDeps.map((k) => cardName(site, k))), ...openOutside(item)];
  const blockedNow = openDeps && [item.held && 'by the owner', waitsOn.length && `by ${waitsOn.join(', ')}`,
    item.blocked_until && `until ${item.blocked_until}`].filter(Boolean).join(' and ');
  if (phase === 'ready' && blockedNow) fail(`${key} is blocked ${blockedNow}, so it stays staged; when the block ends its staging wait brings it back to you`);
  const staged = blockedNow && phase === undefined && stageBlocked(item, new Date().toISOString());
  if (start) {
    const blockers = shown.blockedBy.map((d) => d.key);
    if (blockers.length) fail(`${key} is blocked by ${blockers.join(', ')}; start it once ${blockers.length === 1 ? 'that is' : 'those are'} done`);
    if (item.blocked_until) fail(`${key} is blocked until ${item.blocked_until}; start it once that holds and the block is cleared with --blocked-until ""`);
  }
  const unpicked = start && site ? await unpickedPrototype(site, key) : null;
  if (unpicked) fail(`${key} has no take picked: the owner's answer to ${unpicked.id} picks none${unpicked.note ? ` ("${clip(unpicked.note)}")` : ''}, so it prototypes again: draw the next round from that note, or grill when the note asks a question, and build once a take is picked`);
  const resolve = done ? await closeQuestions(site, key, 'close', force) : async () => [];
  const lastLine = done ?closingLine(site, key, merged, said, boardRepoOf(site, itemFile), closing) : null;
  if (merged) markMerged(item, merged, boardRepoOf(site, itemFile));
  // docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md: a close clears the Next the card had
  // while it was open, as the owner's own Done does one left on it since.
  if (clearNext || (done && (item.lane !== 'done' || ownerClosed))) { delete item.next; delete item.next_at; delete item.next_on_questions; }
  if (ownerClosed) item.owner_closed = true;
  if (next !== undefined) {
    setNext(item, next, await hasOpenQuestion(site, key));
    await checkNextDeps(site, key, item, item.next);
  }
  // A build starting acts on whatever a Next set during the card's questions waited on.
  if (start && next === undefined && item.next_on_questions) { delete item.next; delete item.next_at; delete item.next_on_questions; }
  // The In Review lane sorts by this first arrival, which no later PR, push, merge-ready, tap or land rewrites.
  if ((handover || nothingLanded) && !item.review_since) item.review_since = new Date().toISOString();
  // docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md: since when the card has waited
  // for the owner's Done on a build that landed nothing; a close (placeIn) or the next build's start ends it.
  if (nothingLanded) { item.nothing_landed_at = new Date().toISOString(); delete item.merge_ready; }
  if (start) delete item.nothing_landed_at;
  if (pr !== undefined) addPRs(item, pr, boardRepoOf(site, itemFile));
  // docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md
  if (pushed !== undefined) {
    if (!listBoards().find((b) => samePath(b.dir, needSite(site)))?.remote) fail('--pushed is for a board whose repo is a plain git remote; on GitHub, open a PR and pass --pr');
    if (hasPR(item)) fail(`${key} has a PR; its PR says when it merges`);
    try { validateBranch(pushed); } catch { fail('--pushed takes the name of the branch you pushed'); }
    item.pushed = { branch: pushed, at: new Date().toISOString() };
    item.branch = pushed;
  }
  // docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md: the branch the card's PR targets, which builderRepo
  // reads for its worktree, its brief, its finish and its rebase runs.
  if (base !== undefined) {
    if (base !== '') {
      try { validateBranch(base); } catch { fail('--base takes the name of the branch its PR targets'); }
    }
    if (!builderRepo(needSite(site)).remote) fail(`--base is for a board whose finish pushes its task's branch (a PR or a remote); this board lands in its own folder`);
    if (base === '') delete item.base; else item.base = base;
  }
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a verified branch that waits for the owner's Merge.
  if (mergeReady !== undefined) {
    item.merge_ready = { branch: mergeReady, at: new Date().toISOString() };
    item.branch = mergeReady;
  }
  if (done) { delete item.merge_ready; delete item.waits_on_owner; }
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: a land that is a
  // release ({version, pkg}, finish.mjs) keeps it for the hub's watch (hub/release-watch.mjs); any other close, the
  // owner's Done or the orchestrator's, ends it.
  if (done && release) item.release = { version: release.version, tag: `v${release.version}`, ...(release.pkg ? { pkg: release.pkg } : {}), since: new Date().toISOString(), state: release.untagged ? 'untagged' : 'publishing' };
  else if (done) delete item.release;
  // docs/adr/2026-11-15-0715-a-merge-mode-done-card-shows-its-commit-as-a-badge.md: the commit a land fast-forwarded the base to.
  if (typeof landed === 'string') item.landed_sha = landed;
  if (ghSince !== undefined) {
    if (typeof ghSince !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(ghSince) || Number.isNaN(Date.parse(ghSince))) fail('--gh-since takes an ISO-8601 UTC time such as 2026-10-23T11:00:00Z');
    // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: the cursor never passes a waiting comment.
    const passed = prComments(item).find((c) => Date.parse(c.at) <= Date.parse(ghSince));
    if (passed) fail(`--gh-since ${ghSince} passes ${passed.who}'s PR comment ${passed.id}, still waiting: answer it (pr reply or pr comment --answers) or pr skip ${key} ${passed.id} --why "<reason>" first`);
    item.gh_since = ghSince;
  }
  if (ask) item.from_ask = ask;
  // docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md: ready leaves the owner nothing to decide.
  if (phase === 'ready' && site) {
    const open = (await cardQuestions(site, key)).asked.filter((q) => q.state === 'open').map((q) => q.id);
    if (open.length) fail(`${key} has ${open.length === 1 ? 'an open question' : 'open questions'} ${open.join(', ')}; it is ready once the owner has answered ${open.length === 1 ? 'it' : 'them'}`);
    checkSizeAndNotes(key, item);
    // A title builder start would refuse is caught here, when the orchestrator readies the card, not at the pull.
    const untitled = startTitleFault(key, item.title);
    if (untitled) fail(untitled);
  }
  // docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md: a staging card goes ready on
  // the orchestrator's judgment against the whole board, which --text records in its notes.
  const judged = phase === 'ready' && item.phase === 'staging' && fromAsk === undefined;
  if (judged && said === undefined) fail(`${key} goes ready from staging on your judgment: pass --text "<what you checked it against on the board>", which goes into its notes`);
  if (phase === 'ready' && !judged && said !== undefined && fromAsk === undefined && !done) fail(`${key} reads ${item.phase || 'no phase'}, not staging, so there is no judgment for --text to record`);
  const readied = phase === 'ready' && item.phase !== 'ready';
  // The orchestrator's check is the readied line's words; --from-ask's --text is a message of its own.
  const readiedLine = judged ? readiedText(fillRefs(said, refs)) : undefined;
  let left = false;
  if (phase !== undefined) {
    // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: sent from any other phase to a
    // planner's phase (grilling, prototyping, researching), or sorted into one from New, the card owes the orchestrator's
    // brief for its round, which the board launches the planner from.
    if (PLANNED.includes(phase) && item.phase !== phase) owe(item, plannerOfPhase(phase));
    left = leaveNew(item);
    item.phase = phase;
    if (phase === 'discussing') dropOwed(item, { keepAsked: triaged });
    delete item.staged_at;
    delete item.unfiled;
    delete item.filed_held;
    delete item.ready_main;
    if (phase === 'ready') item.ready_at = new Date().toISOString(); else delete item.ready_at;
    if (phase === 'staging') item.staged_at = new Date().toISOString();
    if (triaged) item.triaged = { at: new Date().toISOString(), phase };
  }
  // docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md: a Next never asks for the phase the card is in.
  if (item.phase === 'ready' && ASKS_READY.test(item.next ?? '')) fail(`${key} would read ready with Next "${item.next}", which asks for the phase it is already in; pass --next with what happens next, or --clear-next`);
  if (built) item.install = built;
  if (built === null) delete item.install;
  // docs/adr/2026-11-03-0237-an-in-progress-card-always-has-a-builder-line-or-a-next.md: a build's start goes with its record.
  // docs/adr/2026-11-19-1200-clearing-a-next-hands-the-card-to-the-restart.md: clearing a Next is the way to the restart.
  // A close, which moves the card to Done below, clears its Next and owes none.
  if (!owedBefore && !start && !done && !clearNext && owesNext(item, records)) fail(`that leaves ${key} In Progress with nothing building and no Next; pass --next "<what happens next>"`);
  // docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md: a block on a card In
  // Progress keeps it there, and asks its running build, the board's or a session's, to pause at its next stopping
  // point (requestPause); one already landing lands, since land refuses a blocked card.
  const blocking = (deps !== undefined || blockedUntil) && !done;
  // The moves this write makes (docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md): a close
  // and a block write their own lines, the rest a move line.
  const repo = boardRepoOf(site, itemFile);
  let moveLine = null;
  // The PRs the move line names, which its words hold as {refN}.
  const moveRefs = [];
  let pulledMoved = false;
  const laneAtBefore = item.lane_at;
  const moveTo = (to, why) => { if (item.lane !== to && placeIn(item, to, undefined, movedPhase(item, to, landed)) !== undefined && why) moveLine = `Moved to ${LANES[to]}: ${why}`; };
  const placed = (ref) => (isRef(ref) ? `{ref${moveRefs.push(ref)}}` : ref);
  if (done) moveTo('done', null);
  // Its own status line (finish.mjs waitUnlanded) says why, whatever lane the card was in.
  else if (nothingLanded) moveTo('review', null);
  else if (handover && item.lane !== 'done') {
    moveTo('review', pr !== undefined ? `PR ${[].concat(pr).map((v) => placed(prRefOf(parsePRRef(v), repo))).join(', ')} opened` : pushed !== undefined ? `${pushed} pushed for its merge` : 'verified, it waits for your Merge');
  } else if (start && !wasFinished) {
    // docs/adr/2026-11-15-1500-a-pull-and-its-build-start-are-one-status-line.md: the pull's start writes the pull's line
    // after this move, in place of a move line.
    moveTo('progress', pulled ? null : 'a build started');
    pulledMoved = Boolean(pulled) && item.lane_at !== laneAtBefore;
  }
  // A Next the closing call passes is set at the close, so it is left on the card.
  if (done && next !== undefined) item.next_at = item.closed_at;
  // docs/adr/2026-11-10-1600-tickets-are-made-at-ready.md: a card going ready with no ticket gets one, on a board with a source.
  const madeAtReady = phase === 'ready' && !item.ticket && ticket === undefined && !newTicket && Boolean(site && await boardSource(site));
  if (madeAtReady) newTicket = true;
  if (newTicket && item.ticket) fail(`${key} already has ticket ${item.ticket}`);
  const linking = ticket !== undefined || newTicket;
  if (linking) await assignTicket(site, itemFile, item, ticket, options, source.dir);
  // The ticket stays open while the card waits on its owner step or its release, while another open card shares it, and
  // when the card closed on a PR closed unmerged.
  // The ticket is already closed when the card closed on its issue closing upstream.
  const keepsTicket = done && (item.owner_step || item.release || ['prs-closed', 'issue-closed'].includes(closing?.[0]) || await sharedOpen(site, key, item.ticket));
  // docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md: a
  // pulled task closed with no build behind it closes its issue as not planned.
  const wontdo = Boolean(item.ticket_pulled) && !merged && !landed && !item.landed_sha && !records.some((r) => r && builds(r)) && !item.branch && !hasPR(item) && !item.pushed && !item.merge_ready;
  const target = keepsTicket ? null : ticketTarget({ start, done, handover, wontdo });
  // docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md: a close's write names the ticket move it
  // still owes, so a process that dies before that move returns leaves it to the hub's poll.
  if (done && target && ticketIn(await boardSource(site), item.ticket)) item.ticket_retry = target;
  await writeJSON(source.file, itemFile);
  // The card as the board draws it after this write, for what a block or its end does.
  const after = blockedNow !== null ? await shownCard(site, key) : null;
  const blocked = blocking && inProgress(item, records, after.finished) ? blockWordsOf(after) : '';
  await writeReply();
  if (madeAtReady) await appendStatus(site, key, 'ticket-made', ticketInputs(await boardSource(site), item.ticket, repo));
  if (moveLine) await appendThreadLine(threadFile(site, key), { ts: item.lane_at, who: 'claude', kind: MOVE, text: moveLine, ...(moveRefs.length ? { refs: moveRefs } : {}) });
  if (pulledMoved) await appendStatus(site, key, 'pulled');
  if (judged) await appendNotes(site, key, `Ready (orchestrator, ${noteStamp()})`, fillRefs(said, refs, refLink));
  if (readied) await appendCommand(site, key, { command: 'readied', ...(readiedLine === undefined ? {} : { text: readiedLine }) });
  // The line and the wait share one moment, as stage writes them (domain.mjs markWaitStarts).
  if (phase === 'staging' || staged) await appendCommand(site, key, { command: 'staged', ts: item.staged_at });
  if (blocked) {
    const pausing = site && !(await isLanding(site, key)) && await requestPause(site, key, { cause: 'blocked', words: `blocked ${blocked}` });
    await appendStatus(site, key, pausing ? 'blocked-pausing' : 'blocked-stays', { blocked });
  }
  if (unlink) await unlink();
  if (linked) await postLinkLines(site, key, linked, await linksOf(site, key));
  if (left) await postHeldLinks(site, key);
  const resolved = await resolve();
  // docs/adr/2026-11-01-1813-an-answered-question-stops-waiting-once-claude-acts-on-its-card.md
  // Ready checked that the notes name every answered question, so it resolves them as item notes does.
  if (phase === 'ready' && site) resolved.push(...await resolveAnswered(site, key, "Recorded in the task's notes"));
  if (start) resolved.push(...await resolveAnswered(site, key, 'Acted on: build started'));
  // A message line keeps the words' placeholders with their refs; a command line and the notes get them written out.
  if (ask) resolved.push(...(await appendMessage(site, key, { text: said, refs })).lines);
  if (lastLine && site) {
    const written = command ? await appendCommand(site, key, { command, text: lastLine.text && fillRefs(lastLine.text, refs), who })
      : lastLine.status ? await appendStatus(site, key, ...lastLine.status) : await appendMessage(site, key, { text: lastLine.text, refs });
    resolved.push(...written.lines);
  }
  if (done && site) await declineWaitingScript(site, key);
  if (title !== undefined && site && item.lane === 'todo') await clearRefusal(site, key);
  // A builder that forgot builder done would keep the card In Progress after it was handed back; a hand-back's records
  // close marked handed_back, and a handover or a close ends the hand-back.
  if (handover || done || handBack || nothingLanded) {
    await closeBuilders(source.dir, item.id, done, handBack ? { handedBack: new Date().toISOString() } : { endHandBack: true });
    await publishStaged(site, key);
  }
  // An ask is in one card's thread: becoming this item moves it out of a card it was folded into.
  const links = ask ? await readAskLinks(site) : {};
  if (routeRecord(links, ask) !== undefined) { delete links[ask]; await writeJSON(askLinksFile(site), { links }); }
  // A block this call ended: its condition cleared, its blockers edited so none is open, or the owner's block lifted.
  if (shown.blocked && after && !after.blocked) {
    const { line } = await appendStatus(site, key, 'unblocked', { lifted: lifted ?? (hold === null ? 'its block was lifted' : 'no task blocks it now') });
    await blockEnded(site, key, line.ts);
    resolved.unshift(`unblocked: ${key}`);
  }
  // docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
  // landedTree is the worktree whose land this close is (finish.mjs), {path, branch, repo}.
  const closes = done && !wasFinished;
  if (site && (closes || landedTree)) {
    for (const why of await removeCardWorktrees(site, key, source.dir, item, { landed: storedPRs(item).some((p) => p.merged_at), own: landedTree })) await appendStatus(site, key, 'worktree-kept', { why });
  }
  if (closes && split) await moveWaiters(site, key, split);
  const unblocked = closes ? await unblockedBy(site, key) : [];
  if (closes) {
    // The owner reads a card's wait in its thread, so the line that ends it goes there too. A blocker that closed without
    // landing leaves its waiters to the orchestrator's check that each still applies.
    const card = await cardName(site, key);
    const closedBy = typeof landed === 'string' || item.landed_sha || storedPRs(item).some((p) => p.merged_at) ? null : card;
    for (const k of unblocked) {
      const { line } = await appendStatus(site, k, closedBy ? 'unblocked-closed' : 'unblocked-done', { card });
      await blockEnded(site, k, line.ts, { closedBy });
    }
    if (site) await endOnOtherBoards(site, key, !closedBy);
  }
  // The ticket's move goes last: its source can take minutes to answer, and every local step is written by then.
  const moved = target && await moveTicket(await boardSource(site), item, target, { ...options, repo });
  if (moved) {
    const { line, lines } = await appendStatus(site, key, moved.kind, moved.inputs);
    resolved.push(...lines, fillRefs(line.text, line.refs));
  }
  if (target) await keepTicketRetry(site, key, moved?.kind === 'ticket-failed' ? target : null);
  return { file: source.file, lines: [...unblocked.map((k) => `unblocked: ${k}`), ...resolved] };
}

// --size and --model, which builder pick reads while the hub's Claude model is Auto: a small card gets Sonnet, and a
// card's own model wins over its size; "" clears either
// (docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md).
function setBuildChoice(item, { size, model }) {
  for (const [field, value, choices] of [['size', size, ['small', 'large']], ['model', model, ['opus', 'sonnet']]]) {
    if (value === undefined) continue;
    if (value === '') delete item[field];
    else item[field] = choices.includes(value) ? value : fail(`--${field} takes ${choices.join(' or ')}, or "" to clear it`);
  }
}

// docs/adr/2026-10-29-1639-a-card-can-be-held-and-every-card-button-confirms.md, docs/adr/2026-11-02-1727-a-card-can-be-held-until-a-time.md
// docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md
// The owner's block --blocked, --unblocked and --pick-up-at ask for, stored as the item's held and pick_up_at: {until}
// blocks the card, until null meaning until the owner unblocks it, null unblocks it, and undefined leaves it.
// --pick-up-at "" clears the time, which unblocks the card.
function holdOf({ block, unblock, pickUpAt }) {
  if ([block, unblock, pickUpAt !== undefined].filter(Boolean).length > 1) fail('pass one of --blocked, --unblocked and --pick-up-at');
  if (pickUpAt !== undefined) return pickUpAt === '' ? null : { until: pickUpTime(pickUpAt) };
  return block ? { until: null } : unblock ? null : undefined;
}
// A past time is refused, so a typo can't start a card at once.
function pickUpTime(value) {
  const ms = typeof value === 'string' && AT_RE.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) fail('--pick-up-at takes an ISO time such as 2026-11-04T09:00, the host’s local time unless it names an offset, or "" to unblock the task');
  if (ms <= Date.now()) fail(`--pick-up-at ${value} has passed; pass a later time, or --unblocked to unblock the task now`);
  return new Date(ms).toISOString();
}
// A card that has left Todo is never still blocked by the owner, so a build's start, a hand-back, a close, --pr,
// --pushed and --merge-ready drop their block and its pick-up time.
function clearHold(item) {
  delete item.held;
  delete item.pick_up_at;
}
function setHold(item, hold) {
  if (hold) item.held = true; else delete item.held;
  if (hold?.until) item.pick_up_at = hold.until; else delete item.pick_up_at;
  item.held_at = new Date().toISOString();
}

// A card the owner blocked whose pick-up time `until` has passed, as board/server.mjs checkPickUps finds it: unblocked in its item file
// file. announce first adds a thread line and, unless a dep is unfinished or a condition blocks it, ends the block
// (blockEnded), whose card-unblocked {key, until} carries until; it is false when those were sent before a restart cut the write short.
export async function pickUp(site, key, until, { announce = true } = {}) {
  if (announce) {
    const at = new Date(until).toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const { line } = await appendStatus(site, key, 'hold-ended', { at });
    const card = await shownCard(site, key);
    if (!card.blockedUntil && !card.blockedBy.length) await blockEnded(site, key, line.ts, { until });
  }
  const { source, itemFile, item } = await loadItem(site, key);
  setHold(item, null);
  await writeJSON(source.file, itemFile);
}

// docs/adr/2026-11-26-2200-a-let-me-know-when-reminder-pushes-once.md
// The events a task's reminder waits on: done, its lane Done; needs-you, an Action needed or a question of its own
// among what waits on the owner (domain.mjs ownerActions).
export const REMIND_WHEN = ['done', 'needs-you'];
// board.mjs remind: stores reminder `when` on card key, its item's remind_when, replacing one it has, or with cancel
// takes it off, each a Reminder line in its thread. A task already done takes none. → {when} | {cancelled: true}
export async function remindItem(site, key, { when, cancel }) {
  needSite(site);
  if (Boolean(cancel) === (when !== undefined)) fail('remind needs --when done|needs-you, or --cancel');
  if (!cancel && !REMIND_WHEN.includes(when)) fail(`--when takes done or needs-you, not "${when}"`);
  const { source, itemFile, item } = await loadItem(site, key);
  if (cancel && !item.remind_when) fail(`${await cardName(site, key)} has no reminder to cancel`);
  if (!cancel && (await shownCard(site, key)).lane === 'done') fail(`${await cardName(site, key)} is already done`);
  if (cancel) delete item.remind_when; else item.remind_when = when;
  await writeJSON(source.file, itemFile);
  await appendStatus(site, key, cancel ? 'reminder-cancelled' : 'reminder-set', cancel ? {} : { when });
  return cancel ? { cancelled: true } : { when };
}
// docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md
// The owner's bell on card key (card-bell {key, on}): on sets its bell as its reminder, remind_when every-stage, replacing a
// one-event one; off, the lit bell's tap, takes off whichever it has. Each is the owner's Bell on or Bell off line,
// with the tap's sendId. A Done task takes no bell. → {on}, or null when nothing changed.
export async function bellItem(site, key, on, { sendId } = {}) {
  const { source, itemFile, item } = await loadItem(site, key);
  if (on ? item.remind_when === EVERY_STAGE || (await shownCard(site, key)).lane === 'done' : !item.remind_when) return null;
  if (on) item.remind_when = EVERY_STAGE; else delete item.remind_when;
  await writeJSON(source.file, itemFile);
  await appendCommand(site, key, { who: 'love', command: on ? 'belled' : 'unbelled', sendId });
  return { on };
}
// The end of card key's reminder, as board/server.mjs pushReminders finds it: cleared from its item, with a Reminder
// line in its thread, sent when its push goes out (the line's `when`), else dropped, a needs-you reminder on a task that
// closed. The board server clears it before it pushes, so a restart can't push it twice.
export async function endReminder(site, key, { sent }) {
  const { source, itemFile, item } = await loadItem(site, key);
  const when = item.remind_when;
  delete item.remind_when;
  await writeJSON(source.file, itemFile);
  await appendStatus(site, key, sent ? 'reminder-sent' : 'reminder-dropped', sent ? { when } : {});
}

// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md
// A tag's name as stored: trimmed, its runs of spaces one space. A tag is free text of 1 to 48 characters with no comma
// (item set --tag takes a comma list); two names differing only in case are the same tag.
const TAG_MAX = 48;
export function tagName(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) fail('a tag needs a name');
  if (name.includes(',')) fail(`a tag takes no comma: "${name}"`);
  if (name.length > TAG_MAX) fail(`a tag is ${TAG_MAX} characters at most: "${name}" is ${name.length}`);
  return name;
}
const sameTag = (a, b) => a.toLowerCase() === b.toLowerCase();
// A card's tags with add put on (each it lacks, in order) and drop taken off, matched whatever their case. → [names]
export function retagged(tags = [], { add = [], drop = [] }) {
  const kept = tags.filter((t) => !drop.some((d) => sameTag(t, d)));
  for (const t of add) if (!kept.some((k) => sameTag(k, t))) kept.push(t);
  return kept;
}
// The tags --tag puts on card key and --untag takes off (comma lists, or the one name the owner's tap in the Tags row sends), each
// change a Tagged or Untagged line in its thread from who, with the tap's sendId. A card in any lane takes them, Done
// included. → {tagged, untagged} with the names changed, or null when nothing changed.
export async function tagItem(site, key, { tag, untag, who = 'claude', sendId }) {
  const names = (list) => (list === undefined ? [] : Array.isArray(list) ? list : String(list).split(',')).map(tagName);
  const add = names(tag);
  const drop = names(untag);
  const { source, itemFile, item } = await loadItem(site, key);
  const before = item.tags || [];
  const after = retagged(before, { add, drop });
  const tagged = after.filter((t) => !before.includes(t));
  const untagged = before.filter((t) => !after.includes(t));
  if (!tagged.length && !untagged.length) return null;
  if (after.length) item.tags = after; else delete item.tags;
  await writeJSON(source.file, itemFile);
  // An item file off any board (no --site) has no thread.
  if (!site) return { tagged, untagged };
  await postTagLines(site, key, 'untagged', untagged, { who, sendId });
  await postTagLines(site, key, 'tagged', tagged, { who, sendId });
  return { tagged, untagged };
}
async function postTagLines(site, key, command, names, options) {
  for (const name of names) await appendCommand(site, key, { ...options, command, text: `${COMMANDS[command]} ${name}` });
}

// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md
// The names item triage and item add's --tag put on a new task, each once and as the board spells it; refused for a name
// that is no live tag, one some card on the board carries that isn't archived. → [names]
export async function liveTagsNamed(site, names) {
  const files = await Promise.all((await itemSources(site)).map((s) => readJSON(s.file, null)));
  const live = liveTags(files.flatMap((f) => f?.items || []), await readArchivedTags(site)).map((t) => t.name);
  return retagged([], { add: [names].flat().map((raw) => {
    const name = tagName(raw);
    return live.find((t) => sameTag(t, name))
      ?? fail(`"${name}" is no live tag on this board: --tag takes only a tag a card already carries, never an archived one; ${live.length ? `the live tags: ${live.join(', ')}` : 'it has none'}`);
  }) });
}

// docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
// The owner's link (on) between card key and other, a card on the same board, or its removal, whichever card stores
// it, with a Related to or Unrelated from line in both threads from who, key's with the tap's sendId. A card in any lane
// takes it, Done included. → {related, unrelated} with the key changed, or null when nothing changed.
async function relateItem(site, key, other, on, { who = 'love', sendId } = {}) {
  if (!other.trim()) fail('a link names the card to link');
  if (depKey(parseKey(key).file, other.trim()) === key) fail("a card can't be related to itself");
  const [target] = await relatedKeys(site, key, other, on ? 'relate' : 'unrelate');
  const before = await linksOf(site, key);
  if (before.related.has(target) === on) return null;
  const { source, itemFile, item } = await loadItem(site, key);
  const file = parseKey(key).file;
  if (on) item.related = [...new Set([...(item.related || []).map((r) => depKey(file, r)), target])];
  const unlink = on ? null : unrelateCards(site, key, item, [target]);
  await writeJSON(source.file, itemFile);
  if (unlink) await unlink();
  await postLinkLines(site, key, before, await linksOf(site, key), { who, sendId });
  return on ? { related: [target], unrelated: [] } : { related: [], unrelated: [target] };
}

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
// The owner's pick or × in card key's Blocked by row: one blocker (dep: a card's key, or a PR or another board's task as
// typed) put on (on) or taken off, every other dep kept, or its condition (until) set, replacing any, or cleared. It
// goes through changeItem's steps for a block (stageBlocked, the pause, the unblocked line and blockEnded) with the
// owner's line in key's thread, with the tap's sendId, and an Unblocks or No longer blocks line on a card on this
// board. A card in any lane takes it, Done included. → changeItem's result, or null when nothing changed.
async function blockItem(site, key, { dep, until, on, sendId }) {
  const { itemFile, item } = await loadItem(site, key);
  const file = parseKey(key).file;
  const said = (command, extra = {}) => ({ who: 'love', command, ...(sendId ? { sendId } : {}), ...extra });
  if (until !== undefined) {
    const words = String(until).trim();
    if (on && !words) fail('a condition names what must happen first');
    if (on ? item.blocked_until === words : !item.blocked_until) return null;
    const tapLine = on ? said('blocked-until', { text: `${COMMANDS['blocked-until']} ${words}` }) : said('until-cleared', { text: `${COMMANDS['until-cleared']} ${item.blocked_until}` });
    return changeItem(site, key, { blockedUntil: on ? words : '', tapLine });
  }
  const word = String(dep ?? '').trim();
  const named = parseDep(word, file, word.startsWith('#') ? boardRepoOf(site, itemFile) : null);
  if (!named) fail(`a blocker is a task, #<n>, owner/repo#<n> or <route>:<file>/<id>, not "${word}"`);
  const card = named.kind === 'card' ? named.key : null;
  const holds = (d) => (card ? !outside(d) && depKey(file, d) === card : d === named.name);
  const deps = item.deps || [];
  if (deps.some(holds) === on) return null;
  const stored = !card ? named.name : parseKey(card).file === file ? parseKey(card).id : card;
  const tapLine = card ? said(on ? 'blocked-by' : 'blocker-removed', { card }) : said(on ? 'blocked-by' : 'blocker-removed', { text: `${COMMANDS[on ? 'blocked-by' : 'blocker-removed']} ${named.name}` });
  const result = await changeItem(site, key, { deps: (on ? [...deps, stored] : deps.filter((d) => !holds(d))).join(','), tapLine });
  if (card) await appendCommand(site, card, { who: 'love', command: on ? 'unblocks' : 'blocks-removed', card: key });
  return result;
}

// docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md
// The board's archived tags, data/tags.json {archived: [names]}: tags the Tags search no longer offers, still on their cards.
// Names match whatever their case; a tag no card carries can be archived too. Writes run one at a time.
const tagsFile = (site) => path.join(site, 'data', 'tags.json');
export const readArchivedTags = async (site) => (await readJSON(tagsFile(site), { archived: [] })).archived || [];
let tagWrites = Promise.resolve();
// Archives tag name (archived true) or restores it. → true, or false when it already was so.
export function archiveTag(site, name, archived) {
  const tag = tagName(name);
  const write = tagWrites.then(async () => {
    const before = await readArchivedTags(site);
    const after = archived ? (before.some((t) => sameTag(t, tag)) ? before : [...before, tag]) : before.filter((t) => !sameTag(t, tag));
    if (after.length === before.length) return false;
    await writeJSON(tagsFile(site), { archived: after });
    return true;
  });
  tagWrites = write.catch(() => {});
  return write;
}

// The owner's Block, Unblock, Done or Reopen tap (card-hold {key, hold, until?}, card-done {key} or card-reopen {key}),
// a tag's pick or × (card-tag {key, tag, on}, tagItem), a link's pick or × (card-relate {key, other, on}, relateItem), a
// blocker's or a condition's (card-block {key, dep or until, on}, blockItem) or a bell (card-bell {key, on}, bellItem),
// recorded in the item file as the board server takes it, with a thread line; a Done closes the card and unblocks blocked cards as any close does
// (docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md). An Unblock that leaves nothing
// blocking the card ends its block (blockEnded), unless blockEnds is false: the owner's Implement, whose build is what the
// block held. → the item set result, or null when there is nothing to write.
export async function recordOwnerTap(site, kind, data, { blockEnds = true } = {}) {
  const key = String(data?.key || '');
  if (kind === 'tag-archive') {
    const command = data.on ? 'tag-archived' : 'tag-restored';
    const changed = await archiveTag(site, data.tag, Boolean(data.on));
    if (changed) await appendCommand(site, key, { who: 'love', command, text: `${COMMANDS[command]} ${tagName(data.tag)}`, sendId: data.sendId });
    return changed;
  }
  if (kind === 'card-tag') return tagItem(site, key, { [data.on ? 'tag' : 'untag']: [String(data.tag ?? '')], who: 'love', sendId: data.sendId });
  if (kind === 'card-bell') return bellItem(site, key, Boolean(data.on), { sendId: data.sendId });
  if (kind === 'card-relate') return relateItem(site, key, String(data.other ?? ''), Boolean(data.on), { sendId: data.sendId });
  if (kind === 'card-block') return blockItem(site, key, { dep: data.dep, until: data.until, on: Boolean(data.on), sendId: data.sendId });
  const { file: slug, id } = parseKey(key);
  const { source, itemFile } = await loadItemFile(site, slug);
  // The owner's line, so it answers none of their messages that wait on Claude.
  // docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md: each tap's line is its status line.
  const said = { text: COMMANDS.done, who: 'love', command: 'done' };
  const item = itemFile.items.find((it) => it.id === id) || fail(`item file "${slug}" has no item "${id}"`);
  // docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md: a Done card's Reopen moves it
  // docs/adr/2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md: a Done card's
  // Reopen moves it back to In Review, for more discussion on that work; a card not in Done has nothing to reopen.
  if (kind === 'card-reopen') {
    if (item.lane !== 'done') return null;
    await appendCommand(site, key, { who: 'love', command: 'reopened' });
    return moveCard(site, key, 'review', 'you reopened it');
  }
  // A staged or ready Todo card's Cancel takes it back to discussing, its Implement owed again, its ticket kept;
  // a card in any other place or phase has nothing to cancel.
  if (kind === 'card-cancel') {
    if (item.lane !== 'todo' || !['staging', 'ready'].includes(item.phase)) return null;
    await appendCommand(site, key, { who: 'love', command: 'cancelled' });
    delete item.staged_at;
    delete item.ready_at;
    delete item.ready_main;
    item.phase = 'discussing';
    item.waits_on_owner = ownerMark(item, 'implement');
    await writeJSON(source.file, itemFile);
    return 'discussing';
  }
  // A Done card waiting on its owner step, its release or the Next left on it closes on the owner's Done; any other card
  // in Done has nothing to write.
  const stillOpen = kind === 'card-done' && Boolean(item.owner_step || item.release || nextLeft(item));
  if (!stillOpen && item.lane === 'done') return null;
  if (kind === 'card-done') return setItem(site, key, { done: true, force: true, ownerDone: true, ownerClosed: true, ...said });
  const until = data.hold ? (typeof data.until === 'string' ? new Date(data.until).toISOString() : null) : undefined;
  const wasHeld = Boolean(item.held);
  setHold(item, data.hold ? { until } : null);
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: the owner's
  // block on a ready card sends it back to staging, as any block does.
  const staged = data.hold && stageBlocked(item, item.held_at);
  await writeJSON(source.file, itemFile);
  if (staged) await appendCommand(site, key, { command: 'staged', ts: item.staged_at });
  // A block pauses the card's running build at its next stopping point, and stops its other agents, a landing build's
  // included, so their records close: an open record with an exited process is relaunched
  // (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md). Its pause keeps the cause
  // held, the key builder records already carry (domain.mjs PAUSE_CLEARS).
  if (data.hold) {
    if (!(await isLanding(site, key))) await requestPause(site, key, { cause: 'held', words: 'blocked' });
    await closeBuilders(source.dir, id, false, { held: true });
    await publishStaged(site, key);
  }
  const at = until && new Date(until).toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (data.hold) return appendCommand(site, key, { text: at ? `${COMMANDS.hold} until ${at}` : COMMANDS.hold, who: 'love', command: 'hold' });
  const ts = new Date().toISOString();
  const written = await appendCommand(site, key, { who: 'love', command: 'resume', ts });
  if (blockEnds && wasHeld && !(await shownCard(site, key)).blocked) await blockEnded(site, key, ts);
  return written;
}

// --check's text → its stored form, or refuses it (shared/owner-check.mjs parseCheck).
export function checkSpec(value) {
  try { return checkText(parseCheck(value)); } catch (e) { return fail(e.message); }
}

// docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md: the hub's poll found the owner step's check
// passing, so the card closes as the owner's Done closes it, its line naming what the check found. check is the check
// the poll ran; a card whose step or check changed since is left alone. → the item set result, or null.
export async function passOwnerCheck(site, key, check, found) {
  const { item } = await loadItem(site, key);
  if (!item.owner_step || item.owner_check?.check !== check) return null;
  return setItem(site, key, { done: true, force: true, ownerDone: true, closing: ['check-passed', { found }] });
}

// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: the hub's release watch
// (hub/release-watch.mjs) read version's tag run and npm. found: {state, url, failure, target}, state publishing,
// published or failed, url the run's, failure a failed run's first failing test or null, target where it published (npm when the watch read the package there) or none. A
// change of state is written on the item; published, failed and a move to publishing from failed or untagged each post a line, failed red, and failed wakes the
// orchestrator with release-failed {key, version, url, failure}. A card whose release moved on is left alone.
// → true when it wrote.
export async function markRelease(site, key, version, { state, url, failure, target }) {
  const { source, itemFile, item } = await loadItem(site, key);
  const was = item.release;
  if (!was || was.version !== version || item.lane !== 'done') return false;
  if (was.state === state && was.url === url) return false;
  item.release = { ...was, state, ...(url ? { url } : {}), ...(failure ? { failure } : {}) };
  if (!failure) delete item.release.failure;
  await writeJSON(source.file, itemFile);
  const link = url ? { link: url } : {};
  if (state === 'published') await appendStatus(site, key, 'release-published', { version, target }, link);
  if (state === 'publishing' && was.state !== 'publishing') {
    await appendStatus(site, key, 'release-publishing', { version, words: was.state === 'failed' ? 'its run is rerunning' : 'its tag has a run' }, link);
  }
  if (state === 'failed') {
    await appendStatus(site, key, 'release-failed', { version, failure }, link);
    await appendEvent({ dir: site }, 'release-failed', { key, version, url, failure });
  }
  return true;
}

// docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md
// A card's ticket move that failed (tickets/tickets.mjs moveTicket's ticket-failed) is kept on the item as ticket_retry, the
// target it asked for, for the hub's poll to try again (hub/ticket-retry.mjs); a later move of the card's ticket that
// went through, or needed nothing, clears it.
async function keepTicketRetry(site, key, target) {
  const { source, itemFile, item } = await loadItem(site, key);
  if ((item.ticket_retry ?? null) === target) return;
  if (target) item.ticket_retry = target; else delete item.ticket_retry;
  await writeJSON(source.file, itemFile);
}

// One retry of the card's failed ticket move, with no new line while it fails again: a card no longer where the move
// wanted it (a Done ticket's card reopened) has it dropped. → true when the move went through.
export async function retryTicketMove(site, key, ctx = {}) {
  const { itemFile, item } = await loadItem(site, key);
  const target = item.ticket_retry;
  if (!target) return false;
  if (['done', 'wontdo'].includes(target) && item.lane !== 'done') { await keepTicketRetry(site, key, null); return false; }
  const moved = await moveTicket(await boardSource(site), item, target, { ...ctx, repo: boardRepoOf(site, itemFile) });
  if (moved?.kind === 'ticket-failed') return false;
  await keepTicketRetry(site, key, null);
  if (moved) await appendStatus(site, key, moved.kind, moved.inputs);
  return true;
}

// The hub's poll couldn't run the owner step's check several times in a row: the card reads it broken, the poll stops
// running it, a thread line says so and owner-check-broken {key, check, error} wakes the session to fix it with item set
// --check. The owner's Done still closes the card. → true when it marked the check, false when the card moved on.
export async function breakOwnerCheck(site, key, check, error) {
  const { source, itemFile, item } = await loadItem(site, key);
  if (!item.owner_step || item.owner_check?.check !== check) return false;
  item.owner_check.broken = error;
  await writeJSON(source.file, itemFile);
  await appendStatus(site, key, 'check-broken', { error });
  await appendEvent({ dir: site }, 'owner-check-broken', { key, check, error });
  return true;
}

// A comma list of deps, each an item on this board that exists; "" is none.
export async function depList(site, slug, deps) {
  const list = [...new Set(String(deps).split(',').map((d) => d.trim()).filter(Boolean))];
  for (const d of list) {
    if (outside(d)) fail(`${d} is outside this board; only item set, item add and item triage --blocked-by take another board's task or a PR`);
    await loadItem(site, depKey(slug, d));
  }
  return list;
}

// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// A --blocked-by comma list for a card in item file slug (item, the card before this write, when it has one): each a
// card on this board (depList), another board's task <route>:<file>/<id> that exists, or a PR, #<n> in the board's repo
// or owner/repo#<n>, that gh reads. A dep the card already has is kept unread. "" is none.
// → {list: the deps as stored, ended: {<dep>: {at, how}} for each outside dep that has already ended, kept ones included}
export async function blockerList(site, slug, deps, item = null) {
  const words = [...new Set(String(deps).split(',').map((d) => d.trim()).filter(Boolean))];
  const kept = new Set(item?.deps || []);
  const repo = () => loadItemFile(site, slug).then(({ itemFile }) => boardRepoOf(site, itemFile));
  const list = [];
  const ended = {};
  for (const word of words) {
    const dep = parseDep(word, slug, word.startsWith('#') ? await repo() : null);
    if (!dep) fail(`--blocked-by takes <id>, <file>/<id>, <route>:<file>/<id>, #<n> or owner/repo#<n>, not "${word}"`);
    if (dep.kind === 'task') dep.name = `${dep.route = currentRoute(dep.route)}:${dep.key}`;
    if (dep.kind === 'card') { list.push(...await depList(site, slug, word)); continue; }
    if (!list.includes(dep.name)) list.push(dep.name);
    if (item?.deps_ended?.[dep.name]) ended[dep.name] = item.deps_ended[dep.name];
    if (kept.has(dep.name)) continue;
    const end = dep.kind === 'task' ? await taskEnd(site, dep) : await prEnd(dep);
    if (end) ended[dep.name] = end;
  }
  return { list, ended };
}
// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
// Refuses a blocker card key gains (adding, keys on this board) that is key itself, or that already waits on key
// through the stored deps of open cards, naming the chain. A Done card waits on nothing, so a chain stops at one.
async function refuseCircles(site, key, adding) {
  if (adding.includes(key)) fail(`${await cardName(site, key)} can't be blocked by itself`);
  if (!adding.length || !site) return;
  const open = await openKeys(site);
  const waitsOn = new Map();
  for (const s of await itemSources(site)) for (const it of (await readJSON(s.file, null))?.items || []) waitsOn.set(`${s.slug}/${it.id}`, depCards(s.slug, it.deps));
  for (const dep of adding) {
    const seen = new Set();
    const paths = [[dep]];
    while (paths.length) {
      const chain = paths.shift();
      const at = chain.at(-1);
      if (at === key) {
        const names = await Promise.all(chain.map((k) => cardName(site, k)));
        fail(`${names[0]} already waits on ${names.at(-1)}${chain.length > 2 ? ` (${names.join(' → ')})` : ''}, so it can't block it`);
      }
      if (seen.has(at) || !open.has(at)) continue;
      seen.add(at);
      for (const next of waitsOn.get(at) || []) paths.push([...chain, next]);
    }
  }
}

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
// The page's check of an outside blocker typed in the open card's Blocked by search, for card key: blockerList's reading
// of it, with its refusal's words. → {name: as deps would store it, kind: 'task' or 'pr', route (a task's), ended: how
// it already ended, or null}
export async function checkBlocker(site, key, typed) {
  const word = String(typed).trim();
  if (!outside(word)) fail(`"${word}" names no pull request or other board’s task`);
  const slug = parseKey(key).file;
  let read;
  try { read = await blockerList(site, slug, word); } catch (e) { if (e instanceof BoardError) fail(e.message.replace(/^--blocked-by /, '')); throw e; }
  const [name] = read.list;
  const dep = parseDep(name, slug);
  return { name, kind: dep.kind, ...(dep.kind === 'task' ? { route: dep.route } : {}), ended: read.ended[name]?.how || null };
}

function setBlockers(item, { list, ended }) {
  if (list.length) item.deps = list; else delete item.deps;
  if (Object.keys(ended).length) item.deps_ended = ended; else delete item.deps_ended;
}
// The outside deps item still waits on: those with no end recorded.
const openOutside = (item) => (item.deps || []).filter((d) => outside(d) && !item.deps_ended?.[d]);

// Another board's task {route, key, name} → its end when it has finished ({at, how: 'done' or 'closed'}), else null.
async function taskEnd(site, dep) {
  const other = path.join(sitesDir(), dep.route);
  if (!existsSync(path.join(other, 'board.json'))) fail(`--blocked-by ${dep.name}: no board at route ${dep.route}`);
  if (site && samePath(other, site)) fail(`--blocked-by ${dep.name} names this board; pass ${dep.key}`);
  const card = await shownCard(other, dep.key).catch((e) => { if (e instanceof BoardError) fail(`--blocked-by ${dep.name}: ${e.message}`); throw e; });
  if (!card.finished) return null;
  const { item } = await loadItem(other, dep.key);
  return { at: new Date().toISOString(), how: landedAt(item) ? 'done' : 'closed' };
}
// Whether a closed card landed: a land's commit or a merged PR.
const landedAt = (item) => Boolean(item.landed_sha) || storedPRs(item).some((p) => p.merged_at);
// A PR {repo, number, name} → its end when it has merged or closed ({at, how: 'merged' or 'closed'}), else null.
async function prEnd(dep) {
  if (!dep.repo) fail(`--blocked-by ${dep.name}: this board has no GitHub repo, so name the PR as owner/repo#${dep.number}`);
  const read = await gh(['pr', 'view', String(dep.number), '--repo', dep.repo, '--json', 'state,mergedAt,closedAt']);
  if (read.status !== 0) fail(`--blocked-by ${dep.name}: GitHub has no such PR, or gh couldn't read it (${read.stderr.trim().split('\n')[0]})`);
  const view = JSON.parse(read.stdout);
  if (view.state === 'MERGED') return { at: view.mergedAt || new Date().toISOString(), how: 'merged' };
  if (view.state === 'CLOSED') return { at: view.closedAt || new Date().toISOString(), how: 'closed' };
  return null;
}

// The line an outside dep's end writes on a card it unblocks, by how it ended.
const END_LINES = { task: { done: 'unblocked-done', closed: 'unblocked-closed' }, pr: { merged: 'unblocked-merged', closed: 'unblocked-pr-closed' } };

// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// Outside dep name ended {how}: card key on the board at site records it in deps_ended, once. If nothing blocks the
// card then, a line names how it ended and its block ends (blockEnded); one that closed without landing or merging
// leaves the check that the task still applies. → whether this call recorded it
export async function endOutsideDep(site, key, name, how) {
  const { source, itemFile, item } = await loadItem(site, key);
  if (!(item.deps || []).includes(name) || item.deps_ended?.[name]) return false;
  const was = await shownCard(site, key);
  item.deps_ended = { ...item.deps_ended, [name]: { at: new Date().toISOString(), how } };
  await writeJSON(source.file, itemFile);
  const now = await shownCard(site, key);
  if (was.blocked && !now.blocked && !now.finished) {
    const dep = parseDep(name, parseKey(key).file);
    // A PR it waited on is named by its ref; another board's task by its route and key.
    const card = dep.kind === 'pr' && dep.repo ? prRefOf(dep, null) : name;
    const { line } = await appendStatus(site, key, END_LINES[dep.kind][how], { card });
    await blockEnded(site, key, line.ts, { closedBy: how === 'closed' ? name : null });
  }
  return true;
}

// Card key on the board at site closed, landed or not: each open card on another board waiting on it as
// <route>:<key> records its end (endOutsideDep). A waves board shares its item files, so each file is read once.
async function endOnOtherBoards(site, key, landed) {
  const name = `${path.basename(site)}:${key}`;
  const seen = new Set();
  for (const route of await fs.readdir(sitesDir()).catch(() => [])) {
    const other = path.join(sitesDir(), route);
    if (samePath(other, site) || !existsSync(path.join(other, 'board.json'))) continue;
    for (const s of await itemSources(other)) {
      if (seen.has(s.file)) continue;
      seen.add(s.file);
      for (const it of (await readJSON(s.file, null))?.items || []) {
        if (it.lane !== 'done' && (it.deps || []).includes(name)) await endOutsideDep(other, `${s.slug}/${it.id}`, name, landed ? 'done' : 'closed');
      }
    }
  }
}

// docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md
// --parent for card key of item file slug (key null for a new card): the key of a card that exists, neither key itself nor
// one of its descendants (the walk up its ancestors stops at one that no longer exists); "" is none.
export async function parentKey(site, slug, key, parent) {
  if (!String(parent).trim()) return null;
  const to = depKey(slug, String(parent).trim());
  if (to === key) fail("--parent: a task can't be its own Parent");
  for (let at = to; at;) {
    // Only the new Parent must exist; an ancestor that is gone can't be a descendant of key, so the walk ends there.
    const loaded = at === to ? await loadItem(site, at) : await loadItem(site, at).catch((e) => { if (e instanceof BoardError) return null; throw e; });
    if (!loaded) break;
    const { item } = loaded;
    if (item.parent && depKey(parseKey(at).file, item.parent) === key) fail(`--parent: ${to} is a child of ${key}, so it can't be its Parent`);
    at = item.parent ? depKey(parseKey(at).file, item.parent) : null;
  }
  return to;
}

// A --related, --relate or --unrelate list for card key (<file>/<id>, or <file> for a card not made yet): a comma list
// of cards that exist, as keys, without repeats.
export async function relatedKeys(site, key, value, flag) {
  const slug = key.split('/')[0];
  const list = [...new Set(String(value).split(',').map((r) => r.trim()).filter(Boolean).map((r) => depKey(slug, r)))];
  if (list.includes(key)) fail(`${flag}: a task can't be related to itself`);
  for (const r of list) await loadItem(site, r);
  return list;
}

// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md
export const UNSOURCED = 'a task you file names where it came from';
// docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md: a split of a staged task, one the owner
// approved, files straight into Todo as staging while the board's Automatically stage split tickets is on (settings.mjs
// settingsOf stage_splits); otherwise it comes in as an ask through New. parent is the split task's full key.
const stagesSplits = async (site, parent) => (await loadItem(site, parent)).item.phase === 'staging' && (await readBoardSettings(site)).stage_splits;
const ASK_SPLIT = (slug, parent) => `item add ${slug} --ask "<its slice>" --parent ${parent} --split, which triage titles, notes and sorts`;
async function refuseUnstagedSplit(site, slug, parent) {
  const { phase } = (await loadItem(site, parent)).item;
  if (phase !== 'staging') fail(`${parent} reads ${phase || 'new'}, not staging, so its split files as an ask: ${ASK_SPLIT(slug, parent)}`);
  if (!(await readBoardSettings(site)).stage_splits) fail(`Automatically stage split tickets is off on this board: ${ASK_SPLIT(slug, parent)}`);
}
// item add --ask --split of parent, refused while its split files staged.
export async function refuseAskedSplit(site, slug, parent) {
  if (await stagesSplits(site, parent)) fail(`${parent} is staged and Automatically stage split tickets is on: file it staged, item add ${slug} --title "<its title>" --notes-from <its slice.md> --parent ${parent} --split --phase staging`);
}
// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: item split files a whole split in one call, each
// slice as item add would (staged while the Parent's split stages, else an ask through New), with --chain each blocked
// by the one before, then closes the Parent into them, as a split close (setItem's splitInto). into: [{title, notesFrom}].
// Every slice is checked before any is filed. refs, the --ref values, are one set the slices' notes place between them
// (docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md); each slice's notes get its
// placeholders written as links. → {keys}
export async function splitItem(site, parent, { into, chain = false, refs = [] }, options) {
  if (!into?.length) fail('item split needs at least one --into "<title>|<notes file>"');
  const slug = parseKey(parent).file;
  await loadItem(site, parent);
  const slices = [];
  for (const { title, notesFrom } of into) {
    if (!title?.trim()) fail('each --into slice needs a title before its bar');
    const notes = await refuseCardNotes(site, notesFrom, '--into', () => DRAFT_HINT);
    if (!notes.trim()) fail(`--into ${notesFrom} is empty`);
    slices.push({ title: title.trim(), notes });
  }
  const fault = refsFault(slices.map((s) => s.notes), refs);
  if (fault) fail(fault);
  const staged = await stagesSplits(site, parent);
  const keys = [];
  for (const slice of slices) {
    const { title } = slice;
    const notes = fillRefs(slice.notes, refs, refLink);
    const deps = chain && keys.length ? parseKey(keys.at(-1)).id : undefined;
    const { key } = staged
      ? await addItem(site, slug, { title, notes, parent, split: true, phase: 'staging', deps, intake: true, filed: true }, options)
      : await askItem(site, slug, { text: `${title}\n\n${notes.trim()}`, parent, split: true, deps }, options);
    keys.push(key);
  }
  await setItem(site, parent, { done: true, finishAsk: true, splitInto: keys.join(',') }, options);
  return { keys };
}
export const SPLIT_NEEDS_PARENT ="--split copies the Parent's gates, so it goes with --parent <the task split>";
// docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md: a split child keeps the answers its parent's grill got.
async function copyGates(site, item) {
  const { gates } = (await loadItem(site, item.parent)).item;
  if (gates) item.gates = { ...gates };
}
// The cards words name, [{key, name}] in board order: by T-<n>, GH-<n> or another id of that shape, #<ticket>, or
// <file>/<id>, matching a card's id, ref, ticket or key, or a ref's long form, <owner>/<repo>#<n>, matching the ticket
// #<n> of a card on that repo: the board writes a --ref's words out in long form, bare or as a link's text
// (shared/refs.mjs). A name inside double quotes is someone's quoted words, the owner's mostly, and names nothing.
const QUOTED = /"[^"\n]*"|“[^”\n]*”/g;
const TASK_NAME = /(?<![\w/#.-])(?:[\w.-]+\/[\w.-]+#\d+|[\w.-]+\/[\w.-]+|[A-Z][A-Z0-9]*-\d+|#\d+)/g;
export async function namedTasks(site, words) {
  const said = new Set((String(words).replace(QUOTED, ' ').match(TASK_NAME) || []).map((n) => n.replace(/\.+$/, '')));
  if (!said.size) return [];
  const { tickets } = settingsOf(await boardConfig(site));
  const named = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    const repo = itemFile && boardRepoOf(site, itemFile);
    for (const it of itemFile?.items || []) {
      const key = `${source.slug}/${it.id}`;
      const long = repo && /^#\d+$/.test(it.ticket ?? '') ? `${repo}${it.ticket}` : undefined;
      const name = [key, it.id, refOf(itemFile, it, tickets), it.ticket, long].find((n) => n && said.has(n));
      if (name) named.push({ key, name });
    }
  }
  return named;
}
const listed = (all) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
// docs/adr/2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md
// The orchestrator's words name only tasks that exist: a T-<n> at or past the board's next number (nextTaskId), bare or
// keyed by one of its item files, is a guess at a key item add has yet to print. Quoted words are someone else's.
const TASK_NUMBER = /(?<![\w#.-])(?:([\w.-]+)\/)?T-([1-9]\d*)(?![\w-])/g;
export async function refuseUnborn(site, words) {
  if (!site || words === undefined) return;
  const next = Number((await nextTaskId(site)).slice(2));
  const slugs = new Set((await itemSources(site)).map((s) => s.slug));
  for (const [, slug, n] of String(words).replace(QUOTED, ' ').matchAll(TASK_NUMBER)) {
    if ((slug === undefined || slugs.has(slug)) && Number(n) >= next) fail(`T-${n} doesn't exist yet: file it first and name the key item add printed`);
  }
}
// Whether the owner's word on card key waits on the orchestrator's reply: the board server lists a reply wait for it
// (data/orchestrator-waits.json, domain.mjs orchestratorWaitsOf), and no message of the orchestrator's on the card, nor
// its reply to one of the owner's messages there, came since, which that list takes a moment to catch up with.
async function awaitsReply(site, key) {
  const wait = ((await readJSON(path.join(site, 'data', 'orchestrator-waits.json'), {})).waits || []).find((w) => w.key === key && w.kind === 'reply');
  if (!wait) return false;
  const since = String(wait.since);
  if ((await readThreadLog(threadFile(site, key))).some((m) => m.who === 'claude' && !m.kind && !m.command && String(m.ts) > since)) return false;
  const said = (await readEvents(site)).filter((e) => e.kind === 'item-message' && e.data?.key === key && String(e.ts) >= since);
  for (const e of said) if ((await replyFilesOf(path.join(site, 'data', 'replies'), e.id)).length) return false;
  return true;
}
// A link a command makes or drops posts a line on each card it names (keys), so a link onto a card whose owner waits
// on the orchestrator's reply needs that reply (replyOn, --reply-on), which the board writes on that card before the
// link's line. → the reply's write, run before the link lines; refuses before anything is written.
export async function replyFirst(site, keys, replyOn) {
  const waiting = [];
  for (const key of site ? new Set(keys) : []) if (await awaitsReply(site, key)) waiting.push(key);
  if (replyOn === undefined) {
    if (waiting.length) fail(`${listed(waiting)} ${waiting.length === 1 ? 'waits' : 'wait'} on your reply to the owner: pass --reply-on "<your reply>", which the board writes there before the link's line`);
    return async () => {};
  }
  if (!waiting.length) fail('--reply-on writes your reply on a linked card the owner waits on, and none of the cards linked does');
  if (waiting.length > 1) fail(`${listed(waiting)} each wait on your reply to the owner, and --reply-on is one reply: answer each with reply <task> --text first`);
  messageText(replyOn);
  await refuseUnborn(site, replyOn);
  return async () => { await appendMessage(site, waiting[0], { text: replyOn }); };
}
// A New card holds back the Related to line on each card it is related to (postAskLinks), as the owner can't open it
// yet; once it leaves New, each of those cards without a standing line for it gets one: Filed for the card it was filed
// from (domain.mjs filedFromOf), else Related to.
async function postHeldLinks(site, key) {
  const { item } = await loadItem(site, key);
  const ask = item.from_ask && (await readEvents(site)).find((e) => e.id === item.from_ask && e.kind === 'ask');
  const filed = ask?.data?.asked?.by === 'orchestrator' ? filedFromOf(ask.data.asked, ask.data.links) : undefined;
  for (const other of (await linksOf(site, key)).related) {
    const command = other === filed ? 'filed' : 'related';
    const last = (await readThreadLog(threadFile(site, other))).filter((m) => ['related', 'unrelated', 'filed'].includes(m.command) && m.card === key).at(-1);
    if (last?.command !== command) await appendCommand(site, other, { command, card: key });
  }
}
// A new task's words (what) must link each task they name, by any link in links (keys): → refuses naming the rest.
export async function refuseUnlinked(site, what, words, links) {
  const unlinked = (await namedTasks(site, words)).filter((n) => !links.includes(n.key));
  if (!unlinked.length) return;
  const one = unlinked.length === 1;
  fail(`${what} names ${listed(unlinked.map((n) => `${n.name} (${n.key})`))} without linking ${one ? 'it' : 'them'}: add --relate ${unlinked.map((n) => n.key).join(',')}, or link ${one ? 'it' : 'each'} as --parent, --blocked-by or --blocks`);
}
// The latest text of ask eventId: its last edit's, else its own.
export async function askWordsOf(site, eventId) {
  const events = await readEvents(site);
  const edit = events.filter((e) => e.kind === 'ask-edited' && e.data?.id === eventId && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  return edit ? edit.data.text : events.find((e) => e.id === eventId && e.kind === 'ask')?.data?.text || '';
}
// Who asked ask eventId and when, with its words, as its task's Original task holds them; undefined with no such ask.
export async function originalAsk(site, eventId) {
  const e = (await readEvents(site)).find((x) => x.id === eventId && x.kind === 'ask');
  if (!e) return undefined;
  const slack = outsideOf(e);
  const asker = e.data?.asked ? `Filed by ${askedBy(e.data.asked)}` : slack ? `Asked on Slack${slack.by ? ` by ${slack.by}` : ''}` : 'Asked by the owner';
  return { asked: `${asker}, ${noteStamp(new Date(e.ts))}`, words: await askWordsOf(site, eventId) };
}
// The issue numbers of the board's repo that words name, as #N, GH-N or the issue's URL; quoted words name none. A PR
// is never an issue: a /pull/<n> URL isn't one, nor is a #N or GH-N the hub's GitHub state knows as a PR of the repo.
async function issuesNamed(words, repo) {
  const bare = String(words).replace(QUOTED, ' ');
  const prs = Object.keys((await readJSON(githubStateFile(), {})).prs || {}).map((k) => /^(.+)#(\d+)$/.exec(k)).filter((m) => m && m[1].toLowerCase() === String(repo).toLowerCase()).map((m) => Number(m[2]));
  const found = [...bare.matchAll(/(?<![\w/#.-])(?:#|GH-)([1-9]\d*)(?![\w-])/g)].map((m) => Number(m[1])).filter((n) => !prs.includes(n));
  for (const m of bare.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)(?!\d)/g)) if (m[1].toLowerCase() === String(repo).toLowerCase()) found.push(Number(m[2]));
  return [...new Set(found)];
}
// docs/adr/2026-11-16-2000-an-ask-places-every-issue-it-names.md
// On a GitHub board, an ask's words (what) must place each issue of the board's repo they name: as the card's ticket, or
// through a link (links, keys) to a task holding it. Whether it is the ask's topic, a parent, a blocker or only related
// stays the orchestrator's call; the refusal names the options. canTicket: the command can give the card a --ticket.
export async function refuseUnplaced(site, what, words, { links, ticket, repo, canTicket }) {
  if ((await boardSource(site))?.source !== 'github') return;
  const held = new Set();
  for (const key of links) held.add((await loadItem(site, key)).item.ticket);
  const own = /^(?:#|GH-)?([1-9]\d*)$/.exec(String(ticket ?? ''));
  if (own) held.add(`#${own[1]}`);
  const unplaced = (await issuesNamed(words, repo)).filter((n) => !held.has(`#${n}`));
  if (!unplaced.length) return;
  const one = unplaced.length === 1;
  const topic = canTicket ? `if ${one ? 'it is' : 'one is'} the ask's direct topic, add --ticket ${one ? unplaced[0] : '<issue>'} so the owner's Done closes it; otherwise ` : '';
  fail(`${what} names issue ${listed(unplaced.map((n) => `#${n}`))} without placing ${one ? 'it' : 'them'}: ${topic}link the task that holds ${one ? 'it' : 'each'} as --relate, --parent or --blocked-by (an issue no task holds yet: item add <file>/GH-<n> imports it first)`);
}
// The cards card key is linked with, whichever card stores the link: its Parent and children, its Related to, and the
// tasks it waits on or blocks.
export async function linkedWith(site, key) {
  const linked = new Set();
  for (const entry of await itemSources(site)) {
    for (const it of (await readJSON(entry.file, null))?.items || []) {
      const own = `${entry.slug}/${it.id}`;
      const out = [...[it.parent, ...it.related || []].filter(Boolean).map((r) => depKey(entry.slug, r)), ...depCards(entry.slug, it.deps)];
      if (own === key) out.forEach((k) => linked.add(k));
      else if (out.includes(key)) linked.add(own);
    }
  }
  return linked;
}

// A link shows on both cards whichever stores it, so taking one off means taking it off the other card too: → the
// write that drops key from the Related to of each other card that drop(<its key>) picks, run once key's own item file
// file is written.
const dropLinksTo = (site, key, drop) => async () => {
  for (const entry of await itemSources(site)) {
    const itemFile = await readJSON(entry.file, null);
    let changed = false;
    for (const it of Array.isArray(itemFile?.items) ? itemFile.items : []) {
      const own = `${entry.slug}/${it.id}`;
      if (own === key || !drop(own) || !(it.related || []).some((r) => depKey(entry.slug, r) === key)) continue;
      it.related = it.related.filter((r) => depKey(entry.slug, r) !== key);
      if (!it.related.length) delete it.related;
      changed = true;
    }
    if (changed) await writeJSON(entry.file, itemFile);
  }
};

// docs/adr/2026-11-06-1130-linking-two-cards-posts-a-keyed-line-in-both-threads.md
// The links card key has, whichever card stores them: the cards it is Related to and its Parent (keys).
export async function linksOf(site, key) {
  const related = new Set();
  let parent = null;
  for (const entry of await itemSources(site)) {
    for (const it of (await readJSON(entry.file, null))?.items || []) {
      const own = `${entry.slug}/${it.id}`;
      const stored = (it.related || []).map((r) => depKey(entry.slug, r));
      if (own === key) { stored.forEach((r) => related.add(r)); if (it.parent) parent = depKey(entry.slug, it.parent); }
      else if (stored.includes(key)) related.add(own);
    }
  }
  return { related, parent };
}

// A keyed line in each thread (domain.mjs COMMANDS) for every link key gained or lost between before and after
// (linksOf): Related to or Unrelated from, and Follow-up in the Parent's thread with Follow-up of in the child's. A card
// filed with its Parent (item add --parent) reads Created ticket in its Parent's thread and Created from in its own.
// held: key is a New card, whose Related to line in the other card's thread waits until it leaves New (postHeldLinks).
// who and sendId: the owner's link or unlink (relateItem), whose lines are theirs, key's with the tap's sendId.
export async function postLinkLines(site, key, before, after, { spunOut = false, held = false, filed, who, sendId } = {}) {
  const both = async (command, other, mine = command, theirs = command) => {
    await appendCommand(site, key, { command: mine, card: other, who, sendId });
    await appendCommand(site, other, { command: theirs, card: key, who });
  };
  // filed: the card key was filed from, whose line reads Filed key and key's own is drawn from its ask (domain.mjs askedLine).
  for (const other of after.related) if (!before.related.has(other) && other === filed) { if (!held) await appendCommand(site, other, { command: 'filed', card: key }); }
  else if (!before.related.has(other)) await (held ? appendCommand(site, key, { command: 'related', card: other }) : both('related', other));
  for (const other of before.related) if (!after.related.has(other)) await both('unrelated', other);
  if (after.parent && after.parent !== before.parent) await (spunOut ? both('created-from', after.parent, 'created-from', 'created') : both('followup-of', after.parent, 'followup-of', 'followup'));
}

// --related for card key: the list replaces the cards it is related to; "" is none. Each card the list leaves out
// loses its own link to key too.
async function setRelated(site, key, item, related) {
  const list = await relatedKeys(site, key, related, '--related');
  if (list.length) item.related = list; else delete item.related;
  return dropLinksTo(site, key, (own) => !list.includes(own));
}

// --unrelate for card key: the listed cards come off its Related to, and key off theirs; the rest stay.
function unrelateCards(site, key, item, list) {
  const kept = (item.related || []).filter((r) => !list.includes(depKey(parseKey(key).file, r)));
  if (kept.length) item.related = kept; else delete item.related;
  return dropLinksTo(site, key, (own) => list.includes(own));
}

// → one report per PR on the card, in its order, each naming its repo.
export async function prReport(site, key) {
  const { itemFile, item } = await loadItem(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const prs = cardPRs(item, boardRepoOf(site, itemFile));
  if (!prs.length) fail(`${key} has no repo`);
  const since = item.gh_since || '1970-01-01T00:00:00Z';
  try {
    const me = settingsOf(await boardConfig(site)).github_login || await githubLogin();
    return await Promise.all(prs.map(async ({ repo, number }) => ({ repo, ...reportOf(await fetchPR({ repo, pr: number, since }), { pr: number, since, me }) })));
  } catch (e) { fail(e.message); }
}

// `pr comment` and `pr reply`: Claude's words on a PR, a number in the board's repo or owner/repo#n in another, posted
// as the board's github-login with the signature and marker added (hub/pr-report.mjs postToPR), so the next `pr` leaves
// them out. A reply clears the inline comment it answers and the replies in its thread; a comment clears the
// comments and reviews of that PR answers names, each of which must be waiting, refused before anything posts
// (docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md). Words go back only to a comment naming
// kickflip, each judged on its own: a reply needs one waiting in its thread, --answers every comment it names, and a
// comment answering none one waiting on that PR
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// The post goes through the one seam for a task's posts, on each task it answers
// ([Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)):
// one GitHub refuses writes a red line there and fails the command, and one that goes after clears it.
// → {lines}
export async function postPR(site, pr, { replyTo, body, answers }) {
  const command = replyTo === undefined ? 'pr comment' : 'pr reply';
  const ref = parsePRRef(pr) || fail(`${command} takes a PR number or owner/repo#<n>`);
  if (replyTo !== undefined && !/^[1-9]\d*$/.test(replyTo)) fail('pr reply takes the id of the review comment it answers');
  const ids = answers === undefined ? [] : String(answers).split(',').map((id) => id.trim());
  if (ids.some((id) => !/^[1-9]\d*$/.test(id))) fail('--answers takes the ids of the comments or reviews it answers, comma-separated');
  const words = text(body, '--body').trim();
  if (words.split('\n').at(-1) === githubSignOffLine() || words.includes(CLAUDE_MARK)) fail(`${command} adds the signature and the claude-bridge marker itself; pass only your words`);
  const repo = ref.repo || boardRepoOf(needSite(site), {}) || fail(`${command} needs a board on GitHub; this board has no repo there`);
  const name = ref.repo ? pr : `#${pr}`;
  const onPR = (c) => c.repo === repo && c.pr === ref.number;
  const answered = replyTo === undefined
    ? (c) => onPR(c) && c.kind !== 'review_comment' && ids.includes(String(c.id))
    : (c) => onPR(c) && c.kind === 'review_comment' && [c.id, c.in_reply_to].map(String).includes(replyTo);
  const queue = await waitingComments(site);
  const waiting = queue.filter(({ comment }) => answered(comment));
  const missing = ids.filter((id) => !waiting.some(({ comment }) => String(comment.id) === id));
  if (missing.length) fail(`no PR comment ${missing.join(', ')} waits on PR ${name}: pr comment --answers takes a waiting comment or review of that PR, and an inline one is answered with pr reply`);
  const rule = `${command} posts words back only to a comment that names kickflip`;
  if (replyTo !== undefined && !waiting.some(({ comment }) => comment.kickflip)) fail(`${rule}; no comment waiting in inline thread ${replyTo} on PR ${name} does: act on it and pr skip it instead`);
  const unnamed = waiting.find(({ comment }) => !comment.kickflip);
  if (ids.length && unnamed) fail(`${rule}; ${unnamed.comment.who}'s ${PR_NOUNS[unnamed.comment.kind]} ${unnamed.comment.id} on PR ${name} names none: act on it and pr skip ${unnamed.key} ${unnamed.comment.id} instead`);
  if (replyTo === undefined && !ids.length && !queue.some(({ comment }) => onPR(comment) && comment.kickflip)) fail(`pr comment without --answers posts only on a PR where a waiting comment names kickflip; none on PR ${name} does`);
  const tasks = new Set((ids.length || replyTo !== undefined ? waiting : queue.filter(({ comment }) => onPR(comment) && comment.kickflip)).map(({ key }) => key));
  const post = { source: 'github', what: replyTo === undefined ? 'a PR comment' : 'a PR reply', pr: { type: 'pr', project: repo, id: ref.number } };
  let url;
  try { url = await postToPR({ repo, pr: ref.number, replyTo, body: signed(words), login: settingsOf(await boardConfig(site)).github_login }); }
  catch (e) {
    for (const key of tasks) await recordPost(site, { ...post, key, error: e.message });
    fail(e.message);
  }
  for (const key of tasks) await recordPost(site, { ...post, key, link: url });
  const lines = [`posted on PR ${name}: ${url}`];
  for (const { key, comment } of waiting) {
    await clearPRComment(site, key, comment, 'pr-comment-answered', { who: comment.who }, url);
    lines.push(`answered ${comment.who}'s PR comment ${comment.id} on ${key}`);
  }
  return { lines };
}

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
// The hub's poll queues comment, a PR comment that needs a reply ({id, kind, repo, pr, at, who, words, url, in_reply_to?}),
// on card key once: it waits there until answered or skipped.
export async function queuePRComment(site, key, comment) {
  const { source, itemFile, item } = await loadItem(site, key);
  if (prComments(item).some((c) => c.kind === comment.kind && c.id === comment.id)) return;
  item.pr_comments = [...prComments(item), comment];
  await writeJSON(source.file, itemFile);
}
// Every comment waiting on a card of the board: [{key, comment}].
async function waitingComments(site) {
  const out = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const item of itemFile?.items || []) for (const comment of prComments(item)) out.push({ key: `${source.slug}/${item.id}`, comment });
  }
  return out;
}
// Takes comment off card key's queue, with the thread line kind saying how it ended, linking link.
async function clearPRComment(site, key, comment, line, inputs, link) {
  const { source, itemFile, item } = await loadItem(site, key);
  const kept = prComments(item).filter((c) => !(c.kind === comment.kind && c.id === comment.id));
  if (kept.length) item.pr_comments = kept; else delete item.pr_comments;
  await writeJSON(source.file, itemFile);
  await appendStatus(site, key, line, inputs, { link });
}
// `pr skip <task> <comment id> --why`: a comment waiting on the task that needs no answer, taken off its queue with a
// thread line giving why. → {lines}
export async function skipPRComment(site, key, id, why) {
  needSite(site);
  const reason = text(why, '--why').trim();
  const comment = prComments((await loadItem(site, key)).item).find((c) => String(c.id) === String(id))
    || fail(`no PR comment ${id} waits on ${key}: pr skip takes the id of a comment its waits name`);
  await clearPRComment(site, key, comment, 'pr-comment-skipped', { who: comment.who, why: reason }, comment.url);
  return { lines: [`skipped ${comment.who}'s PR comment ${comment.id} on ${key}`] };
}

// [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md)
export const FIX_VERBS = ['removed', 'fixed', 'added'];
// `pr fixed <task> <comment id> --verb <verb> --commit <sha>`: a comment waiting on the task, anyone's, that a pushed
// commit on its PR's branch fixed. Posts "🛹 <verb> in <commit>" where the comment was written (an inline one in its
// thread, else the PR's conversation), the commit a link, and nothing else, then clears its wait. → {lines}
export async function fixPRComment(site, key, id, { verb, commit }) {
  needSite(site);
  if (!FIX_VERBS.includes(verb)) fail(`--verb is removed, fixed or added, not "${verb}"`);
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) fail(`--commit takes a commit's sha, 7 to 40 hex digits, not "${commit}"`);
  const { itemFile, item } = await loadItem(site, key);
  const comment = prComments(item).find((c) => String(c.id) === String(id))
    || fail(`no PR comment ${id} waits on ${key}: pr fixed takes the id of a comment its waits name`);
  const { repo, pr } = comment;
  const name = repo === boardRepoOf(site, itemFile) ? `#${pr}` : `${repo}#${pr}`;
  const login = settingsOf(await boardConfig(site)).github_login;
  let sha, url;
  try { sha = await commitOnPR({ repo, pr, sha: commit, login }); } catch (e) { fail(e.message); }
  if (!sha) fail(`commit ${commit} is not on PR ${name}'s branch: pr fixed takes a commit pushed to it`);
  const replyTo = comment.kind === 'review_comment' ? String(comment.in_reply_to ?? comment.id) : undefined;
  try { url = await postToPR({ repo, pr, replyTo, body: marked(`🛹 ${verb} in ${commitLink({ repo, pr, sha })}`), login }); } catch (e) { fail(e.message); }
  await clearPRComment(site, key, comment, 'pr-comment-fixed', { who: comment.who, verb, sha: sha.slice(0, 7) }, url);
  return { lines: [`posted on PR ${name}: ${url}`, `fixed ${comment.who}'s PR comment ${comment.id} on ${key}`] };
}

// `pr rereview <task>`: on each open PR of the task whose head moved past its newest approval (not by the board's
// rebase alone), asks that approver to look again in a fixed line naming the head commit, once per head: a PR whose
// thread already has the rereview-asked line for that head is skipped. Refused when no PR is left to ask. → {lines}
export async function askRereview(site, key) {
  needSite(site);
  const { itemFile, item } = await loadItem(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const repo = boardRepoOf(site, itemFile);
  const login = settingsOf(await boardConfig(site)).github_login;
  const asked = new Set((await readThreadLog(threadFile(site, key))).filter((m) => m.kind === HUB && m.line === 'rereview-asked').map((m) => fillRefs(m.text, m.refs)));
  const asks = [];
  const skipped = [];
  for (const p of cardPRs(item, repo)) {
    let fetched;
    try { fetched = await fetchPR({ repo: p.repo, pr: p.number, comments: false }); } catch (e) { fail(e.message); }
    const { view, reviews } = fetched;
    const approval = reviews.filter((r) => r.state === 'APPROVED').sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at))).at(-1);
    if (view.state !== 'OPEN' || !approval?.user?.login || approval.commit_id === view.headRefOid || onlyRebased(item, approval.commit_id, view.headRefOid)) continue;
    const inputs = { who: approval.user.login, pr: prRefOf({ repo: p.repo, number: p.number }), sha: view.headRefOid.slice(0, 7) };
    (asked.has(hubText('rereview-asked', inputs)) ? skipped : asks).push({ ...p, inputs, head: view.headRefOid });
  }
  const skips = skipped.map((s) => `PR ${prNames([s], repo)} at ${s.inputs.sha}`);
  if (!asks.length && skipped.length) fail(`every PR on ${key} that changed after its approval was already asked to be looked at again at its head (${skips.join(', ')}): pr rereview asks once per head`);
  if (!asks.length) fail(`no PR on ${key} changed after its approval, so no approver has anything to look again at`);
  const lines = [];
  for (const a of asks) {
    const name = prNames([a], repo);
    let url;
    try { url = await postToPR({ repo: a.repo, pr: a.number, body: marked(`🛹 @${a.inputs.who}, changed after your approval in ${commitLink({ repo: a.repo, pr: a.number, sha: a.head })}: please look again`), login }); }
    catch (e) { fail(e.message); }
    await appendStatus(site, key, 'rereview-asked', a.inputs, { link: url });
    lines.push(`asked ${a.inputs.who} to look again at PR ${name}: ${url}`);
  }
  return { lines: [...lines, ...skipped.map((s) => `skipped PR ${prNames([s], repo)}: already asked at ${s.inputs.sha}`)] };
}

export const boardSource = async (site) => storedTickets((await boardConfig(site)).tickets);

// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md
// `board.mjs merge`: merges the card's PRs with gh --squash, in the card's order, once GitHub reads every open one
// approved, green and CLEAN (domain.mjs mergeBlockers, the test the Merge button uses), then records the card merged
// (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md). A PR already merged or closed is left as it is. It refuses
// commits after the newest approval unless afterApproval says why they're trivial, and a card with manual steps unless
// confirmed quotes the owner. A refusal names every reason, each after its PR's name on a card with several, and also
// goes in the card's thread when tapped, the owner's Merge tap (server.mjs).
export async function mergeCard(site, key, { afterApproval, confirmed, tapped } = {}) {
  needSite(site);
  const { itemFile, item } = await loadItem(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const card = await shownCard(site, key);
  if (card.finished) fail(`${key} is done`);
  // docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: auto-merge's refusal too.
  const blocked = blockWordsOf(card);
  if (blocked) {
    if (tapped) await appendStatus(site, key, 'merge-blocked', { blocked });
    fail(`Not merged: blocked ${blocked}.`);
  }
  const repo = boardRepoOf(site, itemFile);
  const prs = cardPRs(item, repo);
  if (!prs.length) fail(`${key} has no repo`);
  const now = new Date().toISOString();
  // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: GitHub's limit refusing a read or the merge
  // goes in the card's thread with its reset.
  const limited = (until) => appendStatus(site, key, 'gh-limited', { what: 'Not merged', words: limitWords(until) });
  let fetched;
  try { fetched = await Promise.all(prs.map((p) => fetchPR({ repo: p.repo, pr: p.number, comments: false }))); } catch (e) {
    if (e.limited) await limited(e.limited);
    fail(e.message);
  }
  const states = fetched.map(({ view }) => view);
  if (allLanded(states)) {
    const merged = prs.map((p, i) => ({ ...p, at: states[i].mergedAt })).filter((_, i) => states[i].state === 'MERGED');
    return setItem(site, key, { merged, closing: ['already-merged', prsInputs(merged, repo)] });
  }
  const open = prs.map((p, i) => ({ ...p, ...fetched[i] })).filter(({ view }) => view.state === 'OPEN');
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a card no reviewer is on merges with no approval.
  const needsApproval = reviewersOf(itemFile, (await boardConfig(site)).reviewers || []).length > 0;
  const reasons = [];
  let after = false;
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: the board's rebase-only pushes
  // after the approval are trivial, and the merge says so.
  let rebasedOnly = false;
  for (const p of open) {
    const { view, reviews } = p;
    const { failing, pending } = reportOf(p, { pr: p.number, since: now, me: null });
    const own = mergeBlockers({ ...view, checks: { state: failing.length ? 'fail' : pending ? 'pending' : 'pass', failing, pending } }, { needsApproval });
    const approved = reviews.filter((r) => r.state === 'APPROVED').sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at))).at(-1)?.commit_id;
    let later = Boolean(approved && view.headRefOid && approved !== view.headRefOid);
    if (later && afterApproval === undefined && onlyRebased(item, approved, view.headRefOid)) { later = false; rebasedOnly = true; }
    after ||= later;
    if (later && afterApproval === undefined) own.push(`commits after the approval: pass --after-approval "<why they are trivial>" when they are, else pr rereview ${key} asks the approver to look again`);
    reasons.push(...(prs.length > 1 ? own.map((r) => `${prNames([p], repo)} ${r}`) : own));
  }
  if (!open.length) reasons.push(prs.length > 1 ? 'every PR is closed' : 'PR is closed');
  if (afterApproval !== undefined && !after) fail('--after-approval: no commit came after the approval; drop it');
  const steps = item.manual_steps?.length ? (confirmed === undefined ? null : await ownerQuote(site, confirmed, '--confirmed')) : undefined;
  if (confirmed !== undefined && steps === undefined) fail(`--confirmed: ${key} has no manual steps; drop it`);
  if (steps === null) reasons.push('manual steps: merge only on the owner\'s word, with --confirmed "<their words>"');
  if (reasons.length) {
    const why = `Not merged: ${reasons.join('; ')}.`;
    if (tapped) await appendStatus(site, key, 'merge-refused', { why: reasons.join('; ') });
    fail(why);
  }
  // docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md: the squash commit is the
  // PR's title, ending " (<ticket>)" with the card's ticket and not GitHub's " (#<PR>)"
  // (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), over its body
  // and the card's trailers. docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md: every PR's title is a
  // Conventional subject before any merges.
  const sources = [];
  for (const p of open) {
    const viewed = await gh(['pr', 'view', String(p.number), '--repo', p.repo, '--json', 'title,body,commits']);
    if (viewed.limited) await limited(viewed.limited);
    if (viewed.status !== 0) fail(`gh pr view ${prNames([p], repo)} failed: ${viewed.stderr.trim().split('\n')[0] || `gh exited ${viewed.status}`}`);
    const source = JSON.parse(viewed.stdout);
    const fault = subjectFault(source.title);
    if (fault) fail(`PR ${prNames([p], repo)}'s title "${source.title}" ${fault}; retitle it with gh pr edit ${p.number} --repo ${p.repo} --title "<type>(<scope>): <summary>" and merge again`);
    sources.push(source);
  }
  const done = [];
  const { ticket, refs } = await commitRefs(site, key);
  for (const [n, p] of open.entries()) {
    const { title, body, commits } = sources[n];
    const message = ['--subject', withTicket(title, ticket), '--body', squashBody(refs, body, commits)];
    const merged = await gh(['pr', 'merge', String(p.number), '--repo', p.repo, '--squash', ...message], { timeout: 120_000 });
    if (merged.limited) await limited(merged.limited);
    if (merged.status !== 0) fail(`gh pr merge ${prNames([p], repo)} failed: ${merged.stderr.trim().split('\n')[0] || `gh exited ${merged.status}`}${done.length ? ` (merged ${prNames(done, repo)} before it)` : ''}`);
    done.push(p);
  }
  // The merge is the board's status line, and the orchestrator's words on it, when it gave any, its message after.
  const said = [afterApproval !== undefined && `After the approval: ${text(afterApproval, '--after-approval')}`,
    rebasedOnly && `After the approval: only the board's rebase onto ${item.rebased.at(-1).base}.`, steps && `The owner's word on the manual steps: "${steps}"`].filter(Boolean);
  const set = await setItem(site, key, { merged: done });
  if (said.length) await appendMessage(site, key, { text: said.join(' ') });
  return set;
}

// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
// The card's verified branch waiting for the owner's Merge ({branch, at, tapped?}), or null.
export async function heldMerge(site, key) {
  return (await loadItem(site, key)).item.merge_ready || null;
}
// The owner's Merge on a held card. tapped, the tap's time, is the go that the land it starts, and a lander after it,
// finish on. → the held merge
export async function tapMerge(site, key) {
  const { source, itemFile, item } = await loadItem(site, key);
  const card = await shownCard(site, key);
  if (!item.merge_ready || card.finished) fail(`${key} isn't waiting for its Merge`);
  const blocked = blockWordsOf(card);
  if (blocked) fail(`${key} is blocked ${blocked}, so its Merge waits until nothing blocks it`);
  item.merge_ready.tapped = new Date().toISOString();
  await writeJSON(source.file, itemFile);
  return item.merge_ready;
}
// The Claude model of the card's newest builder record that kept a worktree, for its lander.
export async function builderModel(site, key) {
  const { source, item } = await loadItem(site, key);
  const records = (await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readJSON(f, null)))).filter((r) => r?.worktree?.path && r.kind !== HELPER);
  return records.sort((a, b) => String(b.started).localeCompare(String(a.started)))[0]?.model;
}

// Links ticket, or makes one from the card's title and body (its notes file, else body), in the board's source, setting
// item.ticket, and ticket_created when kickflip made it. A board with no source has no tickets, so its cards stay tasks
// (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md). The one way a ticket is made or linked
// (board/ticket-paths.test.mjs).
async function assignTicket(site, itemFile, item, ticket, options, dir, body) {
  const source = (await boardSource(site)) || fail(NO_SOURCE);
  try {
    body ??= ticket === undefined && item.plan ? await fs.readFile(await planPath(dir, item.plan), 'utf8') : item.notes || '';
    // A made ticket's body leaves the board, so the notes' task keys go as their external forms (cites.mjs renderCites).
    if (ticket === undefined && site) body = renderCites((await boardTasks(site)).tasks, body);
    const r = await resolveTicket(source, { ticket, title: item.title, body, repo: boardRepoOf(site, itemFile) }, options);
    item.ticket = r.ticket;
    if (r.created) item.ticket_created = true; else delete item.ticket_created;
  } catch (e) { if (e instanceof BoardError) throw e; fail(e.message); }
}
const NO_SOURCE = 'this board has no ticket source, so its tasks get no tickets; pick GitHub issues or Linear in Board settings first';
// The next task's id, T-<n> past the highest on the board, its Done archive included, so a key is never reused. Run under
// the tickets lock (ticketWrite).
// A card dropped from its item file (dropCard) leaves its number there as last_task.
export async function nextTaskId(site) {
  const ids = [];
  const dropped = [];
  for (const entry of await itemSources(site)) {
    const itemFile = await readJSON(entry.file, {});
    ids.push(...(itemFile.items || []).map((it) => it.id));
    dropped.push(Number(itemFile.last_task) || 0);
  }
  if (site) ids.push(...(await readArchive(site)).map((a) => a.item?.id));
  return `T-${Math.max(0, ...dropped, ...ids.map((id) => Number(/^T-([1-9]\d*)$/.exec(String(id))?.[1] || 0))) + 1}`;
}

export const ticketWrite = (site, fn) => withFileLock(path.join(site || wavesDir(), 'tickets'), fn, { heartbeat: true });
export const setItem = (site, key, changes, options) => (changes.ticket !== undefined || changes.newTicket || changes.phase === 'ready'
  ? ticketWrite(site, () => changeItem(site, key, changes, options)) : changeItem(site, key, changes, options));
export const addItem = (site, key, details, options) => ticketWrite(site, () => createItem(site, key, details, options));

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
// The tickets a task on the board names, in any lane, its Done archive included: each stored ticket, each legacy Linear
// link, and #n for a GH-<n> id. → a Set
export async function namedTickets(site) {
  const named = new Set();
  const add = (item) => {
    if (item?.ticket) named.add(String(item.ticket));
    for (const id of item?.linear || []) named.add(String(id));
    const n = /^GH-([1-9]\d*)$/.exec(String(item?.id ?? ''))?.[1];
    if (n) named.add(`#${n}`);
  };
  for (const entry of await itemSources(site)) for (const item of (await readJSON(entry.file, {})).items || []) add(item);
  for (const entry of await readArchive(site)) add(entry.item);
  return named;
}
// The hub's issue pull (tickets/issue-pull.mjs): under the tickets lock, so an issue the board is creating at ready is named
// by its task before it is read, files each entry pick(named) returns, [{id, ticket, title, notes}], as a discussing task
// <id> in item file slug, its ticket linked. → {filed: [{key, entry}], failed: [message]}
export const fileIssues = (site, slug, pick) => ticketWrite(site, async () => {
  const filed = [], failed = [];
  for (const entry of pick(await namedTickets(site))) {
    try {
      const { key } = await createItem(site, `${slug}/${entry.id}`, { ticket: entry.ticket, title: entry.title, phase: 'discussing', pulled: true, notes: entry.notes });
      filed.push({ key, entry });
    } catch (e) { failed.push(`could not file issue ${entry.ticket} (${e.message})`); }
  }
  return { filed, failed };
});

// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md
// A fork's hub (hub/upstream-merge.mjs) files the task that merges upstream's release tag v<version>, already fetched
// into the checkout, as a large task in item file slug, marked upstream_merge: v<version> so its land keeps the merge
// commit (commitRefs). ready (the hub's auto update box): it is staged and readied at once, so the pull builds it;
// otherwise it is discussing and marked waiting on the owner's Implement. → its key
export const fileUpstreamMerge = (site, slug, { version, ready }) => ticketWrite(site, async () => {
  const tag = `v${version}`;
  const notes = [
    `Upstream (lovek4d/kickflip) released ${tag} and npm serves it. The hub fetched the tag into this checkout, so \`git merge ${tag}\` on this task's branch brings it in.\n`,
    "- Resolve each conflict so the fork's own changes keep working on top of upstream's.",
    "- Where a conflict is a real choice between the fork's behaviour and upstream's, ask rather than pick.",
    `- Keep the merge as a commit of its own (\`git merge ${tag}\`, conflict fixes in it or after): the land makes it one merge commit on main whose parents are main and ${tag}, and runs the tests as for any task.`,
    `- If the land conflicts with main, run \`git merge main\` on the branch and fix it there; never rebase, which drops the merge.`,
  ].join('\n');
  const { key } = await createItem(site, slug, { title: `chore: merge upstream ${tag}`, notes, size: 'large', phase: 'discussing', implement: !ready });
  const { source, itemFile, item } = await loadItem(site, key);
  item.upstream_merge = tag;
  if (ready) Object.assign(item, { phase: 'staging', staged_at: new Date().toISOString() });
  await writeJSON(source.file, itemFile);
  if (!ready) return key;
  await appendCommand(site, key, { command: 'staged', ts: item.staged_at });
  await changeItem(site, key, { phase: 'ready', text: `Filed ready by the hub: upstream released ${tag} and auto update is on` });
  return key;
});

// docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md
// The hub's poll found the issue ticket of task key closed or gone upstream (tickets/issue-pull.mjs closeGone). A task no
// build has started closes Done, its ticket left alone; a started one gets a thread line, once. → 'closed', 'noted', or
// null when there was nothing to do.
export async function issueClosedUpstream(site, key, ticket) {
  const { source, itemFile, item } = await loadItem(site, key);
  if (item.lane === 'done' || item.ticket !== ticket) return null;
  const records = await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readJSON(f, null)));
  const started = item.lane !== 'todo' || records.some((r) => r && builds(r)) || item.branch || hasPR(item) || item.pushed || item.merge_ready;
  const named = { ticket: ticketRef(ticket, boardRepoOf(site, itemFile)) ?? ticket };
  if (!started) {
    await setItem(site, key, { done: true, force: true, closing: ['issue-closed', named] });
    return 'closed';
  }
  if ((await readThreadLog(threadFile(site, key))).some((m) => m.line === 'issue-closed-started')) return null;
  await appendStatus(site, key, 'issue-closed-started', named);
  return 'noted';
}

// Card added, just written, blocks each of blocked (ids in its item file, or keys), which gains it as a dep, and waits
// on each of deps: on a site, an Unblocks and a Blocked by line, one in each thread, for each.
export async function blockLines(site, added, blocked, deps, options) {
  const { file: slug, id } = parseKey(added);
  for (const other of blocked) {
    const target = depKey(slug, other);
    const { item: waiting } = await loadItem(site, target);
    await changeItem(site, target, { deps: [...(waiting.deps || []), parseKey(target).file === slug ? id : added].join(',') }, options);
    if (site) {
      await appendCommand(site, added, { command: 'unblocks', card: target });
      await appendCommand(site, target, { command: 'blocked-by', card: added });
    }
  }
  for (const other of site ? depCards(slug, deps) : []) {
    await appendCommand(site, added, { command: 'blocked-by', card: other });
    await appendCommand(site, other, { command: 'unblocks', card: added });
  }
}

// docs/adr/2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md
// The Original task of a task filed from task key: "From" or, for a split, "Split from" it, over the words that task came
// with: its ask's, its imported ticket's, or the quote its own Original task carries from the task it came from.
async function sourcedOriginal(site, key, split) {
  const { source, item } = await loadItem(site, key);
  const ask = item.from_ask && await originalAsk(site, item.from_ask);
  const under = ask ? quoted(askedOriginal(ask)) : item.plan && await carriedQuote(await planPath(source.dir, item.plan, { missingOk: true }));
  return `${split ? 'Split from' : 'From'} ${key}: ${item.title}${under ? `\n\n${under}` : ''}`;
}
// An Original task with words under its head: an imported ticket's, quoted whole by a task filed from it, or a sourced
// task's, whose quote passes on as it is.
const CARRIED = /^## Original task\n((Ticket |From |Split from ).*\n\n((?:>.*\n)+))/m;
async function carriedQuote(file) {
  const found = existsSync(file) && CARRIED.exec(await fs.readFile(file, 'utf8'));
  if (!found) return undefined;
  const [, whole, head, quote] = found;
  return head === 'Ticket ' ? quoted(whole) : quote.trimEnd();
}
// The Original task of an imported ticket's task: the ticket with its link, over its title and body quoted as the source
// gives them.
async function ticketOriginal(site, itemFile, ticket, options) {
  const words = await ticketWords(await boardSource(site), ticket, { repo: boardRepoOf(site, itemFile) }, options).catch((e) => fail(e.message));
  return askedOriginal({ asked: `Ticket ${ticket}, ${words.url}`, words: [words.title, words.body].filter(Boolean).join('\n\n') });
}

// → {file, key}. A new card starts in Todo, placed as it is made, as a task with no ticket unless ticket links one or
// newTicket makes one (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md). key is <file>/<id>, or
// <file> alone, which names the card from its ticket, or T-<n> for a task. parent is the card it was spun out of
// (docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md); split, a split of that Parent, copies its gates.
// docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md: phase files the card at once, with
// relate its Related to. docs/adr/2026-11-06-1700-a-boards-lessons-live-in-the-product.md: with intake and a site, phase
// is required, so no card an agent adds reads New; a card added with no phase starts discussing. filed is the
// orchestrator's item add on a board, which names where the task came from, links the tasks it names and writes the
// task's notes in the lead sections.
async function createItem(site, key, { tag, title, notes, notesFrom, before, deps, ticket, newTicket, pickUpAt, block, parent, split, size, model, phase, state, relate, fromAsk, text: said, refs, implement, intake = false, filed = false, replyOn, pulled = false }, options) {
  const { file: slug, id } = key.includes('/') ? parseKey(key) : { file: key };
  if (id !== undefined) domId(id, 'the item id');
  // docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md: the one staging an agent files.
  const stagedSplit = phase === 'staging' && split && parent !== undefined && intake && Boolean(site);
  checkPhase(stagedSplit ? undefined : phase, state);
  if (said !== undefined) text(said, '--text');
  // docs/adr/2026-11-13-2050-a-task-filed-by-the-orchestrator-opens-with-its-first-message.md
  if (said !== undefined && fromAsk === undefined && phase !== 'discussing') fail('--text goes with --from-ask, or with --phase discussing');
  if (fromAsk !== undefined && said === undefined) fail('--from-ask needs --text "<first line>", the item\'s first thread line after the ask');
  if (ticket !== undefined && newTicket) fail('pass --ticket <id> to link a ticket or --new-ticket to make one, not both');
  // docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md
  if (split && parent === undefined) fail(SPLIT_NEEDS_PARENT);
  if (intake && site && parent !== undefined && !stagedSplit) fail(`a task filed from another comes in as an ask: item add ${slug} --ask "<the request>" --parent ${parent}${split ? ' --split' : ''}, which triage titles, notes and sorts`);
  // docs/adr/2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md: a task of your own names the
  // task it came from; an ask's filing and an imported ticket, which are someone's own words, need not.
  const imported = ticket !== undefined || (id !== undefined && Boolean(ticketNamed(await boardSource(site), id)));
  const sourced = parent !== undefined || String(relate ?? '').split(',').some((r) => r.trim());
  if (filed && fromAsk === undefined && !imported && !sourced) fail(`${UNSOURCED}: pass --parent <the task it came from> or --relate <the tasks it touches>. On a board --parent goes with --split --phase staging for a staged split, else with item add ${slug} --ask "<the request>"`);
  // docs/adr/2026-11-10-1100-item-add-files-an-ask-in-one-command.md: every refusal below comes before assignTicket, so it writes nothing.
  const ask = fromAsk === undefined ? undefined : await checkAsk(site, fromAsk);
  if (ask) await refuseMoved(site, ask);
  if (ask) await refuseFiled(site, ask);
  const hold = holdOf({ block, pickUpAt });
  if (ask && implementAsk(await readEvents(site), ask)) fail(IMPLEMENT_NOT_FILED(ask));
  if (ask && phase === undefined && !hold) fail(FROM_ASK_PHASE);
  // docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: a task goes ready only from staging.
  if (phase === 'ready') fail(`item add files a task discussing, grilling, prototyping or researching; ${NOT_STAGED}`);
  if (intake && site && phase === undefined && !hold) fail('item add files a task on a board: pass --phase discussing, grilling, prototyping or researching, or --blocked to file it for later');
  // A card an agent files stands alone from the start; an ask-born card starts from the ask's text instead.
  if (intake && site && !ask && !(notes ?? '').trim() && notesFrom === undefined) fail('item add files a task with notes: pass --notes "<text>" or --notes-from <draft.md>, so the card stands alone; a split takes its slice of the parent\'s proposed split');
  // A title is a PR's title and a commit's subject, so its refs are written in full
  // (docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md).
  const titled = refs && title !== undefined ? fillRefs(title, refs) : title;
  const proposes = await refuseSecondProposal(site, titled);
  const tags = tag === undefined ? [] : await liveTagsNamed(needSite(site, 'item add --tag'), tag);
  const { source, itemFile } = await loadItemFile(site, slug);
  if (id !== undefined && itemFile.items.some((it) => it.id === id)) fail(`item file "${slug}" already has an item "${id}"`);
  const created = new Date().toISOString();
  // An agent's card is titled Conventionally; the board's own (an architecture review's) waits for a retitle before its build.
  const item = { id, title: intake ? cardTitle(titled) : text(titled, '--title'), created, lane: 'todo', lane_at: created };
  if (parent !== undefined) item.parent = await parentKey(site, slug, null, parent) || fail('--parent takes a task, such as <file>/<id>');
  if (stagedSplit) await refuseUnstagedSplit(site, slug, item.parent);
  // docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md: a split child keeps the answers its parent's grill got.
  if (split) await copyGates(site, item);
  if (notes !== undefined && notesFrom !== undefined) fail('pass --notes or --notes-from, not both');
  // The ticket's body is the draft or the --notes text; the notes file heads the text with the card's title.
  const drafted = notesFrom !== undefined ? await refuseCardNotes(site, notesFrom, '--notes-from', () => `${DRAFT_HINT}, and link that task with --relate`)
    : notes === undefined ? '' : text(notes, '--notes');
  if (notesFrom !== undefined && !drafted.trim()) fail(`--notes-from ${notesFrom} is empty`);
  // docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md: item add's words, its title, first
  // line and notes, place its --ref values (refs, which only item add passes); the notes get each written as a link.
  const fault = refs && refsFault([title, said, drafted], refs);
  if (fault) fail(fault);
  const body = fillRefs(drafted, refs, refLink);
  setBuildChoice(item, { size, model });
  if (tags.length) item.tags = tags;
  if (deps !== undefined) setBlockers(item, await blockerList(site, slug, deps));
  // before: each task listed gains the new one as a dep in the same write; checked before anything is written.
  const blocked = before === undefined ? [] : await depList(site, slug, before);
  if (hold) setHold(item, hold);
  if (hold && ask && phase === undefined) item.filed_held = true;
  if (relate !== undefined) item.related = await relatedKeys(site, key, relate, '--relate');
  const linked = [item.parent, ...item.related || [], ...depCards(slug, [...item.deps || [], ...blocked])];
  if (filed) await refuseUnlinked(site, 'the new task', `${item.title}\n${body}`, linked);
  const writeReply = await replyFirst(site, linked.filter(Boolean), replyOn);
  if (ask) item.from_ask = ask;
  if (pulled) item.ticket_pulled = true;
  // docs/adr/2026-11-15-1000-every-new-ticket-starts-discussing.md: a task added with no phase, held or not, starts discussing.
  const opened = phase === undefined && !ask && Boolean(site);
  if (phase !== undefined) item.phase = phase;
  else if (opened) item.phase = 'discussing';
  if (phase === 'staging') item.staged_at = created;
  if (PLANNED.includes(phase)) owe(item, plannerOfPhase(phase));
  // docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md: an id in the source's own form names the ticket to link.
  const named = id === undefined ? null : ticketNamed(await boardSource(site), id);
  if (named && ticket !== undefined && ticketNamed(await boardSource(site), ticket) !== named) fail(`--ticket ${ticket} is not the ticket ${id} names`);
  if (named && newTicket) fail(`${id} names ticket ${named}, so --new-ticket would make another; drop --new-ticket`);
  if (ticket !== undefined || newTicket || named) await assignTicket(site, itemFile, item, ticket ?? named ?? undefined, options, source.dir, body);
  if (id === undefined && item.ticket) {
    item.id = cardIdOf(item.ticket);
    if (itemFile.items.some((it) => it.id === item.id)) fail(`item file "${slug}" already has an item "${item.id}"; link ${item.ticket} with item add ${slug}/<id> --ticket ${item.ticket}`);
  } else if (id === undefined) item.id = await nextTaskId(site);
  item.plan = freeNotesName(source.dir, item.id);
  let seed = notesFrom !== undefined ? body : `# ${item.title}\n${body && `\n${body}\n`}`;
  if (filed) {
    const original = ask ? askedOriginal(await originalAsk(site, ask))
      : imported ? await ticketOriginal(site, itemFile, item.ticket, options)
        : await sourcedOriginal(site, item.parent || item.related[0], split);
    seed = filedNotes(item.title, original, body);
  }
  await writeNotesFile(path.join(source.dir, item.plan), seed);
  const added = `${slug}/${item.id}`;
  itemFile.items.push(item);
  await writeJSON(source.file, itemFile);
  await writeReply();
  await blockLines(site, added, blocked, intake ? item.deps || [] : [], options);
  if (ask) {
    await appendMessage(site, added, { text: said, refs });
    // An ask is in one card's thread: becoming this item moves it out of a card it was folded into.
    const links = await readAskLinks(site);
    if (routeRecord(links, ask) !== undefined) { delete links[ask]; await writeJSON(askLinksFile(site), { links }); }
  }
  if (site) await postLinkLines(site, added, { related: new Set(), parent: null }, await linksOf(site, added), { spunOut: true });
  await postTagLines(site, added, 'tagged', tags);
  // Restaged after its link lines, so Marked as staged is its newest; the line and the wait share one moment, as stage
  // writes them (domain.mjs markWaitStarts).
  if (phase === 'staging') {
    item.staged_at = new Date().toISOString();
    await writeJSON(source.file, itemFile);
    await appendCommand(site, added, { command: 'staged', ts: item.staged_at });
  }
  if (said !== undefined && !ask) await appendMessage(site, added, { text: said, refs });
  if (implement) await markWaiting(site, added, 'implement');
  if (proposes) await markDescription(site, { description_proposal: added, description_checked_at: created });
  return { file: source.file, key: added, lines: [] };
}

// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// data/done-archive.json {cards: [{key, file, archived_at, closed_at, item, questions, asks}]}, newest closed first:
// the Done cards that left the board, each with when it closed (its Done card's sortAt), its item file entry and its
// resolved questions from owner.json. The board build never reads it; GET /api/done builds a page of its cards as they
// page in (docs/adr/2026-11-04-1056-archived-done-cards-are-built-as-they-page-in.md), and GET /api/thread reads an
// archived card's entry. An empty archive is no file. Its thread, notes and builder records stay where they are. asks
// are the asks the card was made from that its move linked to it in data/ask-links.json, so the board still reads them
// as gone into that card.
export const archiveFile = (site) => path.join(site, 'data', 'done-archive.json');
export const archiveWrite = (site, fn) => withFileLock(path.join(site, 'done-archive'), fn, { heartbeat: true });
export const readArchive = async (site) => (await readJSON(archiveFile(site), { cards: [] })).cards || [];
// One read of the archive for the start-up passes that take a `cards` reader: the board server hands the same one to each, so
// the file is read once as it starts. The passes that write the archive write the cards they were given, so the held
// copy stays what the file holds.
export const archiveReader = (site) => {
  let held;
  return async () => (held ??= await readArchive(site));
};
// An entry's place, which GET /api/done's before= cursor names: newest first by its closing time, then by key.
export const archiveRank = (a) => `${a.closed_at || ''}|${a.key}`;
// The entries holding every word, any case, in their title, key, id or ticket: the board search's match (public/ui-cards.js
// cardMatches) over what an entry holds. No words keeps every entry.
export const archiveMatching = (entries, words) => entries.filter((a) => {
  const hay = [a.item?.title, a.key, a.item?.id, a.item?.ticket, ...(a.item?.linear || [])].filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => hay.includes(w));
});
const byClosed = (a, b) => (archiveRank(a) < archiveRank(b) ? 1 : archiveRank(a) > archiveRank(b) ? -1 : 0);
// How many cards the archive holds, kept in data/done-archive-count.json beside it so /api/board never reads the archive.
// An archive from before the count was kept is counted once, when first asked.
const archiveCountFile = (site) => path.join(site, 'data', 'done-archive-count.json');
export async function archiveCount(site) {
  const kept = (await readJSON(archiveCountFile(site), null))?.count;
  if (Number.isInteger(kept)) return kept;
  const count = (await readArchive(site)).length;
  // Counted from the archive as it stands, so no server is told of it.
  await replace(archiveCountFile(site), JSON.stringify({ count }, null, 2) + '\n', { told: false });
  return count;
}
export async function writeArchive(site, cards) {
  if (cards.length) await writeJSON(archiveFile(site), { cards: cards.sort(byClosed) });
  else await remove(archiveFile(site));
  await writeJSON(archiveCountFile(site), { count: cards.length });
}

// Moves picks [{key, closed_at, prs?}] (server.mjs from domain.mjs archivedOf) from their item files to the archive,
// with their resolved questions; a pick no longer finished in its item file stays. The archive is written first, so
// a stop part way leaves a card in both, and the next run moves it again. prs is the card's PR views as the board
// last read them: each PR GitHub was read for keeps its CI, reviews and Codex count on the archived item (keptPRs).
// → the keys moved.
export const archiveCards = (site, picks) => archiveWrite(site, async () => {
  const wanted = new Map(picks.map((p) => [p.key, p]));
  const at = new Date().toISOString();
  const moved = [];
  const writes = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    if (!Array.isArray(itemFile?.items)) continue;
    const leaving = itemFile.items.filter((it) => wanted.has(`${source.slug}/${it.id}`) && it.lane === 'done');
    if (!leaving.length) continue;
    for (const item of leaving) {
      const pick = wanted.get(`${source.slug}/${item.id}`);
      moved.push({ ...pick, file: source.slug, archived_at: at, item: pick.prs ? keptPRs(item, pick.prs) : item });
    }
    writes.push([source.file, { ...itemFile, items: itemFile.items.filter((it) => !leaving.includes(it)) }]);
  }
  if (!moved.length) return [];
  const owner = await readJSON(ownerFile(site), { items: [] });
  const topics = new Map(moved.map((m) => [`item:${m.key}`, m]));
  for (const m of moved) m.questions = (owner.items || []).filter((q) => q.topic === `item:${m.key}` && q.resolved);
  const links = await readAskLinks(site);
  for (const m of moved) m.asks = m.item.from_ask && routeRecord(links, m.item.from_ask) === undefined ? [m.item.from_ask] : [];
  const keys = new Set(moved.map((m) => m.key));
  await writeArchive(site, [...(await readArchive(site)).filter((a) => !keys.has(a.key)), ...moved.map(({ key, file, archived_at, closed_at, item, questions, asks }) => ({ key, file, archived_at, closed_at, item, questions, asks }))]);
  if (moved.some((m) => m.asks.length)) await writeJSON(askLinksFile(site), { links: { ...links, ...Object.fromEntries(moved.flatMap((m) => m.asks.map((id) => [id, m.key]))) } });
  for (const [file, itemFile] of writes) await writeJSON(file, itemFile);
  const kept = (owner.items || []).filter((q) => !(topics.has(q.topic) && q.resolved));
  if (kept.length !== (owner.items || []).length) await writeJSON(ownerFile(site), { ...owner, items: kept });
  return [...keys];
});

// docs/adr/2026-11-06-1547-a-cards-pr-badges-stay-once-added.md
// item with each stored PR that a view in views [{repo, number, state, checks, reviews}] read from GitHub
// marked kept: {checks, reviews}, the last state its badges draw once the board no longer reads the hub's check for it.
function keptPRs(item, views) {
  if (!hasPR(item)) return item;
  const prs = storedPRs(item).map((p) => {
    const v = views.find((w) => w.state && w.number === p.number && (!p.repo || p.repo === w.repo));
    return v ? { ...p, kept: { checks: v.checks, reviews: v.reviews } } : p;
  });
  const { pr, ...rest } = item;
  return { ...rest, prs };
}

// Puts archived card key back in its item file, with its questions, for a command that names it. → whether it was
// archived.
async function restoreArchived(site, key) {
  if (!site || !existsSync(archiveFile(site))) return false;
  return archiveWrite(site, async () => {
    const archive = await readArchive(site);
    const entry = archive.find((a) => a.key === key);
    if (!entry) return false;
    const source = (await itemSources(site)).find((s) => s.slug === entry.file);
    const itemFile = source && await readJSON(source.file, null);
    if (!Array.isArray(itemFile?.items)) return false;
    if (!itemFile.items.some((it) => it.id === entry.item.id)) await writeJSON(source.file, { ...itemFile, items: [...itemFile.items, entry.item] });
    const owner = await readJSON(ownerFile(site), { items: [] });
    const have = new Set((owner.items || []).map((q) => q.id));
    const back = (entry.questions || []).filter((q) => !have.has(q.id));
    if (back.length) await writeJSON(ownerFile(site), { ...owner, items: [...(owner.items || []), ...back] });
    const links = await readAskLinks(site);
    const linked = (entry.asks || []).filter((id) => routeRecord(links, id) === key);
    if (linked.length) await writeJSON(askLinksFile(site), { links: Object.fromEntries(Object.entries(links).filter(([id]) => !linked.includes(id))) });
    await writeArchive(site, archive.filter((a) => a !== entry));
    return true;
  });
}
