// [A land started from a tool call runs as a detached lander](../docs/adr/2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)
// [A land started from the CLI runs as a detached lander it follows](../docs/adr/2026-12-10-1530-a-land-started-from-the-cli-runs-as-a-detached-lander-it-follows.md)
// The lander a land runs in: the CLI detached in a process group of its own, its output in a log, so the end of what
// started it leaves the land running. The board server's land pass runs each verified build's, and each check of
// a handed-off one, in one (land-pass.mjs startLand). The commands whose own work takes minutes (LANDS: a rebase run's tests, a push to an open PR, a land the
// pass has no card for, a Merge) run in one too, which their caller follows: a caller stopped with every process under
// it (Claude Code's task stop walks them by parent pid) stops that one, and the board finds a landing marker's process
// gone and says so ([A land stops with its caller, and the board says so](../docs/adr/2026-12-11-0930-a-land-stops-with-its-caller-and-the-board-says-so.md)).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logName, logsDir } from '../shared/run-log.mjs';
import { hostTmpEnv } from '../shared/run-dir.mjs';
import { BOARD, asActor } from './actor.mjs';
import { AGENT_KINDS } from './agent-kinds.mjs';

export const LANDS = new Set(['builder done', 'land', 'merge']);
// The environment entry a lander runs with: the CLI in it runs its land inline (bin/board.mjs cli), and drops the entry
// at once, so what the land starts (a builder it resumes) lands detached in turn.
export const LANDER = 'KICKFLIP_LANDER';
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');

// Starts cmd with argv (the CLI's, past its script) as task key's lander, its output in log, and its stderr apart in
// errors when apart (else errors is log). → {pid, log, errors, ended, hold}, pid undefined when it couldn't start, ended settling with the lander's {code, signal}
// once it exits, or {error} when it couldn't start. The lander is unref'd, so it holds this process open only while a
// caller holds it: hold() refs it until the release it returns is called (once each), for a caller waiting on ended
// with nothing else keeping this process alive.
export function startLander(key, argv, { cmd = [process.execPath, CLI], env = process.env, apart = false } = {}) {
  const logs = logsDir();
  fs.mkdirSync(logs, { recursive: true });
  const log = path.join(logs, logName(AGENT_KINDS.lander.log, key.replace('/', '__')));
  const errors = apart ? log.replace(/\.log$/, '.err.log') : log;
  const out = fs.openSync(log, 'a');
  const err = apart ? fs.openSync(errors, 'a') : out;
  // hostTmpEnv: a land outlives the agent that started it, whose temp folder goes with it.
  const child = spawn(cmd[0], [...cmd.slice(1), ...argv], { env: { ...hostTmpEnv(env), [LANDER]: '1' }, detached: true, stdio: ['ignore', out, err] });
  fs.closeSync(out);
  if (apart) fs.closeSync(err);
  child.unref();
  let holders = 0;
  const hold = () => {
    if (holders++ === 0) child.ref();
    return () => { if (--holders === 0) child.unref(); };
  };
  /** @type {Promise<{code?: number | null, signal?: NodeJS.Signals | null, error?: Error}>} */
  const ended = new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { pid: child.pid, log, errors, ended, hold };
}

// A lander that ended on a signal has no outcome of its own, so this says so on the task's thread. A refusal is the
// land's own to report. cards.mjs loads only here, so the CLI's other commands don't load it with this module.
export async function landerStopped(site, key, signal) {
  const { appendStatus } = await import('./cards.mjs');
  const why = `the land's process stopped (${signal}) before it finished; finish again to land it`;
  await asActor(BOARD, () => appendStatus(site, key, 'land-failed', { why })).catch((e) => console.error(`lander ${key}: ${e.message}`));
}

// The board CLI as a process (bin/board.mjs, and `kickflip board` in ../bin/kickflip.mjs) runs argv through this, with
// bin/board.mjs's main and parse: one of LANDS on a board runs in a lander, which this process follows
// to its end, so a caller killed mid-land leaves the land running. In the lander itself, and for every other command,
// it is main. cmd is for tests.
/**
 * @param {string[]} argv
 * @param {{main: (argv: string[]) => Promise<number>, parse: (argv: string[]) => {flags: Record<string, any>, rest: string[]}, cmd?: string[]}} board
 */
export async function cli(argv, { main, parse, cmd }) {
  if (process.env[LANDER]) {
    delete process.env[LANDER];
    return main(argv);
  }
  let called;
  try { called = parse(argv); } catch { return main(argv); }
  const { flags: { site: routes }, rest } = called;
  const { commandOf } = await import('./commands.mjs');
  const name = commandOf(rest);
  const key = name && rest[name.split(' ').length];
  if (!LANDS.has(name) || !key || routes?.length !== 1 || argv.includes('--help')) return main(argv);
  const { siteDir } = await import('./files.mjs');
  let site;
  try { site = await siteDir(routes[0]); } catch { return main(argv); }
  return followLander(site, key, argv, { cmd });
}

// Runs argv as key's lander and follows it: prints its output to out and its stderr to err as each grows, and → its exit
// code once it ends. A caller that goes first leaves it running, so the first line says where to follow it. A lander
// stopped by a signal leaves a fault line on site's task.
/**
 * @param {string} site @param {string} key @param {string[]} argv
 * @param {{cmd?: string[], out?: NodeJS.WritableStream, err?: NodeJS.WritableStream, every?: number}} [options]
 */
export async function followLander(site, key, argv, { cmd, out = process.stdout, err = process.stderr, every = 250 } = {}) {
  const { log, errors, ended } = startLander(key, argv, { cmd, apart: true });
  out.write(`${key} finishes in its own process, its output in ${log} and ${errors}: it outlives this call's timeout or terminal, but stopping the call with every process under it stops it too. Follow it with tail -f ${log} ${errors}.\n`);
  const at = new Map();
  const drain = (file, to) => {
    const text = fs.readFileSync(file);
    const from = at.get(file) ?? 0;
    if (text.length > from) to.write(text.subarray(from));
    at.set(file, text.length);
  };
  const tick = setInterval(() => { drain(log, out); drain(errors, err); }, every); // poll: lander-follow
  const { code, signal, error } = await ended;
  clearInterval(tick);
  drain(log, out);
  drain(errors, err);
  if (error) { err.write(`the land couldn't start (${error.message})\n`); return 1; }
  if (signal) {
    await landerStopped(site, key, signal);
    err.write(`stopped by ${signal}\n`);
    return 1;
  }
  return code ?? 1;
}
