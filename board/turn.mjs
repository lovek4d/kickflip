// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// The `turn` commands (turn-commands.mjs): a command run in the host's one line (turn-line.mjs), the line as it stands,
// and what an orchestrator may do to it: move an entry, start one beside the holder, stop the holder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from './store.mjs';
import { actorNow } from './actor.mjs';
import { onPath } from './background.mjs';
import { BoardError } from './checks.mjs';
import { startKept } from './kept.mjs';
import { goesFirst } from './land-queue.mjs';
import { isForced, rankOn } from './owner-marks.mjs';
import { RANK } from './page-enums.mjs';
import { pidLines, startsBy } from './runs.mjs';
import { orchestratorDid } from './stop-words.mjs';
import { lengthWords } from './test-limits.mjs';
import { untilHostEases } from './test-runs.mjs';
import { BENCHMARK, besideTheLine, holdFile, holderOf, holdingTurn, inTurn, insideAside, lineLocked, markStopped, nameOf, placeEntry, runningNow, sayEntry, startNow, turnArgv, turnEnv, waitingEntry, waitingNow } from './turn-line.mjs';
import { CLOSED, STOPPED, watchTask } from './task-watch.mjs';
import { hubAudit, readAudit } from '../shared/audit.mjs';
import { saying, spoken } from '../shared/refs.mjs';
import { stopAll } from '../shared/process-tree.mjs';
import { ps as livePs } from '../hub/live.mjs';

/** @returns {never} */
const fail = (message) => { throw new BoardError(message); };
const failWith = (message, exitCode) => Object.assign(new BoardError(message), { exitCode });
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US');
const span = (ms) => lengthWords(ms / 1000);

// The checkout dir is in, or dir itself outside one.
function checkoutOf(dir) {
  for (let at = dir; at !== path.dirname(at); at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at;
  return dir;
}

// The task a command run in checkout is for: the task of the agent that runs it, else the one whose open build keeps the
// checkout. say writes its waits on the task's live line (report), as a test run's are. → {key: null} with none
async function taskOf(site, checkout) {
  if (!site) return { key: null, name: path.basename(checkout) };
  const building = await store.cardOfWorktree(site, checkout);
  const run = actorNow().run;
  const key = run?.key ?? building;
  if (!key) return { key: null, name: path.basename(checkout) };
  const report = await store.testReport(site, key, key === building ? { phase: 'building' } : { agent: run.agent });
  return { key, name: await store.cardName(site, key), report, say: (words) => report.update(words, { busy: true }), first: await rankOn(site, key), forced: () => isForced(site, key) };
}

// argv run in dir with this process's own output, at Hub settings' Builds and test suites priority (turn-line.mjs
// turnArgv), under a keeper (kept.mjs) that stops it with everything it started however this process ends, and stops
// what it left running as it ends, before the turn is free. A stop, or signal's abort, ends it too. Ctrl-C reaches it as
// itself, since a command may answer one, such as a benchmark that prints what it has: this process then waits for it.
// One word alone is a shell's line, so it can hold a pipe. → {code, began, ended}
async function runCommand(argv, dir, turn, signal) {
  const words = argv.length === 1 ? ['/bin/sh', '-c', argv[0]] : argv;
  const [command] = words;
  // The priority wrapper starts whatever it's given, so a missing command is caught here, not as the wrapper's exit.
  if (!onPath(command.includes('/') ? path.resolve(dir, command) : command)) fail(`${command} couldn't start: no program by that name can be run`);
  const wrapped = await turnArgv(words);
  const unread = (why) => console.error(`stopping the command: ${why}`);
  const env = { ...process.env, ...await turnEnv() };
  signal?.throwIfAborted();
  const began = Date.now();
  // Detached, it is no terminal's foreground group, so it can't read one.
  const { started, ended } = startKept(wrapped, { cwd: dir, env, stdio: [process.stdin.isTTY ? 'ignore' : 'inherit', 'inherit', 'inherit'], hold: holdFile(), unread });
  const interrupt = async () => { const pid = await started; try { if (pid) process.kill(-pid, 'SIGINT'); } catch { /* it has ended */ } };
  const stop = async () => { const pid = await started; if (pid) await stopAll([pid], { unread }); };
  process.on('SIGINT', interrupt);
  signal?.addEventListener('abort', stop);
  try {
    const pid = await started;
    if (pid) await turn.leads(pid);
    if (signal?.aborted) await stop();
    const { code, signal: by } = await ended.catch((e) => fail(`${words[0]} couldn't start: ${e.message}`));
    return { code: by ? 128 + os.constants.signals[by] : code, began, ended: Date.now() };
  } finally {
    signal?.removeEventListener('abort', stop);
    process.off('SIGINT', interrupt);
  }
}

// What stopped a command for new words exits with, sysexits' EX_TEMPFAIL: run it again later.
const AGAIN = 75;
// The benchmark argv in dir that waits or runs already, or null. A tool call made again once its board server restarted
// knows nothing of the run it started (mcp.mjs landers).
const sameBenchmark = async (command, dir) => [...await runningNow({ peek: true }), ...await waitingNow()].find((e) => e.kind === BENCHMARK && e.command === command && e.dir === dir) ?? null;
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
// `turn -- <command>`: argv run beside the line, once no benchmark has the turn, its output and exit code its own; this
// command's lines go to stderr. quiet: a benchmark, which holds the host's turn and runs once what is beside it has
// ended, and whose last line says whether it ran alone. now: beside a benchmark too, a
// small command, so the only one a busy host doesn't hold but one inside a turn, which is running work. New words
// for the build in dir's checkout end it, waiting or running, as they end its `board test`, and so does its task's close.
/** @param {any} site @param {string[]} argv @param {{dir?: string, quiet?: boolean, now?: boolean}} flags */
export async function runInTurn(site, argv, { dir: at = '.', quiet = false, now = false }) {
  const dir = path.resolve(at);
  const command = argv.join(' ');
  if (quiet && await insideAside()) fail('a benchmark inside another command never runs alone: run it as its own turn --quiet');
  const same = quiet && await sameBenchmark(command, dir);
  if (same) fail(`this benchmark is ${same.started ? 'running' : 'waiting'} already (${same.id}), since ${clock(same.started ?? same.queued)}, so no second one starts; its output goes to the call that started it, and turn lists it`);
  const checkout = checkoutOf(dir);
  const task = await taskOf(site, checkout);
  const watch = task.key ? watchTask(site, task.key, checkout) : null;
  const signal = watch?.signal;
  /** @param {import('../shared/refs.mjs').Said} line */
  const say = async (line) => { await task.say?.(line); console.error(spoken(line)); };
  const waiting = (place) => say(saying(place, (words) => `waiting: ${words}`));
  const waits = !now && !await inTurn();
  const eased = async () => {
    if (waits && await untilHostEases({ say: console.error, report: task.report, forced: task.forced, signal })) await say('the host eased, running its command');
  };
  let facts;
  try {
    const { code, began, ended } = await (quiet ? holdingTurn : besideTheLine)(task.name, async (turn) => {
      await eased();
      // The host can turn busy again during that wait.
      if (quiet && await turn.alone({ signal, onWait: waiting })) {
        await say('its wait is over, running its command');
        await eased();
      }
      const ran = await runCommand(argv, dir, turn, signal);
      facts = turn.facts();
      // The board counts how long the agent has been quiet from here (silence.mjs).
      if (!signal?.aborted) await task.say?.('its command ended');
      return ran;
    }, {
      site, key: task.key, first: task.first, check: true, kind: quiet ? BENCHMARK : 'command', now, command, dir, signal,
      onWait: (_, place) => waiting(place), onTurn: () => (signal?.aborted ? undefined : say(`${quiet ? 'its turn came' : 'its wait is over'}, running its command`)),
    });
    signal?.throwIfAborted();
    if (facts.stopped) throw failWith(`stopped by ${facts.stopped.by}: ${facts.stopped.why}`, code || 1);
    if (quiet) {
      const times = `${clock(began)} to ${clock(ended)}, ${span(ended - began)}`;
      console.error(facts.near?.length ? `not alone, so its numbers may be off: ${[...new Set(facts.near)].join(', ')} ran beside it (${times})` : `ran alone, ${times}`);
    }
    if (code) throw failWith(`the command exited ${code}`, code);
  } catch (e) {
    if (!signal?.aborted || e !== signal.reason) throw e;
    if (e.message === CLOSED) throw e;
    throw failWith(`${STOPPED}. They print after this command, or on your next builder progress. Take them in, then run it again.`, AGAIN);
  } finally { await watch?.end(); }
}

// The board of an entry whose name says none: one of a board's that is no task's.
/** @param {{site?: any, key?: any, board?: string}} entry */
const boardOf = ({ site, key, board }) => (site && !(key && board) ? ` on /${path.basename(site)}` : '');
/** @param {{command?: string | null}} entry */
const commandWords = ({ command }) =>(command ? `: ${command}` : '');
// `turn` alone: what holds the turn and since when, what runs beside it, then the line in its order.
export async function lineLines(now = Date.now()) {
  const running = await runningNow({ peek: true });
  const holder = holderOf(running);
  const ran = (e) => `since ${clock(e.started)} (${span(now - e.started)})${commandWords(e)}`;
  const why = (e) => (e.aside ? 'until the benchmark ends' : e.tap ? "the owner's tap" : e.yields ? 'after all other work' : e.place !== undefined ? 'placed by hand' : e.first === RANK.forced ? 'on Force run' : e.first === RANK.soft ? 'soft-bumped' : e.first ? 'bumped' : e.blocked ? 'its task is blocked' : null);
  return [
    holder ? `running: ${nameOf(holder)} (${holder.id})${boardOf(holder)}, ${ran(holder)}` : 'nothing holds the turn',
    ...running.filter((e) => e.beside).map((e) => `beside it: ${nameOf(e)}${e.id ? ` (${e.id})` : ''}${boardOf(e)}, ${ran(e)}`),
    ...(await waitingNow()).map((e, i) => `${i + 1}. ${nameOf(e)} (${e.id})${boardOf(e)}, waiting ${[span(now - e.queued), why(e)].filter(Boolean).join(', ')}${commandWords(e)}`),
  ];
}

function orchestratorOnly(name) {
  if (actorNow().role !== 'orchestrator') fail(`${name} is an orchestrator's; ask yours on the task with builder ask`);
}
// The thread line on an entry's own task, on whichever board that is.
const tell = (entry, kind, words) => entry.key && store.appendStatus(entry.site, entry.key, kind, { words });
// act(entry) on the waiting entry id under the line's lock. → what act answers
const onWaiting = (id, act) => lineLocked(async () => act(await waitingEntry(id, fail, readAudit(hubAudit()))));

// `turn move <id> --first | --before <id>`
/** @param {string} id @param {{first?: boolean, before?: string}} to */
export async function moveEntry(id, { first = false, before }) {
  orchestratorOnly('turn move');
  if (id === before) fail(`${id} can't go before itself`);
  const firstAs = (e) => (e.tap ? "is the owner's tap" : 'is on Force run');
  const refuseAside = (e) => { if (e.aside) fail(`${nameOf(e)} (${e.id}) takes no turn and waits only until a benchmark ends; turn now ${e.id} starts it beside that`); };
  const [entry, target] = await onWaiting(id, async (moving) => {
    refuseAside(moving);
    if (goesFirst(moving)) fail(`${nameOf(moving)} (${id}) ${firstAs(moving)}, which goes first already`);
    if (moving.yields) fail(`${nameOf(moving)} (${id}) goes after all other work unless the owner starts it`);
    const ahead = first ? null : await waitingEntry(before, fail, readAudit(hubAudit()));
    if (ahead) refuseAside(ahead);
    if (ahead && goesFirst(ahead)) fail(`${nameOf(ahead)} (${before}) ${firstAs(ahead)}, which nothing goes before`);
    await placeEntry(moving, ahead);
    return [moving, ahead];
  });
  const to = (home) => (target ? saying(sayEntry(target, home), (name) => `before ${name}`) : 'first in line');
  await tell(entry, 'land-moved-first', saying(to(entry.site), (where) => orchestratorDid(nameOf(entry, entry.site), `moved ${where}`)));
  return { lines: [`${nameOf(entry)} moved ${spoken(to(null))}`, ...await lineLines()] };
}

// `turn now <id>`
export async function startEntry(id) {
  orchestratorOnly('turn now');
  const entry = await onWaiting(id, (starting) => { startNow(starting); return starting; });
  await tell(entry, 'land-moved-first', orchestratorDid(nameOf(entry, entry.site), 'started now, beside the line,'));
  return { lines: [`${nameOf(entry)} starts now, beside whatever holds the turn`] };
}

// The stop of a run that isn't a `turn` command's, which also ends what the board keeps of it.
const OWN_STOP = {
  land: ({ key }) => `stop it with land stop ${key}`,
  check: ({ key }) => (key ? `stop it with agent stop ${key}` : 'it stops by itself at its time limit'),
  test: ({ key }) => (key ? `stop it with agent stop ${key}` : 'stop it in the session that runs it'),
  build: ({ key }) => (key ? 'stop it with Kill on its task' : "stop it with Kill on the board's Build sheet"),
  restart: () => 'it restarts the hub once no land is landing and no build runs beside it',
};
// `turn stop [<id>] --text <why>`: the command of the holder, or of the running entry id, ends with everything it
// started, and its task is told who and why. runner is process-tree.mjs stopAll's.
/** @param {string} why @param {{id?: string, ps?: any, [of: string]: any}} [of] */
export async function stopHolder(why, { id, ...runner } = {}) {
  orchestratorOnly('turn stop');
  const holder = await lineLocked(async () => {
    const running = await runningNow();
    const entry = id ? running.find((e) => e.id === id) : holderOf(running);
    if (!entry) return fail(id ? `nothing running has the id ${id}` : 'nothing holds the turn');
    if (OWN_STOP[entry.kind]) return fail(`${nameOf(entry)} (${entry.id}) ${entry.beside ? 'runs beside the line' : 'holds the turn'}: ${OWN_STOP[entry.kind](entry)}${boardOf(entry)}`);
    if (!entry.leader) return fail(`${nameOf(entry)} (${entry.id}) is only starting; run it again`);
    const { pid, at } = entry.leader;
    const starts = await startsBy({ ps: runner.ps ?? livePs })([pid]);
    if (!starts) return fail('ps gave no answer, so nothing was stopped; run it again');
    // A pid since reused started after the command did.
    if (!(starts.get(pid) <= at + 2000)) return fail(`${nameOf(entry)} (${entry.id}) ended already`);
    markStopped(entry, { by: 'orchestrator', why });
    return entry;
  });
  const processes = await stopAll([holder.leader.pid], runner);
  const words = (home) => `${orchestratorDid(nameOf(holder, home), 'stopped')}: ${why}`;
  await tell(holder, 'run-stopped', words(holder.site));
  return { lines: [words(null), ...pidLines(processes)] };
}

// How much of spans, each [from, to] in ms, any covers, counted once where they overlap.
function covered(spans) {
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
    if (to > end) { total += to - Math.max(from, end); end = to; }
  }
  return total;
}
const median = (sorted) => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
const DAY_MS = 86_400_000;
// `turn --report`: what the last days' records (turn-line.mjs record) and the line now say, by kind: how many ran, their
// waits, how many ran beside the line; then how long the host sat with work waiting and nothing holding the turn.
export async function reportLines(days, now = Date.now()) {
  const from = now - days * DAY_MS;
  const ms = (at) => (at === null ? null : Date.parse(at));
  const kept = readAudit(hubAudit(), { now: new Date(now) }).filter((e) => e.call === 'turn' && Date.parse(e.at) >= from)
    .map(({ inputs }) => ({ ...inputs, queued: ms(inputs.queued), started: ms(inputs.started), ended: ms(inputs.ended) }));
  const running = (await runningNow({ peek: true })).filter((e) => e.id).map((e) => ({ ...e, ended: now }));
  const waiting = (await waitingNow()).map((e) => ({ ...e, started: null, ended: now }));
  const all = [...kept, ...running, ...waiting];
  const ran = all.filter((e) => e.started !== null);
  if (!all.length) return [`nothing used the line in the last ${days} day${days === 1 ? '' : 's'}`];
  const within = (a, b) => /** @type {[number, number]} */ ([Math.max(a, from), b]);
  const held = ran.filter((e) => !e.beside).map((e) => within(e.started, e.ended));
  const waits = all.map((e) => within(e.queued, e.started ?? e.ended));
  const idle = covered([...held, ...waits]) - covered(held);
  return [
    ...[...new Set(ran.map((e) => e.kind))].sort().map((kind) => {
      const of = ran.filter((e) => e.kind === kind);
      const took = of.map((e) => e.started - e.queued).sort((a, b) => a - b);
      return `${kind}: ${of.length} ran · waited ${span(median(took))} median, ${span(took.at(-1))} longest · ${of.filter((e) => e.beside).length} beside the line`;
    }),
    `the host sat ${span(idle)} with work waiting and nothing holding the turn`,
  ];
}
