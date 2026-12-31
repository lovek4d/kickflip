// docs/adr/2026-11-17-2200-card-state-comes-from-one-snapshot-reader.md
// The one reader of what domain.mjs buildBoard turns into cards: a board's item files with their builder records, its
// data files, the hub's PR check and its manifest entry. The board server, the CLI (store.mjs) and the tests' fixtures
// all read a board through it, so a card's lane, what blocks it and whether it has finished come from one build
// whichever process asks, with the server down too.
import { statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boardConfig, frozen, itemSources, keeper, readEvents, readJSON, readKept } from './files.mjs';
import { heedingReads, notingReads } from '../shared/sure-read.mjs';
import { outsideTasks } from './outside-deps.mjs';
import { tasksDrawn } from './task-ref.mjs';
import { askedCard, sortedPhase } from './ask-from.mjs';
import { buildBoard, outsideOf } from './domain.mjs';
import { postedStamps } from './outside-posts.mjs';
import { transcriptMovedAt } from './transcript.mjs';
import { landable } from './landable.mjs';
import { runningFinish } from './land-marker.mjs';
import { withEarlierRuns } from './resumable-runs.mjs';
import { queuedPlanners, readLanders } from './run-files.mjs';
import { alive as runAlive, launchState } from './runs.mjs';
import { startingRecord } from './start-turn.mjs';
import { cardsInLine } from './turn-line.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { BoardError } from './checks.mjs';
import { readReplyTimes, replyImages, replyTime } from './reply-files.mjs';
import { archivedRefs, cardName, readArchive, readArchivedTags, readAgents, readAskLinks, readHidden, readReplyIndex, readThreadLog, replyFilesOf, threadFile } from './cards.mjs';
import { readActedOn, readDelivered } from './marks.mjs';
import { readMessages } from './messages.mjs';
import { readTopic } from './topic.mjs';
import { itemNotes } from './questions.mjs';
import { settingsOf } from './settings.mjs';
import { pickedReviewers, readReviewerList } from '../shared/reviewer-list.mjs';
import { boardAt, githubStateFile } from '../hub/boards.mjs';
import { limitedUntil } from '../shared/gh.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { cardPRs, prKeyOf } from '../shared/card-prs.mjs';
import { FOREVER } from '../hub/duration.mjs';
import { forceRuns, gateFor, heldFor, holdOn, launchHeldWords, onlyBusyHolds, readUsageGate } from '../shared/usage-gate.mjs';
import { readMachineHold } from '../shared/machine-gate.mjs';
import { readAgentModel } from '../shared/hub-settings.mjs';
import { runLoggedOut } from '../hub/login-error.mjs';
import { ADAPTERS, adapterOf, logsDir } from '../shared/run-log.mjs';
import { inThreads, onTopic, threadKeys, threadsOf } from './thread.mjs';
import { threadCache } from './thread-cache.mjs';
import { runNotesDir } from './run-notes.mjs';
import { ownLog } from './run-read.mjs';
import { readOutput } from './build-output.mjs';

const dataOf = (site) => path.join(site, 'data');
const repliesOf = (site) => path.join(dataOf(site), 'replies');

// What the board reads from outside data/ and the item files' folder, whose writes signal changes: board.json, this
// board's entry in the hub's manifest (its GitHub repo, git remote and branch) and the Slack bridge's topic items.
// landHeld {<kind>: words or null}: what holds the server's launches of a lander of each
// kind, which a verified card's land step reads (land-step.mjs landStep). hostHold: while the host
// is busy, {cause: load | memory | both, since: when it turned busy, kinds: the kinds of build it alone holds}, else null,
// which a held card's status line reads (launch-holds.mjs busyHolds). plannersHeld: while a pause holds planners,
// {until: when it ends, null for no known end}, else null, which a briefed run's line reads (thread.mjs withBriefs), as it
// does agentModel, Hub settings' Agents. launchHolds {<kind>: {build, other}}: what holds a launch of each kind
// now, a builder agent's and any other's apart, each usage-gate.mjs holdOn's, which the logo's state reads (board-hold.mjs).
// forced: landHeld, launchHolds and plannersHeld as they stand for a task on Force run (usage-gate.mjs gateFor), and
// runs {<kind>: forceRuns'}, which its line reads (forced.mjs forceLine).
export async function outsideData(site) {
  const here = path.resolve(site);
  const self = boardAt(here);
  const gate = readUsageGate();
  const { busy } = readMachineHold();
  const kinds = Object.keys(ADAPTERS);
  const hostHold = busy ? { cause: busy, since: gate.machine.since, kinds: kinds.filter((kind) => onlyBusyHolds(gate, kind)) } : null;
  return { cfg: await boardConfig(here), github: self?.github, local: self?.local, remote: self?.remote, branch: self?.branch,
    hostHold, agentModel: readAgentModel(), ...holdsOf(gate),
    forced: { ...holdsOf(gateFor(gate, true)), runs: Object.fromEntries(kinds.map((kind) => [kind, forceRuns(gate, kind)])) } };
}
const holdsOf = (gate) => {
  const each = (hold) => Object.fromEntries(Object.keys(ADAPTERS).map((kind) => [kind, hold(kind)]));
  return { landHeld: each((kind) => launchHeldWords(gate, kind, true)),
    launchHolds: each((kind) => ({ build: holdOn(gate, kind, true), other: holdOn(gate, kind) })),
    plannersHeld: heldFor(gate, 'claude') ? { until: !gate.resets_at || gate.resets_at === FOREVER ? null : gate.resets_at } : null };
};

// The last 40 lines of main's build, from at most its last 64 KiB, and each one's ms into the build (build-output.mjs
// readOutput), null for output from before those were kept.
async function mainOutput(site) {
  const output = await readOutput(site, 'main', 64 * 1024);
  const lines = output ? output.text.split(/\r?\n/) : [];
  if (lines.at(-1) === '') lines.pop();
  return { mainLog: lines.slice(-40), mainLogTimes: output?.times?.slice(-40) ?? null };
}

// Hidden events leave every list a page reads (docs/adr/2026-10-29-1639-dismissals-hide-on-the-server.md).
export async function shownEvents(site) {
  const hidden = await readHidden(site);
  return (await readEvents(site)).filter((e) => !hidden.has(e.id));
}

// e with its replies oldest first, and reply, the newest ({md|html|json, at, files?, posted?}), or null. files are the
// reply's images (reply-files.mjs). A reply to a message from outside the board carries posted once it went there
// (outside-posts.mjs recordPost).
// index and times, when given, are readReplyIndex's of the replies folder and readReplyTimes': a build reads each once for
// all its events. Each reply is kept until its file or its stored time changes (files.mjs keeper), without posted, which
// another file holds.
const replyFiles = keeper();
const readReply = (f, ext, times) => replyFiles.read(f, async (st) => {
  const text = await fs.readFile(f, 'utf8');
  const files = await replyImages(f);
  return frozen({ [ext]: ext === 'json' ? JSON.parse(text) : text, at: replyTime(times, path.basename(f), st), ...(files && { files }) });
}, routeRecord(times, path.basename(f)));
export async function withReply(site, e, index = undefined, times = undefined) {
  const replies = repliesOf(site);
  const files = index ? index.get(e.id) || [] : await replyFilesOf(replies, e.id);
  times ??= await readReplyTimes(site);
  const stamps = files.length && outsideOf(e) ? await postedStamps(site) : {};
  const replied = await Promise.all(files.map(async ({ name, ext }) => {
    const posted = stamps[name.slice(0, -ext.length - 1)];
    try {
      const reply = await readReply(path.join(replies, name), ext, times);
      return [posted ? { ...reply, posted } : reply];
    } catch { return []; }
  }));
  const all = replied.flat();
  return { ...e, reply: all.at(-1) || null, replies: all };
}

// docs/adr/2026-11-09-1556-boards-read-pr-state-from-the-hubs-check.md: a PR's state is the hub's last check of it,
// its summary in github-state.json (hub/github.mjs summarize), with the fields the board's badges draw; null before
// the hub has checked it. limited is when GitHub's limit on the check's GraphQL resets while it holds, else null, for the
// badges to dim (docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md).
const prViewOf = (s, limited) => (s ? { title: s.title, url: s.url, state: s.state, isDraft: s.isDraft, reviewDecision: s.reviewDecision, mergeStateStatus: s.mergeStateStatus,
  mergeable: s.mergeable, checks: s.checks, failing: s.failing, mergedAt: s.mergedAt, headRefName: s.headRefName, headRefOid: s.headRefOid, baseRefName: s.baseRefName, baseTip: s.baseTip, updatedAt: s.updatedAt,
  reviews: s.reviews, limited } : null);

// The item files the board reads, each with the builder records of its items that wants takes ((item, slug) => boolean),
// and for a build being started the record it is about to write (start-turn.mjs startingRecord).
export async function liveFiles(site, wants = (_it, _slug) => true) {
  return (await Promise.all((await itemSources(site)).map(async (s) => {
    const itemFile = await readKept(s.file, null);
    if (!itemFile || !Array.isArray(itemFile.items)) return null;
    const wanted = itemFile.items.filter((it) => wants(it, s.slug));
    const dir = path.join(s.dir, 'agents');
    const agents = await readAgents(dir, new Set(wanted.map((it) => it.id)));
    for (const { id } of wanted.filter((it) => it.lane === 'progress')) {
      const main = agents[id]?.main;
      const starting = (!main?.started || main.done) && startingRecord(path.join(dir, `${id}.json`));
      if (starting) agents[id] = { ...agents[id], main: starting };
    }
    return { slug: s.slug, dir: s.dir, itemFile, agents };
  }))).filter(Boolean);
}

// {<key>: true} of the cards, among the files' liveFiles', that have an open run whose log ends on Claude's login error
// (hub/login-error.mjs), its logs under home. A run that resumes after /login writes a new log, which the record names
// from then on.
export async function loggedOutCards(files, home = os.homedir()) {
  const logs = logsDir(home);
  const out = Object.create(null);
  for (const { slug, agents } of files) {
    for (const [id, byAgent] of Object.entries(agents || {})) {
      if (Object.values(byAgent).some((r) => r?.started && !r.done && r.session?.log && runLoggedOut(path.join(logs, r.session.log)))) out[`${slug}/${id}`] = true;
    }
  }
  return out;
}

// {<log name>: {movedAt, gone}} of each open run of the cards, among the files' liveFiles', and of each lander, the logs
// under home: when its log was last written (ms, or null with none), and whether the process the board launched is gone.
export function openSessions(files, landers, home = os.homedir()) {
  const runs = files.flatMap(({ agents }) => Object.values(agents || {}).flatMap((byAgent) => Object.values(byAgent)))
    .filter((r) => r?.started && !r.done && r.session?.log).map((r) => r.session);
  return Object.fromEntries([...runs, ...Object.values(landers).filter((l) => l.log)].map(({ log, pid }) => {
    const name = path.basename(log);
    return [name, { movedAt: statSync(path.join(logsDir(home), name), { throwIfNoEntry: false })?.mtimeMs ?? null, gone: Number.isInteger(pid) && !pidAlive(pid) }];
  }));
}

// docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
// {<key>: {<run start>: {count, running, failed, since}}}: the subagents each run of the cards, among the files'
// liveFiles', started in its own log (run-read.mjs ownLog, its run-log.mjs adapter's subagents), its logs under home: how many, how
// many still run, how many failed unretried, and when the first still running started, null with none. A run that
// started none is left out. Only the server reads it, whose
// reads of a log carry on from where the last ended; a command's would read every log whole.
export function subagentCounts(files, home = os.homedir()) {
  const logs = logsDir(home);
  const out = Object.create(null);
  for (const { slug, agents } of files) {
    for (const [id, byAgent] of Object.entries(agents || {})) {
      for (const r of Object.values(byAgent)) {
        const log = r?.started && ownLog(r);
        const subs = log ? adapterOf(r.kind).subagents(path.join(logs, path.basename(log)), { over: Boolean(r.done) }) : [];
        if (!subs.length) continue;
        const count = (state) => subs.filter((s) => s.state === state).length;
        (out[`${slug}/${id}`] ||= Object.create(null))[r.started] = { count: subs.length, running: count('running'), failed: count('failed'),
          since: subs.find((s) => s.state === 'running')?.at ?? null };
      }
    }
  }
  return out;
}

// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
// {<key>: {<run start>: markdown}}: the report each reader of the cards, among the files' liveFiles', posted
// (thread-posts.mjs postReport), which its thread line holds. A file that can't be read is left out, and its line stays a
// link.
const reportFiles = keeper();
async function reportsOf(site, files) {
  const out = Object.create(null);
  const posted = files.flatMap(({ slug, agents }) => Object.entries(agents || {}).flatMap(([id, byAgent]) => Object.values(byAgent).filter((r) => r?.report).map((r) => [`${slug}/${id}`, r])));
  await Promise.all(posted.map(async ([key, { started, report }]) => {
    const file = path.join(runNotesDir(site), path.basename(report));
    const text = await reportFiles.read(file, () => fs.readFile(file, 'utf8')).catch(() => null);
    if (text !== null) (out[key] ||= Object.create(null))[started] = text;
  }));
  return out;
}

// The notes of every card in the item files, files liveFiles', by key: its markdown (questions.mjs itemNotes), or null with
// none or a notes file it can't read, which GET /api/notes answers 404.
export async function cardNotesOf(files) {
  return Object.fromEntries(await Promise.all(files.flatMap(({ slug, dir, itemFile }) => itemFile.items.map(async (it) => {
    try { return [`${slug}/${it.id}`, await itemNotes(dir, it)]; } catch (e) {
      if (e instanceof BoardError || e.code === 'ENOENT') return [`${slug}/${it.id}`, null];
      throw e;
    }
  }))));
}

// The item files with archive entries' items (cards.mjs readArchive) back among their cards, so an archived card links
// to the live cards it names and that name it, as it did on the board, with their builder records.
async function withArchived(files, entries) {
  for (const a of entries) {
    const into = files.find((w) => w.slug === a.file);
    if (into) into.itemFile = { ...into.itemFile, items: [...into.itemFile.items, a.item] };
    else files.push({ slug: a.file, itemFile: { items: [a.item] }, agents: {} });
  }
  await Promise.all(files.filter((w) => w.dir).map(async (w) => {
    const ids = new Set(entries.filter((a) => a.file === w.slug).map((a) => a.item.id));
    if (ids.size) Object.assign(w.agents, await readAgents(path.join(w.dir, 'agents'), ids));
  }));
  return files;
}

// Each card in the item files, files liveFiles', with its entry there: [[key, item]].
const cardsIn = (files) => files.flatMap(({ slug, itemFile }) => itemFile.items.map((it) => [`${slug}/${it.id}`, it]));

// The stored lines of the threads of keys, by key, each naming other boards' tasks as they go now (task-ref.mjs
// tasksDrawn). A card's records of the calls that named it (cards.mjs appendRecord) are data the board never reads as a line.
async function threadLines(site, keys) {
  const drawn = tasksDrawn(site);
  const out = Object.create(null);
  await Promise.all(keys.map(async (key) => { out[key] = (await readThreadLog(threadFile(site, key))).map(drawn.line); }));
  return out;
}
// What says where each message stands (message-state.mjs).
const threadMarks = async (site) => ({ delivered: await readDelivered(site), messages: await readMessages(site), actedOn: await readActedOn(site) });

// The page's events that wants takes, with Claude's replies.
async function pageEvents(site, wants = (_e) => true) {
  const [replyIndex, drawn] = [await readReplyIndex(repliesOf(site)), tasksDrawn(site)];
  const times = await readReplyTimes(site);
  return Promise.all((await shownEvents(site)).filter(wants).map((e) => withReply(site, drawn.event(e), replyIndex, times)));
}
// The owner's questions, with the archive entries' among them.
async function questionsWith(site, archived) {
  const owner = await readKept(path.join(dataOf(site), 'owner.json'), { items: [] });
  return { ...owner, items: [...(owner.items || []), ...archived.flatMap((a) => a.questions || [])] };
}

// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
// The threads of keys, by key, each a card's, on the board or archived, or an ask's (ask:<event id>), read from the
// board's files without building the board, as a page draws them off the orchestrator's topic (topic.mjs). The files the
// threads share are read once for them all, and of the rest only what these threads hold. The owner's words live in the
// events log and are copied nowhere else. subagents and home as readSnapshot takes them.
export async function storedThreads(site, keys, { subagents = false, home = os.homedir() } = {}) {
  const here = path.resolve(site);
  const { tickets } = settingsOf(await boardConfig(here));
  const wanted = new Set(keys);
  const live = await liveFiles(here, (it, slug) => wanted.has(`${slug}/${it.id}`));
  const onBoard = new Set(cardsIn(live).map(([key]) => key));
  const away = new Set(keys.filter((key) => !key.startsWith('ask:') && !onBoard.has(key)));
  const archived = away.size ? (await readArchive(here)).filter((a) => away.has(a.key)) : [];
  const files = archived.length ? await withArchived(live, archived) : live;
  const cards = new Map(cardsIn(files));
  const [askLinks, owner] = [await readAskLinks(here), await questionsWith(here, archived)];
  const held = threadKeys(keys.map((key) => [key, cards.get(key)]), askLinks);
  const [threads, events] = [await threadLines(here, held), await pageEvents(here, inThreads(held, owner))];
  // The archive is read for its cards' refs only when a line or an ask names a card that isn't on the board.
  const named = [...Object.values(threads).flat().map((m) => m.card), ...events.map(askedCard)];
  const offBoard = named.some((key) => key && !cards.has(key)) ? await archivedRefs(here, tickets) : {};
  const { read } = threadsOf({ files, threads, tickets, askLinks, events, owner, offBoard, reports: await reportsOf(here, files), ...await threadMarks(here), ...(subagents ? { subagents: subagentCounts(files, home) } : {}) });
  return new Map(keys.map((key) => [key, onTopic(read(key).thread, null)]));
}
export const storedThread = async (site, key, options) => (await storedThreads(site, [key], options)).get(key);

// The item files, their threads and the board's settings: what buildBoard needs for the cards alone. A board that
// opens no PRs has no reviewers on its cards; its picks stay in board.json
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). The others' are its picks from the hub's reviewer list,
// and hubReviewers that list, which a card's extras name (review.mjs reviewersOn), null on a board that opens none.
async function itemSnapshot(site, { cfg, github, local, remote, branch }, files) {
  files ??= await liveFiles(site);
  const threads = await threadLines(site, cardsIn(files).map(([key]) => key));
  const drawn = tasksDrawn(site);
  // Another board's file that can't be read leaves its task named as the dep names it: this board's cards still build.
  const tasks = Object.entries(await notingReads([], () => outsideTasks(files))).map(([dep, ref]) => [dep, drawn.ref(ref)]);
  const settings = settingsOf(cfg, { github, local });
  const hubReviewers = settings.prs ? readReviewerList() : null;
  return { github, remote, branch, reviewers: hubReviewers ? pickedReviewers(cfg, hubReviewers) : [], hubReviewers, fromWaves: cfg.items === 'waves',
    autoMerge: settings.auto_merge, skipDraft: settings.skip_draft, tickets: settings.tickets, files, threads, outsideTasks: Object.fromEntries(tasks),
    ...await threadMarks(site), topic: await readTopic(site) };
}

// The cards of board site whose agent waits on something the board runs (silence.mjs, run-looks.mjs): a command in the
// host's line, or the card's land or hand-back, which may hold no place there. alive is runs.mjs alive's answer.
// → {<key>: true}
export async function keptInLine(site, alive) {
  const inLine = await cardsInLine(site);
  for (const key of Object.keys(alive)) if (alive[key] === true && runningFinish(await cardName(site, key))) inLine[key] = true;
  return inLine;
}

// Reads every source buildBoard needs for board site: item files and their builder records, PR state from the hub's
// GitHub check (prViewOf), item threads, page events with Claude's replies, owner questions and legacy review-link
// fallbacks; outside is outsideData's. home is the HOME whose run logs it reads.
// - archived: archive entries (cards.mjs readArchive), whose cards and questions it reads beside the item files' and
//   owner.json's, and no PR state for them: their badges draw what they kept (cards.mjs keptPRs).
// - items: true reads the item files, their threads and settings alone, enough for the cards' builders.
// - subagents: true reads each run's subagents from its log (subagentCounts), which the server's threads count.
/** @returns {Promise<Record<string, any>>} */
export async function readSnapshot(site, outside, { archived = [], items: itemsOnly = false, subagents = false, home = os.homedir() } = {}) {
  const here = path.resolve(site);
  const data = dataOf(here);
  const items = await itemSnapshot(here, outside, archived.length ? await withArchived(await liveFiles(here), archived) : undefined);
  if (itemsOnly) return items;
  const { threads } = items;
  const files = withEarlierRuns(items.files, threads);
  const prs = Object.create(null);
  const archivedKeys = new Set(archived.map((a) => a.key));
  const checked = (await readJSON(githubStateFile(), {})).prs || {};
  const limited = limitedUntil({ budget: 'graphql' });
  for (const { slug, itemFile } of files) {
    const repo = items.github || itemFile.repo;
    for (const it of itemFile.items) {
      for (const p of cardPRs(it, repo)) prs[prKeyOf(p)] = archivedKeys.has(`${slug}/${it.id}`) ? null : prViewOf(routeRecord(checked, prKeyOf(p)), limited);
    }
  }
  // The threads of the asks: those in the events log, and those of the cards here.
  const [askLinks, events] = [await readAskLinks(here), await pageEvents(here)];
  const asks = new Set([...threadKeys(cardsIn(files), askLinks).filter((key) => key.startsWith('ask:')), ...events.filter((e) => e.kind === 'ask').map((e) => `ask:${e.id}`)]);
  for (const [key, lines] of Object.entries(await threadLines(here, [...asks]))) if (lines.length) threads[key] = lines;

  const moved = Object.create(null);
  for (const { agents } of files) {
    for (const record of Object.values(agents || {}).flatMap((byAgent) => Object.values(byAgent))) {
      const dir = record.worktree?.path;
      const at = dir && !record.done ? transcriptMovedAt(dir) : null;
      if (at !== null) moved[dir] = at;
    }
  }

  // alive and landers: each run's process and each verification's lander (runs.mjs).
  const alive = await runAlive(here);
  const landers = await readLanders(here);
  const inLine = await keptInLine(here, alive);
  // landSkips {<key>: skip}: what landable.mjs skips each card whose land waits for, so its land step reads what
  // runs.mjs tick will do. landSessions {<key>: true}: the lands an agent takes, which a hold keeps.
  const lands = await landable(here);
  const landSkips = Object.fromEntries(lands.filter((c) => c.skip).map((c) => [c.key, c.skip]));
  const landSessions = Object.fromEntries(lands.filter((c) => c.session).map((c) => [c.key, true]));

  // unread: the file is there and can't be read, so what the board's builds are isn't known.
  let triesUnread = false;
  const read = await heedingReads(() => { triesUnread = true; }, () => readJSON(path.join(data, 'try.json'), null));
  const tries = triesUnread ? { unread: true } : read;
  return {
    // docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: main's log tail rides the board while its build is failing.
    ...(tries?.main?.state === 'failed' ? await mainOutput(here) : { mainLog: null, mainLogTimes: null }),
    ...items, files, reports: await reportsOf(here, files), events, askLinks, owner:await questionsWith(here, archived), moved, alive, sessions: openSessions(files, landers, home), inLine, loggedOut: await loggedOutCards(files, home), ...(subagents ? { subagents: subagentCounts(files, home) } : {}), try: tries, main: await readJSON(path.join(data, 'main.json'), null), prs, archivedTags: await readArchivedTags(here),
    checked: await readJSON(path.join(data, 'checked.json'), null), watcher: await readJSON(path.join(data, 'watcher.json'), null),
    // [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md):
    // for buildBoard's cards map and the page's linkContext, whichever text names one.
    offBoard: await archivedRefs(here, items.tickets),
    prSlack: await readJSON(path.join(data, 'pr-slack.json'), {}),
    // The notes an unsorted task's intake wait compares it with the others by (likeness.mjs); no other card reads them.
    cardNotes: files.some(({ itemFile }) => itemFile.items.some((it) => it.lane === 'todo' && !sortedPhase(it.phase))) ? await cardNotesOf(files) : {},
    // launch: what the launches due read beside the cards (runs.mjs launchState), which a held card's status line reads.
    hostHold: outside.hostHold, plannersHeld: outside.plannersHeld, launchHolds: outside.launchHolds, forced: outside.forced, agentModel: outside.agentModel, launch: await launchState(here, { home }),
    queuedPlanners: await queuedPlanners(here), landers, landHeld: outside.landHeld, landSkips, landSessions,
    threadOf: threadCacheOf(here),
  };
}
// docs/adr/2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md
// Each board's thread cache for this process's life, the board server's included: buildBoard's threadOf.
const threadCaches = new Map();
const threadCacheOf = (site) => {
  if (!threadCaches.has(site)) threadCaches.set(site, threadCache());
  return threadCaches.get(site);
};

// The cards of board site as its page draws them, by key: buildBoard of readSnapshot's whole read, so a CLI command
// reads the lane, blockedBy and finished the page shows, with the server down too. With no site (a command without
// --site), the cards of ~/.claude/waves' item files alone.
// Board site as its page draws it: buildBoard of readSnapshot's whole read, with each card's thread (threadViews).
export const builtBoard = async (site) => buildBoard(await readSnapshot(site, await outsideData(site)));
export async function builtCards(site) {
  const { items } = buildBoard(site ? await readSnapshot(site, await outsideData(site)) : { files: await liveFiles() });
  return new Map(items.filter((i) => i.kind === 'work').map((i) => [i.key, i]));
}
