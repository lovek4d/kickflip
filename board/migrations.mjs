// The data migrations: each rewrites old data into the shape the code now reads and leaves data already in that shape
// as it is. MIGRATIONS lists them all and runMigrations runs each once per ledger: the board server runs the board ones
// as it starts, and the hub the hub ones, over every board in the manifest, before it starts any. Their writes go
// through files.mjs. requireMigrated refuses, before them, data older than the retired migrations.
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boardRepo } from '../hub/board-repo.mjs';
import { boardAt, isBoardSite, listBoards, readManifest, withManifestLock, writeManifest } from '../hub/boards.mjs';
import { changeAllow, settingsFile } from './permissions.mjs';
import { timeNamed } from '../hub/duration.mjs';
import { ICON_COLORS } from '../hub/icons.mjs';
import { editJSON, itemSources } from './files.mjs';
import { readClaim } from '../shared/launch-claim.mjs';
import { BoardError } from './checks.mjs';
import { fillTaskReviewers } from './card-reviewers.mjs';
import { storeCloses } from './close-migration.mjs';
import { dropAgentPhases } from './agent-phases-migration.mjs';
import { keepMessages } from './messages.mjs';
import { oneBlock } from './one-block-migration.mjs';
import { storeOwnerActs } from './owner-acts-migration.mjs';
import { storeReplyTimes } from './reply-times-migration.mjs';
import { fixesByHead, storeReplaces } from './stored-state-migration.mjs';
import { read as readHubSettings, update as updateHubSettings } from '../shared/hub-settings.mjs';

const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

// docs/adr/2026-11-17-0601-migrations-run-once-per-ledger-from-one-list.md
// Every data migration, in the order it runs: {id, scope, run}. A hub one runs once for the hub, its id kept in the
// manifest's `migrated` list, as the hub starts and before it starts any board; run({manifest, ...}) changes the manifest
// it is given, which the runner writes. A board one runs once per board, its id kept in the board's data/migrated.json,
// as the board server starts; run({site}) writes the board's files itself. Each run → the lines to log.
// An id stays in the list until migrationsLeft finds no ledger without it; then its entry and code can go, and its id
// joins RETIRED.
/** @type {{ id: string, scope: string, run: (at: any) => any }[]} */
export const MIGRATIONS = [
  { id: 'closes', scope: 'board', run: ({ site }) => storeCloses(site) },
  { id: 'drop-daily-wake', scope: 'hub', run: () => dropDailyWake() },
  { id: 'icon-colors', scope: 'hub', run: ({ manifest }) => storeIconColors(manifest) },
  { id: 'dated-blocks', scope: 'board', run: ({ site }) => timeBlocks(site) },
  // After dated-blocks, which makes a stored date a time.
  { id: 'one-block', scope: 'board', run: ({ site }) => oneBlock(site) },
  // Before reply-times.
  { id: 'agent-phases', scope: 'board', run: ({ site }) => dropAgentPhases(site) },
  { id: 'fixes-by-head', scope: 'board', run: ({ site }) => fixesByHead(site) },
  { id: 'owner-acts', scope: 'board', run: ({ site }) => storeOwnerActs(site) },
  { id: 'prototype-replaces', scope: 'board', run: ({ site }) => storeReplaces(site) },
  { id: 'task-reviewers', scope: 'board', run: ({ site }) => fillTaskReviewers(site) },
  { id: 'prototype-styles', scope: 'board', run: ({ site }) => keepPrototypeStyles(site) },
  { id: 'moved-claims', scope: 'board', run: ({ site }) => dropMovedClaims(site) },
  { id: 'pr-permissions', scope: 'board', run: ({ site }) => dropPRPermissions(site) },
  // Last, since it builds the board, which reads what the others store.
  { id: 'reply-times', scope: 'board', run: ({ site }) => storeReplyTimes(site) },
];

// [Run release script is the one session permission](../docs/adr/2027-01-01-1410-run-release-script-is-the-one-session-permission.md)
// The switches that went wrote their rules into the board folder's .claude/settings.local.json, where nothing can turn
// them off: they are taken out. → a line naming those that were there
async function dropPRPermissions(site) {
  const board = boardAt(site);
  const folder = board && boardRepo(board.route).repo;
  if (!folder) return [];
  const rules = ['Bash(gh pr create --draft *)', 'Bash(gh pr review *)', 'Bash(gh pr update-branch *)'];
  let found = [];
  await changeAllow(settingsFile(folder), (settings) => {
    const allow = settings.permissions?.allow;
    if (!Array.isArray(allow)) return [];
    found = allow.filter((rule) => rules.includes(rule));
    return allow.filter((rule) => !rules.includes(rule));
  });
  return found.length ? [`settings.local.json: took out ${found.join(', ')}`] : [];
}

// [A claim names a program, not just a number](../docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md)
// A launch claim with no time of its own may have come from another host with the board's folder, naming a process
// there. It stays only while its pid's process is one launched as it was written (headless.mjs launchedAgents), by its
// file's date. → a line counting those that went
async function dropMovedClaims(site) {
  const dir = path.join(site, 'data', 'launches');
  const names = await fs.readdir(dir).catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  const untimed = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const claim = readClaim(file);
    if (claim && !JSON.parse(await fs.readFile(file, 'utf8')).at) untimed.push({ file, pid: claim.pid, at: claim.at });
  }
  const { launchedAgents } = await import('./headless.mjs');
  const live = await launchedAgents(untimed);
  if (!live) throw new BoardError('ps gave no answer, so which launch claims name a running agent is unknown');
  const gone = untimed.filter((claim) => !live.includes(claim));
  for (const { file } of gone) await fs.rm(file, { force: true });
  return gone.length ? [`launches: dropped ${gone.length} claims that name no agent of this host`] : [];
}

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

// [A site gets its icon color once, as it joins the hub](../docs/adr/2026-12-31-1547-a-site-gets-its-icon-color-once-as-it-joins-the-hub.md)
// A site with no hex color of its own was drawn in one of ICON_COLORS picked by its route's letters: that one is stored,
// a closed board's too, so each keeps the color it showed. → a line naming the sites
async function storeIconColors(manifest) {
  const sites = [...Object.entries(manifest.sites), ...Object.entries(manifest.closed || {}).map(([route, entry]) => [route, entry.site])];
  const uncolored = sites.filter(([, site]) => site && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(site.color || ''));
  for (const [route, site] of uncolored) {
    const hash = [...route].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 0);
    site.color = ICON_COLORS[hash % ICON_COLORS.length];
  }
  return uncolored.length ? [`manifest: stored the icon color of ${uncolored.map(([route]) => `/${route}`).join(', ')}`] : [];
}

// [A new prototype starts as a plain page](../docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md)
// A prototype recorded without the board's scripts while every stage had its stylesheets keeps them: its record gets
// styles: 'board' (prototype-page.mjs plainStage). → a line naming them
async function keepPrototypeStyles(site) {
  const file = path.join(site, 'data', 'prototypes.json');
  const unmarked = (p) => p.scripts === 'none' && !p.styles;
  const now = await readPlain(file).catch((e) => { if (e.code === 'ENOENT') return {}; throw e; });
  if (!now.prototypes?.some(unmarked)) return [];
  const marked = await editJSON(file, ({ prototypes }) => prototypes.filter(unmarked).map((p) => {
    p.styles = 'board';
    return p.topic;
  }), { told: false });
  return [`prototypes.json: kept the board's styles for ${marked.join(', ')}`];
}

// docs/adr/2026-12-10-2030-a-ledger-without-the-retired-migrations-is-refused.md
// The migrations whose code is gone, by scope, and the last release that runs them. A ledger that lacks one holds data
// this code no longer reads, so requireMigrated refuses it.
export const RETIRED = {
  release: '0.34.0',
  hub: ['board-github', 'hub-local', 'wave-names', 'drop-waves', 'drop-idle-default', 'home-stamp', 'drop-idle-notification',
    'drop-push-minutes', 'drop-auto-serve-default', 'drop-prompts', 'drop-land-tests', 'auto-start-hub', 'drop-test-minutes',
    'drop-prototype-worktrees', 'scripts-to-repo', 'drop-auto-review-hub', 'codex-share-on'],
  board: ['followups', 'statuses', 'phases', 'clear-build-phases', 'created', 'gates', 'discussing', 'staging', 'recheck-staging',
    'blocked-ready-staging', 'split-notes', 'no-next-gate', 'return-helper-cards', 'dead-fields', 'grill-briefs', 'final-visual-briefs',
    'drop-board-idle-notification', 'event-days', 'publish-staged', 'hub-reviewers', 'drop-ready-main', 'land-state', 'main-fix-bases',
    'run-figures', 'owner-asks', 'triaging', 'stored-state', 'rereview-asks', 'backlog', 'done-clears-ready', 'bell-field',
    'drop-auto-serve', 'auto-start-board', 'test-minutes-to-repo', 'drop-served-prototypes', 'reader', 'drop-arch-reviews',
    'news-to-told', 'working-to-delivered', 'stored-messages', 'stored-kinds', 'drop-working', 'drop-board-pause', 'drop-limbo-waits',
    'drop-hub-flag', 'go-aheads', 'prototype-options', 'drop-auto-review-board', 'drop-late-nexts', 'skill-to-reader', 'no-ticket',
    'visual-requests', 'stopped-planners'],
};

const refusal = (noun, ledgerName, missing) => `this ${noun}'s data is older than this kickflip can read: its ${ledgerName} lacks the migrations ${missing.join(', ')}. `
  + `Install the last release that runs them, npm i -g @lovek4d/kickflip@${RETIRED.release}, start the ${noun} once under it, then update kickflip again.`;

// Run as the board server and the hub start, before their migrations. A new ledger, a board's missing
// data/migrated.json or a manifest of boards with no `migrated` list, gets every retired id of scope, as its data needs
// none of them, and a board starts keeping its messages' records; so does a manifest's list with no boards to migrate. A ledger that lacks one otherwise is refused with a
// BoardError that names the release that still runs it, and is left as it is. A manifest with neither boards nor list
// is left alone: the hub stamps it at the first start that has a board.
/** @param {'hub' | 'board'} scope @param {{ site?: string }} [ctx] the board's site */
export async function requireMigrated(scope, { site } = {}) {
  if (scope === 'hub') return withManifestLock(async () => {
    const manifest = readManifest();
    const missing = lacking('hub', manifest);
    const boards = Object.keys(manifest.sites || {}).length > 0;
    if (!missing.length || (!boards && !Array.isArray(manifest.migrated))) return;
    if (boards && Array.isArray(manifest.migrated)) throw new BoardError(refusal('hub', "manifest's migrated list", missing));
    manifest.migrated = [...ranOf(manifest), ...missing];
    return writeManifest(manifest);
  });
  return editLedger(site, async (ledger) => {
    if (!existsSync(boardLedger(site))) {
      await keepMessages(site);
      ledger.migrated = [...RETIRED.board];
      return;
    }
    const missing = lacking('board', ledger);
    if (missing.length) throw new BoardError(`${site}: ${refusal('board', 'ledger, data/migrated.json,', missing)}`);
  });
}

// The retired migrations the ledger of the board at site lacks: none for a board with no ledger, which reads as new.
export const retiredMissing = async (site) => (existsSync(boardLedger(site)) ? lacking('board', await readPlain(boardLedger(site))) : []);

const lacking = (scope, ledger) => RETIRED[scope].filter((id) => !ranOf(ledger).includes(id));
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
