// Board sessions the hub can start and wake. The manifest records each site's session in its `owner`
// {session, label, since, repo}: repo is the folder the session runs in, where `claude --resume` finds it. A
// session `kickflip start` launched for a route with no site yet waits in the manifest's `starting` {<route>: owner}
// until its join moves it into the site. A New board request (new-board.mjs) records {title, repo, asked_at} there
// while its clone runs, or `error` when the clone failed; once cloned, the hub makes the board's site itself
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md), and the start flow below starts
// its orchestrator for the onboarding tasks that wait on it. A New
// course (new-course.mjs) records its session there until its page joins. Board sessions start in the background (`claude --bg`) in auto mode, with
// worktree.bgIsolation "none" so it stays in the repo folder, since its builders make their own worktrees, and with
// a call that would prompt refused instead (board/agents.mjs BG_SETTINGS), the hub board (`hub: true`) included: `kickflip hub` attaches a
// terminal to its session
// ([Every board runs in the background, the hub board too](../docs/adr/2026-12-18-1130-every-board-runs-in-the-background-the-hub-board-too.md)).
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
import { cursorPast, unseen } from '../shared/retention.mjs';
import { resumeStateFile, cantStart, carryCursor, claimStart, markStart, hubBoard, isListening, listBoards, listenState, sessionBusy, readManifest, readJSON, readState, samePath, saveJSON, watchedCursors, watchedParts, watcherCursor, withManifestLock, writeManifest } from './boards.mjs';
import { readUsageGate, heldUsageEvent } from '../shared/usage-gate.mjs';
import { liveSessions, sessionRecords, processStarts, verifiedProcess } from './live.mjs';
import { readOrchestratorModel, setOrchestratorModel } from '../shared/hub-settings.mjs';
import { BG_SETTINGS } from '../board/agents.mjs';
import { CACHE_TTL, lastTurn as transcriptWrite } from './session-activity.mjs';
import { claudeEnv, loggedOutRoutes } from './claude-login.mjs';
import { storedPath, watcherCommand } from '../bin/install.mjs';
import { joinHandshake, setUpBoard } from './board-join.mjs';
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
  // reason: 'none' (no session or folder recorded), 'hub' (no hub board), 'live' (the session runs), 'unknown' (ps gave
  // no answer, so whether the session runs is unknown), 'failed' (claude refused)
  constructor(message, reason) { super(message); this.reason = reason; }
}

export function withSessionLock(route, fn) {
  if (!validRoute(route)) throw new SessionError('Choose a board route.', 'none');
  return withFileLock(path.join(os.homedir(), '.claude', 'kickflip', 'session-locks', route),
    () => fn({ resume: (options) => resumeRecordedSession(route, options) }), { staleAfter: 120_000, timeout: 90_000 });
}

// The hub's service gives it a PATH without ~/.local/bin, where the Claude Code installer puts claude.
export function claudeBin() {
  if (process.env.KICKFLIP_CLAUDE) return process.env.KICKFLIP_CLAUDE;
  const local = path.join(os.homedir(), '.local', 'bin', 'claude');
  return fs.existsSync(local) ? local : 'claude';
}

// The short id `claude attach` and `claude stop` take for a background session: its session id's first 8 characters.
const shortId = (session) => session.slice(0, 8);
// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
// The command that opens a board's orchestrator session in a terminal, live, and whether that session runs, which Exit is
// offered by; ps giving no answer (a null live.mjs liveSessions) counts as running. → {command, running}, null while the
// board has no session recorded.
export function joinOf(board, sessions = liveSessions()) {
  const session = board.owner?.session;
  return session ? { command: `claude attach ${shortId(session)}`, running: sessions?.has(session) ?? true } : null;
}
// What a board's server adds to its built board of its orchestrator, each read now: withHub's hub (board/with-hub.mjs)
// and join. board is null for one the hub doesn't list, which nothing hears.
export function orchestratorNow(board) {
  if (!board) return { listen: 'deaf', busy: true, held: false, lastTurn: null, join: null };
  const running = liveSessions();
  const listen = listenState(board, { running });
  const { repo, session } = board.owner ?? {};
  return { listen, busy: sessionBusy(board), held: wakeHeld(board, listen), lastTurn: repo ? transcriptWrite(repo, session) : null, join: joinOf(board, running) };
}

// Runs claude with argv in cwd. → {status, stdout, stderr}. A process `claude --bg` leaves behind can hold our pipes
// open, so this settles on close or, at the latest, settle ms after claude exits, and drops the pipes so the caller
// can exit. settle's default is KICKFLIP_CLAUDE_SETTLE_MS, else 300; a test's fake claude that leaves such a process
// sets 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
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
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { stderr += e.message; done(1); });
    child.on('close', (code) => done(code ?? 1));
    child.on('exit', (code) => { settled = setTimeout(() => done(code ?? 1), settle); });
    child.unref();
  });
}

export async function runSessionStop(record, { cwd, run = runClaude, starts = processStarts, signal = process.kill } = {}) {
  if (record.kind === 'bg') {
    const result = await run(['stop', record.jobId || shortId(record.sessionId)], { cwd, timeout: 8000 });
    if (result.status !== 0) throw new SessionError(`claude stop ${result.timedOut ? '' : 'failed: '}${(result.stderr || result.stdout).trim().slice(0, 300)}`, 'failed');
  } else {
    if (!verifiedProcess(record, starts)) throw new SessionError(`Cannot verify session ${record.sessionId}'s process identity; refusing to signal pid ${record.pid}.`, 'failed');
    signal(record.pid, 'SIGTERM');
  }
}

export async function stopSession(owner, { live = liveSessions, stop = runSessionStop } = {}) {
  if (!owner?.session) return;
  const running = live();
  if (!running) throw new SessionError(unknownLiveness(owner.session), 'unknown');
  const record = running.get(owner.session);
  if (!record) return;
  await stop(record, { cwd: owner.repo || record.cwd || os.homedir() });
  const deadline = Date.now() + 5000;
  // A check ps gives no answer for leaves the session running, so the wait goes on to the next.
  for (let running = live(); !running || running.get(owner.session)?.pid === record.pid; running = live()) {
    if (Date.now() >= deadline) throw new SessionError(`session ${owner.session} did not stop`, 'failed');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Attaches this terminal to the background session with this short id, until the owner detaches. → {status}
function attachSession(short) {
  const env = claudeEnv();
  env.PATH = withKickflip(env.PATH);
  // A terminal's Ctrl-C or Ctrl-\ signals both processes; this one has to outlive claude to hand back its exit code.
  const ignore = () => {};
  process.on('SIGINT', ignore).on('SIGQUIT', ignore);
  const settle = () => process.off('SIGINT', ignore).off('SIGQUIT', ignore);
  return new Promise((resolve, reject) => {
    const child = spawn(claudeBin(), ['attach', short], { env, stdio: 'inherit' });
    child.on('error', (e) => { settle(); reject(new SessionError(e.message, 'failed')); });
    child.on('close', (code) => { settle(); resolve({ status: code ?? 1 }); });
  });
}

// Every board's orchestrator runs on Hub settings' Orchestrators (push.mjs readOrchestratorModel), read at each start
// (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md). A board's, with its route, gets the board's
// MCP tools, every one, none allowed by name: BG_SETTINGS allows only Bash(kickflip doctor), and auto mode checks
// the tools; a course's session, with none, the CLI alone
// (docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md).
const common = ({ name, route }) => [...(route ? mcpArgs(route, 'orchestrator') : []), '--name', name, '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', readOrchestratorModel()];
// The session passes the board name to kickflip board through its shell, so the name stays one quoted word.
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
// The skill's board entry point, which starts and resumes every board's session alike
// (docs/adr/2026-11-15-0014-kickflip-is-handoff-page-and-board.md).
const boardLine = (route, title) => `/kickflip board ${quote(joinName(route, title))}`;
// The hub board's session starts and resumes as any board's, with this line last.
const hubLine = (hub) => (hub ? `\nYou are the hub session: read \`${path.join(SKILL_DIR, 'docs', 'hub-session.md')}\`.` : '');
// A session kickflip starts runs where kickflip already runs, so its join needs no doctor first (SKILL.md's steps)
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md).
export const STARTED_LINE = 'kickflip started this session, so skip doctor.';
// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: a session the hub joined the board
// for launches its watcher first. `claude --bg` picks the session's id, so the command names the one the session's
// shell holds, $CLAUDE_CODE_SESSION_ID.
const watcherStep = (route) => `as a background task (run_in_background, never &): ${watcherCommand(route, '"$CLAUDE_CODE_SESSION_ID"', SKILL_DIR)}`;
const joinedLine = (route) => `The hub joined this board for you, so skip doctor and the join: launch its watcher ${watcherStep(route)}, then run kickflip board --site ${route} brief while it waits, and go on with what the board asks.`;
// first, when given, is the whole first prompt in place of the board line and prompt (a course's /teach, new-course.mjs).
// dirs are more folders the session may read (a course's source, new-course.mjs): --add-dir takes values until the next
// flag, so it goes before common's. joined: the hub joined the board for the session (startOrchestrator), so its one
// step is its watcher, then the brief; else the session joins itself, skipping doctor. hub: it is the hub board's.
export const startArgv = ({ route, name, prompt, first, dirs = [], joined = false, hub = false }) => ['--bg', ...dirs.flatMap((dir) => ['--add-dir', dir]), ...common({ name, route: first ? null : route }), first || `${boardLine(route, name)}${prompt ? ` ${prompt}` : ''}\n${joined ? joinedLine(route) : STARTED_LINE}${hubLine(hub)}`];
// The hub records the resumed session as the owner (resumeRecordedSession), so it only relaunches its watcher.
export const resumePrompt = (route, title, hub = false) => `${boardLine(route, title)}\nThe hub resumed this session because /${route} had nobody listening, and joined the board for you: relaunch its watcher ${watcherStep(route)}, then go on with what its events ask.${hubLine(hub)}`;
// A background session resumed with any flag starts as a copy under a new id, so one goes without them and keeps the
// options it started with; a session that never ran in the background gets them (Claude Code's `note:` line says which).
// prompt, when given, is the whole resume prompt in place of the board's (a course's next lesson, new-course.mjs).
export const resumeArgv = ({ id, route, name, background, prompt, hub = false }) => ['--resume', id, '--bg', ...(background ? [] : common({ name, route: prompt ? null : route })), prompt || resumePrompt(route, name, hub)];

// `kickflip hub`: attaches this terminal to the hub board's background session, first starting one when none runs, as
// the start flow does (startOrchestrator). Refuses a session live in a terminal, and a missing folder. `repo` (default
// the cwd) is the folder of a board with none recorded, recorded here for the start; a recorded session without one
// needs it given. → attach's {status}
export async function hubSession({ repo, live = liveSessions, start = startOrchestrator, attach = attachSession } = {}) {
  const board = hubBoard(readManifest());
  if (!board) throw new SessionError('No hub board is flagged; flag one with kickflip set <route> --hub, or run kickflip join --hub in its repo folder', 'hub');
  const { session, repo: recorded } = board.owner ?? {};
  if (session) {
    const record = live()?.get(session);
    if (record?.kind === 'bg') return attach(record.jobId || shortId(session));
    refuseLive(board.owner, live);
    if (!recorded && !repo) throw new SessionError(`/${board.route}'s session ${session} has no folder recorded; pass --repo <its folder>`, 'none');
  }
  const folder = recorded || path.resolve(repo || process.cwd());
  if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new SessionError(recorded ? `/${board.route}'s recorded folder ${folder} is gone; rejoin from its new folder with --repo` : `no folder at ${folder}`, 'none');
  }
  if (!recorded) {
    await withManifestLock(async () => {
      const m = readManifest();
      const site = routeRecord(m.sites, board.route);
      site.owner = { ...site.owner, repo: storedPath(folder) };
      await writeManifest(m);
    });
  }
  // The hub's own start flow can start it first, while this one waits for the session lock.
  try { await start(board.route, { live }); } catch (e) { if (e.reason !== 'live') throw e; }
  return attach(shortId(hubBoard(readManifest()).owner.session));
}

// The session recorded for a route: its site's owner, else a start its join hasn't taken up. → owner + {title} | null
export function sessionOf(manifest, route) {
  const site = routeRecord(manifest?.sites, route);
  const owner = site?.owner?.session ? site.owner : routeRecord(manifest?.starting, route);
  return owner?.session ? { ...owner, title: site?.title || route } : null;
}

// `claude --bg` prints `backgrounded · <short id> · <name>`, the short id being the session id's first 8 characters,
// which a session's record carries as jobId. → {session, confirmed}: expected when the short id is its, else the
// session whose record names the short id, else expected unconfirmed (null for a start). It prints no JSON, so its line is
// an exception to the rule that no logic reads printed text
// (docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).
async function startedId(stdout, expected = null) {
  const short = stdout.match(/backgrounded\s*·\s*([0-9a-f]{8})\b/)?.[1] || stdout.match(/\bclaude attach ([0-9a-f]{8})\b/)?.[1];
  if (!short) return { session: expected, confirmed: false };
  if (expected?.startsWith(short)) return { session: expected, confirmed: true };
  for (let i = 0; i < 20; i++) {
    const r = sessionRecords().find((x) => x.jobId === short || x.sessionId.startsWith(short));
    if (r) return { session: r.sessionId, confirmed: true };
    await new Promise((res) => setTimeout(res, 500));
  }
  return { session: expected, confirmed: false };
}

// Whether `claude agents` lists the session as a background one, running or stopped.
async function isBackground(id, { run, cwd }) {
  const r = await run(['agents', '--json', '--all'], { cwd });
  try { return JSON.parse(r.stdout).some((s) => s?.sessionId === id && s.kind === 'background'); } catch { return false; }
}

const unknownLiveness = (session) => `Couldn't tell whether session ${session} is live: ps gave no answer in time, as happens on a busy host. Try again in a moment.`;

// Refuses while rec's session is live, and while ps can't say whether it is, since a second process can't be undone.
function refuseLive(rec, live) {
  if (!rec) return;
  const running = live();
  if (!running) throw new SessionError(unknownLiveness(rec.session), 'unknown');
  const l = running.get(rec.session);
  if (l) throw new SessionError(`session ${rec.session} is live (${l.kind === 'bg' ? 'in the background' : 'in a terminal'}, pid ${l.pid}); it gets no second process`, 'live');
}

// A new background session for the route, in its board's base worktree (base-worktree.mjs), else in repo (else the recorded session's folder, else the cwd), whose first
// prompt is `/kickflip board '<board name>'` plus prompt, or first in full, and dirs are more folders it may read. Refuses while the route's recorded session is live. Writes nothing to the
// manifest. A base worktree and the copy it came from, a folder that is a clone under clones (repos.mjs isClone), or any folder with trust (a folder the owner picked in New), is first marked trusted for Claude Code (trust.mjs).
// → {route, session, confirmed, repo, name, argv, output}
export async function startSession(route, { manifest = readManifest(), repo, prompt, first, dirs, joined, run = runClaude, live = liveSessions, clones = reposDir(), trust = false } = {}) {
  if (routeRecord(manifest.closed, route)) throw new SessionError(`/${route} is closed; use kickflip reopen ${route}`, 'none');
  const rec = sessionOf(manifest, route);
  refuseLive(rec, live);
  const base = routeRecord(manifest.sites, route)?.base;
  const dir = path.resolve(base?.path || repo || rec?.repo || process.cwd());
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new SessionError(`no folder at ${dir}`, 'none');
  if (base || trust || isClone(dir, clones)) {
    try { for (const folder of base ? [base.copy, dir] : [dir]) trustFolder(folder); } catch (e) { throw new SessionError(`Couldn't trust this folder for Claude Code: ${e.message}`, 'failed'); }
  }
  const name = routeRecord(manifest?.sites, route)?.title || routeRecord(manifest?.starting, route)?.title || route;
  const argv = startArgv({ route, name, prompt, first, dirs, joined, hub: routeRecord(manifest?.sites, route)?.hub === true });
  const r = await run(argv, { cwd: dir });
  if (r.status !== 0) {
    const output = (r.stderr || '').trim() || (r.stdout || '').trim();
    throw new SessionError(output ? `claude --bg failed (${r.status}): ${output.slice(0, 300)}` : `claude exited ${r.status} with no output; check \`claude agents\``, 'failed');
  }
  const { session, confirmed } = await startedId(r.stdout);
  if (!session) throw new SessionError(`claude --bg started a session but no session record names it yet; find it with claude agents (${r.stdout.trim().slice(0, 300)})`, 'failed');
  return { route, session, confirmed, repo: storedPath(dir), name, argv: [claudeBin(), ...argv], output: r.stdout.trim() };
}

// Hub settings' Orchestrators: saves the hub's choice, which every board's session takes at its next start. The hub
// board's session, idle, takes it at once: it is stopped and resumed on the new model (startOrchestrator with deaf).
// → {model, applies: 'now', 'next start' while that session is busy or not running, or a restart failed, or null with no
// hub board}
export async function changeOrchestratorModel(value, { manifest = readManifest(), live = liveSessions, restart = (route, options) => startOrchestrator(route, options) } = {}) {
  const model = await setOrchestratorModel(value);
  const board = hubBoard(manifest);
  if (!board) return { model, applies: null };
  if (live()?.get(board.owner?.session)?.status !== 'idle') return { model, applies: 'next start' };
  try {
    await restart(board.route, { deaf: true });
  } catch {
    return { model, applies: 'next start' };
  }
  return { model, applies: 'now' };
}

// How long a wait may go unpicked and still be a listening session's to pick up, rather than holding it from its idle stop.
const PICKUP_GRACE = 60_000;
const freshStateFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'fresh-state.json');
// Whether the hub started session fresh for route (fresh-state.json), so its join prints the board brief.
export const freshFor = (route, session) => routeRecord(readJSON(freshStateFile(), {}), route)?.session === session;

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

// Records `to` as the route's session in place of `from` (null for a board that has none yet, whose owner record then
// gains since, label and repo), keeping the rest of its owner record, and gives `to` from's watcher cursor wound back to
// mark (boards.mjs carryCursor), or mark alone with no from. A route another session has taken meanwhile is left alone;
// one `to` joined first keeps its record and gains only a label.
async function moveOwner(route, { from, to, mark = null, label, repo }) {
  await withManifestLock(async () => {
    const m = readManifest();
    const board = listBoards(m).find((b) => b.route === route);
    if (to && to !== from && board?.owner?.session === to) {
      // The new session joined before this record: it keeps its since and gains the label its join left out.
      if (!board.owner.label && label) { routeRecord(m.sites, route).owner.label = label; await writeManifest(m); }
      return;
    }
    if (!board || (board.owner?.session ?? null) !== from) {
      if (routeRecord(m.starting, route)?.session === from && to !== from) {
        m.starting[route] = { ...routeRecord(m.starting, route), session: to };
        await writeManifest(m);
      }
      return;
    }
    if (to && (mark || to !== from)) carryCursor(board, { from: from || to, to, mark });
    if (to === from) return;
    const site = routeRecord(m.sites, route);
    const { session: _, ...rest } = site.owner || {};
    const now = new Date().toISOString();
    site.owner = { ...(from ? {} : { since: now, label, repo }), ...rest, ...(to ? { session: to } : {}) };
    site.updated = now;
    await writeManifest(m);
  });
}

// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md
// A fresh background session for the route in its folder (startSession, trusting a folder the board works in place,
// such as one the owner picked in New board), for which the hub joins the board, so the session's one step is its
// watcher. Before the spawn: the board's files (board-join.mjs setUpBoard), its owner record without a session, so the
// new session's watcher never reads the old one as the owner, and the start mark its first watcher starts from
// (boards.mjs markStart: rec's cursor, or with no rec the start mark already there, wound back to mark). After it: the new session recorded as the owner (moveOwner),
// the start mark made its cursor unless its watcher took it first (claimStart), the join handshake, and poll(route), the
// hub's GitHub poll, not waited on.
async function freshBackground(route, site, rec, { live, run, mark, poll }) {
  const repo = site.base?.path || rec?.repo || site.owner?.repo;
  if (!repo) throw new SessionError(`/${route} has no folder recorded to start its orchestrator in`, 'none');
  refuseLive(rec, live);
  await withManifestLock(async () => {
    const m = readManifest();
    const s = routeRecord(m.sites, route);
    s.cmd = await setUpBoard(s, { title: s.title || route, repo });
    s.owner = { repo };
    s.updated = new Date().toISOString();
    await writeManifest(m);
  });
  const board = listBoards(readManifest()).find((b) => b.route === route);
  markStart(board, { from: rec?.session ?? null, mark });
  const r = await startSession(route, { manifest: readManifest(), repo, run, live, trust: site.local === true, joined: true });
  await moveOwner(route, { from: null, to: r.session, label: r.name, repo: r.repo });
  claimStart(board.dir, r.session);
  await joinHandshake(route, board, r.session);
  poll(route);
  return { route, session: r.session, previous: rec?.session ?? null };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The one start of a board's orchestrator, under the route's session lock: with deaf, first stops its running session;
// then resumes the recorded session (resumeRecordedSession) when its last turn is under CACHE_TTL old, else starts one
// fresh (freshBackground) and records it in fresh-state.json {<route>: {session, at}}, so its join prints the board
// brief. mark winds the session's watcher cursor back to the lines the hub saw when the board went down.
// → {route, session, previous, fresh}
export function startOrchestrator(route, {
  mark = null, deaf = false, now = Date.now(), live = liveSessions, stop = runSessionStop, run = runClaude,
  lastTurn = transcriptWrite, poll = () => {},
} = {}) {
  return withSessionLock(route, async ({ resume }) => {
    const manifest = readManifest();
    const site = routeRecord(manifest.sites, route);
    if (!site) throw new SessionError(`/${route} is not open`, 'none');
    const rec = sessionOf(manifest, route);
    if (deaf) await stopSession(rec, { live, stop });
    // A session from before its board moved to a base worktree can't resume there: claude finds it in its own folder.
    const resumes = rec?.repo && (!site.base || samePath(rec.repo, site.base.path));
    const turn = resumes ? lastTurn(rec.repo, rec.session) : null;
    if (turn != null && now - turn < CACHE_TTL) return { ...(await resume({ manifest, live, run, mark })), fresh: false };
    const r = await freshBackground(route, site, rec, { live, run, mark, poll });
    const state = Object.assign(Object.create(null), readJSON(freshStateFile(), {}));
    state[route] = { session: r.session, at: new Date(now).toISOString() };
    saveJSON(freshStateFile(), state);
    return { ...r, fresh: true };
  });
}

// `claude --resume <id> --bg` for the route's recorded session, in its folder (resumeArgv), then records the id it
// comes back under as the route's owner (moveOwner), so the prompt and the manifest name the same id. mark winds the
// session's watcher cursor back to it, and prompt replaces the resume prompt. Refuses with no session or folder recorded, and while the session is live.
// → {route, session, previous, confirmed, repo, argv, output}
export function resumeSession(route, options = {}) {
  return withSessionLock(route, ({ resume }) => resume(options));
}

async function resumeRecordedSession(route, { manifest = readManifest(), run = runClaude, live = liveSessions, mark = null, prompt } = {}) {
  if (routeRecord(readManifest().closed, route)) throw new SessionError(`/${route} is closed; use kickflip reopen ${route}`, 'none');
  const rec = sessionOf(manifest, route);
  if (!rec) throw new SessionError(`/${route} has no recorded session`, 'none');
  if (!rec.repo) throw new SessionError(`/${route}'s session ${rec.session} has no folder recorded; its session records one by rejoining (kickflip join, --repo)`, 'none');
  refuseLive(rec, live);
  const background = await isBackground(rec.session, { run, cwd: rec.repo });
  const argv = resumeArgv({ id: rec.session, route, name: rec.title, background, prompt, hub: routeRecord(manifest.sites, route)?.hub === true });
  const r = await run(argv, { cwd: rec.repo });
  if (r.status !== 0) throw new SessionError(`claude --resume failed (${r.status}): ${(r.stderr || r.stdout).trim().slice(0, 300)}`, 'failed');
  const { session, confirmed } = await startedId(r.stdout, rec.session);
  await moveOwner(route, { from: rec.session, to: session, mark });
  return { route, session, previous: rec.session, confirmed, repo: rec.repo, argv: [claudeBin(), ...argv], output: r.stdout.trim() };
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
// deaf_since?, deaf_mark?, started_at?, restarted?, error?, lost_at?}, kept while the board isn't listening; mark is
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

// The manifest's `migrated` id of the hub board's move out of its terminal.
const HUB_MOVED = 'hub-board-background';
// Once per install, an upgrade's move of the hub board's session from a terminal, where earlier versions ran it, to the
// background: move(route) stops it and resumes it there. It waits while the session is busy; with none running in a
// terminal, or no folder recorded to resume it in, there is nothing to move. It isn't one of board/migrations.mjs's,
// since those run under the manifest lock, which a resume takes. → {restarted} or {failed}, as checkSessions returns
// them, or null when nothing was due
async function moveHubBoard(manifest, running, move) {
  if (!manifest.migrated || manifest.migrated.includes(HUB_MOVED)) return null;
  const board = hubBoard(manifest);
  const record = running.get(board?.owner?.session);
  const due = record && record.kind !== 'bg' && board.owner.repo;
  if (due && record.status === 'busy') return null;
  await withManifestLock(async () => {
    const m = readManifest();
    m.migrated.push(HUB_MOVED);
    await writeManifest(m);
  });
  if (!due) return null;
  try { await move(board.route); return { restarted: [board.route] }; } catch (e) {
    return { failed: [`${board.route}: could not move its session to the background (${e.message})`] };
  }
}

// Whether a pause (gate, usage-gate.mjs readUsageGate) holds board's start: it does unless a line its session hasn't
// heard is one a pause doesn't hold (usage-gate.mjs heldUsageEvent), such as the owner's message.
function pauseHoldsStart(board, gate) {
  if (gate.state !== 'paused') return false;
  const heard = watcherCursor(board);
  return Object.entries(watchedParts(board)).flatMap(([file, parts]) => unseen(parts, routeRecord(heard, file))).every(heldUsageEvent);
}
const isLoggedOut = (board, loggedOut) => loggedOut.has(board.route) || loggedOut.has('login');

// docs/adr/2026-12-22-1130-waking-up-is-the-phase-before-thinking.md
// Whether something keeps board's orchestrator from waking for a wait: its Claude is logged out, or it is asleep
// (listen, boards.mjs listenState) and a pause holds its start. checkSessions starts by the same two rules.
export const wakeHeld = (board, listen, { loggedOut = loggedOutRoutes(), gateOf = readUsageGate } = {}) =>
  isLoggedOut(board, loggedOut) || (listen === 'asleep' && pauseHoldsStart(board, gateOf()));
// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
// Whether board's orchestrator is out of usage or down, so it can't write a bell's summary: Claude's usage is past the
// pause line, it is logged out, or the hub can't start it. Pause hub holds builds, not its words, and one
// that is only asleep, starting or busy writes once it can.
/** @param {any} board @param {{loggedOut?: Set<string>, gate?: {state: string, manual: string | null}, wakes?: any}} [read] */
export function orchestratorOut(board, { loggedOut = loggedOutRoutes(), gate = readUsageGate(), wakes } = {}) {
  return cantStart(board, wakes) || isLoggedOut(board, loggedOut) || (gate.state === 'paused' && !gate.manual);
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The hub's one start flow over every board, every 15 seconds, keeping ~/.claude/kickflip/resume-state.json
// {<route>: entry}. A listening board whose session idled past CACHE_TTL with nothing holding it (idleStopDue) has its
// session stopped (stop(board)). A board none listens on takes orchestratorStep: start(route, {mark, deaf}) is
// startOrchestrator, and held(board, record) says what holds a deaf session's stop (auto-restarts.mjs restartHeld).
// While its usage is paused, a board starts only for a line the pause doesn't hold (pauseHoldsStart).
// Each start of a deaf session and whether it brought the board back go to auto-restarts.jsonl. loggedOut:
// the open logged-out episodes' keys (claude-login.mjs loggedOutRoutes); a board among them, or under 'login', starts nothing.
// → {started: [route], restarted: [route], stopped: [route], lost: [route whose start didn't come back], failed: [message]}
export async function checkSessions({
  manifest = readManifest(), now = new Date(), live = liveSessions,
  listening = (board, running) => isListening(board, { now: now.getTime(), running }),
  waits = waitsOf, lastTurn = (board) => transcriptWrite(board.owner.repo, board.owner.session),
  loggedOut = loggedOutRoutes(),
  poll, start = (route, options) => startOrchestrator(route, { live, now: now.getTime(), poll, ...options }),
  stop = (board) => withSessionLock(board.route, () => stopSession(sessionOf(readManifest(), board.route), { live })),
  move = (route) => withSessionLock(route, async ({ resume }) => { await stopSession(sessionOf(readManifest(), route), { live }); await resume({ live }); }),
  held = (board, record) => restartHeld({ dir: board.dir, record }),
  gateOf = () => readUsageGate({ now }),
} = {}) {
  const out = { started: [], restarted: [], stopped: [], lost: [], failed: [] };
  const running = live();
  // With ps giving no answer, which sessions run is unknown, so nothing starts or stops and every outage is kept
  // for the next check.
  if (!running) return out;
  // A move changes what runs, so the rest waits for the next check.
  const moved = await moveHubBoard(manifest, running, move);
  if (moved) return { ...out, ...moved };
  const state = readState(resumeStateFile(), {});
  const next = Object.create(null);
  for (const board of listBoards(manifest)) {
    const rec = sessionOf(manifest, board.route);
    const record = rec ? running.get(rec.session) : undefined;
    const isLive = Boolean(record);
    const heard = listening(board, running);
    const was = routeRecord(state, board.route);
    const open = waits(board);
    const waiting = open.some(needsOrchestrator);
    const inputs = { listening: heard, live: isLive, waiting, downSince: was?.down_since ?? null, startedAt: was?.started_at ?? null };
    // docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
    const logged = (call, result, reason, options = {}) => audit(boardAudit(board.dir), { call, result, reason, inputs }, { now, ...options });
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
        const why = gateOf().state === 'paused' ? 'its usage is paused' : await held(board, record);
        if (why) logged('session-restart', 'held', `Its session isn't listening, but ${why}.`, { once: true });
        return Boolean(why);
      },
    });
    if (action === 'start' && !deaf && pauseHoldsStart(board, gateOf())) { action = 'none'; delete entry.started_at; }
    // A logged-out board starts nothing: each start's prompt would fail and queue up for the session to replay at once
    // after the login. The new login ends its outage (logged-out.mjs checkLoggedOut), so one start follows.
    if (action === 'start' && isLoggedOut(board, loggedOut)) {
      action = 'none';
      delete entry.started_at;
      delete entry.restarted;
      logged(deaf ? 'session-restart' : 'session-start', 'held', "Claude is logged out; the next login starts it.", { once: true });
    }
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
