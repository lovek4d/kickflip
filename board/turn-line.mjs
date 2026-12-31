// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
// The host's one line for heavy work, whichever board's: a land's tests, the nightly suite's, a Build and a benchmark
// (turn.mjs) each hold the one turn while they run (holdingTurn), and so does the hub's restart for new
// code, until the hub ends (../hub/auto-restarts.mjs restartInLine). An agent's own tests and its `turn` commands go
// beside the line (aside): they hold no turn and wait only while a benchmark has it. Each entry is a file in
// ~/.claude/kickflip/landtest.queue while it waits and in landtest.running while it runs, named
// <asked ms>-<count>-<pid>. It names a hold (shared/hold.mjs), which its process has, and the keeper of what it runs
// too, so the system says whether it is alive, and one that isn't counts for nothing. land-queue.mjs queuedAsks orders the line.
// An entry reads the line and takes the turn under one lock (landtest.lock), so two at its head can't both take it.
// A run beside the line (aside, or now) is in landtest.running too, marked beside, and holds nothing back but a
// benchmark that has just taken its turn (alone).
// An entry that has the turn holds the Mac from idle sleep until it ends (../hub/awake.mjs holdAwake).
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { priorityArgv } from './background.mjs';
import { LINE, goesFirst, kickflipDir, lineMoved, living, movedFile, queueDir, queuedAsks, readTicket, takeTurn, ticketName, ticketPid, untilGone, writeTicket } from './land-queue.mjs';
import { pastLimitWaits } from './test-limits.mjs';
import { holdAwake } from '../hub/awake.mjs';
import { samePath } from '../hub/boards.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { audit, hubAudit } from '../shared/audit.mjs';
import { withHold } from '../shared/hold.mjs';
import { readTestsNormalPriority } from '../shared/hub-settings.mjs';
import { ordinal } from '../shared/ordinal.mjs';
import { saying, spoken } from '../shared/refs.mjs';
import { boardTitle, whose } from './task-ref.mjs';

// What each kind of entry is, after "T-9's". A benchmark is the one kind that what runs beside the line waits for.
const WORK = { land: 'tests', check: 'tests', test: 'tests', build: 'build', benchmark: 'benchmark', command: 'command' };
export const BENCHMARK = 'benchmark';
const workOf = ({ kind }) => WORK[kind] ?? 'tests';
// asked orders an entry, a land's from when the land was asked for; queued is when it joined this line. hold is what says
// it is alive; an entry of an older kickflip has none, and may name its keeper's pid instead (land-queue.mjs living).
// board is the title of the board at site.
/** @typedef {{ticket?: string, id: string, card: string, kind: string, site: any, key: any, board?: string, asked: number, queued: number, started?: number, beside?: boolean, behind?: string[], near?: string[], tap?: boolean, tapped?: number, yields?: boolean, place?: number, first?: any, now?: boolean, aside?: boolean, command?: string | null, dir?: string | null, leader?: {pid: number, at: number}, hold?: string, keeper?: number, stopped?: {by: string, why: string}}} Entry */
// An entry as the board at home says it, another board's task in it a stored ref (shared/refs.mjs Said), and as plain
// words, where that task reads by its board's name; with no home, as outside every board, every task does.
/** @param {Entry} entry @param {any} [home] */
export const sayEntry = (entry, home) => (entry.kind === 'restart' ? 'Hub restart, for new code' : saying(whose(entry, home), (name) => `${name}'s ${workOf(entry)}`));
/** @param {Entry} entry @param {any} [home] */
export const nameOf = (entry, home) => spoken(sayEntry(entry, home));
// Where an entry stands in the line, place counting from 1, and what is right ahead of it.
export const placeWords = (place, after) => `${place === 1 ? 'next' : `${ordinal(place)} in line`}, after ${after}`;
// What a job of the task key on the board at site calls the entry it waits on: its task's other job is "its own", as
// the words are read on that task's card.
// [A task's own job ahead goes by "its own"](../docs/adr/2026-12-30-2132-a-tasks-own-job-ahead-goes-by-its-own.md)
/** @param {Entry} ahead @param {any} site @param {any} key */
const sayAhead = (ahead, site, key) => (key && ahead.key === key && samePath(ahead.site, site) ? `its own ${workOf(ahead)}` : sayEntry(ahead, site));

const titled = (site) => (site ? { board: boardTitle(site) } : {});
const runningDir = () => path.join(kickflipDir(), 'landtest.running');
/** @template T @param {() => T} fn */
export const lineLocked = (fn) => withFileLock(path.join(kickflipDir(), LINE), async () => fn(), { timeout: Infinity });

// A command inside a turn never waits for one, or it would wait for itself. The turn is known in this process by
// `inside`, and in the processes it starts by MARK in their environment (turnEnv). A mark counts only while the run it
// names holds a turn under this HOME: a server that outlives its build, or a test's own HOME, is in no turn.
const inside = new AsyncLocalStorage();
const MARK = 'KICKFLIP_TURN';
// → {ticket, entry} of the run this is inside of, or null
async function runInside() {
  const ticket = inside.getStore() ?? process.env[MARK];
  const entry = ticket ? readTicket(runningDir(), path.basename(ticket)) : {};
  return entry.card && await living(entry, ticketPid(ticket)) ? { ticket, entry } : null;
}
/** @type {AsyncLocalStorage<import('../shared/hold.mjs').Hold>} */
const holds = new AsyncLocalStorage();
// entry(name) run with a hold of its own, the name its entry in the line gives.
/** @template T @param {(name: string) => Promise<T>} entry */
const onHold = (entry) => withHold((hold) => holds.run(hold, () => entry(hold.name)));
// The open file of the hold of the entry this is called from, for the keeper of what it starts (kept.mjs) to hold on by,
// or null outside one and once it has ended.
export const holdFile = () => holds.getStore()?.fd ?? null;
export const inTurn = async () => await runInside() !== null;
// Whether this is inside a run beside the line, which holds no turn a benchmark could run alone in.
export const insideAside = async () => Boolean((await runInside())?.entry.aside);
// argv wrapped as what takes the turn is started: at Hub settings' Builds and test suites priority (background.mjs
// priorityArgv), bare inside a Codex builder, which was launched at it.
// [Background or normal covers every agent and all heavy work](../docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md)
/** @param {string[]} argv */
export const turnArgv = (argv) => priorityArgv(argv, { normal: readTestsNormalPriority(), atLaunchPriority: process.env.KICKFLIP_TEST_AT_LAUNCH_PRIORITY === '1' });
/** @returns {Promise<Record<string, string>>} */
export const turnEnv = async () => { const run = await runInside(); return run ? { [MARK]: run.ticket } : {}; };

// One audit line for each entry that ran, or left the line without running, on the hub's audit log (`turn --report`).
const iso = (ms) => new Date(ms).toISOString();
/** @param {Entry} entry @param {string} [how] */
function record(entry, how) {
  const { id, card, kind, site, key, board, queued, started, beside = false, behind = [], command = null } = entry;
  const result = how ?? (beside ? 'ran beside the line' : 'ran');
  audit(hubAudit(), { call: 'turn', key: undefined, result, reason: `${nameOf(entry)}${behind.length ? `, behind ${behind.join(', ')}` : ''}.`,
    inputs: { id, card, kind, site, task: key, board, command, behind, beside, queued: iso(queued), started: started ? iso(started) : null, ended: iso(Date.now()) } });
}

// The runs now, the holder and any beside it. One that has ended without leaving, killed or crashed, is recorded and
// dropped as it is read, once the keeper that is still stopping its command (kept.mjs) has ended too. So read it under
// the lock (lineLocked) but where a glance is enough (peek).
/** @returns {Promise<(Entry & {ticket: string})[]>} */
export async function runningNow({ peek = false } = {}) {
  let names = [];
  try { names = fs.readdirSync(runningDir()).filter((t) => !t.endsWith('.tmp')).sort(); } catch {}
  const entries = names.map((ticket) => readTicket(runningDir(), ticket));
  const lives = await Promise.all(entries.map((entry, i) => living(entry, ticketPid(names[i]))));
  return names.flatMap((ticket, i) => {
    const entry = entries[i];
    if (lives[i]) return [{ ...entry, ticket }];
    if (peek) return [];
    fs.rmSync(path.join(runningDir(), ticket), { force: true });
    if (entry.id) record(entry, 'its process died');
    return [];
  });
}
const change = ({ ticket, ...entry }, more) => writeTicket(runningDir(), ticket, { ...entry, ...more });
export const waitingNow = () => /** @type {Promise<(Entry & {ticket: string})[]>} */ (queuedAsks(LINE));
export const holderOf = (running) => running.find((e) => !e.beside) ?? null;

// The benchmarks among running are told what started beside them, and entry, when it is one, what it starts beside.
function noteNear(entry, running) {
  for (const other of running) if (other.kind === BENCHMARK) change(other, { near: [...(other.near ?? []), nameOf(entry, other.site)] });
  return entry.kind === BENCHMARK ? { near: running.map((e) => nameOf(e, entry.site)) } : {};
}

/** @typedef {{leads: (pid: number) => Promise<void>, alone: (of?: {signal?: AbortSignal, onWait?: (words: any) => any, ms?: number}) => Promise<boolean>, facts: () => {near?: string[], stopped?: {by: string, why: string}}}} Turn
 *  a run's own entry: leads records the process that leads what it runs, which `turn stop` ends; alone waits, once it
 *  has the turn, for what runs beside it to end, → whether it had to; facts reads what
 *  was written on it since: what ran beside it, and who stopped it */

// How long a benchmark that has its turn waits for what runs beside the line, which new commands wait behind meanwhile.
export const ALONE_MS = 10 * 60_000;
// Waits until nothing runs beside the entry ticket, which holds the turn, or until ms have passed: what still runs then
// is near it. onWait(words) is told the first of what it waits for, again as that changes. An entry started beside the line itself
// (turn now) waits for nothing. → whether it had to wait
/** @param {string} ticket @param {{signal?: AbortSignal, onWait?: (words: any) => any, ms?: number}} [of] */
async function untilAlone(ticket, { signal, onWait, ms = ALONE_MS } = {}) {
  if (readTicket(runningDir(), ticket).beside) return false;
  const late = AbortSignal.timeout(ms);
  const ends = signal ? AbortSignal.any([late, signal]) : late;
  let said = null;
  for (;;) {
    signal?.throwIfAborted();
    const left = await lineLocked(async () => {
      const running = await runningNow();
      const own = running.find((e) => e.ticket === ticket);
      const others = running.filter((e) => e.ticket !== ticket);
      if (others.length && !late.aborted) return others;
      change(own, { near: others.map((e) => nameOf(e, own.site)) });
      return null;
    });
    if (!left) return said !== null;
    const { site, key } = readTicket(runningDir(), ticket);
    const words = saying(sayAhead(left[0], site, key), (name) => `until ${name} ends`);
    if (spoken(words) !== said) { said = spoken(words); await onWait?.(words); }
    await untilGone(left.map((e) => path.join(runningDir(), e.ticket)), { signal: ends });
  }
}

// fn(turn) run holding the host's turn; inside a turn already, at once.
// card names whose it is, site and key the board and task it is for. kind is one of WORK. tap: the owner's tap on Build;
// first: the task's rank (public/ui-order.js rankOf); check: no land's; blocked: its task is blocked, all of which order it (queuedAsks). now:
// it runs at once beside whatever holds the turn, or takes a free one. aside: it runs beside the line, whoever has the
// turn, once no benchmark does. onWait(card, words) is told of each wait: who is
// right ahead, and its place in words as the board at site says it (shared/refs.mjs Said), again each time either
// changes; onTurn once the wait is over. An entry whose
// signal aborts leaves the line, throwing the signal's reason; one that has the turn keeps it until fn ends.
// onYield: given for work that goes after everything else and gives its turn up to it (yielding). id: the entry's own, for
// a caller that may tap it later (tapEntry).
/** @typedef {{onWait?: any, onTurn?: any, onYield?: () => void, id?: string, asked?: number, site?: any, key?: any, first?: any, check?: boolean, blocked?: boolean, kind?: string, tap?: boolean, now?: boolean, aside?: boolean, command?: string | null, dir?: string | null, signal?: AbortSignal}} Ask */
/** @param {string} card @param {(turn: Turn) => any} fn @param {Ask} [ask] */
export async function holdingTurn(card, fn, ask) {
  // Named before anything is awaited, so entries made at once keep their order.
  const asked = ask?.asked ?? Date.now();
  const ticket = ticketName(asked);
  if (await inTurn()) return fn({ leads: async () => {}, alone: async () => false, facts: () => ({}) });
  return onHold((hold) => takingTurn(hold, ticket, card, fn, { ...ask, asked }));
}
export const entryId = () => randomUUID().slice(0, 4);
// [The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)
// Calls onYield on each look at the line, at every move of it, that finds other work waiting behind the run of ticket, for
// as long as that run yields and until signal aborts. What starts beside the line waits for nothing, and two that yield
// leave each other be; a run beside the line holds nothing back.
/** @param {string} ticket @param {() => void} onYield @param {AbortSignal} signal */
async function yielding(ticket, onYield, signal) {
  const file = path.join(runningDir(), ticket);
  while (!signal.aborted) {
    if (!readTicket(runningDir(), ticket).yields) return;
    const waiting = (await waitingNow()).some((e) => !e.yields && !e.now && !e.aside);
    if (waiting && !signal.aborted && !readTicket(runningDir(), ticket).beside) onYield();
    await untilGone([movedFile(), file], { signal });
  }
}
// Makes the entry id the owner's tap, waiting or running: it yields to nothing from then on, and one that waits goes
// among the owner's taps, as tapped now. One that has ended is left be.
/** @param {string} id */
export const tapEntry = (id) => lineLocked(async () => {
  const tapped = { tap: true, tapped: Date.now(), yields: false, blocked: false };
  const running = (await runningNow()).find((e) => e.id === id);
  if (running) change(running, tapped);
  const waiting = (await waitingNow()).find((e) => e.id === id);
  if (waiting) { const { ticket, ...content } = waiting; writeTicket(queueDir(LINE), ticket, { ...content, ...tapped }); }
  lineMoved();
});
/** @param {string} hold the entry's @param {string} ticket @param {string} card @param {(turn: Turn) => any} fn @param {Ask} ask */
async function takingTurn(hold, ticket, card, fn, { onWait, onTurn, onYield, id = entryId(), asked, site = null, key = null, first = 0, check = false, blocked = false, kind = check ? 'check' : 'land', tap = false, now = false, aside = false, command = null, dir = null, signal }) {
  const queue = queueDir(LINE);
  fs.mkdirSync(queue, { recursive: true });
  fs.mkdirSync(runningDir(), { recursive: true });
  const yields = Boolean(onYield);
  // One that yields is written blocked too: a process of an older kickflip still waiting in the line knows no yields, and
  // puts it last by that.
  const entry = { id, card, kind, site, key, ...titled(site), asked, queued: Date.now(), first, check, blocked: blocked || yields, tap, yields, now, aside, command, dir, hold };
  writeTicket(queue, ticket, entry);
  lineMoved();
  let behind = null;
  let ran = null;
  // Starts it, → null, or {next, file, place}: the entry right ahead and the file whose end may let this one start. place
  // is null beside the line, where next is the benchmark it waits for.
  const claim = async () => {
    const all = await waitingNow();
    const mine = all.findIndex((a) => a.ticket === ticket);
    const { ticket: _, ...me } = all[mine];
    const running = await runningNow();
    const holder = me.aside ? running.find((e) => e.kind === BENCHMARK) : holderOf(running);
    const ahead = me.aside ? [] : all.slice(0, mine);
    behind ??= [...(holder ? [holder] : []), ...ahead].map((e) => nameOf(e));
    if (!me.now && ahead.length) return { next: ahead.at(-1), file: path.join(queue, ahead.at(-1).ticket), place: mine + 1 };
    if (!me.now && holder) return { next: holder, file: path.join(runningDir(), holder.ticket), place: me.aside ? null : 1 };
    ran = { ...me, behind, started: Date.now(), beside: Boolean(me.aside || holder) };
    writeTicket(runningDir(), ticket, { ...ran, ...noteNear(me, running) });
    if (!ran.beside) takeTurn(LINE, all[mine]);
    fs.rmSync(path.join(queue, ticket), { force: true });
    lineMoved();
    return null;
  };
  let said = null;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const wait = await lineLocked(claim);
      if (!wait) break;
      const words = saying(sayAhead(wait.next, site, key), (name) => (wait.place === null ? `until ${name} ends` : placeWords(wait.place, name)));
      // The line may have moved while onWait ran, before any file of it was watched, so it is read again.
      if (spoken(words) !== said) { said = spoken(words); await onWait?.(wait.next.card, words); continue; }
      await untilGone([wait.file, path.join(queue, ticket), movedFile()], { signal });
    }
  } catch (e) {
    // Under the lock, as a move or a bump writes the file it read there, which would bring this one back.
    await lineLocked(() => fs.rmSync(path.join(queue, ticket), { force: true }));
    lineMoved();
    record({ ...entry, behind: behind ?? [] }, 'left the line');
    throw e;
  } finally {
    if (said) await onTurn?.();
  }
  const own = () => /** @type {Entry} */ (readTicket(runningDir(), ticket));
  const release = holdAwake();
  const over = new AbortController();
  // Watched from outside the turn, so what onYield starts waits for a turn of its own.
  if (onYield) yielding(ticket, onYield, over.signal).catch((e) => console.error(`the line: ${nameOf(entry)} can't see what waits: ${e.message}`));
  try {
    return await inside.run(ticket, () => fn({
      leads: (pid) => lineLocked(() => change({ ...own(), ticket }, { leader: { pid, at: Date.now() } })),
      alone: (of) => untilAlone(ticket, of),
      facts: own,
    }));
  } finally {
    over.abort();
    release();
    await lineLocked(() => fs.rmSync(path.join(runningDir(), ticket), { force: true }));
    record(ran);
  }
}

// The turn held until release is called, for a run that starts in one call and ends in another (../hub/try.mjs launch).
// ask is holdingTurn's, but onWait is told each place as plain words.
// → {env: what its processes' environment takes, release: → a promise that settles once the turn is free}
/** @param {string} card @param {Parameters<typeof holdingTurn>[2]} ask @returns {Promise<{env: Record<string, string>, release: () => Promise<void>}>} */
export const heldTurn = (card, ask) => new Promise((resolve, reject) => {
  /** @type {Promise<void>} */
  const held = holdingTurn(card, async () => {
    const env = await turnEnv();
    return new Promise((/** @type {(value?: any) => void} */ free) => { resolve({ env, release: () => { free(); return held; } }); });
  }, { ...ask, onWait: (who, place) => ask?.onWait?.(who, spoken(place)) });
  held.catch(reject);
});

// fn(turn) run beside the line, for an agent's own tests and its `turn` commands: holdingTurn, holding no turn.
/** @param {string} card @param {(turn: Turn) => any} fn @param {Ask} [ask] */
export const besideTheLine = (card, fn, ask) => holdingTurn(card, fn, { kind: 'test', check: true, ...ask, aside: true });

// The entry id waits as, or a refusal by fail naming what became of it, such as "T-9's tests (4f2a) ended already".
/** @param {string} id @param {(message: string) => never} fail @param {any[]} log the hub's audit */
export async function waitingEntry(id, fail, log) {
  const entry = (await waitingNow()).find((e) => e.id === id);
  if (entry) return entry;
  const running = (await runningNow({ peek: true })).find((e) => e.id === id);
  if (running) return fail(`${nameOf(running)} (${id}) is running already`);
  const ended = log.findLast((e) => e.call === 'turn' && e.inputs.id === id);
  return fail(ended ? `${nameOf(ended.inputs)} (${id}) ended already` : `nothing in the line has the id ${id}`);
}

// Puts entry right before target, or first with none, and keeps it there until it runs: each entry up to it is placed
// where it stands now, so no bump or board's turn changes that part of the line. Those that go first (land-queue.mjs
// goesFirst) stay ahead. Run under the lock.
export async function placeEntry(entry, target) {
  const rest = (await waitingNow()).filter((e) => !goesFirst(e) && !e.aside && e.ticket !== entry.ticket);
  const at = target ? rest.findIndex((e) => e.ticket === target.ticket) : 0;
  const upTo = [...rest.slice(0, at), entry];
  const last = Math.max(upTo.length, rest.findLastIndex((e) => e.place !== undefined) + 2);
  [...upTo, ...rest.slice(at)].slice(0, last).forEach(({ ticket, ...content }, place) => writeTicket(queueDir(LINE), ticket, { ...content, place }));
  lineMoved();
}
// Starts entry beside whatever holds the turn. Run under the lock.
export function startNow({ ticket, ...content }) {
  writeTicket(queueDir(LINE), ticket, { ...content, now: true });
}
// Marks the running entry stopped, for the command that runs it to say. Run under the lock.
export const markStopped = (entry, stopped) => change(entry, { stopped });

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// How long a task's entry waits before its board's orchestrator is told, once.
export const LONG_WAIT_MS = 30 * 60_000;
/** @param {string} site @param {any[]} items */
const longWaits = async (site, items, now = Date.now()) => (await waitingNow()).flatMap((entry, i) => {
  if (!entry.key || !samePath(entry.site, site) || now - entry.queued < LONG_WAIT_MS) return [];
  const item = items.find((it) => it.key === entry.key);
  return [{ key: entry.key, ref: item?.ref ?? entry.card, title: item?.title ?? entry.card, kind: 'turn', since: iso(entry.queued + LONG_WAIT_MS), picked: null, bumpedAt: item?.bumpedAt || null,
    next: `Its ${WORK[entry.kind]} (${entry.id}) waited over 30 minutes ${entry.aside ? 'for a benchmark to end' : `for the host's turn, ${ordinal(i + 1)} in line`}. \`turn\` shows the line; leave it, or use ${entry.aside ? 'turn now' : 'turn move, turn now'} or turn stop` }];
});
// {<key>: true} of the cards of the board at site with a command of their agents waiting or running in the line, or a land
// in the land queue: what a quiet agent waits on (silence.mjs). The owner's Build of a card is no agent's.
/** @param {string} site @returns {Promise<Record<string, true>>} */
export async function cardsInLine(site) {
  const entries = (await Promise.all([waitingNow(), runningNow({ peek: true }), queuedAsks('land')])).flat();
  return Object.fromEntries(entries.filter((e) => e.key && e.kind !== 'build' && samePath(e.site, site)).map((e) => [e.key, true]));
}
// [A closing task stops its tests](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// How long a close waits for what its task still has in the line: its tests look for the close every second, then end.
const CLEAR_MS = 8000;
// Waits until the line holds nothing of the card key, waiting or running, but the owner's Build, which its close doesn't
// stop, or until ms have passed. → null, or what is still there, in words: "its tests were still running"
/** @param {string} site @param {string} key @param {number} [ms] */
export async function lineCleared(site, key, ms = CLEAR_MS) {
  const late = AbortSignal.timeout(ms);
  for (;;) {
    // The waiting first: an entry that takes its turn meanwhile is in the running ones.
    const waiting = (await waitingNow()).map((entry) => ({ entry, dir: queueDir(LINE) }));
    const running = (await runningNow({ peek: true })).map((entry) => ({ entry, dir: runningDir() }));
    const left = [...waiting, ...running].filter(({ entry }) => entry.key === key && entry.kind !== 'build' && samePath(entry.site, site));
    if (!left.length) return null;
    if (late.aborted) { const work = workOf(left[0].entry); return `its ${work} ${work === 'tests' ? 'were' : 'was'} still running`; }
    await untilGone(left.map(({ entry, dir }) => path.join(dir, entry.ticket)), { signal: late });
  }
}
// What the line owes the orchestrator of the board at site, whose built items are given: its runs past their time limit,
// which hold the turn, then its long waits.
/** @param {string} site @param {any[]} items */
export const lineWaits = async (site, items) => [...pastLimitWaits(site, items), ...await longWaits(site, items)];
