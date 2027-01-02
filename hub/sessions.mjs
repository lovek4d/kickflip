// Board sessions the hub can start and wake. The manifest records each site's session in its `owner`
// {session, label, since, repo}: repo is the folder the session runs in, where `claude --resume` finds it. A route with
// no site yet waits in the manifest's `starting` {<route>: owner}
// until its join moves it into the site. A New board request (new-board.mjs) records {title, repo, asked_at} there
// while its clone runs, or `error` when the clone failed; once cloned, the hub makes the board's site itself
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md), and the start flow below starts
// its orchestrator for the onboarding tasks that wait on it. A New
// course (new-course.mjs) records its session there until its page joins. Board sessions start in the background (`claude --bg`) in auto mode, with
// worktree.bgIsolation "none" so it stays in the repo folder, since its builders make their own worktrees, and with
// a call that would prompt refused instead (board/agents.mjs BG_SETTINGS); `kickflip attach` opens one in a terminal (attach.mjs).
// checkSessions is the hub's one start flow
// (docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md): a board none listens on gets an
// orchestrator once a wait needs one (startOrchestrator), resumed while its last turn is inside the prompt cache, else
// fresh; a deaf session (it runs with no watcher) is stopped first, unless auto-restarts.mjs restartHeld holds it
// (docs/adr/2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md). Each start happens
// once per outage, and if the board still isn't listening COMEBACK_WAIT later, its outage reads lost; a session that
// ran deaf and then stopped starts a new outage once that start failed or was lost
// (docs/adr/2026-12-04-0100-a-session-that-stopped-after-a-failed-wake-is-wakeable-again.md). A listening board whose
// session sat idle past its prompt cache is stopped, and the next wait starts it fresh. For a fresh background start the
// hub joins the board itself, so the session's one step is its watcher
// (docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { joinName, routeRecord, validRoute } from './routes.mjs';
import { withFileLock } from './locks.mjs';
import { cursorPast } from '../shared/retention.mjs';
import { resumeStateFile, cantStart, carryCursor, claimStart, markStart, handshake, isListening, listBoards, listenState, sessionBusy, readManifest, readJSON, readState, samePath, saveJSON, watchedCursors, withManifestLock, writeManifest } from './boards.mjs';
import { readUsageGate } from '../shared/usage-gate.mjs';
import { liveSessions, sessionRecords, processStarts, ps, verifiedProcess } from './live.mjs';
import { effortArgs, readOrchestratorModel, readThinking } from '../shared/hub-settings.mjs';
import { BG_SETTINGS } from '../board/agents.mjs';
import { CACHE_TTL, lastTurn as transcriptWrite } from './session-activity.mjs';
import { NEVER_SIGNED_IN, claudeEnv, loggedOutRoutes, neverSignedIn } from './claude-login.mjs';
import { ORCHESTRATOR_SKILL, linkOrchestratorSkill, storedPath, watcherCommand } from '../bin/install.mjs';
import { boardFiles } from './board-site.mjs';
import { needsOrchestrator } from '../board/domain.mjs';
import { tellBoard } from '../board/files.mjs';
import { reposDir } from '../shared/repos.mjs';
import { mcpArgs, withKickflip } from '../shared/board-cli.mjs';
import { isClone } from './repos.mjs';
import { trustFolder } from './trust.mjs';
import { audit, boardAudit } from '../shared/audit.mjs';
import { logRestart, restartHeld } from './auto-restarts.mjs';

const SKILL_DIR = storedPath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
export const COMEBACK_WAIT = 5 * 60_000;
export const RESTART_AFTER = 2 * 60_000;
// Why a session restart happens, as auto-restarts.jsonl says it.
const NOT_LISTENING = 'not listening';
export class SessionError extends Error {
  // reason: 'none' (no session or folder recorded), 'live' (the session runs), 'unknown' (ps gave no answer, so whether
  // the session runs is unknown), 'held' (a logged-out Claude or the usage limit holds its start), 'failed' (claude refused)
  constructor(message, reason) { super(message); this.reason = reason; }
}

// A waiter outlasts a whole start: a pending session's stop, claude --bg's 60 seconds and startedId's 15.
export function withSessionLock(route, fn) {
  if (!validRoute(route)) throw new SessionError('Choose a board route.', 'none');
  return withFileLock(path.join(os.homedir(), '.claude', 'kickflip', 'session-locks', route),
    () => fn({ resume: (options) => resumeRecordedSession(route, options) }), { staleAfter: 120_000, timeout: 120_000, heartbeat: true });
}

// The hub's service gives it a PATH without ~/.local/bin, where the Claude Code installer puts claude. A test process's
// KICKFLIP_CLAUDE is a stand-in (../shared/temp-dir.mjs), so everything that runs claude finds it here.
export function claudeBin({ home = os.homedir(), env = process.env } = {}) {
  if (env.KICKFLIP_CLAUDE) return env.KICKFLIP_CLAUDE;
  const local = path.join(home, '.local', 'bin', 'claude');
  return fs.existsSync(local) ? local : 'claude';
}

// The short id `claude attach` and `claude stop` take for a background session: its session id's first 8 characters.
export const shortId = (session) => session.slice(0, 8);
// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
// The command that opens a board's orchestrator session in a terminal, live, and whether that session runs, which Exit is
// offered by: sessions is live.mjs liveSessions' answer, whose null, ps giving none, counts as running.
// → {command, running}, null while the board has no session recorded.
export function joinOf(board, sessions) {
  const session = board.owner?.session;
  return session ? { command: `claude attach ${shortId(session)}`, running: sessions?.has(session) ?? true } : null;
}
// What a board's server adds to its built board of its orchestrator, each read now: withHub's hub (board/with-hub.mjs)
// and join. board is null for one the hub doesn't list, which nothing hears.
export async function orchestratorNow(board) {
  if (!board) return { listen: 'deaf', busy: true, held: false, limitResets: null, lastTurn: null, join: null };
  const running = await liveSessions();
  const limitResets = readUsageGate().limit_resets_at;
  const { repo, session } = board.owner ?? {};
  return { listen: await listenState(board, { running, atLimit: () => Boolean(limitResets) }), busy: sessionBusy(board), held: isLoggedOut(board, loggedOutRoutes()), neverSignedIn: neverSignedIn(), limitResets,
    lastTurn: repo ? transcriptWrite(repo, session) : null, join: joinOf(board, running) };
}

// Runs claude with argv in cwd. → {status, stdout, stderr}. A process `claude --bg` leaves behind can hold our pipes
// open, so this settles on close or, at the latest, settle ms after claude exits, and drops the pipes so the caller
// can exit, once the event loop has read what waits in them (setImmediate runs after that read). settle's default is
// KICKFLIP_CLAUDE_SETTLE_MS, else 300; a test's fake claude that leaves such a process sets 0
// (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
export function runClaude(argv, { cwd, timeout = 60_000, cutoff, settle = Number(process.env.KICKFLIP_CLAUDE_SETTLE_MS ?? 300) }) {
  const bin = claudeBin();
  const env = claudeEnv();
  env.CLAUDE_BG_ISOLATION = 'none';
  env.PATH = withKickflip(env.PATH);
  if (path.isAbsolute(bin)) env.PATH = `${path.dirname(bin)}:${env.PATH}`;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let child;
    try { child = spawn(bin, argv, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ status: 1, stdout, stderr: e.message }); return; }
    let settled;
    const done = (status) => { clearTimeout(timer); clearTimeout(settled); child.stdout.destroy(); child.stderr.destroy(); resolve({ status, stdout, stderr, timedOut }); };
    let timedOut = false;
    const expire = () => {
      try { child.kill('SIGKILL'); } catch {}
      timedOut = true;
      stderr = [`timed out after ${timeout / 1000} s`, stderr.trim()].filter(Boolean).join(': ');
      done(1);
    };
    // A test passes cutoff, which fires the time limit in the timer's place.
    // docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
    const timer = cutoff ? null : setTimeout(expire, timeout);
    cutoff?.().then(expire);
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.on('error', (e) => { stderr += e.message; done(1); });
    child.on('close', (code) => done(code ?? 1));
    child.on('exit', (code) => { settled = setTimeout(() => setImmediate(() => done(code ?? 1)), settle); });
    child.unref();
  });
}

const stopFailed = (r) => new SessionError(`claude stop ${r.timedOut ? '' : 'failed: '}${(r.stderr || r.stdout).trim().slice(0, 300)}`, 'failed');

/** @typedef {import('./live.mjs').Live} Live */
/** @param {any} record @param {{cwd?: string, run?: any, starts?: import('./live.mjs').Starts, signal?: any}} [options] */
export async function runSessionStop(record, { cwd, run = runClaude, starts = processStarts, signal = process.kill } = {}) {
  if (record.kind === 'bg') {
    const result = await run(['stop', record.jobId || shortId(record.sessionId)], { cwd, timeout: 8000 });
    if (result.status !== 0) throw stopFailed(result);
  } else {
    if (!await verifiedProcess(record, starts)) throw new SessionError(`Cannot verify session ${record.sessionId}'s process identity; refusing to signal pid ${record.pid}.`, 'failed');
    signal(record.pid, 'SIGTERM');
  }
}

/** @param {any} owner @param {{live?: Live, stop?: any}} [options] */
export async function stopSession(owner, { live = liveSessions, stop = runSessionStop } = {}) {
  if (!owner?.session) return;
  const running = await live();
  if (!running) throw new SessionError(unknownLiveness(owner.session), 'unknown');
  const record = running.get(owner.session);
  if (!record) return;
  await stop(record, { cwd: owner.repo || record.cwd || os.homedir() });
  const deadline = Date.now() + 5000;
  // A check ps gives no answer for leaves the session running, so the wait goes on to the next.
  for (let running = await live(); !running || running.get(owner.session)?.pid === record.pid; running = await live()) {
    if (Date.now() >= deadline) throw new SessionError(`session ${owner.session} did not stop`, 'failed');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Every board's orchestrator runs on Hub settings' Orchestrators, its model and that model's thinking level, read at each start
// (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md). A board's, with its route, gets the board's
// MCP tools, every one, none allowed by name: BG_SETTINGS allows only Bash(kickflip doctor), and auto mode checks
// the tools; a course's session, with none, the CLI alone
// (docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md).
const common = ({ name, route }) => {
  const model = readOrchestratorModel();
  return [...(route ? mcpArgs(route, 'orchestrator') : []), '--name', name, '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', model, ...effortArgs(readThinking('orchestrators', model))];
};
// The board name stays one quoted word of the prompt's command.
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
// The hub's own line, which starts and resumes every board's orchestrator alike. It loads the orchestrators' skill,
// which no other session is offered (docs/adr/2026-12-25-1334-two-slim-skills-one-for-any-session-and-one-for-orchestrators.md).
const orchestratorLine = (route, title) => `/${ORCHESTRATOR_SKILL} ${quote(joinName(route, title))}`;
// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: the hub records the session as the
// board's owner, so its one step is its watcher. `claude --bg` picks the session's id, so the command names the one the
// session's shell holds, $CLAUDE_CODE_SESSION_ID.
const watcherStep = (route) => `as a background task (run_in_background, never &): ${watcherCommand(route, '"$CLAUDE_CODE_SESSION_ID"', SKILL_DIR)}`;
const startPrompt = (route, title) => `${orchestratorLine(route, title)}\nThe hub started this session as the board's orchestrator: launch its watcher ${watcherStep(route)}, then run kickflip board --site ${route} brief while it waits, and go on with what the board asks.`;
// first, when given, is the whole first prompt in place of the board's (a course's /teach, new-course.mjs).
// dirs are more folders the session may read (a course's source, new-course.mjs): --add-dir takes values until the next
// flag, so it goes before common's.
export const startArgv = ({ route, name, first, dirs = [] }) => ['--bg', ...dirs.flatMap((dir) => ['--add-dir', dir]), ...common({ name, route: first ? null : route }), first || startPrompt(route, name)];
export const resumePrompt = (route, title) => `${orchestratorLine(route, title)}\nThe hub resumed this session, the board's orchestrator, because /${route} had nobody listening: relaunch its watcher ${watcherStep(route)}, then go on with what its events ask.`;
// A background session resumed with any flag starts as a copy under a new id, so one goes without them and keeps the
// options it started with; a session that never ran in the background gets them (Claude Code's `note:` line says which).
// prompt, when given, is the whole resume prompt in place of the board's (a course's next lesson, new-course.mjs).
export const resumeArgv = ({ id, route, name, background, prompt }) => ['--resume', id, '--bg', ...(background ? [] : common({ name, route: prompt ? null : route })), prompt || resumePrompt(route, name)];

const nameOf = (manifest, route) => routeRecord(manifest.sites, route)?.title || routeRecord(manifest.starting, route)?.title || route;

// The session recorded for a route: its site's owner, else a start its join hasn't taken up. → owner + {title} | null
export function sessionOf(manifest, route) {
  const site = routeRecord(manifest?.sites, route);
  const owner = site?.owner?.session ? site.owner : routeRecord(manifest?.starting, route);
  return owner?.session ? { ...owner, title: site?.title || route } : null;
}

// The short id `claude --bg` prints, `backgrounded · <short id> · <name>`, or undefined. It prints no JSON, so its line is
// an exception to the rule that no logic reads printed text
// (docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).
const printedId = (stdout) => stdout.match(/backgrounded\s*·\s*([0-9a-f]{8})\b/)?.[1] || stdout.match(/\bclaude attach ([0-9a-f]{8})\b/)?.[1];
// Whether a session's record is the one with this short id.
const isShort = (record, short) => record.jobId === short || record.sessionId.startsWith(short);

// [A start's session is known by its short id until its record shows](../docs/adr/2026-12-25-1547-a-starts-session-is-known-by-its-short-id-until-its-record-shows.md)
// Where a route's session is recorded: its site's owner, or its `starting` record while it has no site.
const sessionRecord = (manifest, route) => {
  const site = routeRecord(manifest.sites, route);
  return site ? site.owner ?? {} : routeRecord(manifest.starting, route);
};
// Saves change(record) as that record, or nothing when change gives null or the route has neither. → whether it saved
function changeSession(route, change) {
  return withManifestLock(async () => {
    const m = readManifest();
    const was = sessionRecord(m, route);
    const next = was && change(was);
    if (!next) return false;
    const site = routeRecord(m.sites, route);
    if (site) Object.assign(site, { owner: next, updated: new Date().toISOString() });
    else m.starting[route] = next;
    await writeManifest(m);
    return true;
  });
}

// Looks 15 seconds, every 500 ms by pause(ms), for the record of the session just started under this short id, which the
// route's record keeps as `pending`, in place of the session it replaces, from before the look until takeUp or
// settlePending. A route another session has taken meanwhile is left alone. → its session id
async function startedId(route, short, { repo, replaces, pause = (ms) => new Promise((res) => setTimeout(res, ms)) }) {
  await changeSession(route, ({ session, ...rec }) => (session && session !== replaces ? null : { repo, ...rec, pending: short }));
  for (let i = 0; i < 30; i++) {
    const r = sessionRecords().find((x) => isShort(x, short));
    if (r) return r.sessionId;
    await pause(500);
  }
  throw new SessionError(`claude --bg started session ${short}, but no session record names it yet; it is taken up once one does, or stopped before another starts`, 'failed');
}

// Records session as the route's own in place of its pending one, unless it has one already. A board's also becomes the
// hub's last start (hubStarted), gets the start mark as its cursor unless its watcher took it first (claimStart), and the
// join handshake (boards.mjs).
async function takeUp(route, session, now = Date.now()) {
  const at = new Date(now).toISOString();
  const label = nameOf(readManifest(), route);
  if (!await changeSession(route, ({ pending: _, error: __, ...rec }) => (rec.session ? null : { since: at, label, ...rec, session }))) return;
  const board = listBoards(readManifest()).find((b) => b.route === route);
  if (!board) return;
  recordStart(route, { session, at });
  claimStart(board.dir, session);
  await handshake(route);
}

// Takes up the route's pending session when running (liveSessions) has it. → {session} | null
async function takeUpLate(route, running, now) {
  const pending = sessionRecord(readManifest(), route)?.pending;
  const late = pending && [...running].find(([sessionId, r]) => isShort({ ...r, sessionId }, pending));
  if (!late) return null;
  await takeUp(route, late[0], now);
  return { session: late[0] };
}

// Leaves the route with no pending session: takes it up when it runs (→ {session}), else stops it by its short id
// (→ null). Throws, keeping the id, when that stop fails or ps gives no answer.
/** @param {string} route @param {any} [options] */
export async function settlePending(route, { live = liveSessions, run = runClaude } = {}) {
  const { pending, repo } = sessionRecord(readManifest(), route) ?? {};
  if (!pending) return null;
  const running = await live();
  if (!running) throw new SessionError(unknownLiveness(pending), 'unknown');
  const late = await takeUpLate(route, running);
  if (late) return late;
  const cwd = repo || os.homedir();
  const r = await run(['stop', pending], { cwd, timeout: 8000 });
  // claude stop fails the same for a session Claude no longer knows, which its list then leaves out.
  if (r.status !== 0 && (await backgroundSessions({ run, cwd }))?.some((s) => s?.id === pending) !== false) throw stopFailed(r);
  await changeSession(route, ({ pending: kept, ...rec }) => (kept === pending ? rec : null));
  return null;
}

// Refuses act, 'exit', 'close' or 'rename', while another open board records the session route's board does: stopping
// it would take theirs too.
export function refuseSharedSession(manifest, route, act) {
  const session = sessionOf(manifest, route)?.session;
  const others = session ? listBoards(manifest).filter((other) => other.route !== route && other.owner?.session === session) : [];
  if (!others.length) return;
  throw Object.assign(new Error(`This session is also recorded by ${others.map((other) => `${other.title} (/${other.route})`).join(', ')}; ${act} refused.`), { status: 409 });
}

// [A board's session is taken away one way](../docs/adr/2026-12-31-1510-a-boards-session-is-taken-away-one-way.md)
// Takes route's board's session away for act (refuseSharedSession's), under the route's session lock, which the caller
// holds: settles a start still pending (settlePending), refuses a session two boards share, and stops the recorded one,
// mid-turn or not, unless it is already gone. What becomes of its record is the caller's. before(board) is read just
// before the stop, while the session still runs.
// → {board, owner: the session's record (sessionOf), or null when the board has none, was: before's answer}
/** @param {string} route @param {string} act @param {{live?: any, stop?: any, run?: any, before?: (board: any) => any}} [options] */
export async function takeSession(route, act, { live, stop, run, before } = {}) {
  await settlePending(route, { live, run });
  const manifest = readManifest();
  const board = listBoards(manifest).find((b) => b.route === route);
  if (!board) throw Object.assign(new Error('That board is not open.'), { status: 404 });
  refuseSharedSession(manifest, route, act);
  const owner = sessionOf(manifest, route);
  const was = before?.(board);
  await stopSession(owner, { live, stop });
  return { board, owner, was };
}

// Claude's background sessions, running or stopped, as `claude agents` lists them, or null when it gave no list.
async function backgroundSessions({ run, cwd }) {
  const r = await run(['agents', '--json', '--all'], { cwd });
  try { const list = JSON.parse(r.stdout); return r.status === 0 && Array.isArray(list) ? list : null; } catch { return null; }
}
const isBackground = async (id, options) => Boolean((await backgroundSessions(options))?.some((s) => s?.sessionId === id && s.kind === 'background'));

const unknownLiveness = (session) => `Couldn't tell whether session ${session} is live: ps gave no answer in time, as happens on a busy host. Try again in a moment.`;

// Refuses while rec's session is live, and while ps can't say whether it is, since a second process can't be undone.
export async function refuseLive(rec, live) {
  if (!rec) return;
  const running = await live();
  if (!running) throw new SessionError(unknownLiveness(rec.session), 'unknown');
  const l = running.get(rec.session);
  if (l) throw new SessionError(`session ${rec.session} is live (${l.kind === 'bg' ? 'in the background' : 'in a terminal'}, pid ${l.pid}); it gets no second process`, 'live');
}

// A new background session for the route, in its board's base worktree (base-worktree.mjs), else in repo (else the recorded session's folder, else the cwd), whose first
// prompt is the board's (startPrompt), or first in full, and dirs are more folders it may read. Refuses while the route's recorded session is live, an earlier start's
// pending one included (settlePending). Writes the manifest's `pending` alone (startedId), which the caller's record of the session replaces. A base worktree and the copy it came from, a folder that is a clone under clones (repos.mjs isClone), or any folder with trust (a folder the owner picked in New), is first marked trusted for Claude Code (trust.mjs).
// → {route, session, confirmed, repo, name, argv, output}
/** @param {string} route @param {any} [options] */
export async function startSession(route, { manifest = readManifest(), repo, first, dirs, run = runClaude, live = liveSessions, clones = reposDir(), trust = false, pause } = {}) {
  if (routeRecord(manifest.closed, route)) throw new SessionError(`/${route} is closed; reopen it in Hub settings`, 'none');
  const rec = sessionOf(manifest, route);
  await refuseLive(await settlePending(route, { live, run }) ?? rec, live);
  const base = routeRecord(manifest.sites, route)?.base;
  const dir = path.resolve(base?.path || repo || rec?.repo || process.cwd());
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new SessionError(`no folder at ${dir}`, 'none');
  if (base || trust || isClone(dir, clones)) {
    try { for (const folder of base ? [base.copy, dir] : [dir]) trustFolder(folder); } catch (e) { throw new SessionError(`Couldn't trust this folder for Claude Code: ${e.message}`, 'failed'); }
  }
  const name = nameOf(manifest, route);
  const argv = startArgv({ route, name, first, dirs });
  if (!first) linkOrchestratorSkill();
  const r = await run(argv, { cwd: dir });
  if (r.status !== 0) {
    const output = (r.stderr || '').trim() || (r.stdout || '').trim();
    throw new SessionError(output ? `claude --bg failed (${r.status}): ${output.slice(0, 300)}` : `claude exited ${r.status} with no output; check \`claude agents\``, 'failed');
  }
  const short = printedId(r.stdout);
  if (!short) throw new SessionError(`claude --bg started a session but printed no id for it; find it with claude agents (${r.stdout.trim().slice(0, 300)})`, 'failed');
  const session = await startedId(route, short, { repo: dir, replaces: rec?.session, pause });
  return { route, session, confirmed: true, repo: storedPath(dir), name, argv: [claudeBin(), ...argv], output: r.stdout.trim() };
}

// How long a wait may go unpicked and still be a listening session's to pick up, rather than holding it from its idle stop.
const PICKUP_GRACE = 60_000;
const freshStateFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'fresh-state.json');
// Whether session is the one the hub last started for route, by the start's record, fresh-state.json {<route>:
// {session, at}}, which follows it to the id a resume brings it back under.
export const hubStarted = (route, session) => routeRecord(readJSON(freshStateFile(), {}), route)?.session === session;
function recordStart(route, start) {
  const state = Object.assign(Object.create(null), readJSON(freshStateFile(), {}));
  state[route] = start;
  saveJSON(freshStateFile(), state);
}

// The board's open waits on its orchestrator, data/orchestrator-waits.json's list, which its server keeps whether or
// not a session runs.
export const waitsOf = (board) => readJSON(path.join(board.dir, 'data', 'orchestrator-waits.json'), {}).waits || [];
export { needsOrchestrator };
// What holds a listening session from its idle stop: a wait it owes that it picked up, a builder's hand-back waiting on
// verify at any age, or one unpicked past PICKUP_GRACE.
const holdsIdleStop = (w, now) => needsOrchestrator(w) && (w.kind === 'calls' || Boolean(w.picked) || now - Date.parse(w.since) > PICKUP_GRACE);

// Whether a listening orchestrator is stopped now: its session isn't busy, its last turn (its transcript's last write, ms)
// is past CACHE_TTL, and no open wait holds it (holdsIdleStop). The next wait starts it fresh.
// → the minutes it has been idle when due, else null
export function idleStopDue({ busy, lastTurn, waits, now }) {
  if (busy || lastTurn == null || now - lastTurn <= CACHE_TTL) return null;
  if (waits.some((w) => holdsIdleStop(w, now))) return null;
  return Math.round((now - lastTurn) / 60_000);
}

// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md
// A fresh background session for the route in its folder (startSession, trusting a folder the board works in place,
// such as one the owner picked in New board), for which the hub joins the board, so the session's one step is its
// watcher. Before the spawn: the board's files (board-site.mjs boardFiles), its owner record without a session, so the
// new session's watcher never reads the old one as the owner, and the start mark its first watcher starts from
// (boards.mjs markStart: rec's cursor, or with no rec the start mark already there, wound back to mark). After it: the new session taken up (takeUp) and poll(route), the hub's GitHub poll, not waited on.
async function freshBackground(route, site, rec, { live, run, mark, poll, now, pause }) {
  const repo = site.base?.path || rec?.repo || site.owner?.repo;
  if (!repo) throw new SessionError(`/${route} has no folder recorded to start its orchestrator in; run kickflip join --name ${quote(joinName(route, site.title))} in a clone of its repo`, 'none');
  await refuseLive(rec, live);
  await withManifestLock(async () => {
    const m = readManifest();
    const s = routeRecord(m.sites, route);
    s.cmd = await boardFiles(s.dir, { title: s.title || route, repo, ref: s.branch || 'HEAD', github: s.github, remote: s.remote, base: s.base });
    s.owner = { repo };
    s.updated = new Date().toISOString();
    await writeManifest(m);
  });
  const board = listBoards(readManifest()).find((b) => b.route === route);
  markStart(board, { from: rec?.session ?? null, mark });
  const r = await startSession(route, { manifest: readManifest(), repo, run, live, trust: site.local === true, pause });
  await takeUp(route, r.session, now);
  poll(route);
  return { route, session: r.session, previous: rec?.session ?? null };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The one start of a board's orchestrator, under the route's session lock, once an earlier start's pending session is
// settled (settlePending; one it takes up refuses this start as live): with deaf, first stops its running session;
// then resumes the recorded session (resumeRecordedSession) when the hub started it (hubStarted) and its last turn is
// under CACHE_TTL old, else starts one fresh (freshBackground), so a session that joined by hand, on an older kickflip,
// is followed by the hub's own. mark winds the session's watcher cursor back to the lines the hub saw when the board went down.
// → {route, session, previous, fresh}
/** @param {string} route @param {any} [options] */
export function startOrchestrator(route, {
  mark = null, deaf = false, now = Date.now(), live = liveSessions, stop = runSessionStop, run = runClaude,
  lastTurn = transcriptWrite, poll = () => {}, pause,
} = {}) {
  return withSessionLock(route, async ({ resume }) => {
    await refuseLive(await settlePending(route, { live, run }), live);
    const manifest = readManifest();
    const site = routeRecord(manifest.sites, route);
    if (!site) throw new SessionError(`/${route} is not open`, 'none');
    const rec = sessionOf(manifest, route);
    if (deaf) await stopSession(rec, { live, stop });
    // A session from before its board moved to a base worktree can't resume there: claude finds it in its own folder.
    const resumes = rec?.repo && hubStarted(route, rec.session) && (!site.base || samePath(rec.repo, site.base.path));
    const turn = resumes ? lastTurn(rec.repo, rec.session) : null;
    if (turn != null && now - turn < CACHE_TTL) return { ...await resume({ manifest, live, run, mark, now, pause }), fresh: false };
    return { ...await freshBackground(route, site, rec, { live, run, mark, poll, now, pause }), fresh: true };
  });
}

// `claude --resume <id> --bg` for the route's recorded session, in its folder (resumeArgv). One that comes back as a copy
// under a new id is recorded as a fresh start's is (startedId, takeUp), with the old session's cursor as its start mark.
// mark winds the session's watcher cursor back to it, and prompt replaces the resume prompt. Refuses with no session or folder recorded, and while the session is live.
// → {route, session, previous, confirmed, repo, argv, output}
export function resumeSession(route, options = {}) {
  return withSessionLock(route, ({ resume }) => resume(options));
}

/** @param {string} route @param {any} [options] */
async function resumeRecordedSession(route, { manifest = readManifest(), run = runClaude, live = liveSessions, mark = null, prompt, now, pause } = {}) {
  if (routeRecord(readManifest().closed, route)) throw new SessionError(`/${route} is closed; reopen it in Hub settings`, 'none');
  const rec = sessionOf(manifest, route);
  if (!rec) throw new SessionError(`/${route} has no recorded session`, 'none');
  if (!rec.repo) throw new SessionError(`/${route}'s session ${rec.session} has no folder recorded to resume it in`, 'none');
  await refuseLive(rec, live);
  const background = await isBackground(rec.session, { run, cwd: rec.repo });
  const argv = resumeArgv({ id: rec.session, route, name: rec.title, background, prompt });
  if (!prompt) linkOrchestratorSkill();
  const r = await run(argv, { cwd: rec.repo });
  if (r.status !== 0) throw new SessionError(`claude --resume failed (${r.status}): ${(r.stderr || r.stdout).trim().slice(0, 300)}`, 'failed');
  const short = printedId(r.stdout);
  const board = listBoards(readManifest()).find((b) => b.route === route);
  let session = rec.session;
  if (short && !session.startsWith(short)) {
    if (board) markStart(board, { from: rec.session, mark });
    session = await startedId(route, short, { repo: rec.repo, replaces: rec.session, pause });
    await takeUp(route, session, now);
  } else if (board && mark) carryCursor(board, { from: session, mark });
  return { route, session, previous: rec.session, confirmed: Boolean(short), repo: rec.repo, argv: [claudeBin(), ...argv], output: r.stdout.trim() };
}

// Ends the route's outage record in resume-state.json, so the start flow takes the board up afresh on its next check:
// what Restart, rename and reopen do in place of starting a session themselves.
export function clearOutage(route) {
  const state = Object.assign(Object.create(null), readJSON(resumeStateFile(), {}));
  if (!(route in state)) return;
  delete state[route];
  saveJSON(resumeStateFile(), state);
}

// Whether a watched log's cursor now is past mark's: an event landed since.
const landedSince = (mark, cursors) => Boolean(mark && cursors && Object.entries(cursors).some(([f, c]) => cursorPast(c, routeRecord(mark, f))));

// One board's next start step while it isn't listening. entry is its resume-state.json record {down_since, mark?,
// deaf_since?, deaf_mark?, started_at?, restarted?, error?, lost_at?, limited?}, kept while the board isn't listening; mark is
// the watched logs' cursors (boards.mjs watchedCursors) when its session was first seen not running, deaf_since when it
// was first seen running and not listening (kept after it stops while a start waits to come back) and deaf_mark the
// cursors then, and restarted marks a start that first stopped a deaf session. counts: the watched logs' cursors now.
// waiting: a wait the orchestrator owes (needsOrchestrator). idle: its running session's record says idle. held():
// whether something holds a deaf session's stop (auto-restarts.mjs restartHeld), asked only once one is due.
// A board with nothing waiting and no session running ends its outage; one with a wait starts at once, a deaf session
// once it idles and has been deaf RESTART_AFTER or an event landed since, unless held. Each start is once per outage,
// and one that doesn't listen within COMEBACK_WAIT, or failed, is lost: its lost_at stays until the board listens.
// → {action: 'none' | 'start' | 'lost', entry: the record to keep, null once it listens, deaf: the start stops a
// running session first, landed: on such a start, whether an event landing made it due}
export async function orchestratorStep(entry, { listening, live, waiting, counts, idle = false, held = async () => false, now }) {
  if (listening || (!live && !waiting)) return { action: 'none', entry: null };
  const at = new Date(now).toISOString();
  let e = entry ? { ...entry } : { down_since: at };
  if (live) {
    delete e.mark;
    e.deaf_since ??= at;
    if (!e.deaf_mark && counts) e.deaf_mark = counts;
  } else {
    // A session that ran deaf and has stopped is a new outage once the old one's start failed or was lost. A start still
    // waiting to come back keeps its record.
    if (e.deaf_since && (e.error || e.lost_at)) e = { down_since: at };
    else if (!e.started_at) {
      delete e.deaf_since;
      delete e.deaf_mark;
    }
    if (!e.mark && counts) e.mark = counts;
  }
  if (e.lost_at) return { action: 'none', entry: e };
  if (e.started_at) {
    return e.error || now - Date.parse(e.started_at) >= COMEBACK_WAIT ? { action: 'lost', entry: { ...e, lost_at: at } } : { action: 'none', entry: e };
  }
  if (!waiting) return { action: 'none', entry: e };
  if (live) {
    const landed = landedSince(e.deaf_mark, counts);
    if (!idle || (!landed && now - Date.parse(e.deaf_since) < RESTART_AFTER) || await held()) return { action: 'none', entry: e };
    return { action: 'start', deaf: true, landed, entry: { ...e, started_at: at, restarted: true } };
  }
  return { action: 'start', deaf: false, entry: { ...e, started_at: at } };
}

export const isLoggedOut = (board, loggedOut) => [board.route, 'login', NEVER_SIGNED_IN].some((key) => loggedOut.has(key));

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
// Whether board's orchestrator is out of usage or down, so it can't write a bell's summary: Claude's usage limit is
// reached, it is logged out, or the hub can't start it. A pause holds builds, not its words, and one
// that is only asleep, starting or busy writes once it can.
/** @param {any} board @param {{loggedOut?: Set<string>, gate?: {limit_resets_at: string | null}, wakes?: any}} [read] */
export function orchestratorOut(board, { loggedOut = loggedOutRoutes(), gate = readUsageGate(), wakes } = {}) {
  return cantStart(board, wakes) || isLoggedOut(board, loggedOut) || Boolean(gate.limit_resets_at);
}

// An outage's record without a start that hasn't come back yet, which the usage limit cut off: the reset makes it again.
function withoutStart(entry) {
  if (!entry?.started_at || entry.error || entry.lost_at) return entry;
  const { started_at: _, restarted: __, ...rest } = entry;
  return rest;
}

// An outage's record once its failed start's session showed after all: a start under way since now, which has
// COMEBACK_WAIT to listen.
function cameLate(entry, now) {
  if (!entry?.error) return entry;
  const { error: _, lost_at: __, ...rest } = entry;
  return { ...rest, started_at: now.toISOString() };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The hub's one start flow over every board, every 15 seconds, keeping ~/.claude/kickflip/resume-state.json
// {<route>: entry}. It first takes up each late session that shows by now (takeUpLate), a course's included. A listening board whose session idled past CACHE_TTL with nothing holding it (idleStopDue) has its
// session stopped (stop(board)). A board none listens on takes orchestratorStep: start(route, {mark, deaf}) is
// startOrchestrator, and held(board, record) says what holds a deaf session's stop (auto-restarts.mjs restartHeld).
// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md):
// a pause at the line or by hand changes nothing here. At the usage limit (gateOf's limit_resets_at) nothing starts, a
// start under way is taken back, and each outage is marked limited, so its board reads no fault (boards.mjs
// listenState) and, after the reset, held doesn't hold its restart: its turns failed, so its session runs nothing.
// ps answers which sessions and watchers run as the check begins (the hub's check shares one, live.mjs psOnce); each stop
// and start asks afresh. Each start of a deaf session and whether it brought the board back go to auto-restarts.jsonl. loggedOut:
// the open logged-out episodes' keys (claude-login.mjs loggedOutRoutes); a board among them, or under 'login', starts nothing.
// → {started: [route], restarted: [route], stopped: [route], lost: [route whose start didn't come back], failed: [message]}
/**
 * @param {{manifest?: any, now?: Date, live?: Live, ps?: any, listening?: (board: any, running: Map<string, any>) => boolean | Promise<boolean>,
 *   waits?: any, lastTurn?: any, loggedOut?: Set<string>, poll?: any, start?: any, stop?: any, held?: any, gateOf?: () => any}} [options]
 */
export async function checkSessions({
  manifest = readManifest(), now = new Date(), live = liveSessions, ps: ask = ps,
  listening = (board, running) => isListening(board, { now: now.getTime(), running, ps: ask }),
  waits = waitsOf, lastTurn = (board) => transcriptWrite(board.owner.repo, board.owner.session),
  loggedOut = loggedOutRoutes(),
  poll, start = (route, options) => startOrchestrator(route, { live, now: now.getTime(), poll, ...options }),
  stop = (board) => withSessionLock(board.route, () => stopSession(sessionOf(readManifest(), board.route), { live })),
  held = (board, record) => restartHeld({ dir: board.dir, record }),
  gateOf = () => readUsageGate({ now }),
} = {}) {
  const out = { started: [], restarted: [], stopped: [], lost: [], failed: [] };
  const running = await live({ ps: ask });
  // With ps giving no answer, which sessions run is unknown, so nothing starts or stops and every outage is kept
  // for the next check.
  if (!running) return out;
  // The routes whose pending session (startedId) runs by now, each taken up under its session lock.
  const late = new Set();
  for (const route of new Set([manifest.starting, manifest.sites].flatMap((records) => Object.keys(records || {})))) {
    const pending = sessionRecord(manifest, route)?.pending;
    if (!pending || ![...running].some(([sessionId, r]) => isShort({ ...r, sessionId }, pending))) continue;
    try { if (await withSessionLock(route, () => takeUpLate(route, running, now.getTime()))) late.add(route); } catch (e) { out.failed.push(`${route}: could not take up its late session (${e.message})`); }
  }
  if (late.size) manifest = readManifest();
  const state = readState(resumeStateFile(), {});
  const next = Object.create(null);
  const atLimit = Boolean(gateOf().limit_resets_at);
  for (const board of listBoards(manifest)) {
    const rec = sessionOf(manifest, board.route);
    const record = rec ? running.get(rec.session) : undefined;
    const isLive = Boolean(record);
    const heard = await listening(board, running);
    const stored = late.has(board.route) ? cameLate(routeRecord(state, board.route), now) : routeRecord(state, board.route);
    const was = atLimit && !heard ? withoutStart(stored) : stored;
    const open = waits(board);
    const waiting = open.some(needsOrchestrator);
    const inputs = { listening: heard, live: isLive, waiting, downSince: was?.down_since ?? null, startedAt: was?.started_at ?? null };
    // docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
    const logged = (call, result, reason, options = {}) => audit(boardAudit(board.dir), { call, result, reason, inputs }, { now, ...options });
    if (late.has(board.route)) logged('session-start', 'taken up', 'Its session showed after its start had stopped looking for it.');
    if (heard && was?.restarted && !was.error && !was.lost_at) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'back' }, { now });
    if (heard && board.owner?.repo) {
      const turn = lastTurn(board);
      const idle = idleStopDue({ busy: record?.status === 'busy', lastTurn: turn, waits: open, now: now.getTime() });
      if (idle !== null) {
        const why = `Idle ${idle} minutes, its prompt cache lapsed; the next wait starts it fresh.`;
        try { await stop(board); out.stopped.push(board.route); logged('session-stop', 'stopped', why); } catch (e) {
          out.failed.push(`${board.route}: could not stop its idle session (${e.message})`);
          logged('session-stop', 'failed', `${why} ${e.message}`);
        }
      }
    }
    let { action, entry, deaf, landed } = await orchestratorStep(was, {
      listening: heard, live: isLive, waiting, counts: heard ? null : watchedCursors(board), idle: record?.status === 'idle', now: now.getTime(),
      held: async () => {
        const why = was?.limited ? null : await held(board, record);
        if (why) logged('session-restart', 'held', `Its session isn't listening, but ${why}.`, { once: true });
        return Boolean(why);
      },
    });
    // A board logged out or at the usage limit starts nothing: each start's prompt would fail and queue up for the
    // session to replay at once afterwards. A new login ends its outage (logged-out.mjs checkLoggedOut) and a reset lets
    // the next check go on, so one start follows either.
    const holds = isLoggedOut(board, loggedOut) ? 'Claude is logged out; the next login starts it.' : atLimit ? "Claude's usage limit is reached; the reset starts it." : null;
    if (action === 'start' && holds) {
      action = 'none';
      entry = withoutStart(entry);
      logged(deaf ? 'session-restart' : 'session-start', 'held', holds, { once: true });
    }
    if (atLimit && entry && !entry.error && !entry.lost_at) entry = { ...entry, limited: true };
    if (action === 'start') {
      const why = !deaf ? 'A wait needed the orchestrator while none listened.'
        : landed ? 'An event landed while its session sat idle without listening.'
          : `Its session ran idle without listening for ${RESTART_AFTER / 60_000} minutes.`;
      const call = deaf ? 'session-restart' : 'session-start';
      try {
        const r = await start(board.route, { mark: entry.mark ?? null, deaf });
        (deaf ? out.restarted : out.started).push(board.route);
        logged(call, r?.fresh ? 'started fresh' : 'resumed', why);
        if (deaf) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'restarted' }, { now });
      } catch (e) {
        // A start that couldn't tell whether the session runs is tried again on the next check.
        if (e.reason === 'unknown') { delete entry.started_at; delete entry.restarted; } else {
          entry = { ...entry, error: e.message };
          if (deaf) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'failed', error: e.message }, { now });
        }
        out.failed.push(`${board.route}: could not start its orchestrator (${e.message})`);
        logged(call, 'failed', `${why} ${e.message}`);
      }
    } else if (action === 'lost') {
      if (entry.restarted && !entry.error) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'not back' }, { now });
      out.lost.push(board.route);
      logged(entry.restarted ? 'session-restart' : 'session-start', 'not back', entry.error
        ?? (isLive ? "Its session runs but hasn't launched its watcher." : "It isn't listening, and its session isn't running."));
    }
    if (entry) next[board.route] = entry;
  }
  if (JSON.stringify(next) !== JSON.stringify(state)) saveJSON(resumeStateFile(), next);
  // docs/adr/2026-12-21-2231-a-task-reads-waking-up-while-its-orchestrator-starts.md: resume-state.json is outside every
  // board's folder, so a board whose start began or was given up is told, and its open pages redraw.
  const beingStarted = (e) => Boolean(e?.started_at && !e.error && !e.lost_at);
  for (const board of listBoards(manifest)) {
    if (beingStarted(routeRecord(state, board.route)) !== beingStarted(next[board.route])) tellBoard(board.dir);
  }
  return out;
}
