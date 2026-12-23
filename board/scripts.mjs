// A script the orchestrator offers in a thread and the owner runs with a held Run
// (docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md): its hash, which a run names so
// a page drawn from other text can't run it, the run itself and the runner the server starts for it.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeBin } from '../bin/install.mjs';
import { heard } from './heard.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { failedRead } from '../shared/sure-read.mjs';

// The longest script an offer takes; the owner reads every line of it before Run.
export const SCRIPT_LIMIT = 64 * 1024;
// The most output a run keeps for its result, its tail; the whole of it goes in the run's log.
export const OUTPUT_CAP = 64 * 1024;
// How long a run may take before it is killed.
const SCRIPT_TIMEOUT = 10 * 60000;

export const scriptSha = (body) => createHash('sha256').update(body).digest('hex');
// The run's log in logsDir (shared/run-log.mjs), which GET /api/log and log.html read by name.
export const scriptLogName = (id) => `script-${id}.log`;
// Where the offer says it runs: the host's name without .local, and the user.
export const runsAs = () => ({ host: os.hostname().replace(/\.local$/, ''), user: os.userInfo().username });

// Runs body with sh in cwd, its stdout and stderr together into the file log as they come and their last cap bytes kept,
// killed with its process group past timeoutMs, or, when cutoff is given, once the promise cutoff({heard}) returns
// resolves; heard(pattern) resolves once the run's stdout matches pattern
// (docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md). → {exit, timedOut, output, ms};
// exit is the shell's code, or 128 plus the signal's number for a killed run.
export function runScript({ body, cwd, log, timeoutMs = SCRIPT_TIMEOUT, cutoff, cap = OUTPUT_CAP }) {
  return new Promise((resolve) => {
    const started = Date.now();
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const out = fs.createWriteStream(log);
    let kept = Buffer.alloc(0);
    let timedOut = false;
    const keep = (chunk) => {
      out.write(chunk);
      kept = Buffer.concat([kept, chunk]);
      if (kept.length > cap) kept = kept.subarray(kept.length - cap);
    };
    const finish = (exit) => out.end(() => resolve({ exit, timedOut, output: kept.toString('utf8'), ms: Date.now() - started }));
    const child = spawn('/bin/sh', ['-c', body], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    let ended = false;
    const stop = () => {
      if (ended) return;
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    let timer;
    if (cutoff) cutoff({ heard: (pattern) => heard(child.stdout, pattern) }).then(stop);
    else timer = setTimeout(stop, timeoutMs);
    child.on('error', (e) => { ended = true; clearTimeout(timer); keep(Buffer.from(`${e.message}\n`)); finish(127); });
    child.on('close', (code, signal) => {
      ended = true;
      clearTimeout(timer);
      if (timedOut) out.write(`\nStopped after ${Math.round(timeoutMs / 1000)} s.\n`);
      finish(code ?? 128 + (os.constants.signals[signal] || 0));
    });
  });
}

// Starts the runner of card key's offered script id on the board at site, detached in cwd, the board's repo folder
// (bin/script-run.mjs), so a restart of the server doesn't stop it; the runner posts its script-result event when it
// ends. The script's body, the bytes the server checked against the approved hash, goes to the runner over stdin, so
// the runner reads no file or thread line a later write could change. → the child process
export function startScriptRunner(site, key, id, cwd, body) {
  const child = spawn(nodeBin(), [fileURLToPath(new URL('./bin/script-run.mjs', import.meta.url)), site, key, id, cwd], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.on('error', () => {});
  child.stdin.end(body);
  child.unref();
  return child;
}

// The runner's own pid, which bin/script-run.mjs writes when it starts and the server's minute check reads to see
// whether a tapped run still has a runner (diedRuns).
export const scriptPidName = (id) => `script-${id}.pid`;
// How long a Run may go with no pid file before its runner reads as never started.
export const RUNNER_START_GRACE = 2 * 60000;

// The tapped runs in events (the board's events.jsonl lines) with no result or decline whose runner is gone: its pid
// file names a pid that isn't alive, or there is no pid file and the tap is older than RUNNER_START_GRACE. A run whose
// pid file can't be read is left for the next check.
// → [{key, id, ms}], ms the time since the tap.
export function diedRuns(events, { pidOf, alive, now = Date.now() }) {
  const ended = new Set(events.filter((e) => e.kind === 'script-result' || e.kind === 'script-decline').map((e) => e.data.id));
  return events.filter((e) => e.kind === 'script-run' && !ended.has(e.data.id)).flatMap((e) => {
    const since = now - Date.parse(e.ts);
    const pid = pidOf(e.data.id);
    return pid !== undefined && (pid === null ? since > RUNNER_START_GRACE : !alive(pid)) ? [{ key: e.data.key, id: e.data.id, ms: since }] : [];
  });
}

// The last cap bytes of a run's log, the output a run whose runner died kept so far; empty when there is no log.
export function logTail(file, cap = OUTPUT_CAP) {
  try {
    const buf = fs.readFileSync(file);
    return buf.subarray(Math.max(0, buf.length - cap)).toString('utf8');
  } catch { return ''; }
}

// The pid in run id's pid file, null before its runner wrote one, undefined while the file can't be read.
export function readRunnerPid(id) {
  const file = path.join(logsDir(), scriptPidName(id));
  try {
    const pid = Number(fs.readFileSync(file, 'utf8'));
    return Number.isInteger(pid) ? pid : null;
  } catch (error) {
    failedRead(file, error);
    return error.code === 'ENOENT' ? null : undefined;
  }
}
