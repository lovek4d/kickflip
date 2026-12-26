// The one registry of board sites (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md). Only this module reads a
// board's board.json and the item files its items come from. Every hub feature that serves boards asks listBoards: the
// GitHub check and its github-change routing (github.mjs), the daily wakes, the rules fan-out, the handshake and the
// not-listening push. So a board over the waves and a board over its own file get every link the same way, and a
// new feature can't forget one kind. linksOf says whether each link reaches a board, for its Hub links sheet.
// A board: {route, dir, port, title, kind: 'waves' | 'file', files: [{slug, itemFile}], prs: [{file, id, pr, repo, since}],
// depPRs: the PRs its open cards are blocked by (depPRsOf),
// picked: its picked reviewers (shared/reviewer-list.mjs pickedReviewers),
// githubLogin: board.json github_login or null, reviewers: [name] of its picked reviewers with a Slack member,
// reviewerLogins: {login: name} of its picks (shared/reviewer-list.mjs pickedReviewers) and its unfinished cards' extras
// (board/review.mjs reviewersOn) with a GitHub login, owner, watch, filter}. prs are the open PRs on any of its cards: every item with a PR that isn't merged or dropped, with no
// monitor.json opt-in; a card showing a PR is the opt-in.
// boardAt gives a board without what comes from its tasks: files, prs, depPRs and reviewerLogins.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { routeRecord } from './routes.mjs';
import { validBuildTarget } from '../board/build-script.mjs';
import { readSettings } from './push.mjs';
import { overnightOn } from './overnight.mjs';
import { SLOWEST_CHECK_MINUTES } from './schedule.mjs';
import { SLACK_OFF, slackOn } from './slack.mjs';
import { liveSessions, ps, sessionRecords } from './live.mjs';
import { withFileLock } from './locks.mjs';
import { pickedReviewers, readReviewerList } from '../shared/reviewer-list.mjs';
import { storedPath, relinkCellarNode, nodeBin } from '../bin/install.mjs';
import { folderOf } from './base-worktree.mjs';
import { hubService } from '../shared/service.mjs';
import { RESTARTING } from '../shared/restarting.mjs';
import { prLinks, reviewersOn } from '../board/review.mjs';
import { cardPRs } from '../shared/card-prs.mjs';
import { parseDep } from '../board/deps.mjs';
import { boardDefaultValue, readBoardDefaults } from '../shared/hub-settings.mjs';
import { keepBadBytes } from '../shared/keep-bad.mjs';
import { failedRead, sureRead } from '../shared/sure-read.mjs';
import { cursorAt, cursorPast, logParts, unseen } from '../shared/retention.mjs';
import { boardAudit } from '../shared/audit.mjs';
import { recordManifest } from '../shared/setting-audit.mjs';
import { readUsageGate } from '../shared/usage-gate.mjs';
import { codeOf } from '../shared/code-stamp.mjs';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Paths under $HOME are read on each call, so a process that changes HOME (the in-process CLI tests) sees its own.
const webDir = () => path.join(os.homedir(), '.claude', 'kickflip');
export const wavesDir = () => path.join(os.homedir(), '.claude', 'waves');
const manifestFile = () => path.join(webDir(), 'manifest.json');
export const githubStateFile = () => path.join(webDir(), 'github-state.json');
export const reviewRequestsFile = () => path.join(webDir(), 'review-requests.json');
export const wakeStateFile = () => path.join(webDir(), 'wake-state.json');
export const suiteStateFile = () => path.join(webDir(), 'suite-state.json');
export const deafStateFile = () => path.join(webDir(), 'deaf-state.json');
export const resumeStateFile = () => path.join(webDir(), 'resume-state.json');
const linkFaultsFile = () => path.join(webDir(), 'link-faults.json');
export const repoFetchFile = () => path.join(webDir(), 'repo-fetch.json');
export const hubCodeFile = () => path.join(webDir(), 'hub-code.json');
const NO_SINCE = '1970-01-01T00:00:00Z';
// bin/wait-events.mjs exits on each event and the session relaunches it, so a recent exit still counts as running.
const RELAUNCH_GRACE = 2 * 60_000;
// After an exit, a session that went busy since still counts as listening, since it is handling what woke the watcher,
// for at most this long: a session stuck busy (a rate limit) must not read listening forever.
const BUSY_GRACE = 20 * 60_000;
// An event waiting this long while the board isn't listening is an outage (checkListening).
const DEAF_AFTER = 15 * 60_000;

export const readJSON = (f, fallback) => {
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) { failedRead(f, e); return fallback; }
  try { return JSON.parse(text); } catch { keepBadBytes(f, text); return fallback; }
};
// readJSON for a pass's own record, which the pass acts on and then saves over with no lock: a failed read stops the pass.
export const readState = (f, fallback) => sureRead('this check waits for its next try', () => readJSON(f, fallback));
// Runs fn(board) for each board as work that writes or sends from what it reads, one after another. A board whose files
// can't be read, or whose run fails any other way, is named in failed, and the rest go on.
/** @param {any[]} boards @param {string[]} failed @param {(board: any) => any} fn */
export async function eachBoard(boards, failed, fn) {
  for (const board of boards) {
    try { await sureRead('its part of this check waits for the next', () => fn(board)); } catch (e) { failed.push(`${board.route}: ${e.message}`); }
  }
}
export function saveJSON(file, value) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
export const readManifest = () => readJSON(manifestFile(), { sites: {} });

// Runs fn while holding the manifest's lock, the directory manifest.json.lock that bin/kickflip.mjs takes too. A lock
// older than 30 seconds is a dead holder's and is taken over. Throws with code 'ELOCKED' after 10 seconds.
export const withManifestLock = (fn) => withFileLock(manifestFile(), fn);

// Run by the hub as it starts, before any site does: stored commands naming a removed Homebrew Cellar node (site cmds,
// the hub's login item file) name the Homebrew link, as nodeBin() does for new ones
// (docs/adr/2026-11-09-1800-long-running-servers-spawn-node-by-homebrews-link.md). The login item is rewritten as a
// file only; launchd or systemd reads it at the next bootstrap or login. → {routes: the sites changed, loginItem}
export async function migrateCellarNode({ link, file = hubService().file } = {}) {
  const cellar = /^\/opt\/homebrew\/Cellar\/node\/[^/]+\/bin\/node$/;
  const routes = await withManifestLock(async () => {
    const manifest = readManifest();
    const changed = [];
    for (const [route, site] of Object.entries(manifest.sites || {})) {
      if (!Array.isArray(site.cmd) || !cellar.test(site.cmd[0])) continue;
      const node = nodeBin(site.cmd[0], link);
      if (node === site.cmd[0]) continue;
      site.cmd = [node, ...site.cmd.slice(1)];
      changed.push(route);
    }
    if (changed.length) await writeManifest(manifest);
    return changed;
  });
  let loginItem = false;
  if (file && fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8');
    const next = relinkCellarNode(text, link);
    if (next !== text) { fs.writeFileSync(file, next); loginItem = true; }
  }
  return { routes, loginItem };
}

// Call under the manifest lock. Each site's setting it moved gets its audit line (shared/setting-audit.mjs).
export async function writeManifest(m) {
  const sites = [...Object.values(m.sites || {}), ...Object.values(m.closed || {}).map((entry) => entry.site)];
  for (const site of sites.filter(Boolean)) {
    if (site.dir) site.dir = storedPath(site.dir);
    if (Array.isArray(site.cmd)) site.cmd = site.cmd.map((arg) => storedPath(arg));
    if (site.owner?.repo) site.owner.repo = storedPath(site.owner.repo);
  }
  for (const owner of Object.values(m.starting || {})) {
    if (owner.repo) owner.repo = storedPath(owner.repo);
  }
  const was = readManifest();
  saveJSON(manifestFile(), m);
  recordManifest(was, m, (site) => (isBoardSite(site) ? boardAudit(site.dir) : null));
}
export const prKey = (p) => `${p.repo}#${p.pr}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const reviewerLogins = (list) => Object.fromEntries(list.filter((r) => r.github).map((r) => [r.github.toLowerCase(), r.name]));
const isItemFile = (w) => Array.isArray(w?.items);

const BOARD_SERVER = /board[/\\]server\.mjs$/;
export const isBoardSite = (s) => Array.isArray(s?.cmd) && s.cmd.some((a) => BOARD_SERVER.test(a)) && typeof s.dir === 'string';
// Whether a board's builders branch from its repo's local copy of its branch and land there, with no fetch: a board
// `kickflip join` made (`local: true`), and a board with neither a GitHub repo nor a plain git remote
// (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md).
export const buildsLocally = (s) => s.local === true || !(s.github || s.remote);

const kindOf = (cfg) => (typeof cfg.items === 'string' && cfg.items !== 'waves' ? 'file' : 'waves');

// The item files a board shows, keyed as board/files.mjs itemSources keys them: a file board's slug is board.json `slug`,
// else the file's basename, so a github-change names the same <file>/<id> the board's cards use.
function filesOf(dir, cfg, kind) {
  if (kind === 'file') {
    const itemFile = readJSON(path.resolve(dir, cfg.items), null);
    return isItemFile(itemFile) ? [{ slug: cfg.slug || path.basename(cfg.items, '.json'), itemFile }] : [];
  }
  let slugs = [];
  try { slugs = fs.readdirSync(wavesDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch (e) { failedRead(wavesDir(), e); }
  return slugs.map((slug) => ({ slug, itemFile: readJSON(path.join(wavesDir(), slug, 'wave.json'), null) })).filter((w) => isItemFile(w.itemFile));
}

// The item files of the board at dir, a closed one's too, as filesOf reads them.
export function boardFiles(dir) {
  const cfg = readJSON(path.join(dir, 'board.json'), {});
  return filesOf(dir, cfg, kindOf(cfg));
}

// [{slug, itemFile}] → every PR on each unfinished card that the card has not recorded merged, in the card's order:
// [{file, id, pr, repo, since}], since being the item's gh_since. A merged PR leaves the poll for good, so a message that
// reopens a merged card (#142) brings back no replayed approvals or merge. A PR in another repo is polled like one in the board's; one stored without a repo, on a board with
// no github and an item file with no repo, has none to poll (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md).
export function prsOf(files, github) {
  return files.flatMap(({ slug, itemFile }) => itemFile.items.filter((it) => it && it.lane !== 'done')
    .flatMap((it) => cardPRs(it, github || itemFile.repo).filter((p) => !p.merged_at).map((p) => ({ file: slug, id: it.id, pr: p.number, repo: p.repo, since: it.gh_since || NO_SINCE }))));
}

// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// [{slug, itemFile}] → every PR an unfinished card is blocked by whose end the card hasn't recorded: [{file, id, pr, repo, dep}],
// dep being the card's deps entry, owner/repo#<n>.
function depPRsOf(files) {
  return files.flatMap(({ slug, itemFile }) => itemFile.items.filter((it) => it && it.lane !== 'done')
    .flatMap((it) => (it.deps || []).map((d) => parseDep(d, slug)).filter((d) => d?.kind === 'pr' && d.repo && !it.deps_ended?.[d.name])
      .map((d) => ({ file: slug, id: it.id, pr: d.number, repo: d.repo, dep: d.name }))));
}

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: board.json's pull_issues_since, the ISO
// time the owner chose to pull only new issues from (tickets/issue-pull.mjs), or null for every open issue.
const pullSinceOf = (cfg) => (typeof cfg.pull_issues_since === 'string' && Date.parse(cfg.pull_issues_since) ? cfg.pull_issues_since : null);

// A board's own entry: its manifest site and board.json settings, with none of its tasks, so no item file is read
// (docs/adr/2026-12-26-1020-a-boards-own-entry-is-read-without-its-tasks.md).
// defaults: Hub settings' Board defaults, which a board.json key overrides (board/settings.mjs settingsOf).
function entryOf(route, s, defaults = readBoardDefaults()) {
  const cfg = readJSON(path.join(s.dir, 'board.json'), {});
  const auto = (k) => (boardDefaultValue(k, cfg[k]) ? cfg[k] : defaults[k]);
  const github = s.github;
  const picked = pickedReviewers(cfg, readReviewerList());
  return {
    route, dir: s.dir, port: s.port, title: cfg.title || s.title || route, kind: kindOf(cfg), github, ...(s.remote && !github ? { remote: s.remote } : {}), branch: s.branch, ...(buildsLocally(s) ? { local: true } : {}), ...(validBuildTarget(cfg.build_target) ? { build_target: cfg.build_target } : {}), skipDraft: cfg.skip_draft === true, autoMerge: auto('auto_merge'),
    // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md (tickets/issue-pull.mjs)
    pullIssues: auto('pull_issues'), pullSince: pullSinceOf(cfg),
    // docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md (tickets/linear-comments.mjs)
    linearMirror: auto('linear_mirror'),
    githubLogin: typeof cfg.github_login === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(cfg.github_login) ? cfg.github_login : null,
    tickets: cfg.tickets, picked, reviewers: picked.filter((r) => r.slack_user).map((r) => r.name), owner: s.owner || null, folder: folderOf(s), watch: boardWatch(s), filter: s.filter || null,
  };
}

// entry with what its board's tasks give it, read now: files, prs, depPRs and reviewerLogins.
/** @param {ReturnType<typeof entryOf>} entry */
export function withTasks(entry) {
  const files = boardFiles(entry.dir);
  const onCards = { extra_reviewers: files.flatMap(({ itemFile }) => itemFile.items.filter((it) => it && it.lane !== 'done').flatMap((it) => it.extra_reviewers || [])) };
  return { ...entry, files, prs: prsOf(files, entry.github), depPRs: depPRsOf(files), reviewerLogins: reviewerLogins(reviewersOn(onCards, entry.picked, readReviewerList()).reviewers) };
}

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
// The logs a board's watcher (bin/wait-events.mjs) reads, relative to its folder: the manifest's `watch` list, its event
// log when that has none, then its waits records, whose orchestrator-waits lines wake the session too.
export const boardWatch = (s) => [...(Array.isArray(s.watch) && s.watch.length ? s.watch : ['data/events.jsonl']), 'data/waits-history.jsonl'];

// Every board site in the manifest (a site whose cmd runs board/server.mjs), in manifest order.
export function listBoards(manifest = readManifest()) {
  const defaults = readBoardDefaults();
  return Object.entries(manifest?.sites || {}).filter(([, s]) => isBoardSite(s)).map(([route, s]) => withTasks(entryOf(route, s, defaults)));
}

// Two paths name one folder when they are equal or resolve to the same real folder, as a saved path through a link does.
export function samePath(a, b) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return path.resolve(a) === path.resolve(b) || real(a) === real(b);
}

// The entry of the board served from `dir`, without its tasks (withTasks adds them); null when the manifest has no
// board there.
export function boardAt(dir, manifest = readManifest()) {
  const found = Object.entries(manifest?.sites || {}).find(([, s]) => isBoardSite(s) && samePath(s.dir, dir));
  return found ? entryOf(...found) : null;
}

// What a board server answers an event sent for another board's folder (the x-kickflip-board header), writing nothing: the
// port is held by a board that isn't the one the manifest gave it to
// (docs/adr/2026-12-18-1500-a-board-refuses-an-event-meant-for-another-board.md).
export const MISDIRECTED = 421;

// One event on a board, through its server's own append path, so the line has the server's id scheme and wakes its
// watcher; it asks for no board in the answer (?board=0), only the id. A board with no port, nothing listening on it, or a
// port fetch won't connect to gets the same line appended directly, through the append its server uses (talked.mjs),
// as does one whose port another board's server holds, which answers MISDIRECTED having written nothing, and one whose
// server is stopping. A server that took the request may already have the line, so any other failure
// throws rather than write it twice: no answer within `timeout` (signal, which a test aborts with a TimeoutError to
// stand for it), an answer that isn't ok, or a dropped connection
// (docs/adr/2026-11-05-0820-a-hub-event-a-board-took-is-never-written-twice.md,
// docs/adr/2026-11-05-2159-a-land-waits-on-one-file-and-a-hub-event-is-written-once.md).
// → the event id
export async function appendEvent(board, kind, data, { timeout = 30000, signal = AbortSignal.timeout(timeout) } = {}) {
  if (board.port) {
    let r;
    try {
      r = await fetch(`http://127.0.0.1:${board.port}/_claude/events?board=0`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-kickflip-board': encodeURIComponent(board.dir) }, body: JSON.stringify({ kind, ...data }), signal,
      });
    } catch (e) {
      if (e.name === 'TimeoutError') throw new Error(`/${board.route} didn't answer within ${timeout / 1000} s, so it may already have the ${kind} event`);
      // Refused, or a port fetch won't connect to at all (such as 1): the request never reached a board.
      if (e.cause?.code !== 'ECONNREFUSED' && e.cause?.message !== 'bad port') throw new Error(`/${board.route} dropped the ${kind} event's request (${e.cause?.code || e.cause?.message || e.message}), so it may already have it`);
    }
    if (r?.status === MISDIRECTED) console.error(`/${board.route}'s port ${board.port} is held by the board at ${(await r.json().catch(() => ({}))).board}, so the ${kind} event went to its own log`);
    // Turned away by a server that is stopping, which wrote nothing (shared/restarting.mjs).
    else if (r && !r.headers.has(RESTARTING)) {
      if (r.ok) return (await r.json()).id;
      const said = await r.json().then((b) => b.error, () => null);
      throw new Error(`/${board.route} answered ${r.status}${said ? ` (${said})` : ''}, so it may already have the ${kind} event`);
    }
  }
  // docs/adr/2026-12-09-2316-a-board-command-loads-the-store-only-when-it-reads-the-cards.md
  const { recordEvents } = await import('../board/talked.mjs');
  return (await recordEvents(board.dir, [[kind, data]]))[0];
}

// One `kind` event on each board, as a hub rules save sends `rules {scope: "hub"}`. → {events: [{route, id}], failed: [message]}
export async function sendToBoards(boards, kind, data) {
  const events = [];
  const failed = [];
  for (const b of boards) {
    try { events.push({ route: b.route, id: await appendEvent(b, kind, data) }); } catch (e) { failed.push(`${b.route}: could not add the ${kind} event (${e.message})`); }
  }
  return { events, failed };
}

// ---------- listening ----------
// Whether a watcher (bin/wait-events.mjs) runs for the board, from data/watcher.json {pid, since, exited_at}: its pid
// alive and running wait-events.mjs, since pids get reused, or an exit within the relaunch grace (ms). A live pid ps
// can't name the command of counts as the watcher, as ps giving no answer leaves it unknown, not gone. ps reads the
// command line (live.mjs ps by default). After an exit past the grace, the owner session (session) reads as listening
// while its record (records(), live.mjs sessionRecords) says busy since the exit, until BUSY_GRACE after the exit
// (docs/adr/2026-11-14-1400-a-busy-session-reads-as-listening-after-its-watcher-exits.md).
export async function watcherRunning(dir, now = Date.now(), { grace = RELAUNCH_GRACE, ps: ask = ps, session = null, records = sessionRecords } = {}) {
  const w = readJSON(path.join(dir, 'data', 'watcher.json'), null);
  if (!Number.isInteger(w?.pid)) return false;
  if (typeof w.exited_at === 'string') {
    const exited = Date.parse(w.exited_at);
    if (now - exited <= grace) return true;
    return Boolean(session) && now - exited <= BUSY_GRACE
      && records().some((r) => r.sessionId === session && r.status === 'busy' && r.statusUpdatedAt >= exited);
  }
  try { process.kill(w.pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  return (await commandOf(w.pid, ask))?.includes('wait-events.mjs') ?? true;
}
// pid's command line, or null when ps gave no answer.
const commandOf = (pid, ask = ps) => ask(['-p', String(pid), '-o', 'command=']);
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Stops the watcher data/watcher.json records when it still runs and watches route for session, so one left by a
// session that died doesn't race the new one for its events
// (docs/adr/2026-11-03-2010-a-watcher-exits-when-its-session-dies.md). A record
// with exited_at is a watcher that exited on an event, and its pid may now be anything's, so it is left alone, as is a
// pid whose command line isn't wait-events.mjs for this route and session, or that ps gives no answer for. → the pid stopped, or null.
export async function stopPreviousWatcher(dir, route, session, { command = commandOf, kill = process.kill } = {}) {
  const w = readJSON(path.join(dir, 'data', 'watcher.json'), null);
  if (!Number.isInteger(w?.pid) || w.pid === process.pid || typeof w.exited_at === 'string') return null;
  if (!new RegExp(`wait-events\\.mjs['"]?\\s+['"]?${escaped(route)}['"]?\\s+['"]?${escaped(session)}['"]?(\\s|$)`).test(await command(w.pid) ?? '')) return null;
  try { kill(w.pid, 'SIGTERM'); } catch { return null; }
  return w.pid;
}

// Whether the board hears its events: its owner session runs and a watcher runs for it. A watcher outlives its
// session, so one alone isn't listening (docs/adr/2026-10-30-1601-a-boards-session-wakes-when-an-event-arrives.md). running is
// live.mjs liveSessions' Map, passed when checking several boards. When it is null, ps gave no answer, and the watcher
// alone answers: one that runs exits only once its session is known to be gone (live.mjs sessionGone). ps names the
// watcher's command (watcherRunning).
/** @param {any} board @param {{now?: number, running?: Map<string, any> | null, ps?: any, records?: () => any[]}} [options] @returns {Promise<boolean>} */
export async function isListening(board, { now = Date.now(), running, ps: ask = ps, records = sessionRecords } = {}) {
  const session = board.owner?.session;
  if (!session) return false;
  const live = running === undefined ? await liveSessions({ ps: ask, session }) : running;
  return (live?.has(session) ?? true) && watcherRunning(board.dir, now, { ps: ask, session, records });
}

// Whether the hub has no way to start the board's orchestrator: no folder recorded to start it in, or this outage's
// start failed or never came back. wakes is resume-state.json.
export function cantStart(board, wakes = readJSON(resumeStateFile(), {})) {
  const wake = routeRecord(wakes, board.route);
  return Boolean(!board.owner?.repo || wake?.error || wake?.lost_at);
}

// Whether the board hears its events now: 'listening' (isListening); 'starting', its session runs and no watcher has
// ever run for the board (no data/watcher.json), a new board's orchestrator booting, even through the hub's restart of
// it (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md), and the same word while the hub
// has started its orchestrator for a wait and still waits for it to listen (resume-state.json started_at, with no error
// or lost_at yet); 'asleep', its owner session isn't running and the hub starts one when a wait needs it
// (hub/sessions.mjs checkSessions): a folder is recorded, with or without a session (a New board's before its first
// start), and no start of this outage has failed or gone unanswered, or its session runs with no watcher since its turn
// ended on Claude's usage limit (atLimit now, or resume-state.json limited until its restart), whose reset does the same;
// else 'deaf', as a start that failed or never came back reads. running is live.mjs
// liveSessions' Map and wakes resume-state.json, passed when checking several boards. A null running, ps giving no
// answer, reads a board with no watcher as asleep. ps names the watcher's command (watcherRunning).
/**
 * @param {any} board
 * @param {{now?: number, running?: Map<string, any> | null, wakes?: any, ps?: any, records?: () => any[], atLimit?: () => boolean}} [options]
 */
export async function listenState(board, { now = Date.now(), running: known, wakes = readJSON(resumeStateFile(), {}), ps: ask = ps, records = sessionRecords, atLimit = usageLimited } = {}) {
  const running = known === undefined ? await liveSessions({ ps: ask }) : known;
  if (await isListening(board, { now, running, ps: ask, records })) return 'listening';
  const session = board.owner?.session;
  const wake = routeRecord(wakes, board.route);
  if (cantStart(board, wakes)) return 'deaf';
  if (!session) return 'asleep';
  if (running?.has(session) && !fs.existsSync(path.join(board.dir, 'data', 'watcher.json'))) return 'starting';
  if (wake?.started_at) return 'starting';
  return running?.has(session) && !wake?.limited && !atLimit() ? 'deaf' : 'asleep';
}
const usageLimited = () => Boolean(readUsageGate().limit_resets_at);

// Whether the board's owner session is working now: its record (records(), live.mjs sessionRecords) says busy. An owner's
// unanswered message reads thinking only while this holds, and waiting while the session is idle
// (docs/adr/2026-11-15-1500-a-new-tasks-thread-starts-with-the-owners-message-alone.md).
export function sessionBusy(board, { records = sessionRecords } = {}) {
  return records().some((r) => r.sessionId === board.owner?.session && r.status === 'busy');
}

// The turn of the board's owner session, from its record: {endedAt}, when it took the status that ended it (ISO), or
// null while it goes on, busy or waiting on a permission; null with no board, record or time to read it from.
export function sessionTurn(board, { records = sessionRecords } = {}) {
  const mine = records().filter((r) => board?.owner?.session && r.sessionId === board.owner.session);
  if (mine.some((r) => r.status === 'busy' || r.status === 'waiting')) return { endedAt: null };
  const ended = Math.max(...mine.map((r) => r.statusUpdatedAt).filter(Number.isFinite));
  return Number.isFinite(ended) ? { endedAt: new Date(ended).toISOString() } : null;
}

const cursorPath = (board, session) => path.join(board.dir, 'data', `.watch-cursor-${session}.json`);
const cursorFile = (board) => cursorPath(board, board.owner.session);
// The owning session's watcher cursor on each watched log (../shared/retention.mjs unseen), or the start mark while no
// session is recorded (markStart); 0 for none.
export function watcherCursor(board) {
  const cursor = readJSON(board.owner?.session ? cursorFile(board) : startCursorPath(board.dir), {});
  return Object.fromEntries(board.watch.map((file) => {
    const c = routeRecord(cursor, file);
    return [file, (Number.isSafeInteger(c) && c >= 0) || typeof c?.day === 'string' ? c : 0];
  }));
}
// The cursor past every line of each of the board's watched logs: {<file>: cursor}, as a watcher's cursor names it.
export const watchedCursors = (board) => Object.fromEntries(Object.entries(watchedParts(board)).map(([f, parts]) => [f, cursorAt(parts)]));

// Gives session `to` the watcher cursor of session `from`, wound back to mark ({<file>: cursor}) where it is past it, so
// to's first watcher prints every line since mark: a watcher left running after its session stopped may have printed
// those to nobody. With no cursor for from, mark is the cursor.
export function carryCursor(board, { from, to = from, mark = null }) {
  const next = woundBack(readJSON(cursorPath(board, from), null), mark);
  if (next) saveJSON(cursorPath(board, to), next);
}
// cursor wound back to mark where it is past it, mark alone when cursor is null. → the cursor, or null with neither
function woundBack(cursor, mark) {
  if (!cursor && !mark) return null;
  const next = Object.assign(Object.create(null), cursor);
  for (const [f, c] of Object.entries(mark || {})) next[f] = routeRecord(next, f) === undefined || cursorPast(next[f], c) ? c : next[f];
  return next;
}

// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md
// data/.watch-start.json: the cursor the next session's first watcher starts from, which the hub writes as an exit
// takes the stopped session off the board (exit-orchestrator.mjs) and before it starts a session whose id it can't know yet
// (sessions.mjs startOrchestrator). It is session from's cursor wound back to mark (woundBack); with from null, the start
// mark already there, an exit's or a failed start's, wound back the same way. With neither, no file, and the first
// watcher starts from the logs' ends.
const startCursorPath = (dir) => path.join(dir, 'data', '.watch-start.json');
export function markStart(board, { from, mark }) {
  const next = woundBack(readJSON(from ? cursorPath(board, from) : startCursorPath(board.dir), null), mark);
  if (next) saveJSON(startCursorPath(board.dir), next);
  else fs.rmSync(startCursorPath(board.dir), { force: true });
}
// Session `session` takes the start mark as its watcher cursor when it has none of its own. A rename, so the watcher and
// the hub, whichever comes first, take it once.
export function claimStart(dir, session) {
  const own = path.join(dir, 'data', `.watch-cursor-${session}.json`);
  if (fs.existsSync(own)) return;
  try { fs.renameSync(startCursorPath(dir), own); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
// The board's watched logs as their parts, as bin/wait-events.mjs reads them: its manifest `watch` logs, each the file
// of that name or its day files (../shared/retention.mjs logParts), `filter` applied.
export function watchedParts(board) {
  const re = board.filter ? new RegExp(board.filter) : null;
  return Object.fromEntries(board.watch.map((f) => [f, logParts(path.resolve(board.dir, f), re)]));
}

// The time of the oldest line the owning session's watcher hasn't printed: past its cursor,
// data/.watch-cursor-<session>.json. With no cursor the session never ran a watcher, so every line since it took the
// site waits. → ISO time, or null when nothing waits or the board has no owner.
export function oldestUnheard(board) {
  if (!board.owner?.session) return null;
  const cursor = readJSON(cursorFile(board), null);
  const from = cursor ? 0 : Date.parse(board.owner.since || '') || 0;
  let oldest = null;
  for (const [f, parts] of Object.entries(watchedParts(board))) {
    for (const line of cursor ? unseen(parts, routeRecord(cursor, f)) : parts.flatMap((p) => p.lines)) {
      let ts = null;
      try { ts = JSON.parse(line).ts; } catch {}
      const t = Date.parse(ts);
      if (Number.isNaN(t) || t < from) continue;
      if (!oldest || t < Date.parse(oldest)) oldest = ts;
    }
  }
  return oldest;
}

// Records each board's outage once an event has waited DEAF_AFTER while the board is deaf (listenState), until it
// listens again: ~/.claude/kickflip/deaf-state.json {<route>: {at, since}}. An asleep or waking board waits for the
// hub's wake or restart, which resume-state.json records. The hub runs it after each GitHub check. wakes is
// resume-state.json's records. → the routes whose outage it recorded
/** @param {{manifest: any, now?: Date, running?: Map<string, any> | null, wakes?: any, atLimit?: () => boolean, ps?: any}} read */
export async function checkListening({ manifest, now = new Date(), ps: ask = ps, running: known, wakes = readJSON(resumeStateFile(), {}), atLimit = usageLimited }) {
  const running = known === undefined ? await liveSessions({ ps: ask }) : known;
  // With ps giving no answer, no board's listen state is known, so the check waits for the next.
  if (!running) return [];
  const heard = [];
  for (const board of listBoards(manifest)) heard.push([board, await listenState(board, { now: now.getTime(), running, wakes, ps: ask, atLimit })]);
  const state = Object.assign(Object.create(null), readState(deafStateFile(), {}));
  const deaf = [];
  let dirty = false;
  for (const [board, listen] of heard) {
    if (listen === 'listening') {
      if (routeRecord(state, board.route)) { delete state[board.route]; dirty = true; }
      continue;
    }
    // An outage whose start didn't come back is resume-state.json's (sessions.mjs checkSessions).
    if (listen === 'asleep' || listen === 'starting' || routeRecord(wakes, board.route)?.lost_at || routeRecord(state, board.route)) continue;
    const since = oldestUnheard(board);
    if (!since || now.getTime() - Date.parse(since) < DEAF_AFTER) continue;
    state[board.route] = { at: now.toISOString(), since };
    dirty = true;
    deaf.push(board.route);
  }
  if (dirty) saveJSON(deafStateFile(), state);
  return deaf;
}

// ---------- handshake ----------
// data/handshake.json {ping: {id, at, session}, ack: {id, at} | null, done_at?}: board/settings.mjs
// ackPing records the session's answer, and the board shows its setup checklist until that and the GitHub link pass.
const handshakeFile = (dir) => path.join(dir, 'data', 'handshake.json');

// A new board's test of its links: a `ping` event its session's watcher answers (it never wakes the session) (bin/wait-events.mjs). The owner's
// watcher cursor is set first when the session has none, so its first watcher prints the ping rather than starting
// past it. → {route, ping}
export async function handshake(route, manifest = readManifest()) {
  const board = listBoards(manifest).find((b) => b.route === route);
  if (!board) throw new Error(`/${route} is not a board site in the manifest`);
  if (board.owner?.session && !fs.existsSync(cursorFile(board))) {
    saveJSON(cursorFile(board), watchedCursors(board));
  }
  const ping = { id: await appendEvent(board, 'ping', { title: board.title }), at: new Date().toISOString(), session: board.owner?.session || null };
  const { editJSON } = await import('../board/files.mjs');
  await editJSON(handshakeFile(board.dir), (h) => {
    // A watcher may have answered this ping already.
    const ack = h.ack?.id === ping.id ? h.ack : null;
    for (const field of Object.keys(h)) delete h[field];
    Object.assign(h, { ping, ack });
  });
  return { route, ping: ping.id };
}

// ---------- links ----------
// Notifications are no board link: whether a device gets pushes is the hub's, in Integrations (readiness.mjs;
// docs/adr/2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md).

// A board on another git remote has no PRs, so nothing to poll (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
function githubLink(board, state) {
  if (board.remote) return null;
  const last = state?.lastCheck;
  if (!last?.at) return { link: 'github', ok: false, detail: "The hub hasn't checked GitHub yet." };
  const missed = [...new Map(board.prs.filter((p) => state.prs?.[prKey(p)]?.at !== last.at).map((p) => [prKey(p), p])).values()];
  if (missed.length) {
    // The PRs GitHub didn't answer, by its reason (github.mjs checkGitHub's lastCheck.unanswered), then the rest.
    const byReason = Map.groupBy(missed, (p) => last.unanswered?.[prKey(p)] ?? '');
    const sentences = [...byReason].map(([reason, ps]) => {
      const names = ps.map((p) => `#${p.pr}`).join(', ');
      return reason ? `GitHub didn't answer the last check for ${names}: ${reason.replace(/[.\s]*$/, '.')}` : `${names} missed the last check.`;
    });
    return { link: 'github', ok: false, detail: sentences.join(' ') };
  }
  if (!(last.boards || []).includes(board.route)) return { link: 'github', ok: false, detail: "The last check didn't reach this board." };
  const n = new Set(board.prs.map(prKey)).size;
  return { link: 'github', ok: true, detail: n ? `${plural(n, 'open PR')}, all in the last check.` : 'No open PRs; the last check reached this board.' };
}

// fetch is the board's repo-fetch.json record (fetch-branches.mjs fetchTryBranches), absent for a board the hub doesn't fetch.
function repoFetchLink(fetch) {
  if (!fetch) return null;
  if (fetch.ok) return { link: 'repo-fetch', ok: true, detail: "The hub's last git fetch of this board's repo worked." };
  return { link: 'repo-fetch', ok: false, detail: `${fetch.error.replace(/[.\s]*$/, '.')} ${fetch.hint}.` };
}

const EVENTS = {
  listening: { ok: true, detail: 'Its session and a watcher are running.' },
  starting: { ok: true, detail: 'Starting: its orchestrator is booting, and listens once it joins.' },
  asleep: { ok: true, detail: 'Asleep: no orchestrator runs, and the hub starts one when something waits on it.' },
  deaf: { ok: false, detail: "Not listening: its session or its watcher isn't running, and the hub can't start it, so events wait." },
};
const eventsLink = (listen) => ({ link: 'events', listen, ...EVENTS[listen] });

function wakesLink(board, settings, wakeState, wakeOn) {
  if (!wakeOn) return { link: 'wakes', ok: true, detail: 'Off: Daily wake is off in Overnight work.' };
  if ((wakeState?.last?.failed || []).includes(board.route)) return { link: 'wakes', ok: false, detail: `The last wake (${wakeState.last.due.join(', ')}) couldn't reach this board.` };
  return { link: 'wakes', ok: true, detail: `Daily at ${settings.nightly}, the nightly time.` };
}

function slackLink(board, state) {
  if (!slackOn()) return { link: 'slack', ok: true, detail: `${SLACK_OFF}, so reviewers get no links.` };
  const record = readJSON(path.join(board.dir, 'data', 'pr-slack.json'), {});
  const list = readReviewerList();
  const missing = [];
  let inReview = 0;
  for (const p of board.prs) {
    const s = state?.prs?.[prKey(p)];
    if (s?.state !== 'OPEN' || s.isDraft) continue;
    inReview++;
    const links = prLinks(record, [{ repo: p.repo, number: p.pr }]);
    const card = board.files.find((f) => f.slug === p.file).itemFile.items.find((it) => it?.id === p.id);
    const extras = reviewersOn(card, [], list).reviewers.filter((r) => r.slack_user).map((r) => r.name);
    const lacking = [...new Set([...board.reviewers, ...extras])].filter((n) => !Object.hasOwn(links, n));
    if (lacking.length) missing.push(`#${p.pr} has no link for ${lacking.join(', ')}`);
  }
  if (missing.length) return { link: 'slack', ok: false, detail: `${missing.join('; ')}.` };
  return { link: 'slack', ok: true, detail: inReview ? `Every reviewer has the link to ${plural(inReview, 'PR')} in review.` : 'No PR is in review.' };
}

// ---------- hub code ----------
// The code the hub runs: hub/hub.mjs and every file it imports by a relative path, followed through the skill
// (../shared/code-stamp.mjs codeOf). → {hash, files: [path from the skill dir]}. entry points elsewhere only in tests.
export const hubCode = (entry = path.join(SKILL_DIR, 'hub', 'hub.mjs')) => codeOf(entry);

// The code a board site's server runs, as hubCode hashes it from the board/server.mjs in its cmd, resolved from the
// folder the hub starts it in (docs/adr/2026-11-04-0056-a-board-server-whose-code-changed-restarts-between-builders.md).
// → hash
export const boardCode = (site) => hubCode(path.resolve(site.cwd || site.dir, site.cmd.find((a) => BOARD_SERVER.test(a)))).hash;

// Run by the hub as it starts, so the hub link can tell when its files changed under it. → {hash, files, pid, at}
export function recordHubCode() {
  const code = { ...hubCode(), pid: process.pid, at: new Date().toISOString() };
  saveJSON(hubCodeFile(), code);
  return code;
}

export const runningHubCode = () => readJSON(hubCodeFile(), null)?.hash ?? null;
export const hubCodeState = () => ({ running: runningHubCode(), onDisk: hubCode().hash });

// ---------- grace ----------
// How long a link stays broken before the board shows it red; until then it reads settling, while the watcher prints
// it at once so the session can fix it (docs/adr/2026-10-29-1639-hub-links-turn-red-only-after-a-grace-period.md). every is the
// slowest check cadence's minutes (schedule.mjs SLOWEST_CHECK_MINUTES), so a link never turns red between two checks.
const MIN = 60_000;
const GRACE = {
  github: (every) => (every + 10) * MIN,
  'repo-fetch': (every) => (every + 10) * MIN,
  events: () => 2 * MIN,
  wakes: (every) => (every + 10) * MIN,
  slack: (every) => (every + 10) * MIN,
};

// Adds state ('ok' | 'settling' | 'broken') and, for a fault, since: when it was first seen, from faults
// ({<link>: ISO time}), or ~/.claude/kickflip/link-faults.json {<route>: {<link>: ISO time}} when faults is undefined,
// which this then updates.
function settle(route, links, { now, faults }) {
  const stored = faults === undefined;
  const known = stored ? routeRecord(readJSON(linkFaultsFile(), {}), route) || {} : faults;
  const open = {};
  const out = links.map((l) => {
    if (l.ok) return { ...l, state: 'ok' };
    const since = routeRecord(known, l.link) || new Date(now).toISOString();
    open[l.link] = since;
    const grace = GRACE[l.link](SLOWEST_CHECK_MINUTES);
    return { ...l, state: now - Date.parse(since) >= grace ? 'broken' : 'settling', since };
  });
  if (stored && JSON.stringify(open) !== JSON.stringify(known)) {
    try {
      const all = Object.assign(Object.create(null), readState(linkFaultsFile(), {}));
      if (Object.keys(open).length) all[route] = open; else delete all[route];
      saveJSON(linkFaultsFile(), all);
    } catch {}
  }
  return out;
}

// Whether each hub link reaches the board → [{link, ok, detail, state, since?}] in the order below. ok is the link's
// state now; state is what the board shows, broken only once ok has stayed false past the link's GRACE.
//   github      every open PR on a card was in the hub's last check, and that check reached the board; a board on
//               another git remote has none
//   repo-fetch  the hub's last git fetch of the board's repo worked; only a board the hub fetches has it
//   events      the board is listening, starting or asleep (listenState, as the link's listen), so its events reach the session
//   wakes       the last daily wake, at the nightly time, reached the board; off when Daily wake is off
//   slack       every open, non-draft PR has a Slack link for each of the board's reviewers with a Slack member
// ctx overrides what is read from disk: github (github-state.json), fetches (repo-fetch.json), settings (push.mjs readSettings, for the nightly time),
// wakes (wake-state.json), wakeOn (Daily wake in Overnight work),
// faults (as settle takes them; given, nothing is written) and now (ms).
// ctx.listen is the board's listenState, which the caller read.
/** @param {any} board @param {any} ctx */
export function linksOf(board, ctx) {
  const state = ctx.github ?? readJSON(githubStateFile(), {});
  const settings = ctx.settings ?? readSettings();
  const links = [
    githubLink(board, state),
    repoFetchLink(routeRecord(ctx.fetches ?? readJSON(repoFetchFile(), {}), board.route)),
    eventsLink(ctx.listen),
    wakesLink(board, settings, ctx.wakes ?? readJSON(wakeStateFile(), {}), ctx.wakeOn ?? overnightOn('wake')),
    slackLink(board, state),
  ].filter(Boolean);
  return settle(board.route, links, { now: ctx.now ?? Date.now(), faults: ctx.faults });
}

// Brings link-faults.json up to date for every board, so a fault no page or watcher looked at still dates from the
// poll that first saw it. The hub runs it after each poll.
export async function recordLinkFaults(manifest, { ps: ask = ps } = {}) {
  const ctx = { running: await liveSessions({ ps: ask }), ps: ask, wakes: readJSON(resumeStateFile(), {}) };
  // With ps giving no answer, a fault would be dated from listen states that aren't known; the next poll records it.
  if (!ctx.running) return;
  for (const board of listBoards(manifest)) linksOf(board, { listen: await listenState(board, ctx) });
}
