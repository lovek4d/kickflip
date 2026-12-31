// docs/adr/2026-11-13-1030-render-and-layout-tests-share-one-chrome-per-file.md
// A headless Chrome, and a tab in it that is driven over the DevTools protocol. A caller starts one Chrome and opens a
// tab for each page it loads, so the cost of a launch is paid once however many pages follow.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { priorityArgv } from '../board/background.mjs';
import { endLine, processLines, unansweredLines } from './chrome-state.mjs';
import { ClosedError, connect, UnansweredError } from './devtools.mjs';
import { runDir } from './run-dir.mjs';

// Read when used: a test points CHROME at a stand-in for one run.
export const chromePath = () => process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export class ChromeStartError extends Error {}
const COULD_NOT_START = 'could not start Chrome';
// The code of an error that says a Chrome that had started is gone, or its connection is, so no check failed: a test run
// runs that file once more (board/test-runs.mjs nodeTests).
export const CHROME_LOST = 'ERR_CHROME_LOST';

// How long a launch waits for the DevTools port file. A host running the whole suite at once starts Chromes slowly.
const START_WAIT_MS = 45000;

// No crash handler and no updater: those helpers detach from Chrome and outlive it. Chrome runs in its own process group
// with its profile dir as cwd, so stop() takes down whatever it started and nothing is left in a worktree.
const NO_HELPERS = ['--disable-crash-reporter', '--disable-breakpad', '--disable-component-update', '--disable-background-networking'];

// As a Mac's display sleeps, Chrome counts every window as covered and hides its pages, headless too. A hidden page gets
// no frames, so a call awaiting one is never answered. With this a covered page stays visible and draws
// (docs/adr/2026-12-25-0240-a-test-chrome-keeps-drawing-while-the-display-sleeps.md).
const DRAWS_COVERED = '--disable-backgrounding-occluded-windows';

// At each launch a Mac's Chrome copies its whole app, so that one updated on disk meanwhile still passes macOS's
// signature check. A Chrome here lives too briefly to need that. Chrome takes the last --disable-features of its command
// line, so another feature to turn off joins this list
// (docs/adr/2026-12-26-1221-a-test-chrome-makes-no-copy-of-the-app.md).
const NO_APP_COPY = '--disable-features=MacAppCodeSignClone';

// Ties Chrome to the process that starts it, which holds the other end of the pipe at fd 3
// (docs/adr/2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md). The kernel closes that end however the
// starter ends, a kill included, and the watcher then kills its own process group, which is Chrome's. This shell starts
// the watcher and then becomes Chrome, so no Chrome runs untied. Chrome gets no end of the pipe.
const TIED = `/bin/sh -c 'read x <&3; kill -9 0' & exec "$@" 3<&-`;

// The Chromes this process started and has not stopped. Each pid's {port, errors, exited}: its DevTools port, once it has
// one, the file its error output goes to, and a promise of how it exited, {code, signal}.
const running = new Map();
// The ports of the Chromes this process has stopped, or is stopping, until one it launches takes the port again.
const stopping = new Set();

const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch { return false; } };

// How long a Chrome asked to quit has before stop() kills its group.
const QUIT_WAIT_MS = 5000;

// Asks the Chrome whose DevToolsActivePort file is portFile to close over the browser's DevTools socket, and waits up to
// QUIT_WAIT_MS for its leader to exit. A Chrome that cannot be asked or does not exit is left to the caller's kill.
async function quit(portFile, exited) {
  let ws;
  try {
    const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n');
    ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  } catch { return; }
  // The timer is cleared once Chrome has exited, so it does not keep the caller's process alive.
  const timer = new AbortController();
  await Promise.race([exited, sleep(QUIT_WAIT_MS, undefined, { signal: timer.signal }).catch(() => {})]);
  timer.abort();
  try { ws.close(); } catch { /* closed with Chrome */ }
}

async function launchOnce(dir, flags) {
  // TMPDIR is a run folder, so the singleton folder Chrome makes there goes with it, however Chrome ends
  // (docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md).
  const env = { ...process.env, HOME: os.userInfo().homedir, TMPDIR: runDir() };
  delete env.CHROME_CRASHPAD_PIPE_NAME;
  // At normal priority on macOS, whatever the caller's: a Chrome in background priority takes seconds to draw a page.
  const [command, ...args] = await priorityArgv([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', ...NO_HELPERS, DRAWS_COVERED, NO_APP_COPY, ...flags, 'about:blank'], { normal: true });
  const errors = path.join(dir, 'chrome-errors.log');
  const errorsFd = fs.openSync(errors, 'w');
  // Its own process group, so stop can end every helper at once; its cwd is the profile, not the caller's worktree.
  const chrome = spawn('/bin/sh', ['-c', TIED, 'sh', command, ...args],
    // The account's own home, not a $HOME a caller pointed elsewhere: Chrome's network stack stalls on a home without its keychain.
    { stdio: ['ignore', 'ignore', errorsFd, 'pipe'], env, cwd: dir, detached: true });
  fs.closeSync(errorsFd);
  const tie = /** @type {import('node:net').Socket} */ (chrome.stdio[3]);
  // The pipe never holds this process open, and its far end going is what stop, or Chrome's own end, does.
  tie.on('error', () => {}).unref();
  const exited = new Promise((resolve) => chrome.once('exit', (code, signal) => resolve({ code, signal })));
  const record = { port: '', errors, exited };
  running.set(chrome.pid, record);
  const stop = async () => {
    stopping.add(record.port);
    running.delete(chrome.pid);
    // A clean quit has Chrome remove what it put in its TMPDIR; a SIGKILL leaves that until the run folder goes.
    await quit(path.join(dir, 'DevToolsActivePort'), exited);
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* the group is already gone */ }
    await exited;
    // SIGKILL reaches every member at once, but the kernel reaps them a moment after the leader.
    while (groupAlive(chrome.pid)) await sleep(20);
    tie.destroy();
  };
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < START_WAIT_MS / 100 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) { await stop(); throw new ChromeStartError(COULD_NOT_START); }
  record.port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  stopping.delete(record.port);
  return { port: record.port, stop };
}

// → the Chrome this process started on port, {pid, errors, exited}, or null.
function startedOn(port) {
  const [pid, record] = [...running].find(([, chrome]) => chrome.port === String(port)) ?? [];
  return pid ? { pid, errors: record.errors, exited: record.exited } : null;
}

// → error, coded as a lost Chrome, whose message has first, then whether the Chrome on port ended, then its processes.
async function lostError(ErrorType, first, port) {
  const chrome = startedOn(port);
  const lines = chrome ? [await endLine(chrome), ...await processLines(chrome.pid, chrome.errors)] : [];
  return Object.assign(new ErrorType([first, ...lines].join('\n')), { code: CHROME_LOST });
}

// → {port, stop} for a Chrome running with its profile in dir. A busy host can leave Chrome without a port, so a launch
// that fails is tried once more in a fresh profile.
export async function startChrome(dir, flags = [], once = launchOnce) {
  try { return await once(dir, flags); } catch (e) {
    if (!(e instanceof ChromeStartError)) throw e;
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
    await fsp.mkdir(dir);
    return once(dir, flags);
  }
}

// How long a DevTools call has to be answered, so one Chrome never answers fails by name instead of holding its caller.
// Far past a slow answer, a call that awaits the page's own promise included
// (docs/adr/2026-12-22-1444-a-devtools-call-chrome-never-answers-fails-by-name.md).
const ANSWER_WAIT_MS = 60000;

// → {cdp(method, params, limit), on(listener) → off, close()} for a new tab in the Chrome listening on port. A call
// Chrome leaves unanswered, or one whose connection closes under it, fails saying what Chrome was doing
// (docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md).
export async function openTab(port) {
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json(), () => null);
  if (!target?.webSocketDebuggerUrl) throw await lostError(ChromeStartError, COULD_NOT_START, port);
  const url = target.webSocketDebuggerUrl;
  // A Chrome this process is stopping closes its connections itself.
  const link = await connect(url, ANSWER_WAIT_MS, () => stopping.has(String(port))).catch(async () => { throw await lostError(ChromeStartError, COULD_NOT_START, port); });
  let crashed = false;
  link.on((m) => { if (m.method === 'Inspector.targetCrashed') crashed = true; });
  const cdp = async (method, params = {}, limit = ANSWER_WAIT_MS) => {
    const sent = new Date();
    try { return await link.send(method, params, limit); } catch (e) {
      if (e instanceof ClosedError) throw await lostError(Error, e.message, port);
      if (!(e instanceof UnansweredError)) throw e;
      const chrome = startedOn(port);
      throw new Error([e.message, ...await unansweredLines({ link, url, port, chrome, crashed: () => crashed, sent })].join('\n'));
    }
  };
  // Chrome reports a crash of the page's process only to a tab that has asked for it.
  await link.send('Inspector.enable', {}, ANSWER_WAIT_MS);
  const close = async () => {
    link.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
  };
  return { cdp, on: link.on, close };
}
