// Board sessions the hub can start and wake. The manifest records each site's session in its `owner`
// {session, label, since, repo}: repo is the folder the session runs in, where `claude --resume` finds it. A
// session `kickflip start` launched for a route with no site yet waits in the manifest's `starting` {<route>: owner}
// until its join moves it into the site. A New board request (new-board.mjs) records {title, repo, asked_at} there
// while its clone runs, or `error` when the clone failed; once cloned, the hub makes the board's site itself
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md), and the start flow below starts
// its orchestrator for the onboarding tasks that wait on it. A New
// course (new-course.mjs) records its session there until its page joins. Board sessions start in the background (`claude --bg`) in auto mode, with
// worktree.bgIsolation "none" so it stays in the repo folder, since its builders make their own worktrees, and with
// the hook that brings its prompts to the owner's phone. The hub board (`hub: true`) is the one exception: its session
// runs in the foreground inside a tmux session the hub starts, with the same flags and hook, and `kickflip hub`
// attaches to it (docs/adr/2026-11-03-0313-boards-run-in-the-background-and-the-hub-board-in-tmux.md).
// checkSessions is the hub's one start flow
// (docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md): a board none listens on gets an
// orchestrator once a wait needs one (startOrchestrator), resumed while its last turn is inside the prompt cache, else
// fresh; a deaf session (it runs with no watcher) is stopped first, unless auto-restarts.mjs restartHeld holds it
// (docs/adr/2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md). Each start happens
// once per outage, and if the board still isn't listening COMEBACK_WAIT later, the owner gets one push; a session that
// ran deaf and then stopped starts a new outage once that start failed or pushed
// (docs/adr/2026-12-04-0100-a-session-that-stopped-after-a-failed-wake-is-wakeable-again.md). A listening board whose
// session sat idle past its prompt cache is stopped, and the next wait starts it fresh. For a fresh background start the
// hub joins the board itself, so the session's one step is its watcher
// (docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { joinName, routeRecord, validRoute } from './routes.mjs';
import { withFileLock } from './locks.mjs';
import { cursorPast, unseen } from '../shared/retention.mjs';
import { resumeStateFile, carryCursor, claimStart, markStart, hubBoard, isListening, listBoards, listenState, readManifest, readJSON, saveJSON, watchedCursors, watchedParts, watcherCursor, withManifestLock, writeManifest } from './boards.mjs';
import { readUsageGate, heldUsageEvent } from '../shared/usage-gate.mjs';
import { liveSessions, sessionRecords, processStarts, verifiedProcess } from './live.mjs';
import { deliver } from './push.mjs';
import { readOrchestratorModel, setOrchestratorModel } from '../shared/hub-settings.mjs';
import { WAIT_MS, actionOf, pending, readPrompts, shown } from './prompts.mjs';
import { lastTurn as transcriptWrite, sessionActivity } from './session-activity.mjs';
import { nodeBin, storedPath, watcherCommand } from '../bin/install.mjs';
import { joinHandshake, setUpBoard } from './board-join.mjs';
import { needsOrchestrator } from '../board/domain.mjs';
import { reposDir } from '../shared/repos.mjs';
import { mcpArgs, withKickflip } from '../shared/board-cli.mjs';
import { isClone } from './repos.mjs';
import { trustFolder } from './trust.mjs';
import { contextFull, contextReading } from './usage.mjs';
import { audit, boardAudit, hubAudit } from '../shared/audit.mjs';
import { logRestart, restartHeld } from './auto-restarts.mjs';

const SKILL_DIR = storedPath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
export const COMEBACK_WAIT = 5 * 60_000;
export const RESTART_AFTER = 2 * 60_000;
// Why a session restart happens, as auto-restarts.jsonl and the board's Hub row say it.
const NOT_LISTENING = 'not listening';
export const STARTING_WAIT = 15 * 60_000;
// A course (new-course.mjs) runs /teach's research before lesson 1 and its join, so it waits longer.
export const COURSE_WAIT = 45 * 60_000;
const compactStateFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'compact-state.json');

// Whether a Starting record didn't start: its start recorded an error, or it hasn't joined STARTING_WAIT (a course
// COURSE_WAIT) after it was asked.
const startFailed = (rec, now = Date.now()) => Boolean(rec.error) || now - Date.parse(rec.asked_at || rec.since) >= (rec.kind === 'course' ? COURSE_WAIT : STARTING_WAIT);

// A Starting record's step: cloning, a New board's only one
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md); or starting, a course's or
// `kickflip start`'s session, from the clone's end, if any, until it joins.
// → {step, stepAt}, stepAt when the step began
function startStep(rec) {
  if (rec.phase === 'cloning') return { step: 'cloning', stepAt: rec.asked_at };
  return { step: 'starting', stepAt: rec.phase_at || rec.asked_at || rec.since };
}

// A starting session's signals (docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md),
// read only while the record is starting orchestrator with its session known and not yet joined: running,
// liveSessions' Map (null when ps gave no answer); activity, its transcript's last step (session-activity.mjs); prompt,
// its oldest pending prompt (prompts.mjs). → {running, activity, prompt} | {}
export function startSignals(rec, { running, store = readPrompts(), home = os.homedir() }) {
  if (!rec.session || rec.joined_at || startStep(rec).step !== 'starting') return {};
  return { running, activity: sessionActivity(rec.repo, rec.session, { home }), prompt: pending(store).find((p) => p.session === rec.session) || null };
}

// How long a starting session's transcript may stay quiet, with no prompt waiting on the owner, before its row reads stalled.
export const STALL_AFTER = 3 * 60_000;

// A Starting record's state from its signals (startSignals): failed when startFailed says or its session has ended;
// else, while starting orchestrator, its last activity, the prompt it waits on, or stalled once quiet for STALL_AFTER
// since its last activity or its session's start, whichever is later.
// → {failed, error?, ended?, activity?, prompt?, stalled?, quietSince?}
export function startHealth(rec, { running, activity, prompt } = {}, now = Date.now()) {
  if (startFailed(rec, now)) return { failed: true, ...(rec.error ? { error: rec.error } : {}) };
  if (running && rec.session && !running.has(rec.session) && startStep(rec).step === 'starting') {
    return { failed: true, ended: true, error: `Its session ended before it joined the hub${activity ? `; its last step was ${activity.text}` : ''}.` };
  }
  if (prompt) return { failed: false, ...(activity ? { activity: activity.text } : {}), prompt: shown(prompt) };
  if (!activity) return { failed: false };
  const quietSince = Math.max(activity.at, Date.parse(rec.since || rec.phase_at || rec.asked_at));
  return { failed: false, activity: activity.text, ...(now - quietSince >= STALL_AFTER ? { stalled: true, quietSince: new Date(quietSince).toISOString() } : {}) };
}

// The sidebar's Starting rows, one for each record whose route has no site yet. clonePercent(route) is a running
// clone's percent (new-board.mjs), which a cloning row carries. signals(rec) is a record's startSignals. A course's row
// (course: true) goes once its page joins.
export function startingBoards(manifest, now = Date.now(), clonePercent = () => undefined, signals = () => ({})) {
  return Object.entries(manifest.starting || {}).filter(([route]) => !routeRecord(manifest.sites, route)).map(([route, rec]) => {
    const { failed, error, ...health } = startHealth(rec, signals(rec), now);
    return {
      route, title: rec.title || rec.label || route, repo: rec.repo, ...startStep(rec), ...(rec.kind === 'course' ? { course: true } : {}),
      ...(rec.phase === 'cloning' && clonePercent(route) !== undefined ? { percent: clonePercent(route) } : {}),
      ...(rec.branch ? { branch: rec.branch, tickets: rec.tickets } : {}),
      askedAt: rec.asked_at || rec.since, failed, ...(error ? { error } : {}), ...health,
    };
  });
}

// Each prompt a starting session raises goes in the hub's audit log with its tool and input, so the start's
// BG_SETTINGS can allow it up front next time. input: the PermissionRequest hook's. → the route logged, or null for a
// session that isn't a start's.
export function logStartPrompt(input, { manifest = readManifest(), now = new Date() } = {}) {
  const [route] = Object.entries(manifest.starting || {}).find(([, rec]) => rec.session && rec.session === input.session_id && !rec.joined_at) || [];
  if (!route) return null;
  const asked = input.tool_name === 'AskUserQuestion' ? `asked: ${input.tool_input?.questions?.[0]?.question || 'a question'}` : `asked to ${actionOf(input.tool_name, input.tool_input)}`;
  audit(hubAudit(), { call: 'start-prompt', result: 'asked', reason: `/${route}'s starting session ${asked}.`, inputs: { route, session: input.session_id, tool: input.tool_name, input: input.tool_input } }, { now });
  return route;
}
// "none" is the value that turns isolation off; Claude Code drops any other value and isolates. The PermissionRequest
// hook sends the session's prompts to the phone, and its timeout stays a minute past the hook's own wait
// (docs/adr/2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md). Every session the hub starts or resumes gets them,
// the hub board's foreground one in tmux included. The PermissionDenied hook tells the hub when auto mode refused a
// call of any tool, which puts it on the card it was about as a red line (board/denials.mjs
// noteDenial, docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md). The deny rule refuses the
// Workflow tool at once, since its opt-in prompt waits at a terminal nobody watches
// (docs/adr/2026-11-04-0036-a-board-session-never-stalls-on-a-workflow-prompt.md). The allow rule lets a session run
// `kickflip doctor`, which only reads, without a prompt, since a starting session that checks a failed step with it
// would otherwise stall on one (docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md);
// `--fix` still asks.
// The Stop hook keeps a board's session from ending a turn while its board has no watcher
// (hooks-plugin/hooks/watcher-stop.mjs); it comes with every session the hub launches, so the guard holds whatever the
// host's settings.json carries (docs/adr/2026-11-19-1310-the-hub-gives-every-board-session-the-watcher-stop-hook.md).
// The hub service's PATH may have no
// node, hence a full path.
const PROMPT_HOOK_TIMEOUT_S = WAIT_MS / 1000 + 60;
export const BG_SETTINGS = JSON.stringify({
  worktree: { bgIsolation: 'none' },
  permissions: { allow: ['Bash(kickflip doctor)'], deny: ['Workflow'] },
  hooks: {
    PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `"${nodeBin()}" "${path.join(SKILL_DIR, 'hub', 'permission-hook.mjs')}"`, timeout: PROMPT_HOOK_TIMEOUT_S }] }],
    PermissionDenied: [{ matcher: '*', hooks: [{ type: 'command', command: `"${nodeBin()}" "${path.join(SKILL_DIR, 'hub', 'permission-denied-hook.mjs')}"`, timeout: 15 }] }],
    Stop: [{ hooks: [{ type: 'command', command: `"${nodeBin()}" "${path.join(SKILL_DIR, 'hooks-plugin', 'hooks', 'watcher-stop.mjs')}"` }] }],
  },
});

export class SessionError extends Error {
  // reason: 'none' (no session or folder recorded), 'hub' (no hub board), 'live' (the session runs), 'unknown' (ps gave
  // no answer, so whether the session runs is unknown), 'failed' (claude or tmux refused)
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

// A session's environment names its own session and parent; a claude started under it would take them as its own.
// KICKFLIP_ACTOR is a launched agent's own stamp (board/actor.mjs), which no process it starts may pass on as its own.
export const inherited = (k) => k === 'CLAUDECODE' || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT' || k.startsWith('CLAUDE_CODE_') || k === 'KICKFLIP_ACTOR';

// tmux, for the hub board's foreground session. The hub service's PATH may lack Homebrew's or the system's bin.
function tmuxBin() {
  if (process.env.KICKFLIP_TMUX) return process.env.KICKFLIP_TMUX;
  return ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((p) => fs.existsSync(p)) || 'tmux';
}
// Runs one tmux command, which returns at once (new-session -d detaches). → {status, stdout, stderr}
export function runTmux(argv) {
  const r = spawnSync(tmuxBin(), argv, { encoding: 'utf8', timeout: 10_000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k))) });
  if (r.error?.code === 'ENOENT') return { status: 127, stdout: '', stderr: "tmux isn't installed; kickflip doctor names how to install it" };
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || r.error?.message || '' };
}
// The tmux session a hub board's session runs in.
export const tmuxName = (route) => `kickflip-${route}`;
const hasTmux = (tmux, route) => tmux(['has-session', '-t', `=${tmuxName(route)}`]).status === 0;
// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
// The command that opens a board's orchestrator session in a terminal, live: the hub board's tmux session, else
// `claude attach` with the background session's short id, its session id's first 8 characters. tmux says which, for
// how to leave it running. → {command, tmux}, null while the board has no session recorded.
export function joinOf(board) {
  const session = board.owner?.session;
  if (!session) return null;
  return board.hub ? { command: `tmux attach -t ${tmuxName(board.route)}`, tmux: true } : { command: `claude attach ${session.slice(0, 8)}`, tmux: false };
}

// After a hub board's session was stopped, waits for its tmux session to be gone, polling has-session up to `limit`
// times, `sleep` ms apart, and kills one still there, so the resume that follows doesn't refuse it as live. A board
// that doesn't run in tmux has nothing to wait for.
export async function closeTmux(route, { manifest = readManifest(), tmux = runTmux, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), limit = 20 } = {}) {
  if (routeRecord(manifest.sites, route)?.hub !== true) return;
  for (let polls = 0; hasTmux(tmux, route); polls++) {
    if (polls >= limit) {
      tmux(['kill-session', '-t', `=${tmuxName(route)}`]);
      return;
    }
    await sleep(500);
  }
}

// The hub board's session, when its context is full (usage.mjs contextFull) and it runs in its tmux session, gets /compact
// typed into its pane, once per fill: compact-state.json {<route>: {session, percent, at, error?}} records the attempt
// and is cleared once the board's context is no longer full, so a session that fills again is compacted again. A
// background session has no pane to type into; the sidebar reads context full for it
// (docs/adr/2026-11-03-1823-a-board-session-compacts-before-its-context-fills.md). The hub runs it after each session check.
// → {compacted: [route], failed: [message]}
export async function compactFullContexts({ manifest = readManifest(), now = new Date(), running = liveSessions(), wakes = readJSON(resumeStateFile(), {}), tmux = runTmux } = {}) {
  // With ps giving no answer, no board's listen state is known, so the check waits for the next.
  if (!running) return { compacted: [], failed: [] };
  const state = Object.assign(Object.create(null), readJSON(compactStateFile(), {}));
  const compacted = [];
  const failed = [];
  let dirty = false;
  const hub = hubBoard(manifest)?.route;
  for (const board of listBoards(manifest)) {
    const reading = contextReading(board.owner?.session);
    if (!contextFull(listenState(board, { now: now.getTime(), running, wakes }), reading)) {
      if (routeRecord(state, board.route)) { delete state[board.route]; dirty = true; }
      continue;
    }
    if (board.route !== hub || routeRecord(state, board.route) || !hasTmux(tmux, board.route)) continue;
    const target = `=${tmuxName(board.route)}:`;
    const typed = tmux(['send-keys', '-t', target, '-l', '/compact']);
    const sent = typed.status === 0 ? tmux(['send-keys', '-t', target, 'Enter']) : typed;
    const error = sent.status === 0 ? null : (sent.stderr || sent.stdout).trim().slice(0, 300) || `tmux exited ${sent.status}`;
    state[board.route] = { session: board.owner.session, percent: reading.percent, at: now.toISOString(), ...(error ? { error } : {}) };
    audit(boardAudit(board.dir), { call: 'compact', result: error ? 'failed' : 'typed /compact', reason: `Its session's context is ${reading.percent}% full and it isn't listening.${error ? ` ${error}` : ''}`, inputs: { session: board.owner.session, context: reading } }, { now });
    dirty = true;
    if (error) failed.push(`${board.route}: could not send /compact to tmux session ${tmuxName(board.route)} (${error})`);
    else compacted.push(board.route);
  }
  if (dirty) saveJSON(compactStateFile(), state);
  return { compacted, failed };
}

// Runs claude with argv in cwd. → {status, stdout, stderr}. A process `claude --bg` leaves behind can hold our pipes
// open, so this settles on close or, at the latest, settle ms after claude exits, and drops the pipes so the caller
// can exit. settle's default is KICKFLIP_CLAUDE_SETTLE_MS, else 300; a test's fake claude that leaves such a process
// sets 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
export function runClaude(argv, { cwd, timeout = 60_000, cutoff, settle = Number(process.env.KICKFLIP_CLAUDE_SETTLE_MS ?? 300) }) {
  const bin = claudeBin();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k)));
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
    const result = await run(['stop', record.jobId || record.sessionId.slice(0, 8)], { cwd, timeout: 8000 });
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

// Attaches this terminal to the route's tmux session, or switches to it from inside tmux, until the owner detaches.
// → {status}
function attachTmux(route) {
  const target = `=${tmuxName(route)}`;
  return runForeground(tmuxBin(), process.env.TMUX ? ['switch-client', '-t', target] : ['attach-session', '-t', target]);
}

function runForeground(bin, argv) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k) && k !== 'CLAUDE_BG_ISOLATION'));
  env.PATH = withKickflip(env.PATH);
  // A terminal's Ctrl-C or Ctrl-\ signals both processes; this one has to outlive tmux to hand back its exit code.
  const ignore = () => {};
  process.on('SIGINT', ignore).on('SIGQUIT', ignore);
  const settle = () => process.off('SIGINT', ignore).off('SIGQUIT', ignore);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, argv, { env, stdio: 'inherit' });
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
const notYours = (id) => `If your session id (the folder above your scratchpad) isn't ${id}, rejoin with yours and --force.`;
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
// step is its watcher, then the brief; else the session joins itself, skipping doctor.
export const startArgv = ({ route, name, prompt, first, dirs = [], joined = false }) => ['--bg', ...dirs.flatMap((dir) => ['--add-dir', dir]), ...common({ name, route: first ? null : route }), first || `${boardLine(route, name)}${prompt ? ` ${prompt}` : ''}\n${joined ? joinedLine(route) : STARTED_LINE}`];
// The hub records the resumed session as the owner (resumeRecordedSession), so it only relaunches its watcher.
export const resumePrompt = (route, title) => `${boardLine(route, title)}\nThe hub resumed this session because /${route} had nobody listening, and joined the board for you: relaunch its watcher ${watcherStep(route)}, then go on with what its events ask.`;
// A background session resumed with any flag starts as a copy under a new id, so one goes without them and keeps the
// options it started with; a session that never ran in the background gets them (Claude Code's `note:` line says which).
// prompt, when given, is the whole resume prompt in place of the board's (a course's next lesson, new-course.mjs).
export const resumeArgv = ({ id, route, name, background, prompt }) => ['--resume', id, '--bg', ...(background ? [] : common({ name, route: prompt ? null : route })), prompt || resumePrompt(route, name)];

const HUB_PROMPT = `You are the hub session: read \`${path.join(SKILL_DIR, 'docs', 'hub-session.md')}\`.`;
// The hub board's session in the foreground: the recorded one resumed; with fresh, a new one under id, which the
// manifest already names as the owner (startOrchestrator's fresh start); else a new one that joins with --hub.
export const hubArgv = ({ route, title, id, fresh = false }) => {
  if (fresh) return ['--session-id', id, ...common({ name: title, route }), `${boardLine(route, title)}\n${HUB_PROMPT}`];
  return [
    ...(id ? ['--resume', id] : []), ...common({ name: title, route }),
    id ? `${boardLine(route, title)}\n${HUB_PROMPT} ${notYours(id)}` : `${boardLine(route, title)} --hub\n${HUB_PROMPT}`,
  ];
};

// Starts the hub board's session in a detached tmux session named tmuxName(route), in cwd. env drops the caller's
// session variables, since tmux passes its own environment on. → the claude argv
function startTmux(route, argv, { cwd, tmux }) {
  const bin = claudeBin();
  const unset = [...new Set(['CLAUDECODE', 'CLAUDE_BG_ISOLATION', ...Object.keys(process.env).filter(inherited)])].flatMap((k) => ['-u', k]);
  const r = tmux(['new-session', '-d', '-s', tmuxName(route), '-c', cwd, '/usr/bin/env', ...unset,
    `PATH=${path.isAbsolute(bin) ? `${path.dirname(bin)}:` : ''}${withKickflip(process.env.PATH)}`, bin, ...argv]);
  if (r.status !== 0) throw new SessionError(`tmux new-session failed (${r.status}): ${(r.stderr || r.stdout).trim().slice(0, 300)}`, 'failed');
  return [bin, ...argv];
}

// `kickflip hub`: attaches this terminal to the hub board's tmux session, first starting it when none runs: the
// recorded session resumed in its folder, else a fresh one in repo (default the cwd) that joins with --hub.
// While the tmux session runs, nothing else starts. Refuses a recorded session live outside tmux, and a missing folder.
// `repo` is the folder for a fresh session, or for a recorded session whose folder the manifest lacks. → attach's {status}
export async function hubSession({ manifest = readManifest(), repo, tmux = runTmux, attach = attachTmux, live = liveSessions } = {}) {
  const board = hubBoard(manifest);
  if (!board) throw new SessionError('No hub board is flagged; flag one with kickflip set <route> --hub, or run kickflip join --hub in its repo folder', 'hub');
  if (!hasTmux(tmux, board.route)) {
    const owner = board.owner?.session ? board.owner : null;
    if (owner && !owner.repo && !repo) throw new SessionError(`/${board.route}'s session ${owner.session} has no folder recorded; pass --repo <its folder>`, 'none');
    refuseLive(owner, live);
    const cwd = owner?.repo || path.resolve(repo || process.cwd());
    if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new SessionError(owner?.repo ? `/${board.route}'s recorded folder ${cwd} is gone; rejoin from its new folder with --repo` : `no folder at ${cwd}`, 'none');
    }
    startTmux(board.route, hubArgv({ route: board.route, title: board.title, id: owner?.session }), { cwd, tmux });
  }
  return attach(board.route);
}

// The session recorded for a route: its site's owner, else a start its join hasn't taken up. → owner + {title} | null
export function sessionOf(manifest, route) {
  const site = routeRecord(manifest?.sites, route);
  const owner = site?.owner?.session ? site.owner : routeRecord(manifest?.starting, route);
  return owner?.session ? { ...owner, title: site?.title || route } : null;
}

// `claude --bg` prints `backgrounded · <short id> · <name>`, the short id being the session id's first 8 characters,
// which a session's record carries as jobId. → {session, confirmed}: expected when the short id is its, else the
// session whose record names the short id, else expected unconfirmed (null for a start).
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

// A new background session for the route, in repo (else the recorded session's folder, else the cwd), whose first
// prompt is `/kickflip board '<board name>'` plus prompt, or first in full, and dirs are more folders it may read. Refuses while the route's recorded session is live. Writes nothing to the
// manifest. A folder that is a clone under clones (repos.mjs isClone), or any folder with trust (a folder the owner picked in New), is first marked trusted for Claude Code (trust.mjs).
// → {route, session, confirmed, repo, name, argv, output}
export async function startSession(route, { manifest = readManifest(), repo, prompt, first, dirs, joined, run = runClaude, live = liveSessions, clones = reposDir(), trust = false } = {}) {
  if (routeRecord(manifest.closed, route)) throw new SessionError(`/${route} is closed; use kickflip reopen ${route}`, 'none');
  const rec = sessionOf(manifest, route);
  refuseLive(rec, live);
  const dir = path.resolve(repo || rec?.repo || process.cwd());
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new SessionError(`no folder at ${dir}`, 'none');
  if (trust || isClone(dir, clones)) {
    try { trustFolder(dir); } catch (e) { throw new SessionError(`Couldn't trust this folder for Claude Code: ${e.message}`, 'failed'); }
  }
  const name = routeRecord(manifest?.sites, route)?.title || routeRecord(manifest?.starting, route)?.title || route;
  const argv = startArgv({ route, name, prompt, first, dirs, joined });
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
// board's session, idle in its tmux pane, takes it at once: it gets `/model <model>` typed into it, as the hub types
// /compact (compactFullContexts). → {model, applies: 'now', 'next start' while that session is busy or not running, or
// null with no hub board}
export async function changeOrchestratorModel(value, { manifest = readManifest(), live = liveSessions, tmux = runTmux } = {}) {
  const model = await setOrchestratorModel(value);
  const board = hubBoard(manifest);
  if (!board) return { model, applies: null };
  if (live()?.get(board.owner?.session)?.status !== 'idle') return { model, applies: 'next start' };
  const target = `=${tmuxName(board.route)}:`;
  const typed = tmux(['send-keys', '-t', target, '-l', `/model ${model}`]);
  return { model, applies: typed.status === 0 && tmux(['send-keys', '-t', target, 'Enter']).status === 0 ? 'now' : 'next start' };
}

// docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md
// The prompt cache's lifetime: a session idle past it re-reads its whole context uncached on its next turn, so the
// start flow resumes a session only inside it and starts fresh past it, and a listening one idle past it is stopped.
export const CACHE_TTL = 60 * 60_000;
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
// (boards.mjs markStart: rec's cursor wound back to mark). After it: the new session recorded as the owner (moveOwner),
// the start mark made its cursor unless its watcher took it first (claimStart), the join handshake, and poll(route), the
// hub's GitHub poll, not waited on.
async function freshBackground(route, site, rec, { live, run, mark, poll }) {
  const repo = rec?.repo || site.owner?.repo;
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

// The hub board's fresh session: waits for its tmux session to close (closeTmux), records id as the owner (moveOwner),
// then starts a new session under id in tmux (hubArgv fresh), which joins as the owner it already is. A tmux start that
// fails moves the owner back.
async function freshHub(route, site, rec, { manifest, tmux, sleep, limit, mark, id }) {
  const cwd = rec?.repo || site.owner?.repo;
  if (!cwd) throw new SessionError(`/${route} has no folder recorded to start its orchestrator in`, 'none');
  await closeTmux(route, { manifest, tmux, sleep, limit });
  const from = rec?.session ?? null;
  await moveOwner(route, { from, to: id, mark, label: site.title || route, repo: cwd });
  try {
    startTmux(route, hubArgv({ route, title: site.title || route, id, fresh: true }), { cwd, tmux });
  } catch (e) {
    await moveOwner(route, { from: id, to: from });
    throw e;
  }
  return { route, session: id, previous: from };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The one start of a board's orchestrator, under the route's session lock: with deaf, first stops its running session
// and waits out its tmux session; then resumes the recorded session (resumeRecordedSession) when its last turn is under
// CACHE_TTL old, else starts one fresh (freshHub for the hub board, freshBackground for the rest) and records it in
// fresh-state.json {<route>: {session, at}}, so its join prints the board brief. mark winds the session's watcher cursor
// back to the lines the hub saw when the board went down. → {route, session, previous, fresh}
export function startOrchestrator(route, {
  mark = null, deaf = false, now = Date.now(), live = liveSessions, stop = runSessionStop, run = runClaude, tmux = runTmux,
  sleep, limit, lastTurn = transcriptWrite, id = randomUUID(), poll = () => {},
} = {}) {
  return withSessionLock(route, async ({ resume }) => {
    const manifest = readManifest();
    const site = routeRecord(manifest.sites, route);
    if (!site) throw new SessionError(`/${route} is not open`, 'none');
    const rec = sessionOf(manifest, route);
    if (deaf) {
      await stopSession(rec, { live, stop });
      await closeTmux(route, { manifest, tmux, sleep, limit });
    }
    const turn = rec?.repo ? lastTurn(rec.repo, rec.session) : null;
    if (turn != null && now - turn < CACHE_TTL) return { ...(await resume({ manifest, live, run, tmux, mark })), fresh: false };
    const r = site.hub === true ? await freshHub(route, site, rec, { manifest, tmux, sleep, limit, mark, id })
      : await freshBackground(route, site, rec, { live, run, mark, poll });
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

async function resumeRecordedSession(route, { manifest = readManifest(), run = runClaude, tmux = runTmux, live = liveSessions, mark = null, prompt } = {}) {
  if (routeRecord(readManifest().closed, route)) throw new SessionError(`/${route} is closed; use kickflip reopen ${route}`, 'none');
  const rec = sessionOf(manifest, route);
  if (!rec) throw new SessionError(`/${route} has no recorded session`, 'none');
  if (!rec.repo) throw new SessionError(`/${route}'s session ${rec.session} has no folder recorded; its session records one by rejoining (kickflip join, --repo)`, 'none');
  refuseLive(rec, live);
  // The hub board comes back in the foreground, in its tmux session; a foreground resume keeps the session's id.
  if (routeRecord(manifest.sites, route)?.hub === true) {
    if (hasTmux(tmux, route)) throw new SessionError(`/${route}'s tmux session ${tmuxName(route)} is still open; attach with kickflip hub`, 'live');
    const argv = startTmux(route, hubArgv({ route, title: rec.title, id: rec.session }), { cwd: rec.repo, tmux });
    await moveOwner(route, { from: rec.session, to: rec.session, mark });
    return { route, session: rec.session, previous: rec.session, confirmed: false, repo: rec.repo, argv, output: `in tmux session ${tmuxName(route)}` };
  }
  const background = await isBackground(rec.session, { run, cwd: rec.repo });
  const argv = resumeArgv({ id: rec.session, route, name: rec.title, background, prompt });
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
// deaf_since?, deaf_mark?, started_at?, restarted?, error?, pushed_at?}, kept while the board isn't listening; mark is
// the watched logs' cursors (boards.mjs watchedCursors) when its session was first seen not running, deaf_since when it
// was first seen running and not listening (kept after it stops while a start waits to come back) and deaf_mark the
// cursors then, and restarted marks a start that first stopped a deaf session. counts: the watched logs' cursors now.
// waiting: a wait the orchestrator owes (needsOrchestrator). idle: its running session's record says idle. held():
// whether something holds a deaf session's stop (auto-restarts.mjs restartHeld), asked only once one is due.
// A board with nothing waiting and no session running ends its outage; one with a wait starts at once, a deaf session
// once it idles and has been deaf RESTART_AFTER or an event landed since, unless held. Each start is once per outage,
// and one that doesn't listen within COMEBACK_WAIT, or failed, pushes once.
// → {action: 'none' | 'start' | 'push', entry: the record to keep, null once it listens, deaf: the start stops a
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
    // A session that ran deaf and has stopped is a new outage once the old one's start failed or pushed. A start still
    // waiting to come back keeps its record, so it can push.
    if (e.deaf_since && (e.error || e.pushed_at)) e = { down_since: at };
    else if (!e.started_at) {
      delete e.deaf_since;
      delete e.deaf_mark;
    }
    if (!e.mark && counts) e.mark = counts;
  }
  if (e.pushed_at) return { action: 'none', entry: e };
  if (e.started_at) {
    return e.error || now - Date.parse(e.started_at) >= COMEBACK_WAIT ? { action: 'push', entry: { ...e, pushed_at: at } } : { action: 'none', entry: e };
  }
  if (!waiting) return { action: 'none', entry: e };
  if (live) {
    const landed = landedSince(e.deaf_mark, counts);
    if (!idle || (!landed && now - Date.parse(e.deaf_since) < RESTART_AFTER) || await held()) return { action: 'none', entry: e };
    return { action: 'start', deaf: true, landed, entry: { ...e, started_at: at, restarted: true } };
  }
  return { action: 'start', deaf: false, entry: { ...e, started_at: at } };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// The hub's one start flow over every board, every 15 seconds, keeping ~/.claude/kickflip/resume-state.json
// {<route>: entry}. A listening board whose session idled past CACHE_TTL with nothing holding it (idleStopDue) has its
// session stopped (stop(board)). A board none listens on takes orchestratorStep: start(route, {mark, deaf}) is
// startOrchestrator, and held(board, record) says what holds a deaf session's stop (auto-restarts.mjs restartHeld).
// While its usage is paused, a board starts only for a line its session hasn't heard that its usage doesn't hold
// (usage-gate.mjs heldUsageEvent).
// Each start of a deaf session and whether it brought the board back go to auto-restarts.jsonl.
// → {started: [route], restarted: [route], stopped: [route], pushed: [route], failed: [message]}
export async function checkSessions({
  manifest = readManifest(), now = new Date(), live = liveSessions,
  listening = (board, running) => isListening(board, { now: now.getTime(), running }),
  waits = waitsOf, lastTurn = (board) => transcriptWrite(board.owner.repo, board.owner.session),
  poll, start = (route, options) => startOrchestrator(route, { live, now: now.getTime(), poll, ...options }),
  stop = (board) => withSessionLock(board.route, () => stopSession(sessionOf(readManifest(), board.route), { live })),
  push = deliver, held = (board, record) => restartHeld({ dir: board.dir, record }),
  gateOf = (board) => readUsageGate({ now, dir: board.dir }),
} = {}) {
  const out = { started: [], restarted: [], stopped: [], pushed: [], failed: [] };
  const running = live();
  // With ps giving no answer, which sessions run is unknown, so nothing starts, stops or pushes and every outage is kept
  // for the next check.
  if (!running) return out;
  const state = readJSON(resumeStateFile(), {});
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
    if (heard && was?.restarted && !was.error && !was.pushed_at) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'back' }, { now });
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
        const why = gateOf(board).state === 'paused' ? 'its usage is paused' : await held(board, record);
        if (why) logged('session-restart', 'held', `Its session isn't listening, but ${why}.`, { once: true });
        return Boolean(why);
      },
    });
    if (action === 'start' && !deaf && gateOf(board).state === 'paused') {
      const heard = watcherCursor(board);
      const pending = Object.entries(watchedParts(board)).flatMap(([file, parts]) => unseen(parts, routeRecord(heard, file)));
      if (!pending.some((line) => !heldUsageEvent(line))) { action = 'none'; delete entry.started_at; }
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
    } else if (action === 'push') {
      const verb = entry.restarted ? 'restart' : 'start';
      const body = entry.error ? `The hub couldn't ${verb} its orchestrator: ${entry.error}`
        : entry.restarted ? "The hub restarted it because it wasn't listening, and it still isn't."
          : isLive ? "Its session is running but hasn't launched its watcher."
            : `It still isn't listening after the hub started its orchestrator. Try kickflip resume ${board.route}, or claude agents.`;
      const why = `Its orchestrator didn't come back after the hub ${verb}ed it: ${body}`;
      try {
        await push({ title: `${board.title}'s orchestrator didn't come back`, body, url: `/${board.route}/`, tag: `resume-${board.route}` }, { kind: 'fault', immediate: true, at: now });
        if (entry.restarted && !entry.error) logRestart({ board: board.route, what: 'session', why: NOT_LISTENING, outcome: 'not back' }, { now });
        out.pushed.push(board.route);
        logged('push', 'sent', why);
      } catch (e) {
        entry = { ...entry, pushed_at: undefined };
        out.failed.push(`${board.route}: could not push that its orchestrator didn't come back (${e.message})`);
        logged('push', 'not sent', `${why} Not sent: ${e.message}`);
      }
    }
    if (entry) next[board.route] = entry;
  }
  if (JSON.stringify(next) !== JSON.stringify(state)) saveJSON(resumeStateFile(), next);
  return out;
}
