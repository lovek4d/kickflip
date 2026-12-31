// The data migrations: each rewrites old data into the shape the code now reads and leaves data already in that shape
// as it is. MIGRATIONS lists them all and runMigrations runs each once per ledger: the board server runs the board ones
// as it starts, and the hub the hub ones, over every board in the manifest, before it starts any. Their writes go
// through files.mjs. requireMigrated refuses, before them, data older than the retired migrations.
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildsLocally, isBoardSite, listBoards, readManifest, samePath, withManifestLock, writeManifest } from '../hub/boards.mjs';
import { timeNamed } from '../hub/duration.mjs';
import { editJSON, itemSources, readEvents } from './files.mjs';
import { fromPerson, TRIAGING } from './ask-from.mjs';
import { inIntake } from './asks.mjs';
import { enlistReviewers } from '../shared/reviewer-list.mjs';
import { PAST_READERS, READER, queuedPlannerCard, queuedPlannerKey } from './agent-kinds.mjs';
import { BoardError } from './checks.mjs';
import { archiveFile, archiveWrite, cardName, readThreadLog, threadFile } from './cards.mjs';
import { clearReady } from './blockers.mjs';
import { buildBoard, nextLeft, stateEntries, stateOf } from './domain.mjs';
import { ACT, REPLY, WORDS, endsOn, recordOf } from './message-state.mjs';
import { editMessages } from './messages.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { settleConversation, talk } from './lane-of.mjs';
import { outsideData, readSnapshot, shownEvents } from './snapshot.mjs';
import { ownerTalk } from './talked.mjs';
import { storeCloses } from './close-migration.mjs';
import { storeStarts } from './go-ahead-migration.mjs';
import { dropAgentPhases } from './agent-phases-migration.mjs';
import { runningLand } from './land-marker.mjs';
import { waitsToLand } from './land-records.mjs';
import { moveLand } from './land-state.mjs';
import { takesToOptions } from './prototype-options-migration.mjs';
import { builderFiles } from './runs.mjs';
import { fillInRuns } from './run-figures.mjs';
import { tell } from './run-notes.mjs';
import { oneBlock } from './one-block-migration.mjs';
import { storeOwnerActs } from './owner-acts-migration.mjs';
import { storeReplyTimes } from './reply-times-migration.mjs';
import { scriptsToRepo } from './scripts-to-repo.mjs';
import { pauseStopped } from './stopped-planners-migration.mjs';
import { fixesByHead, storeNoTicket, storeReplaces, storeRereviews, storeState } from './stored-state-migration.mjs';
import { repoOf, startLimit } from './test-limits.mjs';
import { visualRequests } from './visual-requests-migration.mjs';
import { builderRepo, worktreesDir } from './worktree.mjs';
import { gitAsync } from './git.mjs';
import { read as readHubSettings, update as updateHubSettings } from '../shared/hub-settings.mjs';
import { withCodexShareOn } from '../shared/codex.mjs';

const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

// On a new board's ledger from the start, since its prs only ever has the present meaning (requireMigrated).
const LANDING = { id: 'drop-hub-flag', scope: 'board', run: ({ site }) => dropHubFlag(site) };

// docs/adr/2026-11-17-0601-migrations-run-once-per-ledger-from-one-list.md
// Every data migration, in the order it runs: {id, scope, run}. A hub one runs once for the hub, its id kept in the
// manifest's `migrated` list, as the hub starts and before it starts any board; run({manifest, ...}) changes the manifest
// it is given, which the runner writes. A board one runs once per board, its id kept in the board's data/migrated.json,
// as the board server starts; run({site}) writes the board's files itself. Each run → the lines to log.
// An id stays in the list until migrationsLeft finds no ledger without it; then its entry and code can go, and its id
// joins RETIRED.
/** @type {{ id: string, scope: string, run: (at: any) => any }[]} */
export const MIGRATIONS = [
  { id: 'drop-idle-notification', scope: 'hub', run: () => dropHubSetting('idleNotification') },
  { id: 'drop-push-minutes', scope: 'hub', run: () => dropHubSetting('pushMinutes') },
  { id: 'hub-reviewers', scope: 'board', run: ({ site }) => reviewersToHub(site) },
  { id: 'drop-ready-main', scope: 'board', run: ({ site }) => dropReadyMain(site) },
  { id: 'land-state', scope: 'board', run: ({ site }) => storeLands(site) },
  { id: 'main-fix-bases', scope: 'board', run: ({ site }) => baseMainFixes(site) },
  { id: 'run-figures', scope: 'board', run: ({ site }) => fillInRuns(site) },
  // Ahead of those that change a card's phase, which it compares with the one the card's ask was made in.
  { id: 'owner-asks', scope: 'board', run: ({ site }) => dropMovedAsks(site) },
  { id: 'triaging', scope: 'board', run: ({ site }) => triageAsks(site) },
  { id: 'stored-state', scope: 'board', run: ({ site }) => storeState(site) },
  { id: 'rereview-asks', scope: 'board', run: ({ site }) => storeRereviews(site) },
  { id: 'backlog', scope: 'board', run: ({ site }) => fileInBacklog(site) },
  { id: 'done-clears-ready', scope: 'board', run: ({ site }) => clearDoneReady(site) },
  { id: 'bell-field', scope: 'board', run: ({ site }) => bellField(site) },
  { id: 'drop-auto-serve-default', scope: 'hub', run: () => dropAutoServeDefault() },
  { id: 'drop-auto-serve', scope: 'board', run: ({ site }) => dropAutoServe(site) },
  { id: 'drop-prompts', scope: 'hub', run: () => dropPrompts() },
  { id: 'drop-land-tests', scope: 'hub', run: () => dropHubSetting('landTests') },
  { id: 'auto-start-hub', scope: 'hub', run: () => autoStartHub() },
  { id: 'auto-start-board', scope: 'board', run: ({ site }) => autoStartBoard(site) },
  { id: 'drop-test-minutes', scope: 'hub', run: () => dropHubSetting('testMinutes') },
  { id: 'test-minutes-to-repo', scope: 'board', run: ({ site }) => minutesToRepo(site) },
  { id: 'drop-served-prototypes', scope: 'board', run: ({ site }) => dropServedPrototypes(site) },
  { id: 'drop-prototype-worktrees', scope: 'hub', run: ({ manifest }) => dropPrototypeWorktrees(manifest) },
  { id: 'reader', scope: 'board', run: ({ site }) => toReader(site) },
  { id: 'drop-arch-reviews', scope: 'board', run: ({ site }) => dropArchReviews(site) },
  { id: 'news-to-told', scope: 'board', run: ({ site }) => newsToTold(site) },
  // Ahead of the two that read the stamps, and the last after them, since it drops what they read.
  { id: 'working-to-delivered', scope: 'board', run: ({ site }) => stampWorking(site) },
  { id: 'stored-messages', scope: 'board', run: ({ site }) => storeMessages(site, [WORDS]) },
  { id: 'stored-kinds', scope: 'board', run: ({ site }) => storeMessages(site, [ACT, REPLY]) },
  { id: 'drop-working', scope: 'board', run: ({ site }) => dropWorking(site) },
  { id: 'drop-board-pause', scope: 'board', run: ({ site }) => dropBoardPause(site) },
  { id: 'drop-limbo-waits', scope: 'board', run: ({ site }) => dropLimboWaits(site) },
  { id: 'scripts-to-repo', scope: 'hub', run: ({ manifest }) => scriptsToRepo(manifest) },
  LANDING,
  // After those that change a card's phase, which it reads.
  { id: 'go-aheads', scope: 'board', run: ({ site }) => storeStarts(site) },
  { id: 'prototype-options', scope: 'board', run: ({ site }) => takesToOptions(site) },
  { id: 'drop-auto-review-hub', scope: 'hub', run: () => dropAutoReviewHub() },
  { id: 'drop-auto-review-board', scope: 'board', run: ({ site }) => dropAutoReviewBoard(site) },
  { id: 'drop-late-nexts', scope: 'board', run: ({ site }) => dropLateNexts(site) },
  // Again, for the kind skill, a past reader since the step ran first.
  { id: 'skill-to-reader', scope: 'board', run: ({ site }) => toReader(site) },
  { id: 'closes', scope: 'board', run: ({ site }) => storeCloses(site) },
  { id: 'codex-share-on', scope: 'hub', run: () => codexShareOn() },
  { id: 'drop-daily-wake', scope: 'hub', run: () => dropDailyWake() },
  // After stored-state, which stores the onboarding it reads.
  { id: 'no-ticket', scope: 'board', run: ({ site }) => storeNoTicket(site) },
  { id: 'visual-requests', scope: 'board', run: ({ site }) => visualRequests(site) },
  // After visual-requests, which takes the visual agents' queued briefs.
  { id: 'stopped-planners', scope: 'board', run: ({ site }) => pauseStopped(site) },
  { id: 'dated-blocks', scope: 'board', run: ({ site }) => timeBlocks(site) },
  // After dated-blocks, which makes a stored date a time.
  { id: 'one-block', scope: 'board', run: ({ site }) => oneBlock(site) },
  // After skill-to-reader, which stores the phase reading, and before reply-times.
  { id: 'agent-phases', scope: 'board', run: ({ site }) => dropAgentPhases(site) },
  { id: 'fixes-by-head', scope: 'board', run: ({ site }) => fixesByHead(site) },
  { id: 'owner-acts', scope: 'board', run: ({ site }) => storeOwnerActs(site) },
  { id: 'prototype-replaces', scope: 'board', run: ({ site }) => storeReplaces(site) },
  // Last, since it builds the board, which reads what the others store.
  { id: 'reply-times', scope: 'board', run: ({ site }) => storeReplyTimes(site) },
];

// [A blocked-until date with a space, or alone, is a time](../docs/adr/2026-12-30-1615-a-blocked-until-date-with-a-space-or-alone-is-a-time.md)
// A stored blocked_until that is nothing but a date, such as "2027-01-08 17:00", stood as words, so its block never
// ended: it is stored as that time, one already past included, which the server's minute check then ends. → a line per
// file changed
async function timeBlocks(site) {
  const lines = [];
  const timeOf = ({ blocked_until: was }) => {
    const ms = Date.parse((was && timeNamed(was)) || '');
    const time = Number.isNaN(ms) ? was : new Date(ms).toISOString();
    return time === was ? null : time;
  };
  for (const { file } of await itemSources(site)) {
    const now = await readPlain(file).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
    if (!now.items?.some(timeOf)) continue;
    const timed = await editJSON(file, (itemFile) => itemFile.items.filter(timeOf).map((item) => {
      item.blocked_until = timeOf(item);
      return item.id;
    }), { told: false });
    lines.push(`${path.basename(file)}: stored the blocked-until time of ${timed.join(', ')}`);
  }
  return lines;
}

// [Landing shows on every board on a Git repo](../docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md)
// No board is the hub board any more, so `hub` goes from the board's manifest entry, once its board.json lands as it did
// under it (keepLanding). A closed board's goes at its first start after a reopen. The board's ledger says which meaning
// its prs has, so a prs picked since is never changed. → a line per change
const dropHubFlag = (site) => withManifestLock(async () => {
  const manifest = readManifest();
  const entry = Object.values(manifest.sites || {}).find((s) => isBoardSite(s) && samePath(s.dir, site));
  if (!entry) return [];
  const lines = await keepLanding(site, entry);
  if (!('hub' in entry)) return lines;
  delete entry.hub;
  await writeManifest(manifest);
  return [...lines, 'manifest: dropped the hub flag'];
});

// The flag set what a missing `prs` meant, and a board on the owner's folder without it opened no PRs whatever `prs` said.
// entry is the board's manifest entry with its flag. A missing board.json has no prs to keep; any other failed read throws.
async function keepLanding(site, entry) {
  const file = path.join(site, 'board.json');
  const had = await readPlain(file).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
  if (!had) return [];
  if (entry.hub === true && !buildsLocally(entry) && had.prs === undefined) await editJSON(file, (cfg) => { cfg.prs = false; }, { told: false });
  else if (entry.hub !== true && buildsLocally(entry) && had.prs === true) await editJSON(file, (cfg) => { delete cfg.prs; }, { told: false });
  else return [];
  return ['board.json: Landing stays on Merge'];
}

// Gives the board's prs its present meaning ahead of its server's start: before a pick of Landing is saved
// (settings.mjs), and as import places an export (../bin/export.mjs), with the export's own entry. A board with no ledger
// never ran under the old meaning, unless its entry has the flag.
/** @param {string} site @param {any} [entry] */
export async function settleLanding(site, entry) {
  if (existsSync(boardLedger(site))) await runBoardOnce(entry ? { ...LANDING, run: () => keepLanding(site, entry) } : LANDING, { site }, () => {});
  else if (entry?.hub === true) await keepLanding(site, entry);
}

// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
// Nothing writes, reads or sweeps the last-word log, data/limbo-waits*.jsonl, so its files go. → one line when any was there
async function dropLimboWaits(site) {
  const data = path.join(site, 'data');
  const old = (await fs.readdir(data).catch(() => [])).filter((name) => /^limbo-waits(-\d{4}-\d{2}-\d{2})?\.jsonl$/.test(name));
  for (const name of old) await fs.rm(path.join(data, name), { force: true });
  return old.length ? ['limbo-waits: removed'] : [];
}

// [Only the hub pauses by hand](../docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md)
// A board that was paused by itself loses board.json's paused_until, before the server's first pass starts what the
// pause held. → one line when it was there
async function dropBoardPause(site) {
  const file = path.join(site, 'board.json');
  if (!('paused_until' in await readPlain(file))) return [];
  await editJSON(file, (cfg) => { delete cfg.paused_until; }, { told: false });
  return ['board.json: dropped paused_until'];
}

// [The working marks go, and a handover has one stamp](../docs/adr/2026-12-24-0135-the-working-marks-go-and-a-handover-has-one-stamp.md)
const workingFile = (site) => path.join(site, 'data', 'working.json');
const deliveredFile = (site) => path.join(site, 'data', 'delivered.json');
// data/working.json's marks, {<event id>: ts}, or null once the file is gone.
const workingMarks = (site) => readPlain(workingFile(site)).then((file) => file.events || {}, (e) => { if (e.code === 'ENOENT') return null; throw e; });

// Each event marked working with no handover stamp, as a board marked them before it kept stamps, is stamped handed over
// when it was marked. → one line when any was
async function stampWorking(site) {
  const marks = Object.entries(await workingMarks(site) || {});
  if (!marks.length) return [];
  const stamped = await editJSON(deliveredFile(site), (file) => {
    const events = file.events ||= {};
    const missing = marks.filter(([id]) => !routeRecord(events, id));
    for (const [id, at] of missing) events[id] = at;
    return missing.length;
  }, { told: false, strict: true });
  return stamped ? [`delivered.json: stamped ${stamped} event${stamped === 1 ? '' : 's'} marked working`] : [];
}

// What only working.json and delivered.json's taken still say moves, and both go. An edited ask's mark, which moved to
// when its new text was read, is its record's text_read. A message taken up before it had a record draws where it was
// taken up, so its handover stamp takes that time. → a line for each that was there
async function dropWorking(site) {
  const lines = [];
  const marks = await workingMarks(site);
  if (marks) {
    const events = await readEvents(site);
    const edited = new Set(events.filter((e) => e.kind === 'ask-edited').map((e) => e.data?.id));
    const delivered = await readPlain(deliveredFile(site)).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
    await editMessages(site, (messages) => {
      for (const e of events) {
        const mark = edited.has(e.id) && routeRecord(marks, e.id);
        if (mark) messages[e.id] = { text_read: mark, ...recordOf(messages, delivered, e.id, endsOn(e)) };
      }
    });
    await fs.unlink(workingFile(site));
    lines.push('working.json: removed');
  }
  const { taken } = await readPlain(deliveredFile(site)).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
  if (taken) {
    await editJSON(deliveredFile(site), (file) => {
      file.events = { ...file.events, ...Object.fromEntries(Object.entries(taken).filter(([, at]) => at)) };
      delete file.taken;
    }, { told: false, strict: true });
    lines.push('delivered.json: dropped taken');
  }
  return lines;
}

// [Each message keeps one stored state until it is answered](../docs/adr/2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)
// data/messages.json starts with the state each message on the board that one of rules ends (message-state.mjs endsOn)
// draws now, read from the older stamps: a record for each one read and unanswered, and for each one answered that has no
// stamp to say so (recordOf), but one only a reply ends, whose reply says so. → one line when any was open
async function storeMessages(site, rules) {
  const snapshot = await readSnapshot(site, await outsideData(site));
  const { threadViews } = buildBoard({ ...snapshot, messages: {} });
  const { events, delivered } = snapshot;
  const kept = new Map(events.map((e) => [e.id, endsOn(e)]).filter(([, rule]) => rules.includes(rule)));
  const records = Object.values(threadViews).flat().flatMap((m) => stateEntries(m).map(([id, state]) => ({ id, state, ts: m.ts }))).filter(({ id }) => kept.has(id)).flatMap(({ id, state, ts }) => {
    const record = recordOf({}, delivered, id, kept.get(id));
    const { read } = record;
    const answered = ['answered', 'replied'].includes(state);
    if (answered ? record.answered || kept.get(id) === REPLY : !read) return [];
    return [[id, { read: read ?? ts, taken: routeRecord(delivered.taken || {}, id) || null, answered: answered ? { at: read ?? ts, by: null } : null }]];
  });
  await editMessages(site, (messages, file) => {
    for (const [id, record] of records) messages[id] ??= record;
    file.since ??= new Date().toISOString();
  });
  const open = records.filter(([, r]) => !r.answered).length;
  return open ? [`messages.json: stored ${open} message${open === 1 ? '' : 's'} read and not answered`] : [];
}

// [An agent's notes show everything it was told](../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
// The news that waited on a run's record joins what the run was told (run-notes.mjs), still unread. → a line per record
async function newsToTold(site) {
  const lines = [];
  for (const { slug, dir } of await itemSources(site)) {
    const agents = path.join(dir, 'agents');
    for (const name of (await fs.readdir(agents).catch(() => [])).filter((n) => n.endsWith('.json'))) {
      if (!(await readPlain(path.join(agents, name))).news) continue;
      await editJSON(path.join(agents, name), async (record) => {
        for (const news of record.news) await tell(site, `${slug}/${name.slice(0, -'.json'.length).split('@')[0]}`, record, news);
        delete record.news;
      }, { told: false });
      lines.push(`${name}: kept its waiting news with its notes`);
    }
  }
  return lines;
}

// [An ask for the owner's Start or Done ends at the task's next move](../docs/adr/2026-12-23-1830-an-ask-for-the-owners-start-or-done-ends-at-the-tasks-next-move.md)
// An ask held the phase and lane it was made in, and showed only while the card was in both: one whose card had moved
// goes, and the rest lose the two fields. → a line per file an ask went from
async function dropMovedAsks(site) {
  const lines = [];
  const due = (item) => Boolean(item.waits_on_owner && ('phase' in item.waits_on_owner || 'lane' in item.waits_on_owner));
  for (const { file } of await itemSources(site)) {
    const now = await readPlain(file).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
    if (!now.items?.some(due)) continue;
    const dropped = await editJSON(file, (itemFile) => itemFile.items.filter(due).filter((item) => {
      const { phase, lane, ...ask } = item.waits_on_owner;
      const at = stateOf(item);
      if (phase === at.phase && lane === at.lane) item.waits_on_owner = ask; else delete item.waits_on_owner;
      return !item.waits_on_owner;
    }).map((item) => item.id), { told: false });
    if (dropped.length) lines.push(`${path.basename(file)}: dropped the old asks of ${dropped.join(', ')}`);
  }
  return lines;
}

// [A review is a skill you run in a task](../docs/adr/2026-12-23-0143-a-review-is-a-skill-you-run-in-a-task.md)
// The records of Repo review, data/arch-reviews.json, go; its tasks stay as they are. → one line when it was there
async function dropArchReviews(site) {
  return dropFile(path.join(site, 'data', 'arch-reviews.json'));
}

// → one line when file was there
async function dropFile(file) {
  try { await fs.unlink(file); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return [`${path.basename(file)}: removed`];
}

// [Auto Review comes out until it is designed again](../docs/adr/2026-12-25-1400-auto-review-comes-out-until-it-is-designed-again.md)
// The hub's switch goes from Hub settings' Board defaults, and its cache of merged PRs' files. → a line per change
const dropAutoReviewHub = async () => [...await dropBoardDefault('auto_review'), ...await dropFile(path.join(os.homedir(), '.claude', 'kickflip', 'incoming-files.json'))];
// The board's own switch goes from board.json, and the PRs the hub found for it and its reviews of them, a held one never
// posted included. → a line per change
const dropAutoReviewBoard = async (site) => [...await dropBoardKey(site, 'auto_review'),
  ...await dropFile(path.join(site, 'data', 'incoming.json')), ...await dropFile(path.join(site, 'data', 'reviews.json'))];

// [Research and review are one reader agent](../docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md)
// Each card in or back from Researching is in Reading, in every field that holds a phase, and each brief and queued
// launch of a researcher, reviewer or skill is a reader's, in the item files, the Done archive and data/queued-planners.json. An
// agent's own record keeps its kind, so one running then still ends as what it is. → a line per file changed
async function toReader(site) {
  const lines = [];
  const phases = (item) => [[item, 'phase'], [item, 'todo_phase'], [item.triaged, 'phase']].filter(([holder, field]) => holder?.[field] === 'researching');
  const briefs = (item) => (item.briefs ?? []).filter((b) => PAST_READERS.includes(b.kind));
  const due = (item) => phases(item).length + briefs(item).length > 0;
  const moveFile = async (file, cardsOf) => {
    const now = await readPlain(file).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
    if (!cardsOf(now).some(due)) return;
    const moved = await editJSON(file, (value) => cardsOf(value).filter(due).map((item) => {
      for (const [holder, field] of phases(item)) holder[field] = 'reading';
      for (const brief of briefs(item)) brief.kind = READER;
      return item.id;
    }), { told: false });
    lines.push(`${path.basename(file)}: ${moved.join(', ')} to the reader`);
  };
  for (const { file } of await itemSources(site)) await moveFile(file, (itemFile) => itemFile.items ?? []);
  await archiveWrite(site, () => moveFile(archiveFile(site), (archive) => (archive.cards ?? []).map((entry) => entry.item)));
  const queue = path.join(site, 'data', 'queued-planners.json');
  const past = (queued) => Object.entries(queued).filter(([, { kind }]) => PAST_READERS.includes(kind));
  if (past(await readPlain(queue).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; })).length) {
    const moved = await editJSON(queue, (queued) => past(queued).map(([key, entry]) => {
      delete queued[key];
      queued[queuedPlannerKey(queuedPlannerCard(key), READER, Boolean(entry.kept?.skill))] = { ...entry, kind: READER, ...(entry.kept && { kept: { ...entry.kept, kind: READER } }) };
      return key;
    }), { told: false });
    lines.push(`queued-planners.json: ${moved.length} launch${moved.length === 1 ? '' : 'es'} to the reader`);
  }
  return lines;
}

// [A prototype is a static page that acts out its logic](../docs/adr/2026-12-22-1133-a-prototype-is-a-static-page-that-acts-out-its-logic.md)
// The records of served rounds, whose pages nothing serves, go from data/prototypes.json. → one line when there were any
async function dropServedPrototypes(site) {
  const file = path.join(site, 'data', 'prototypes.json');
  return editJSON(file, (stored) => {
    const { prototypes = [] } = stored;
    const kept = prototypes.filter((p) => !p.served);
    const dropped = prototypes.length - kept.length;
    if (!dropped) return [];
    stored.prototypes = kept;
    return [`prototypes.json: dropped ${dropped} served prototype${dropped === 1 ? '' : 's'}`];
  }, { told: false, strict: true });
}

// The worktree each board, open or closed, served its rounds from, worktrees/<route>-prototypes, goes when git removes
// it without force and its detached HEAD holds no commit of its own; one holding work stays. → a line for each
async function dropPrototypeWorktrees(manifest) {
  const lines = [];
  for (const route of Object.keys({ ...manifest.sites, ...manifest.closed })) {
    const dir = await fs.realpath(path.join(worktreesDir(), `${route}-prototypes`)).catch(() => null);
    if (!dir || (await gitAsync(dir, 'rev-parse', '--show-toplevel')).out !== dir) continue;
    const own = await gitAsync(dir, 'rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes');
    const removed = own.out === '0' ? await gitAsync(dir, 'worktree', 'remove', dir) : { ok: false, err: own.ok ? 'it holds commits on no branch' : own.err };
    lines.push(removed.ok ? `removed ${dir}` : `kept ${dir}: ${removed.err}`);
  }
  return lines;
}

// [A split's tasks start on their own only with Auto start on](../docs/adr/2026-12-22-0617-a-splits-tasks-start-on-their-own-only-with-auto-start-on.md)
// A saved auto_implement moves to auto_start, a value already there standing, and stage_splits goes, in the hub's
// boardDefaults and in each board's board.json. → one line per file changed.
const RENAMED_OR_GONE = ['auto_implement', 'stage_splits'];
const toAutoStart = ({ auto_implement: old, stage_splits: _, ...rest }) => (old === undefined ? rest : { auto_start: old, ...rest });
const holdsOld = (value) => RENAMED_OR_GONE.some((key) => key in (value ?? {}));

async function autoStartHub() {
  if (!holdsOld(readHubSettings().boardDefaults)) return [];
  await updateHubSettings((file) => ({ ...file, boardDefaults: toAutoStart(file.boardDefaults) }));
  return ['settings.json: auto_implement is now auto_start; dropped stage_splits'];
}

async function autoStartBoard(site) {
  const file = path.join(site, 'board.json');
  if (!holdsOld(await readPlain(file).catch(() => ({})))) return [];
  await editJSON(file, (cfg) => {
    const moved = toAutoStart(cfg);
    for (const key of RENAMED_OR_GONE) delete cfg[key];
    Object.assign(cfg, moved);
  }, { told: false });
  return ['board.json: auto_implement is now auto_start; dropped stage_splits'];
}

// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// The board's own test_minutes_land and test_minutes_nightly start its repo's limits (test-limits.mjs startLimit) and go
// from board.json. → a line for each
async function minutesToRepo(site) {
  const file = path.join(site, 'board.json');
  const cfg = await readPlain(file);
  const suites = /** @type {('land' | 'nightly')[]} */ (['land', 'nightly']).filter((suite) => `test_minutes_${suite}` in cfg);
  if (!suites.length) return [];
  for (const suite of suites) await startLimit(await repoOf(site, site), suite, cfg[`test_minutes_${suite}`]);
  await editJSON(file, (now) => { for (const suite of suites) delete now[`test_minutes_${suite}`]; }, { told: false });
  return suites.map((suite) => `board.json: moved test_minutes_${suite} to its repo's limit`);
}

// [A board session refuses instead of prompting](../docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md)
// prompts.json, the pending prompts and remembered Always allow rules, goes. → one line when it was there
async function dropPrompts() {
  return dropFile(path.join(os.homedir(), '.claude', 'kickflip', 'prompts.json'));
}

// [A task serves only on its button](../docs/adr/2026-12-21-1655-a-task-serves-only-on-its-button.md)
// Auto serve's key, auto_build, goes from Hub settings' Board defaults. → one line when it was there
const dropAutoServeDefault = () => dropBoardDefault('auto_build');
// The board's own auto_build goes from board.json. → one line when it was there
const dropAutoServe = (site) => dropBoardKey(site, 'auto_build');

// → one line when the Board default key was stored
async function dropBoardDefault(key) {
  if (!(key in (readHubSettings().boardDefaults ?? {}))) return [];
  await updateHubSettings((file) => {
    const { [key]: _, ...boardDefaults } = file.boardDefaults;
    return { ...file, boardDefaults };
  });
  return [`settings.json: dropped boardDefaults ${key}`];
}
// → one line when board.json held key
async function dropBoardKey(site, key) {
  const file = path.join(site, 'board.json');
  if (!(key in await readPlain(file))) return [];
  await editJSON(file, (cfg) => { delete cfg[key]; }, { told: false });
  return [`board.json: dropped ${key}`];
}

// [Done clears a task's ready state](../docs/adr/2026-12-21-1900-done-clears-a-tasks-ready-state.md)
// Every card stored Done, in an item file or the Done archive, loses its ready and staged state and its blockers. → a
// line per file changed.
async function clearDoneReady(site) {
  const lines = [];
  // Clears the cards of list, their entries or item file items, that are Done. → the ids that changed
  const clear = (list) => list.filter((item) => {
    if (item.lane !== 'done') return false;
    const was = JSON.stringify(item);
    clearReady(item);
    return JSON.stringify(item) !== was;
  }).map((item) => item.id);
  // Clears file's cards, cardsOf its value, writing it only when one changes.
  const clearFile = async (file, cardsOf) => {
    const now = await readPlain(file).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
    if (!clear(cardsOf(now)).length) return;
    const ids = await editJSON(file, (value) => clear(cardsOf(value)), { told: false });
    lines.push(`${path.basename(file)}: cleared the ready state of ${ids.join(', ')}`);
  };
  for (const { file } of await itemSources(site)) await clearFile(file, (itemFile) => itemFile.items ?? []);
  await archiveWrite(site, () => clearFile(archiveFile(site), (archive) => (archive.cards ?? []).map((entry) => entry.item)));
  return lines;
}

// [A read finds an archived task where it lies](../docs/adr/2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)
// A Next set after its close (domain.mjs nextLeft) goes from each archived task, as a builder that handed back late left
// it. → a line when any had one
const dropLateNexts = (site) => archiveWrite(site, async () => {
  const late = (archive) => (archive.cards ?? []).map((entry) => entry.item).filter(nextLeft);
  const now = await readPlain(archiveFile(site)).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
  if (!late(now).length) return [];
  const ids = await editJSON(archiveFile(site), (archive) => late(archive).map((item) => {
    for (const field of ['next', 'next_at', 'next_on_questions']) delete item[field];
    return item.id;
  }), { told: false });
  return [`done-archive.json: dropped the Next set after the close of ${ids.join(', ')}`];
});

// [A filed task waits in Backlog until the owner writes on it](../docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md)
// Each open task the owner wrote on, or whose planner's round took it back to discussing (its thread's command line),
// stores since when; so does one filed before the oldest event the log keeps, which can't say. Every other one that
// reads discussing reads backlog. → a line per file with tasks moved
async function fileInBacklog(site) {
  const events = await shownEvents(site);
  const oldest = events[0]?.ts ?? '';
  const talkedAt = await ownerTalk(site, events);
  const lines = [];
  for (const { slug, file } of await itemSources(site)) {
    const since = new Map();
    for (const item of (await readPlain(file).catch(() => ({ items: [] }))).items ?? []) {
      if (item.lane === 'done') continue;
      const round = (await readThreadLog(threadFile(site, `${slug}/${item.id}`))).find((m) => m.command === 'discussing');
      since.set(item.id, item.talked_at ?? talkedAt(slug, item) ?? round?.ts ?? (item.created < oldest ? item.created : undefined));
    }
    if (!since.size) continue;
    const moved = await editJSON(file, (itemFile) => itemFile.items.filter((item) => {
      if (!since.has(item.id)) return false;
      if (since.get(item.id)) { talk(item, since.get(item.id)); return false; }
      return settleConversation(item);
    }).map((item) => item.id), { told: false });
    if (moved.length) lines.push(`${path.basename(file)}: ${moved.join(', ')} to Backlog`);
  }
  return lines;
}

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
// The owner's bell, stored as an every-stage reminder, becomes its item's own bell field. → a line per file changed
async function bellField(site) {
  const lines = [];
  for (const { file } of await itemSources(site)) {
    const belled = (item) => item.remind_when === 'every-stage';
    if (!(await readPlain(file).catch(() => ({ items: [] }))).items?.some(belled)) continue;
    const moved = [];
    await editJSON(file, (itemFile) => {
      for (const item of itemFile.items.filter(belled)) {
        item.bell = true;
        delete item.remind_when;
        moved.push(item.id);
      }
    }, { told: false });
    lines.push(`${path.basename(file)}: moved the bell of ${moved.join(', ')} to its own field`);
  }
  return lines;
}

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
// Each card still in New whose ask no person sent reads Triaging, as it would be filed now. → a line per file changed
async function triageAsks(site) {
  const asks = new Map((await readEvents(site)).filter((e) => e.kind === 'ask').map((e) => [e.id, e]));
  const lines = [];
  for (const { file } of await itemSources(site)) {
    const moved = [];
    const due = (item) => asks.has(item.from_ask) && !item.phase && inIntake(item) && !fromPerson(asks.get(item.from_ask));
    if (!(await readPlain(file).catch(() => ({ items: [] }))).items?.some(due)) continue;
    await editJSON(file, (itemFile) => { for (const item of itemFile.items.filter(due)) { item.phase = TRIAGING; moved.push(item.id); } }, { told: false });
    lines.push(`${path.basename(file)}: ${moved.join(', ')} from New to Triaging`);
  }
  return lines;
}

// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// Each open card with no land whose verified build waits to land (land-records.mjs waitsToLand) gets one: landing while
// a land of it runs, on the code before this, which settles once that process is gone (stopped-lands.mjs
// closeStoppedLands), else verified. → a line per file changed
async function storeLands(site) {
  const lines = [];
  for (const { slug, dir, file } of await itemSources(site)) {
    // Each such card's id and the land running for it, or null.
    const due = new Map();
    for (const item of (await readPlain(file).catch(() => ({ items: [] }))).items ?? []) {
      if (item.lane === 'done' || item.land) continue;
      const records = (await Promise.all((await builderFiles(dir, item.id)).map((f) => readPlain(f).catch(() => null)))).filter(Boolean);
      if (waitsToLand(item, records)) due.set(item.id, runningLand(await cardName(site, `${slug}/${item.id}`)));
    }
    if (!due.size) continue;
    await editJSON(file, (itemFile) => {
      for (const item of itemFile.items.filter((it) => due.has(it.id))) {
        const run = due.get(item.id);
        if (run) moveLand(item, 'landing', { run: { pid: run.pid } });
        else moveLand(item, 'verified');
      }
    }, { told: false });
    lines.push(`${path.basename(file)}: stored the land of ${[...due.keys()].join(', ')}`);
  }
  return lines;
}

// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// data/main-fixes.json, {<test file>: <ask event id>}, becomes {<ask event id>: {base, files}}, each for the board's base
// branch. → a line when it changed
async function baseMainFixes(site) {
  const file = path.join(site, 'data', 'main-fixes.json');
  const had = Object.entries(await readPlain(file).catch(() => ({}))).filter(([, ask]) => typeof ask === 'string');
  if (!had.length) return [];
  const { base } = builderRepo(site);
  await editJSON(file, (fixes) => {
    for (const [failing, ask] of had) {
      delete fixes[failing];
      fixes[ask] ??= { base, files: [] };
      fixes[ask].files.push(failing);
    }
  }, { told: false });
  return [`main-fixes.json: stored ${base} with each fix`];
}

// docs/adr/2026-12-18-1200-a-ready-task-stays-ready-until-it-is-pulled.md
// No expiry reads a ready task's ready_main any more, so it goes from every item file. → a line per file changed
async function dropReadyMain(site) {
  const lines = [];
  for (const { file } of await itemSources(site)) {
    const had = (await readPlain(file).catch(() => ({ items: [] }))).items?.some((it) => 'ready_main' in it);
    if (!had) continue;
    await editJSON(file, (itemFile) => { for (const it of itemFile.items) delete it.ready_main; }, { told: false });
    lines.push(`${path.basename(file)}: dropped ready_main`);
  }
  return lines;
}

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// board.json's own reviewers and its item files' copies, [{name, slack_user, dm, github}], join the hub's reviewer list
// (one entry per name, ignoring case) and the board's reviewer_picks, then go from both files. → a line per file changed
async function reviewersToHub(site) {
  const boardFile = path.join(site, 'board.json');
  const files = [boardFile, ...(await itemSources(site)).map((s) => s.file)];
  const held = (await Promise.all(files.map(async (file) => ({ file, reviewers: (await readPlain(file).catch(() => ({}))).reviewers })))).filter((f) => f.reviewers !== undefined);
  if (!held.length) return [];
  const { ids } = await enlistReviewers(held.flatMap((f) => f.reviewers || []).filter((r) => typeof r?.name === 'string' && r.name.trim()));
  await editJSON(boardFile, (cfg) => { cfg.reviewer_picks = [...new Set([...(cfg.reviewer_picks || []), ...ids])]; delete cfg.reviewers; }, { told: false });
  for (const { file } of held) if (file !== boardFile) await editJSON(file, (itemFile) => { delete itemFile.reviewers; }, { told: false });
  return held.map((f) => `${path.basename(f.file)}: reviewers moved to the hub's list${f.file === boardFile ? ` and picked (${ids.length})` : ''}`);
}

// docs/adr/2026-12-17-0500-no-board-pushes-when-it-goes-idle.md,
// docs/adr/2026-12-17-2340-no-push-fires-on-time-passing-alone.md
// A hub setting nothing reads any more goes from settings.json. → one line when it was there.
async function dropHubSetting(key) {
  if (!(key in readHubSettings())) return [];
  await updateHubSettings(({ [key]: _, ...rest }) => rest);
  return [`settings.json: dropped ${key}`];
}

// [A change on a pull request wakes the orchestrator only through its own wait](../docs/adr/2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md)
// The hub sends no daily wake, so its toggle in Overnight work and the record of its sends go. → a line for each that was there
async function dropDailyWake() {
  const lines = [];
  if ('wake' in (readHubSettings().overnight ?? {})) {
    await updateHubSettings(({ overnight: { wake: _, ...jobs }, ...rest }) => (Object.keys(jobs).length ? { ...rest, overnight: jobs } : rest));
    lines.push('settings.json: dropped the Daily wake choice');
  }
  const sends = path.join(os.homedir(), '.claude', 'kickflip', 'wake-state.json');
  if (existsSync(sends)) {
    await fs.rm(sends, { force: true });
    lines.push('wake-state.json: removed');
  }
  return lines;
}

// docs/adr/2026-12-25-2200-codex-is-off-or-on.md
// A stored Codex choice of auto or always is On. → one line when it was there.
async function codexShareOn() {
  const was = readHubSettings().codexShare;
  if (withCodexShareOn({ codexShare: was }).codexShare === was) return [];
  await updateHubSettings(withCodexShareOn);
  return [`settings.json: codexShare ${was} is now on`];
}

// docs/adr/2026-12-10-2030-a-ledger-without-the-retired-migrations-is-refused.md
// The migrations whose code is gone, by scope, and the last release that runs them all. A ledger that lacks one holds
// data this code no longer reads, so requireMigrated refuses it.
export const RETIRED = {
  release: '0.29.2',
  hub: ['board-github', 'hub-local', 'wave-names', 'drop-waves', 'drop-idle-default', 'home-stamp'],
  board: ['followups', 'statuses', 'phases', 'clear-build-phases', 'created', 'gates', 'discussing', 'staging', 'recheck-staging',
    'blocked-ready-staging', 'split-notes', 'no-next-gate', 'return-helper-cards', 'dead-fields', 'grill-briefs', 'final-visual-briefs',
    'drop-board-idle-notification', 'event-days', 'publish-staged'],
};

const refusal = (noun, ledgerName, missing) => `this ${noun}'s data is older than this kickflip can read: its ${ledgerName} lacks the migrations ${missing.join(', ')}. `
  + `Install the last release that runs them, npm i -g @lovek4d/kickflip@${RETIRED.release}, start the ${noun} once under it, then update kickflip again.`;

// Run as the board server and the hub start, before their migrations. A new ledger, a board's missing
// data/migrated.json or a manifest of boards with no `migrated` list, gets every retired id of scope, as its data needs
// none of them, and a board's gets LANDING's; so does a manifest's list with no boards to migrate. A ledger that lacks one otherwise is refused with a
// BoardError that names the release that still runs it, and is left as it is. A manifest with neither boards nor list
// is left alone: the hub stamps it at the first start that has a board.
/** @param {'hub' | 'board'} scope @param {{ site?: string }} [ctx] the board's site */
export async function requireMigrated(scope, { site } = {}) {
  const ids = RETIRED[scope];
  if (scope === 'hub') return withManifestLock(async () => {
    const manifest = readManifest();
    const missing = ids.filter((id) => !ranOf(manifest).includes(id));
    const boards = Object.keys(manifest.sites || {}).length > 0;
    if (!missing.length || (!boards && !Array.isArray(manifest.migrated))) return;
    if (boards && Array.isArray(manifest.migrated)) throw new BoardError(refusal('hub', "manifest's migrated list", missing));
    manifest.migrated = [...ranOf(manifest), ...missing];
    return writeManifest(manifest);
  });
  return editLedger(site, (ledger) => {
    if (!existsSync(boardLedger(site))) { ledger.migrated = [...ids, LANDING.id]; return; }
    const missing = ids.filter((id) => !ranOf(ledger).includes(id));
    if (missing.length) throw new BoardError(`${site}: ${refusal('board', 'ledger, data/migrated.json,', missing)}`);
  });
}

const ranOf = (ledger) => (Array.isArray(ledger?.migrated) ? ledger.migrated : []);
const boardLedger = (site) => path.join(site, 'data', 'migrated.json');
const readLedger = (file) => readPlain(file).catch(() => ({}));
// A ledger that doesn't parse can't say what ran, so it is refused.
const editLedger = (site, edit) => editJSON(boardLedger(site), edit, { told: false, strict: true });

// Runs each migration of scope its ledger doesn't list, in list order, each under its ledger's lock (the manifest's, or
// the board's data/migrated.json's), and adds its id to the ledger once it returns. A hub with no boards in its
// manifest runs none, so the first board it gets is migrated. A migration that throws is reported by error and left off
// its ledger, so it runs again at the next start; the ones after it still run. ctx goes to each run: the board's
// site, or the hub's git runner. → the ids it ran
/** @param {string} scope @param {{ list?: { id: string, scope: string, run: (ctx: any) => Promise<string[]> }[], log?: (...a: any[]) => void, error?: (...a: any[]) => void, [ctx: string]: any }} [options] */
export async function runMigrations(scope, { list = MIGRATIONS, log = console.log, error = console.error, ...ctx } = {}) {
  const ran = [];
  for (const m of list.filter((x) => x.scope === scope)) {
    try {
      if (await (scope === 'hub' ? runHubOnce(m, ctx, log) : runBoardOnce(m, ctx, log))) ran.push(m.id);
    } catch (e) { error(`${m.id} migration failed:`, e.message); }
  }
  return ran;
}

const runHubOnce = (m, ctx, log) => withManifestLock(async () => {
  const manifest = readManifest();
  if (!Object.keys(manifest.sites || {}).length || ranOf(manifest).includes(m.id)) return false;
  for (const line of await m.run({ ...ctx, manifest })) log(line);
  manifest.migrated = [...ranOf(manifest), m.id];
  await writeManifest(manifest);
  return true;
});

// The migration runs inside its ledger's edit, however long it takes: a second server of the board has to wait for it, and
// nothing else edits the ledger.
const runBoardOnce = (m, ctx, log) => editLedger(ctx.site, async (ledger) => {
  if (ranOf(ledger).includes(m.id)) return false;
  for (const line of await m.run(ctx)) log(line);
  ledger.migrated = [...ranOf(ledger), m.id];
  return true;
});

// The evidence a migration can go: for each of list, the ledgers that don't list it yet, a board's by its route and
// the manifest's as 'hub'. A closed board counts, as '<route> (closed)': reopened, its server runs what its ledger
// lacks. → [{id, scope, left}]
export async function migrationsLeft(list = MIGRATIONS) {
  const manifest = readManifest();
  const closed = Object.entries(manifest.closed || {}).filter(([, entry]) => isBoardSite(entry?.site)).map(([route, entry]) => ({ route: `${route} (closed)`, dir: entry.site.dir }));
  const boards = await Promise.all([...listBoards(manifest), ...closed].map(async ({ route, dir }) => ({ route, ran: ranOf(await readLedger(boardLedger(dir))) })));
  return list.map(({ id, scope }) => ({ id, scope,
    left: scope === 'hub' ? (ranOf(manifest).includes(id) ? [] : ['hub']) : boards.filter((b) => !b.ran.includes(id)).map((b) => b.route) }));
}
