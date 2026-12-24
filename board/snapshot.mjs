// docs/adr/2026-11-17-2200-card-state-comes-from-one-snapshot-reader.md
// The one reader of what domain.mjs buildBoard turns into cards: a board's item files with their builder records, its
// data files, the hub's PR check and its manifest entry. The board server, the CLI (store.mjs) and the tests' fixtures
// all read a board through it, so a card's lane, what blocks it and whether it has finished come from one build
// whichever process asks, with the server down too.
import { statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boardConfig, itemSources, readEvents, readJSON } from './files.mjs';
import { heedingReads, notingReads } from '../shared/sure-read.mjs';
import { outsideTasks } from './outside-deps.mjs';
import { tasksDrawn } from './task-ref.mjs';
import { askedCard } from './ask-from.mjs';
import { buildBoard, cardWords, outsideOf } from './domain.mjs';
import { postedStamps } from './outside-posts.mjs';
import { transcriptMovedAt } from './transcript.mjs';
import { landable } from './landable.mjs';
import { runningFinish } from './land-marker.mjs';
import { queuedPlanners, readLanders } from './run-files.mjs';
import { alive as runAlive, launchState } from './runs.mjs';
import { startingRecord } from './start-turn.mjs';
import { cardsInLine } from './turn-line.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { BoardError } from './checks.mjs';
import { archivedRefs, cardName, readArchivedTags, readAgents, readAskLinks, readHidden, readReplyIndex, readThreadLog, replyFilesOf, threadFile } from './cards.mjs';
import { readActedOn, readDelivered } from './marks.mjs';
import { readMessages } from './messages.mjs';
import { readTopic } from './topic.mjs';
import { itemNotes } from './questions.mjs';
import { opensPRs, settingsOf } from './settings.mjs';
import { pickedReviewers, readReviewerList } from '../shared/reviewer-list.mjs';
import { boardAt, githubStateFile } from '../hub/boards.mjs';
import { limitedUntil } from '../shared/gh.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { cardPRs, prKeyOf } from '../shared/card-prs.mjs';
import { launchHeldWords, onlyBusyHolds, readUsageGate } from '../shared/usage-gate.mjs';
import { readMachineHold } from '../shared/machine-gate.mjs';
import { runLoggedOut } from '../hub/login-error.mjs';
import { ADAPTERS, adapterOf, logsDir } from '../shared/run-log.mjs';
import { threadCache } from './thread-cache.mjs';
import { ownLog } from './run-read.mjs';
import { readOutput } from './build-output.mjs';

const dataOf = (site) => path.join(site, 'data');
const repliesOf = (site) => path.join(dataOf(site), 'replies');

// What the board reads from outside data/ and the item files' folder, whose writes signal changes: board.json, this
// board's entry in the hub's manifest (its GitHub repo, git remote and branch) and the Slack bridge's topic items.
// landHeld {<kind>: words or null, bumped: {<kind>: words or null}}: what holds the server's launches of each
// kind, and of a bumped card's, which a verified card's land step reads (land-step.mjs landStep), and a wait on a held
// launch (launch-holds.mjs heldRestarts). hostHold: while the host
// is busy, {cause: load | memory | both, since: when it turned busy, kinds: the kinds of build it alone holds}, else null,
// which a held card's status line reads (launch-holds.mjs busyHolds).
export async function outsideData(site) {
  const here = path.resolve(site);
  const self = boardAt(here);
  const gate = readUsageGate();
  const { busy } = readMachineHold();
  const kinds = Object.keys(ADAPTERS);
  const hostHold = busy ? { cause: busy, since: gate.machine.since, kinds: kinds.filter((kind) => onlyBusyHolds(gate, kind)) } : null;
  const heldWords = (bumped) => Object.fromEntries(kinds.map((kind) => [kind, launchHeldWords(gate, kind, bumped)]));
  return { cfg: await boardConfig(here), github: self?.github, local: self?.local, hub: self?.hub, remote: self?.remote, branch: self?.branch,
    hostHold, landHeld: { ...heldWords(false), bumped: heldWords(true) } };
}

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

// e with its replies oldest first, and reply, the newest ({md|html|json, at, posted?}), or null. A reply to a message
// from outside the board carries posted once it went there (outside-posts.mjs recordPost).
// index, when given, is readReplyIndex's of the replies folder: a build lists the folder once for all its events.
export async function withReply(site, e, index) {
  const replies = repliesOf(site);
  const files = index ? index.get(e.id) || [] : await replyFilesOf(replies, e.id);
  const stamps = files.length && outsideOf(e) ? await postedStamps(site) : {};
  const replied = await Promise.all(files.map(async ({ name, ext }) => {
    const f = path.join(replies, name);
    const posted = stamps[name.slice(0, -ext.length - 1)];
    try {
      const [text, st] = await Promise.all([fs.readFile(f, 'utf8'), fs.stat(f)]);
      return [{ [ext]: ext === 'json' ? JSON.parse(text) : text, at: st.mtime.toISOString(), ...(posted ? { posted } : {}) }];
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

async function latestReply(site) {
  const replies = repliesOf(site);
  const names = await fs.readdir(replies).catch(() => []);
  const times = await Promise.all(names.map((n) => fs.stat(path.join(replies, n)).then((st) => st.mtimeMs, () => 0)));
  const last = Math.max(0, ...times);
  return last ? new Date(last).toISOString() : null;
}

// The item files the board reads, each with its builder records, and for a build being started the record it is about to
// write (start-turn.mjs startingRecord).
export async function liveFiles(site) {
  return (await Promise.all((await itemSources(site)).map(async (s) => {
    const itemFile = await readJSON(s.file, null);
    if (!itemFile || !Array.isArray(itemFile.items)) return null;
    // A Done card's builders are finished, so the board's build reads only the other cards' records, and none of an
    // archived card, which the item file no longer holds.
    const open = new Set(itemFile.items.filter((it) => it.lane !== 'done').map((it) => it.id));
    const dir = path.join(s.dir, 'agents');
    const agents = await readAgents(dir, open);
    for (const { id } of itemFile.items.filter((it) => it.lane === 'progress')) {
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
async function withArchived(site, entries) {
  const files = await liveFiles(site);
  for (const a of entries) {
    const into = files.find((w) => w.slug === a.file);
    if (into) into.itemFile.items.push(a.item);
    else files.push({ slug: a.file, itemFile: { items: [a.item] }, agents: {} });
  }
  await Promise.all(files.filter((w) => w.dir).map(async (w) => {
    const ids = new Set(entries.filter((a) => a.file === w.slug).map((a) => a.item.id));
    if (ids.size) Object.assign(w.agents, await readAgents(path.join(w.dir, 'agents'), ids));
  }));
  return files;
}

// The item files, their threads and the board's settings: what buildBoard needs for the cards alone. A board that
// opens no PRs has no reviewers on its cards; its picks stay in board.json
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). The others' are its picks from the hub's reviewer list,
// and hubReviewers that list, which a card's extras name (review.mjs reviewersOn), null on a board that opens none.
async function itemSnapshot(site, { cfg, github, local, hub, remote, branch }, files) {
  const data = dataOf(site);
  files ??= await liveFiles(site);
  const drawn = tasksDrawn(site);
  const threadLines = Object.create(null);
  // A card's records of the calls that named it (cards.mjs appendRecord) are data the board never reads as a line.
  await Promise.all(files.flatMap(({ slug, itemFile }) => itemFile.items.map(async (it) => {
    threadLines[`${slug}/${it.id}`] = (await readThreadLog(threadFile(site, `${slug}/${it.id}`))).map(drawn.line);
  })));
  // Another board's file that can't be read leaves its task named as the dep names it: this board's cards still build.
  const tasks = Object.entries(await notingReads([], () => outsideTasks(files))).map(([dep, ref]) => [dep, drawn.ref(ref)]);
  const settings = settingsOf(cfg);
  const hubReviewers = opensPRs({ github, local, hub }, settingsOf(cfg, { hub })) ? readReviewerList() : null;
  return { github, remote, branch, reviewers: hubReviewers ? pickedReviewers(cfg, hubReviewers) : [], hubReviewers, fromWaves: cfg.items === 'waves',
    autoMerge: settings.auto_merge, skipDraft: settings.skip_draft, tickets: settings.tickets, files, threads: threadLines, outsideTasks: Object.fromEntries(tasks),
    delivered: await readDelivered(site), messages: await readMessages(site), actedOn: await readActedOn(site), topic: await readTopic(site), autoReview: settings.auto_review,
    incoming: await readJSON(path.join(data, 'incoming.json'), null), reviewRecords: await readJSON(path.join(data, 'reviews.json'), {}) };
}

// docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md
// docs/adr/2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md
// The refs of the archived cards the board's texts name, {<key>: <ref>} (cards.mjs archivedRefs), for buildBoard's
// cards map and the page's linkContext: a thread line's card, an ask's From line, a Parent, and each word naming a card
// in any text of a card, its thread, a question that is open or on a live card, and an ask. The archive is read only
// when one of those names a card off the item files.
async function offBoardRefs(site, { files, threads, tickets }, events, owner) {
  const live = new Set(files.flatMap(({ slug, itemFile }) => itemFile.items.map((it) => `${slug}/${it.id}`)));
  const parents = files.flatMap(({ slug, itemFile }) => itemFile.items.map((it) => it.parent && (String(it.parent).includes('/') ? String(it.parent) : `${slug}/${it.parent}`)));
  const wordsIn = (value, file) => textsOf(value).flatMap((text) => cardWords(text, file).map((w) => w.key));
  const fileOf = (key) => (key.startsWith('ask:') ? null : key.slice(0, key.indexOf('/')));
  const cardOf = (q) => (String(q.topic).startsWith('item:') ? q.topic.slice(5) : null);
  const texts = [
    ...files.flatMap(({ slug, itemFile }) => wordsIn(itemFile.items, slug)),
    ...Object.entries(threads).flatMap(([key, lines]) => wordsIn(lines, fileOf(key))),
    ...(owner.items || []).filter((q) => !q.resolved || live.has(cardOf(q))).flatMap((q) => wordsIn(q, cardOf(q) && fileOf(cardOf(q)))),
    ...events.flatMap((e) => wordsIn([e.data, e.replies], e.data?.key ? fileOf(e.data.key) : null)),
  ];
  const named = [...Object.values(threads).flat().map((m) => m.card), ...events.map(askedCard), ...parents, ...texts];
  return archivedRefs(site, [...new Set(named)].filter((k) => k && !live.has(k)), tickets);
}
// Every string a stored value holds, however deep.
const textsOf = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsOf) : []);

// The cards of board site whose agent waits on something the board runs (silence.mjs, run-looks.mjs): a command in the
// host's line, or the card's land or hand-back, which may hold no place there. alive is runs.mjs alive's answer.
// → {<key>: true}
export async function keptInLine(site, alive) {
  const inLine = cardsInLine(site);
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
export async function readSnapshot(site, outside, { archived = [], items: itemsOnly = false, subagents = false, home = os.homedir() } = {}) {
  const here = path.resolve(site);
  const data = dataOf(here);
  const items = await itemSnapshot(here, outside, archived.length ? await withArchived(here, archived) : undefined);
  if (itemsOnly) return items;
  const { files, threads: threadLines } = items;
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
  const replyIndex = await readReplyIndex(repliesOf(here));
  const drawn = tasksDrawn(here);
  const pageEvents = await Promise.all((await shownEvents(here)).map((e) => withReply(here, drawn.event(e), replyIndex)));
  await Promise.all(pageEvents.filter((e) => e.kind === 'ask').map(async (e) => {
    const lines = await readThreadLog(threadFile(here, `ask:${e.id}`));
    if (lines.length) threadLines[`ask:${e.id}`] = lines.map(drawn.line);
  }));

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

  const owner = await readJSON(path.join(data, 'owner.json'), { items: [] });
  // unread: the file is there and can't be read, so what the board's builds are isn't known.
  let triesUnread = false;
  const read = await heedingReads(() => { triesUnread = true; }, () => readJSON(path.join(data, 'try.json'), null));
  const tries = triesUnread ? { unread: true } : read;
  return {
    // docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: main's log tail rides the board while its build is failing.
    ...(tries?.main?.state === 'failed' ? await mainOutput(here) : { mainLog: null, mainLogTimes: null }),
    ...items, moved, alive, sessions: openSessions(files, landers, home), inLine, loggedOut: await loggedOutCards(files, home), ...(subagents ? { subagents: subagentCounts(files, home) } : {}), try: tries, main: await readJSON(path.join(data, 'main.json'), null), prs, events: pageEvents, askLinks: await readAskLinks(here), archivedTags: await readArchivedTags(here),
    checked: await readJSON(path.join(data, 'checked.json'), null), watcher: await readJSON(path.join(data, 'watcher.json'), null), replyAt: await latestReply(here),
    owner: { ...owner, items: [...(owner.items || []), ...archived.flatMap((a) => a.questions || [])] }, offBoard: await offBoardRefs(here, items, pageEvents, owner),
    prSlack: await readJSON(path.join(data, 'pr-slack.json'), {}),
    // launch: what the launches due read beside the cards (runs.mjs launchState), which a held card's status line reads.
    hostHold: outside.hostHold, launch: await launchState(here, { home }),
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
