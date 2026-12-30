import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { listBoards, readManifest, readJSON, saveJSON, appendEvent, githubStateFile } from './boards.mjs';
import { boardRepo, githubFromOrigin, mainRefOf } from './board-repo.mjs';
import { originGitBy, pullSource } from './pull-main.mjs';
import { buildFailure, namesWorktree } from './build-log.mjs';
import { readiness } from './readiness.mjs';
import { tailnetOn, anyUrl, adapter } from '../shared/tailnet.mjs';
import { buildScriptError, scriptsDirOf } from '../board/build-script.mjs';
import { addOutput, beginOutput, startOutput } from '../board/build-output.mjs';
import { appendStatus, cardName, setItem } from '../board/cards.mjs';
import { refileDropped } from '../board/onboarding.mjs';
import { readServes } from '../shared/hub-settings.mjs';
import { backgroundArgv } from '../board/background.mjs';
import { goesFirst, isForced } from '../board/owner-marks.mjs';
import { untilHostEases } from '../board/test-runs.mjs';
import { entryId, heldTurn, tapEntry } from '../board/turn-line.mjs';
import { cardPRs, prKeyOf } from '../shared/card-prs.mjs';
import { hubGate } from '../board/on-host.mjs';
import { pipeUpgrade, refuse, refuseUpgrade, refusalLine } from './front-door.mjs';
import { signedIn as ownerSignedIn, withoutOwnerCookie } from '../shared/owner-sign-in.mjs';
import { stillRuns } from './try-group.mjs';
import { buildHomeOf, buildsTip, newestMain, scriptAt } from './try-main.mjs';
import { IDENTITY_HEADERS, appHeaders, listenOn } from './try-relay.mjs';
import { execFileAsync, gitBy, installWorktree } from './try-worktree.mjs';
import { stopAll } from '../shared/process-tree.mjs';
import { probe } from './try-probe.mjs';
import { isTryPort, readTryState } from './try-state.mjs';
import { createTryPorts } from './try-ports.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';
import { failureError, firstLine } from '../shared/failure.mjs';

// ask: 'cap' when Maximum parallel builds refuses the build, which the card's Build tap shows as a dialog.
export class BuildError extends Error {
  constructor(message, status = 400, ask) { super(message); this.status = status; if (ask) this.ask = ask; }
}

export { isTryPort };
// A card's serve that exits on its own after it was up starts again, up to RESTARTS times in RESTART_WINDOW_MS, and then
// reads Build failed (docs/adr/2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md).
const RESTARTS = 3;
const RESTART_WINDOW_MS = 10 * 60_000;
// Main is no card: it keeps its own entry in try.json, posts no thread line and takes no serve slot.
const isCard = (key) => key !== 'main';
const exists = (file) => fs.existsSync(file);
const failureLog = (board, key, error) => startOutput(board.dir, key, `${error.message}\n`);

// run: the commands it runs (git, lsof); ps and grace: ../shared/process-tree.mjs stopAll's.
// tailnet: whether the tailnet is on (../shared/tailnet.mjs), read on each call; while it's off the adapter serves
// no try port. relayPort(port): the port a run's relay listens on for its try port, that port itself. signedIn(req):
// whether a request carries a signed-in device's cookie (../shared/owner-sign-in.mjs signedIn).
export function createTryManager({ now = Date.now, answers = probe, lingers = probe, log = console.log, waiting = async () => null, event = appendEvent, gate = hubGate, run: exec = execFileAsync, ps = undefined, grace = 4000, tailnet = () => tailnetOn(), relayPort = (port) => port, signedIn = (req) => ownerSignedIn(req), hubAddress = () => anyUrl('') } = {}) {
  const git = gitBy(exec);
  const boards = new Map();
  const runs = new Map();
  // Main's old run, still serving its port while its successor builds: board.dir → run
  // (docs/adr/2026-11-09-1815-a-main-re-serve-keeps-the-old-server-up-until-the-new-one-answers.md).
  const serving = new Map();
  const servingOf = (old) => ({ sha: old.sha, at: old.at, https: old.https });
  // Main's run being replaced by another, one at a time on a board (replaceMain): board.dir → its promise
  const replacing = new Map();
  const live = () => [...runs.values(), ...serving.values()];
  const starting = new Set();
  const interrupted = new Set();
  const ports = createTryPorts();
  // Each try port's last line, so one it repeats on every tick is logged once per change: port → the line.
  const portLines = new Map();
  const portLog = (port, line) => { if (portLines.get(Number(port)) !== line) log(line); portLines.set(Number(port), line); };
  // When each card's serve last started again after an exit: runKey → [ms]
  const restarts = new Map();
  const pulls = new Map();
  let stopping = false;
  let ticking = null;
  let queued = null;
  let initializing = null;
  // What a caller awaits instead of reading try.json again and again: settled() once every run is ready or has ended and
  // no start, kill, tick, pull, probe, stop or run's end is under way; next(key, state) once key's entry next moves into
  // state on any board. Each waiter is checked as try.json is written and as work under way ends.
  let underWay = 0;
  const waiters = new Set();
  const track = (promise) => {
    underWay += 1;
    return promise.finally(() => { underWay -= 1; notify(); });
  };
  function notify(board) {
    for (const waiter of waiters) if (waiter.check(board)) { waiters.delete(waiter); waiter.resolve(); }
  }
  const isSettled = () => !underWay && live().every((run) => run.ready || run.finished);
  function settled() {
    if (isSettled()) return Promise.resolve();
    return new Promise((resolve) => waiters.add({ check: isSettled, resolve }));
  }
  function next(key, wanted) {
    const seen = new Map([...boards].map(([dir, { state }]) => [dir, entryOf(state, key)?.state]));
    const check = (board) => {
      if (!board) return false;
      const at = entryOf(boards.get(board.dir).state, key)?.state;
      if (at === seen.get(board.dir)) return false;
      seen.set(board.dir, at);
      return at === wanted;
    };
    return new Promise((resolve) => waiters.add({ check, resolve }));
  }
  // Resolves once is(key's entry) holds on any board, at once when it does already.
  const when = (key, is) => /** @type {Promise<void>} */ (new Promise((resolve) => {
    const check = () => [...boards.values()].some(({ state }) => entryOf(state, key) && is(entryOf(state, key)));
    if (check()) resolve(); else waiters.add({ check, resolve });
  }));
  const stamp = () => new Date(now()).toISOString();
  function stateOf(board) {
    if (boards.has(board.dir)) return boards.get(board.dir);
    const record = readTryState(board.dir);
    const { state } = record;
    boards.set(board.dir, record);
    if (state.main_port) ports.keepMain(board.dir, Number(state.main_port));
    for (const [key, card] of Object.entries(state.cards)) if (card.state === 'running') interrupted.add(runKey(board, key));
    persist(board);
    return record;
  }
  // Whether the board's try.json has been read, reading it now if not. One that can't be is tried again on each call, and
  // logged once.
  const unread = new Map();
  function readable(board) {
    try { stateOf(board); }
    catch (e) {
      if (!isFailedRead(e)) throw e;
      if (unread.get(board.dir) !== e.message) log(`try /${board.route}: ${e.message}`);
      unread.set(board.dir, e.message);
      return false;
    }
    unread.delete(board.dir);
    return true;
  }
  // Stops, once for each board, what a dead hub left running; before the board's first build of this hub.
  const swept = (board) => stateOf(board).swept ||= sweepGroups(board).catch((e) => log(`try startup sweep /${board.route}: ${e.message}`));
  // For a tap: the board once it is read and swept, else a refusal that says why.
  async function takeUp(board) {
    try { await swept(board); }
    catch (e) { throw isFailedRead(e) ? new BuildError(e.message, 503) : e; }
  }
  function persist(board) {
    const record = boards.get(board.dir);
    const value = JSON.stringify(record.state);
    if (value === record.written) return;
    saveJSON(record.file, record.state);
    record.written = value;
    notify(board);
  }
  // Each live run's process group, so a hub that died hard can stop what it left running at its next startup.
  function recordGroup(run) {
    const { state } = stateOf(run.board);
    run.group = { pgid: run.child.pid, key: run.key, worktree: run.worktree };
    (state.groups ||= []).push(run.group);
    persist(run.board);
  }
  function forgetGroup(run) {
    const { state } = stateOf(run.board);
    if (!state.groups?.includes(run.group)) return;
    state.groups = state.groups.filter((group) => group !== run.group);
    if (!state.groups.length) delete state.groups;
    persist(run.board);
  }
  const stopScript = (pid, board, key) => stopAll([pid], { grace, ps, unread: (why) => log(`build /${board.route} ${key}: ${why}`) });
  // Stops what runs of each recorded build: a leftover of a hub that died before it stopped its tries.
  async function sweepGroups(board) {
    const { state } = stateOf(board);
    const recorded = state.groups || [];
    delete state.groups;
    persist(board);
    for (const group of recorded) {
      if (!await stillRuns(group, { run: exec, ps }).catch((e) => log(`try startup sweep: pgid ${group.pgid}: ${e.message}`))) continue;
      await stopScript(group.pgid, board, group.key);
      log(`stopped leftover try /${board.route} ${group.key} (pgid ${group.pgid})`);
      await checkQuiet(board, group.key, group.port);
    }
  }
  // After a stop, a port that still answers is a server the stop couldn't find: a red fault on the card, else the log.
  async function checkQuiet(board, key, port) {
    if (!port || !await lingers(port)) return;
    if (isCard(key)) await appendStatus(board.dir, key, 'port-left', { port }).catch((e) => log(`build /${board.route} ${key}: ${e.message}`));
    log(`build /${board.route} ${key}: port ${port} still answers after its build was stopped`);
  }
  const runKey = (board, key) => `${board.dir}\0${key}`;
  const entryOf = (state, key) => isCard(key) ? state.cards[key] : state.main;
  const setEntry = (state, key, entry) => { if (isCard(key)) state.cards[key] = entry; else state.main = entry; };
  const dropEntry = (state, key) => { if (isCard(key)) delete state.cards[key]; else state.main = null; };
  function update(board, key, change) {
    const { state } = stateOf(board);
    const entry = entryOf(state, key);
    if (!entry) return;
    const changedState = Object.hasOwn(change, 'state') && change.state !== entry.state;
    // The owner's tap on Main is on the one run.
    Object.assign(entry, change, changedState ? isCard(key) ? { at: stamp() } : { tap: undefined } : {});
    persist(board);
  }
  function publicPort({ board, key }) {
    if (isCard(key)) return ports.card(runKey(board, key));
    const port = stateOf(board).state.main_port = ports.main(board.dir);
    persist(board);
    return port;
  }
  async function removePort(port) {
    try { await adapter.unservePort(port); }
    catch (e) { portLog(port, `try port ${port}: could not close port: ${(e.stderr || e.message).trim()}`); }
  }
  async function openPort(run) {
    run.https = publicPort(run);
    const sockets = run.sockets = new Set();
    const track = (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    };
    // tailscale serve proxies the port as HTTP: the relay reads each request's login and lets only the owner in
    // (docs/adr/2026-11-18-0700-the-hub-has-no-sharing-only-the-owners-tailnet-identity-gets-in.md). The app gets it by appHeaders
    // (docs/adr/2026-11-06-1531-try-ports-stay-served-across-a-hub-restart-and-the-relay-hides-who-asked.md).
    // Every request then needs the signed-in device's cookie, which the app never gets: it is the card's code
    // (docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md).
    run.relay = http.createServer(async (req, res) => {
      const verdict = await gate(req);
      if (verdict !== 'owner') { log(refusalLine(req, verdict, run.https)); refuse(req, res, verdict); return; }
      if (!signedIn(req)) { refuse(req, res, 'signed-out', { hub: await hubAddress() }); return; }
      const headers = appHeaders(req, run.port);
      const up = http.request({ host: '127.0.0.1', port: run.port, method: req.method, path: req.url, headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
        answer.on('close', () => { if (!answer.complete) res.destroy(); });
      });
      res.on('close', () => { if (!res.writableFinished) up.destroy(); });
      up.on('error', () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
      req.pipe(up);
    });
    run.relay.on('connection', track);
    run.relay.on('upgrade', async (req, socket, head) => {
      const verdict = await gate(req);
      if (verdict !== 'owner') { log(refusalLine(req, verdict, run.https)); refuseUpgrade(socket, verdict); return; }
      if (!signedIn(req)) { refuseUpgrade(socket, 'signed-out'); return; }
      const cookie = withoutOwnerCookie(req.headers.cookie);
      track(pipeUpgrade({ req, socket, head, port: run.port, path: req.url, replace: [...IDENTITY_HEADERS, 'cookie', 'host', 'origin', 'x-forwarded-host'], extra: [`Host: 127.0.0.1:${run.port}`, `X-Forwarded-Host: ${req.headers.host || ''}`, ...(req.headers.origin ? [`Origin: http://127.0.0.1:${run.port}`] : []), ...(cookie ? [`Cookie: ${cookie}`] : [])] }));
    });
    // The relay listens on the try port on this host, where the host's browser opens it; while the tailnet is on,
    // tailscale serve maps the same port on the tailnet to it. Main's old run, still serving while this one came up,
    // gives the port up now that this one answers.
    for (const other of live()) if (other !== run && other.https === run.https && other.relay?.listening) other.relay.close();
    try { await listenOn(run.relay, relayPort(run.https), log); }
    catch (e) { throw new Error(`Couldn't open try port ${run.https}: ${e.code === 'EADDRINUSE' ? `another program listens on 127.0.0.1:${run.https}` : e.message}`); }
    if (run.stopped || !tailnet()) return;
    run.exposed = true;
    try { await adapter.servePort(run.https, `http://127.0.0.1:${run.relay.address().port}`); }
    catch (e) {
      // Tailscale can print a warning about its version ahead of its error.
      const said = (e.stderr || e.message).trim();
      throw failureError(`Couldn't open try port ${run.https}: ${firstLine(said.replace(/^Warning: .*$/gm, '')) || firstLine(said)}`, said);
    }
  }
  async function closePort(run) {
    run.closing = true;
    await run.opening?.catch(() => {});
    // A stopping hub leaves its try ports mapped: the next hub starts before this one has exited, re-serves the same fixed
    // ports, and its startup sweep removes any no run claims. Main's old run leaves the port its successor now maps.
    const handedOver = [...runs.values()].some((other) => other !== run && other.exposed && other.https === run.https);
    if (run.exposed && !stopping && !handedOver && tailnet()) await removePort(run.https);
    if (run.relay) {
      for (const socket of run.sockets) socket.destroy();
      await new Promise((resolve) => run.relay.close(resolve));
    }
    if (!run.keepPort) ports.dropCard(runKey(run.board, run.key));
  }
  // A try port's mapping can still go missing outside this hub, or the tailnet was turned on while it served, so each tick
  // with the tailnet on serves again any open port whose mapping isn't its relay. Main's old run, whose relay gave the
  // port to its successor, has none.
  async function reserve() {
    if (!tailnet()) return;
    const open = live().filter((run) => run.ready && run.relay?.address() && !run.closing);
    if (!open.length) return;
    let served;
    try { served = await adapter.servedPorts(); }
    catch (e) { log(`try ports check: ${(e.stderr || e.message).trim()}`); return; }
    for (const run of open) {
      // A run stopped while the status was read, such as Main's old run once its successor took the port, keeps no mapping.
      if (run.stopped) continue;
      const relay = `http://127.0.0.1:${run.relay.address().port}`;
      const target = served[run.https];
      if (target === relay) { portLines.delete(run.https); continue; }
      portLog(run.https, `try port ${run.https}: its serve mapping was ${target ? 'changed' : 'gone'}; serving it again`);
      try { await adapter.servePort(run.https, relay); run.exposed = true; }
      catch (e) { portLog(run.https, `try port ${run.https}: could not serve it again: ${(e.stderr || e.message).trim()}`); }
    }
  }
  function initialize(manifest = readManifest()) {
    if (initializing) return initializing;
    ports.reserve(manifest);
    for (const board of listBoards(manifest)) readable(board);
    initializing = (async () => {
      for (const board of listBoards(manifest)) if (readable(board)) await swept(board);
      // With the tailnet off the adapter isn't asked: kickflip tailnet off unserved the try ports.
      if (tailnet()) try {
        for (const port of Object.keys(await adapter.servedPorts())) {
          if (isTryPort(port) && ![...runs.values()].some((run) => run.https === Number(port))) await removePort(port);
        }
      } catch (e) { log(`try startup cleanup: ${(e.stderr || e.message).trim()}`); }
    })();
    return initializing;
  }
  // A board's builds serve a web page or build an app: try.json's kind once a run has shown which, else app where a card
  // has an install link.
  const kindOf = (board) => stateOf(board).state.kind || (board.files.some(({ itemFile }) => itemFile.items.some((it) => it.install?.url)) ? 'app' : 'web');
  // An app build takes no port, so only a website's Main waits for one (try-ports.mjs).
  const mainWaits = (board) => kindOf(board) === 'web' ? ports.mainWaits(board.dir) : undefined;
  async function failure(run, code, signal, error) {
    const { board, key } = run;
    // Every run's failure names one reason: at the end of its log, where a silent exit would leave a script's own
    // last line looking like the cause, in hub.log, on its try.json entry and on the thread's line, over the log's end.
    const { reason, logged, why, whole } = await buildFailure(run.logFile, { code, signal, error });
    if (!logged) addOutput(run.logFile, `${reason}\n`, { ownLine: true });
    log(`build /${board.route} ${key}: failed (${signal || `code ${code}`}): ${reason}`);
    update(board, key, { state: 'failed', port: undefined, https: undefined, error: reason });
    if (!isCard(key)) return;
    await appendStatus(board.dir, key, 'run-failed', { code: code ?? 1, why, whole });
  }
  // A run waiting its turn has no process: it leaves the line.
  function terminate(run) {
    if (!run.child) return run.left.abort();
    if (run.ending) return run.ending;
    run.ending = stopScript(run.child.pid, run.board, run.key);
    return run.ending;
  }
  async function halt(run, keepPort = false) {
    run.keepPort = keepPort;
    run.stopped = true;
    clearTimeout(run.deadline);
    clearInterval(run.poll);
    await terminate(run);
    await run.done;
  }
  function restartsLeft(id) {
    const recent = (restarts.get(id) || []).filter((at) => now() - at < RESTART_WINDOW_MS);
    restarts.set(id, recent);
    return recent.length < RESTARTS;
  }
  // Throws once the card builds on every board reach the hub's cap (hub-settings.mjs readServes).
  // A card whose build is up takes no new slot, and an app board's builds, which serve nothing, none at all.
  function refusePastCap(board, id) {
    if (runs.has(id) || stateOf(board).state.kind === 'app') return;
    const cap = readServes();
    const up = [...runs.values()].filter((run) => isCard(run.key) && !run.stopped && !run.finished).length;
    if (up >= cap) throw new BuildError(`The hub is at its cap of ${cap} parallel builds. Kill another build, or raise Maximum parallel builds in Hub settings.`, 409, 'cap');
  }
  // Starts the interrupted serve or build of the card key again: a refusal leaves it for a later tick, and a failure says
  // so on the card.
  async function resume(board, key, manifest) {
    try { await start({ route: board.route, key }, { manifest }); }
    catch (e) {
      if ([409, 503].includes(e.status)) return;
      await failure({ board, key, logFile: failureLog(board, key, e) }, 1);
      throw e;
    }
  }
  async function stopRun(run, keepPort = false) {
    await halt(run, keepPort);
    update(run.board, run.key, { state: undefined, port: undefined, https: undefined, ...(!run.ready ? { sha: undefined } : {}) });
  }
  // [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
  // A build waits its turn in the host's line, then for a busy host, its entry's waits saying on what, and holds the turn
  // until its server answers, or an app build ends. metadata's tap: the owner tapped Build. → once it starts or waits;
  // one that fails after a wait says so on its card. source: Main's repo (board-repo.mjs boardRepo). handOver: Main's old
  // run stops once the turn comes.
  /** @param {any} board @param {string} key @param {string} worktree @param {any} [metadata] @param {{preface?: string, asked?: number, source?: any, handOver?: boolean}} [how] */
  async function launch(board, key, worktree, metadata = {}, { preface = '', asked = Date.now(), source, handOver = false } = {}) {
    if (!worktree) throw new BuildError('This task has no valid worktree.');
    const script = scriptAt(board, worktree);
    const error = buildScriptError(script);
    if (error) throw new BuildError(error);
    const kickflip = buildHomeOf(board) === 'kickflip';
    if (!fs.realpathSync(script).startsWith(fs.realpathSync(kickflip ? scriptsDirOf(board.dir) : worktree) + path.sep)) throw new BuildError(kickflip ? 'Build script must be inside the repo’s scripts folder.' : 'Build script must be inside the worktree.');
    const sha = await git(worktree, 'rev-parse', 'HEAD');
    if (stopping) throw new BuildError('The hub is stopping. Try again after it restarts.', 503);
    const { state } = stateOf(board);
    const previous = entryOf(state, key);
    // since: when the run started, for its line.
    const card = isCard(key);
    const entry = { ...(card && previous), ...metadata, sha, script: true, state: 'running', since: stamp(), ...(card && { at: stamp(), head: sha }) };
    for (const gone of ['port', 'https', 'error', 'waits', 'asked']) delete entry[gone];
    const logFile = startOutput(board.dir, key, preface);
    setEntry(state, key, entry);
    persist(board);
    const id = runKey(board, key);
    const { promise: done, resolve: finish } = Promise.withResolvers();
    const run = { child: null, left: new AbortController(), done, finish, asked, entry: entryId(), source, board, key, worktree, sha, at: metadata.at, metadata, logFile, stopped: false, port: null, ready: false };
    runs.set(id, run);
    const waits = Promise.withResolvers();
    let waited = false;
    const onWait = (_, words) => { waited = true; update(board, key, { waits: words, asked: run.asked }); waits.resolve(); };
    const started = track((async () => {
      const { signal } = run.left;
      try {
        run.turn = await heldTurn(card ? await cardName(board.dir, key) : `/${board.route} main`, {
          kind: 'build', check: true, tap: Boolean(entry.tap), first: card && await goesFirst(board.dir, key), asked, site: board.dir, key: card ? key : null, signal, onWait,
          id: run.entry, ...(!card && !entry.tap && { onYield: () => giveWay(run) }),
        });
        await untilHostEases({ say: () => onWait(null, "this Mac is busy, so it starts when it's normal"), forced: () => card && isForced(board.dir, key), signal });
        // Its branch may have moved on.
        if (waited && card) run.sha = await git(worktree, 'rev-parse', 'HEAD');
        const argv = await backgroundArgv([script, key, worktree]);
        signal.throwIfAborted();
        if (handOver) {
          log(`try /${board.route} main: the new serve refused to run beside the old one; stopping the old serve and serving again in ${worktree}`);
          await retire(board);
          signal.throwIfAborted();
        }
        if (waited) update(board, key, { sha: run.sha, waits: undefined, asked: undefined, since: stamp(), ...(card && { head: run.sha }) });
        begin(run, argv);
      } catch (e) {
        await run.turn?.release();
        await closePort(run);
        run.finished = true;
        if (runs.get(id) === run) runs.delete(id);
        finish();
        if (run.stopped) return;
        if (!waited) throw e;
        await failure(run, 1, null, e).catch((fault) => log(`build /${board.route} ${key}: ${fault.message}`));
      }
    })());
    await Promise.race([started, waits.promise]);
    return { status: 'started' };
  }
  // Runs run's build script, by its argv, in the host's turn.
  /** @param {any} run @param {any[]} argv */
  function begin(run, [wrapper, ...wrapped]) {
    const { board, key, worktree, logFile, finish } = run;
    const { state } = stateOf(board);
    const id = runKey(board, key);
    beginOutput(logFile);
    const child = run.child = spawn(wrapper, wrapped, { cwd: worktree, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...run.turn.env, KICKFLIP_BOARD: board.route, HOST: '127.0.0.1' } });
    recordGroup(run);
    let spawnError;
    let failed;
    const fail = (message) => { failed ||= new Error(message); terminate(run); };
    child.on('error', (e) => { spawnError = e; });
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (chunk) => run.quiet || addOutput(logFile, chunk));
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      const match = /^port (\d{1,5})$/.exec(line);
      if (!match || run.port || run.stopped) return;
      const port = Number(match[1]);
      if (port < 1 || port > 65535) { fail('Build script printed an invalid port.'); return; }
      run.port = port;
      run.group.port = port;
      persist(board);
      clearTimeout(run.deadline);
      let until;
      let probing = false;
      // Whether nothing is left to probe for: a failed run's process may take a while to end.
      const over = () => run.stopped || failed || child.exitCode !== null || child.signalCode !== null;
      const check = async () => {
        if (probing || run.ready || over()) return;
        probing = true;
        try {
          if (await answers(port, Math.max(1, until - now()))) {
            if (over()) return;
            run.opening = openPort(run);
            await run.opening;
            if (over()) return;
            run.ready = true;
            await run.turn.release();
            state.kind = 'web';
            update(board, key, { state: 'ready', port, https: run.https });
            clearInterval(run.poll);
            if (key === 'main') await retire(board);
          } else if (now() >= until) fail('Nothing answered on the build script’s port within 60 seconds.');
        } finally { probing = false; }
      };
      const probeFrom = () => {
        if (run.stopped) return;
        until = now() + 60_000;
        run.poll = setInterval(() => track(check()).catch((e) => fail(e.message)), 250); // poll: try-port-wait
        track(check()).catch((e) => fail(e.message));
      };
      // A build on Main's old server's port can't overlap it: the old server stops first, so the probe hears the new one,
      // and a stop of this run waits for its end (closePort).
      if (key === 'main' && serving.get(board.dir)?.port === port) {
        run.opening = track(retire(board));
        run.opening.then(probeFrom, (e) => fail(e.message));
      } else probeFrom();
    });
    // A serve that prints no port within the hour has hung; an app build, such as an archive, prints none and may run longer.
    if (kindOf(board) === 'web') run.deadline = setTimeout(() => fail('No port line within 60 minutes.'), 60 * 60_000);
    // A script's process owns the server; surviving children cannot keep a dead run served.
    child.once('exit', () => { terminate(run); });
    child.once('close', (code, signal) => {
      clearTimeout(run.deadline);
      clearInterval(run.poll);
      lines.close();
      track((async () => {
        await terminate(run);
        await run.turn.release();
        // A card's serve that was up and exits on its own starts again on the same port while its budget lasts.
        const again = isCard(key) && run.ready && !run.stopped && !stopping && restartsLeft(id);
        if (again) run.keepPort = true;
        await closePort(run);
        forgetGroup(run);
        if (!stopping) await checkQuiet(board, key, run.port);
        run.finished = true;
        if (run.stopped) return;
        if (serving.get(board.dir) === run) {
          serving.delete(board.dir);
          update(board, key, { serving: undefined });
          return;
        }
        if (key === 'main' && !run.ready && refusedByOld(board, run) && !stopping) {
          await handOverFailed(run);
          return;
        }
        if (again) {
          if (!exists(worktree)) { dropEntry(state, key); persist(board); return; }
          const times = [...restarts.get(id) || [], now()];
          restarts.set(id, times);
          log(`build /${board.route} ${key}: its server exited on its own (${signal || `code ${code}`}); building again (${times.length} of ${RESTARTS})`);
          await launch(board, key, worktree, {}, { preface: `The server exited on its own; building again (${times.length} of ${RESTARTS} in ${RESTART_WINDOW_MS / 60_000} minutes).\n` })
            .catch((e) => failure({ board, key, logFile: failureLog(board, key, e) }, 1));
          return;
        }
        if (isCard(key) && run.ready && !run.stopped && !stopping) {
          restarts.delete(id);
          await failure(run, code ?? 1, signal, new Error(`The server exited on its own ${RESTARTS + 1} times within ${RESTART_WINDOW_MS / 60_000} minutes.`));
          return;
        }
        if (failed || spawnError || code !== 0 || (run.port && !run.ready)) await failure(run, code ?? 1, signal, failed || spawnError || (run.port && !run.ready ? new Error('Build script exited before its port answered.') : null));
        else if (run.ready) {
          if (key === 'main') { delete state.main.state; delete state.main.port; delete state.main.https; }
          else dropEntry(state, key);
          persist(board);
        } else {
          state.kind = 'app';
          update(board, key, { state: 'ready' });
        }
      })().catch((e) => log(`build /${board.route} ${key}: ${e.message}`)).finally(() => {
        if (runs.get(id) === run) runs.delete(id);
        finish();
      }));
    });
    log(`build /${board.route} ${key}: started; log ${logFile}`);
  }
  // Stops Main's old run: once its successor holds the port, or before a successor that needs it gone. The board then has
  // no version up until a successor answers, even one that gives way first.
  async function retire(board) {
    const old = serving.get(board.dir);
    if (!old) return;
    serving.delete(board.dir);
    update(board, 'main', { serving: undefined });
    await halt(old);
  }
  // A Main serve's log names the old run's worktree when the tool refused to run beside it; a serve that
  // exits for its own reasons leaves the old run serving.
  function refusedByOld(board, run) {
    const old = serving.get(board.dir);
    return Boolean(old) && namesWorktree(fs.readFileSync(run.logFile, 'utf8'), old.worktree);
  }
  // A Main serve that exits before answering after naming the old run's worktree was refused by it: the old run
  // stops and the serve runs once more in the same worktree, both once its next turn comes
  // (docs/adr/2026-11-10-0108-main-serves-again-after-the-pair-update.md).
  async function handOverFailed(run) {
    const { board, worktree, metadata, source } = run;
    // One that takes this run's place builds in its stead.
    if (replacing.has(board.dir)) return;
    try { await replaceMain(board, () => launch(board, 'main', worktree, metadata, { source, handOver: true, preface: 'The new build exited before answering while the old one was up, so the old one stops and it builds again.\n' })); }
    catch (e) { mainFailed(board, metadata, e); }
  }
  function mainFailed(board, { tap: _, ...metadata }, error) {
    if (error.status === 503) return;
    const old = serving.get(board.dir);
    stateOf(board).state.main = { ...metadata, serving: old && servingOf(old), state: 'failed', error: error.message };
    failureLog(board, 'main', error);
    persist(board);
  }
  // Main builds each new tip in the other of two worktrees, <route>-main-a and -b, so a serving Main keeps its own
  // worktree while its successor builds; its old run moves to `serving`, its output dropped, until the successor
  // answers. A newer tip takes a waiting one's place in the line, its tap too. asked: a new place in it. Run by
  // replaceMain.
  /** @param {any} board @param {any} source @param {any} tip @param {{tap?: boolean, asked?: number}} [how] */
  async function launchMain(board, source, tip, { tap, asked } = {}) {
    const { repo } = source;
    const current = runs.get(runKey(board, 'main'));
    // With no run, a tap or a place on the entry is of one the last hub's stop interrupted.
    const before = !current ? stateOf(board).state.main : current.ready ? null : { tap: current.metadata.tap, asked: current.child ? undefined : current.asked };
    let metadata = { ...tip, slug: board.github || '', newest: true, ...(tap || before?.tap ? { tap: true } : {}) };
    try {
      if (current?.ready && !current.ending) {
        runs.delete(runKey(board, 'main'));
        serving.set(board.dir, current);
        current.quiet = true;
      } else if (current) await halt(current, true);
      if (!metadata.slug) { try { metadata.slug = githubFromOrigin(await git(repo, 'remote', 'get-url', 'origin')) || ''; } catch {} }
      const old = serving.get(board.dir);
      if (old) metadata = { ...metadata, serving: servingOf(old) };
      const worktreeOf = (side) => path.join(os.homedir(), '.claude', 'kickflip', 'try', `${board.route}-main${side}`);
      const dir = worktreeOf(old?.worktree === worktreeOf('-a') ? '-b' : '-a');
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      if (exists(dir)) await git(dir, 'checkout', '--detach', '--force', metadata.sha);
      else {
        await git(repo, 'worktree', 'prune');
        await git(repo, 'worktree', 'add', '--detach', dir, metadata.sha);
      }
      return await launch(board, 'main', dir, metadata, { source, asked: asked ?? before?.asked });
    } catch (e) {
      mainFailed(board, metadata, e);
      throw e;
    }
  }
  // work, which puts another run of the board's Main in place of the one there, on its own until it settles.
  function replaceMain(board, work) {
    const done = work().finally(() => replacing.delete(board.dir));
    replacing.set(board.dir, done);
    return done;
  }
  // [The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)
  // Other work waits behind run, a build of Main nobody tapped: it stops, and Main waits at the end of the line to build
  // its newest commit. Called again at the line's next move, so one that can't stop yet is left to that.
  function giveWay(run) {
    const { board, source, sha, at, metadata } = run;
    if (stopping || replacing.has(board.dir) || run.stopped || run.finished || run.ending || run.ready || metadata.tap) return;
    log(`build /${board.route} main: other work joined the line, so it stops and waits behind it`);
    track(replaceMain(board, async () => {
      await halt(run, true);
      const { tap: _, serving: _old, slug: _slug, newest: _newest, ...own } = { ...metadata, sha, at };
      await launchMain(board, source, await newestMain(git, board, source).catch(() => null) ?? own, { asked: Date.now() });
    })).catch((e) => log(`build /${board.route} main: ${e.message}`));
  }
  // The owner's tap on Main's build, or an agent's retry of a failed one: it builds the newest commit. A tap while that is
  // what builds or waits makes the run the owner's and restarts nothing; an older commit's build is stopped for it.
  async function startMain(board, source, tap) {
    const running = () => stateOf(board).state.main?.state === 'running' || replacing.has(board.dir);
    const refuse = () => {
      if (running() && !tap) throw new BuildError('A build is already running for main.', 409);
      if (!running() && (stateOf(board).state.main?.state !== 'failed' || !stateOf(board).state.main.sha)) throw new BuildError('Main has no failed build to retry.', 409);
    };
    refuse();
    const tip = await newestMain(git, board, source);
    for (let other; (other = replacing.get(board.dir));) await other.catch(() => {});
    refuse();
    if (!tip) throw new BuildError(`${source.branch || 'main'} has no build script.`, 409);
    const run = runs.get(runKey(board, 'main'));
    if (run && !run.finished && !run.stopped && buildsTip(stateOf(board).state.main, tip)) {
      if (run.metadata.tap || run.ready) return { status: 'started' };
      run.metadata = { ...run.metadata, tap: true };
      run.asked = Date.now();
      update(board, 'main', { tap: true, ...(stateOf(board).state.main.waits && { asked: run.asked }) });
      await tapEntry(run.entry);
      return { status: 'started' };
    }
    const waits = mainWaits(board);
    if (waits) throw new BuildError(waits, 503);
    return replaceMain(board, () => launchMain(board, source, tip, { tap, asked: Date.now() }));
  }
  async function start(input, { manifest = readManifest() } = {}) {
    await initialize(manifest);
    ports.reserve(manifest);
    if (stopping) throw new BuildError('The hub is stopping. Try again after it restarts.', 503);
    if (!input || Array.isArray(input) || typeof input !== 'object' || Object.keys(input).some((k) => !['route', 'key', 'tap'].includes(k))
      || typeof input.route !== 'string' || typeof input.key !== 'string' || ![true, undefined].includes(input.tap))throw new BuildError('Send only the board route, the task key and whether it is a tap.');
    const { route, key, tap } = input;
    if (isCard(key) && (!/^[\w.-]+\/[\w.-]+$/.test(key) || key.split('/').some((s) => s === '.' || s === '..'))) throw new BuildError('Task key must be <file>/<id>.');
    const board = listBoards(manifest).find((b) => b.route === route);
    if (!board) throw new BuildError(`/${route} is not a board.`, 404);
    if (isCard(key) && !board.files.some(({ slug, itemFile }) => itemFile.items.some((it) => `${slug}/${it.id}` === key))) throw new BuildError('There is no item with this task key.', 404);
    await takeUp(board);
    const reason = await waiting();
    if (reason) throw new BuildError(reason, 409);
    if (key === 'main') return startMain(board, boardRepo(route, manifest), tap);
    const id = runKey(board, key);
    const current = runs.get(id);
    if (starting.has(id) || (current && !current.ready && !current.finished)) throw new BuildError('A build is already running for this task.', 409);
    // An interrupted build takes back its slot.
    if (!interrupted.has(id)) refusePastCap(board, id);
    starting.add(id);
    const resuming = interrupted.delete(id);
    const asked = resuming ? stateOf(board).state.cards[key]?.asked : undefined;
    try {
      if (runs.has(id)) await stopRun(runs.get(id), true);
      // One resumed keeps the tap it was started by, which its entry holds.
      return await launch(board, key, await installWorktree(board, key, manifest, { run: exec }), resuming ? {} : { tap }, { asked });
    } catch (e) {
      ports.dropCard(id);
      if (resuming && e.status !== 503) update(board, key, { state: undefined, sha: undefined });
      throw e;
    }
    finally { starting.delete(id); }
  }
  // A card's Kill: stops its build, running or up, and frees its port and slot. A finished app build has no process
  // left, so its entry and the install link its script put on the card are what go
  // ([One Build button carries a task's build](../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)).
  async function kill(input, { manifest = readManifest() } = {}) {
    await initialize(manifest);
    if (stopping) throw new BuildError('The hub is stopping. Try again after it restarts.', 503);
    if (!input || Array.isArray(input) || typeof input !== 'object' || Object.keys(input).some((k) => !['route', 'key'].includes(k))
      || typeof input.route !== 'string' || typeof input.key !== 'string' || !isCard(input.key)) throw new BuildError('Send only the board route and task key.');
    const board = listBoards(manifest).find((b) => b.route === input.route);
    if (!board) throw new BuildError(`/${input.route} is not a board.`, 404);
    await takeUp(board);
    const id = runKey(board, input.key);
    const run = runs.get(id);
    const live = Boolean(run && !run.stopped && !run.finished);
    const app = kindOf(board) === 'app';
    const at = stateOf(board).state.cards[input.key]?.state;
    const linked = () => board.files.some(({ slug, itemFile }) => itemFile.items.some((it) => `${slug}/${it.id}` === input.key && it.install));
    if (!live && !(app && (at === 'ready' || (!at && linked())))) throw new BuildError('This task has no build to kill.', 409);
    // The link goes once the script can set no other, and before the entry, so no board drawn between shows it as up.
    if (live) await halt(run);
    if (app) await setItem(board.dir, input.key, { clearInstall: true });
    if (live) await stopRun(run);
    else update(board, input.key, { state: undefined, sha: undefined });
    restarts.delete(id);
    log(`build /${board.route} ${input.key}: killed`);
    return { status: 'stopped' };
  }
  function lookup(route, id, { manifest = readManifest() } = {}) {
    const board = listBoards(manifest).find((b) => b.route === route);
    if (!board) return null;
    const run = [...runs.values()].find((r) => r.board.dir === board.dir && r.key.split('/').at(-1).toLowerCase() === id.toLowerCase() && r.ready && !r.stopped && r.child.exitCode === null && r.child.signalCode === null);
    if (!run) return null;
    return { key: run.key, port: run.port };
  }
  // routes: only these boards' cards and Main, for a merge the poll saw (docs/adr/2026-11-03-1619-a-merge-refreshes-its-boards-main-at-once.md).
  // A tick with routes while one runs waits for it and then runs once for every route asked meanwhile; one without
  // routes shares the running tick.
  async function tick({ manifest = readManifest(), routes } = {}) {
    await initialize(manifest);
    ports.reserve(manifest);
    if (stopping) return ticking;
    if (ticking && routes) {
      if (!queued) {
        const asked = { routes: new Set(), manifest };
        asked.done = ticking.catch(() => {}).then(() => { queued = null; return tick({ manifest: asked.manifest, routes: [...asked.routes] }); });
        queued = asked;
      }
      queued.manifest = manifest;
      for (const route of routes) queued.routes.add(route);
      return queued.done;
    }
    if (ticking) return ticking;
    ticking = (async () => {
      await reserve();
      const listed = listBoards(manifest);
      const prs = readJSON(githubStateFile(), {}).prs || {};
      for (const [dir, old] of [...serving]) if (!listed.some((b) => b.dir === dir)) { serving.delete(dir); await halt(old); }
      for (const run of [...runs.values()]) {
        if (!listed.some((b) => b.dir === run.board.dir)) {
          await stopRun(run);
          const { state } = stateOf(run.board);
          dropEntry(state, run.key);
          persist(run.board);
        }
      }
      for (const board of listed) {
        if (stopping) return;
        if (routes && !routes.includes(board.route)) continue;
        if (!readable(board)) continue;
        await swept(board);
        const { state } = stateOf(board);
        const source = boardRepo(board.route, manifest);
        const ref = mainRefOf(source);
        // A card's serve lasts while its card is open and its worktree is there: the keys of those cards.
        const open = new Set();
        for (const { slug, itemFile } of board.files) for (const item of itemFile.items) {
          const key = `${slug}/${item.id}`;
          if (item.lane === 'done' && state.cards[key]?.state === 'failed') delete state.cards[key];
          const states = cardPRs(item, board.github || itemFile.repo).map((p) => prs[prKeyOf(p)]);
          if (item.lane === 'done' || (states.length && states.every((pr) => ['MERGED', 'CLOSED'].includes(pr?.state)))) continue;
          try {
            const id = runKey(board, key);
            const worktree = await installWorktree(board, key, manifest, { run: exec });
            if (worktree) {
              open.add(key);
              const head = await git(worktree, 'rev-parse', 'HEAD');
              let ahead = 0;
              try { ahead = Number(await git(worktree, 'rev-list', '--count', `${ref}..HEAD`)); } catch {}
              Object.assign(state.cards[key] ||= {}, { head, ahead, script: exists(scriptAt(board, worktree)) });
              persist(board);
            } else continue;
            // The tick starts no serve of its own, only one the last hub's stop interrupted
            // ([A task serves only on its button](../docs/adr/2026-12-21-1655-a-task-serves-only-on-its-button.md)).
            if (interrupted.has(id) && !starting.has(id)) await resume(board, key, manifest);
          } catch (e) { log(`try /${board.route} ${key}: ${e.message}`); }
        }
        for (const run of [...runs.values()]) {
          if (run.board.dir !== board.dir || !isCard(run.key) || open.has(run.key) || starting.has(runKey(board, run.key))) continue;
          await stopRun(run);
          dropEntry(state, run.key);
        }
        for (const key of Object.keys(state.cards)) if (!open.has(key) && interrupted.delete(runKey(board, key))) dropEntry(state, key);
        persist(board);
        // A script main lost files its chore(kickflip) task again, however main moved.
        if (source.repo) await refileDropped(board, source.repo, ref).catch((e) => log(`try /${board.route} scripts: ${e.message}`));
        try {
          if (!source.repo || await waiting()) continue;
          const tip = await newestMain(git, board, source);
          if (replacing.has(board.dir)) continue;
          if (!tip) {
            const run = runs.get(runKey(board, 'main'));
            if (run) await stopRun(run);
            await retire(board);
            state.main = null;
            persist(board);
            continue;
          }
          const entry = state.main;
          const newest = buildsTip(entry, tip);
          update(board, 'main', { newest });
          if ((entry?.state === 'running' && (!entry.waits || newest)) || (newest && (entry.state === 'failed' || (entry.state === 'ready' && (state.kind !== 'web' || lookup(board.route, 'main', { manifest })))))) continue;
          const waits = mainWaits(board);
          if (waits) { log(`try /${board.route} main: ${waits}`); continue; }
          await replaceMain(board, () => launchMain(board, source, tip));
        } catch (e) { log(`try /${board.route} main: ${e.message}`); }
      }
    })().finally(() => { ticking = null; });
    return ticking;
  }
  // docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md: brings a board's main up to date
  // (pull-main.mjs pullSource) and records try.json pull {at, error?, running?}, which Main's refresh icon shows; new commits
  // send the board main-pulled {branch, from, to, commits}. One pull runs at a time on a board; a second call shares it.
  // → {commits, error?}, or null for a board working in a folder with no origin
  function pullMain(board, manifest) {
    if (pulls.has(board.dir)) return pulls.get(board.dir);
    const running = (async () => {
      const source = boardRepo(board.route, manifest);
      const branch = source.branch || 'main';
      const { state } = stateOf(board);
      state.pull = { ...state.pull, running: true };
      persist(board);
      let pulled, error;
      try { pulled = await pullSource(source, branch, { run: originGitBy(exec) }); error = pulled?.error; }
      catch (e) { error = e.message; }
      // A repo with no origin has nothing to show on the icon but a fault.
      if (pulled === null || (pulled?.origin === false && !error)) delete state.pull;
      else state.pull = { at: stamp(), ...(error ? { error } : {}) };
      persist(board);
      if (pulled === null) return null;
      if (error) log(`pull /${board.route}: ${error}`);
      const { from, to, commits = 0 } = pulled ?? {};
      if (commits) {
        log(`pull /${board.route}: ${branch} ${source.local ? 'fast-forwarded' : 'reset'} ${commits} commit${commits === 1 ? '' : 's'} to ${to.slice(0, 7)}`);
        try { await event(board, 'main-pulled', { branch, from, to, commits }); } catch (e) { log(`pull /${board.route}: could not send main-pulled (${e.message})`); }
      }
      return { commits, ...(error ? { error } : {}) };
    })().finally(() => pulls.delete(board.dir));
    pulls.set(board.dir, running);
    return running;
  }
  // The poll's pull of every board with an origin, or only routes; a board whose pull throws is logged and the rest still pull. → the routes whose pull brought commits
  async function pullMains({ manifest = readManifest(), routes } = {}) {
    await initialize(manifest);
    const pulled = [];
    for (const board of listBoards(manifest)) {
      if (stopping) break;
      if (routes && !routes.includes(board.route)) continue;
      try {
        const source = boardRepo(board.route, manifest);
        if (!source.repo) continue;
        if ((await pullMain(board, manifest))?.commits) pulled.push(board.route);
      } catch (e) { log(`pull /${board.route} failed: ${e.message}`); }
    }
    return pulled;
  }
  // Main's refresh icon: pulls now, and rebuilds Main at once when the pull brought commits.
  async function pull(input, { manifest = readManifest() } = {}) {
    await initialize(manifest);
    if (stopping) throw new BuildError('The hub is stopping. Try again after it restarts.', 503);
    if (!input || Array.isArray(input) || typeof input !== 'object' || Object.keys(input).some((k) => k !== 'route') || typeof input.route !== 'string') throw new BuildError('Send only the board route.');
    const board = listBoards(manifest).find((b) => b.route === input.route);
    if (!board) throw new BuildError(`/${input.route} is not a board.`, 404);
    await takeUp(board);
    const source = boardRepo(board.route, manifest);
    const result = await pullMain(board, manifest);
    if (!result) throw new BuildError('This board’s folder has no origin to pull from.', 409);
    if (result.commits || !source.local) track(tick({ manifest, routes: [board.route] })).catch((e) => log(`try /${board.route} main: ${e.message}`));
    return result;
  }
  async function stop() {
    stopping = true;
    // A build still going keeps `running`, so the next hub starts it again (docs/adr/2026-11-02-1731-a-build-the-hub-stops-starts-again-after-it-restarts.md),
    // and a card's serve that is up keeps `ready`, which the next hub serves again the same way.
    const stopped = Promise.all([...runs.values()].map((run) => run.ready && !isCard(run.key) ? stopRun(run) : halt(run)).concat([...serving.values()].map((old) => halt(old))));
    await Promise.all([stopped, ticking, ...pulls.values()]);
  }
  const tracked = (work) => (...args) => track(work(...args));
  return { start: tracked(start), kill: tracked(kill), tick: tracked(tick), stop: tracked(stop), lookup, initialize, pull: tracked(pull),
    pullMains: tracked(pullMains), settled, next, when };
}

// The port the hub's relays listen on for a try port: the try port itself, which an in-process test hub replaces so no
// test listens on the host's real 8500–8599 range.
let relayPortOf = (port) => port;
export const setRelayPort = (replacement = (port) => port) => { relayPortOf = replacement; };
// The log the hub's try lines go to: the hub's own, which stamps each line with its time (hub.mjs startHub).
let logTo = console.log;
export const setTryLog = (log) => { logTo = log; };
const manager = createTryManager({ waiting: () => readiness.waiting('tailscale'), relayPort: (port) => relayPortOf(port), log: (...a) => logTo(...a) });
export const startBuild = (...args) => manager.start(...args);
export const killBuild = (...args) => manager.kill(...args);
export const tryTick = (...args) => manager.tick(...args);
export const pullNow = (...args) => manager.pull(...args);
export const pullMains = (...args) => manager.pullMains(...args);
export const stopTries = () => manager.stop();
export const initializeTries = (...args) => manager.initialize(...args);
