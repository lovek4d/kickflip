// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The orchestrator's stops of a card, so its session never needs a raw kill: `agent stop` stops any one run of the
// board's on the card, `item stall` stops its build and flags the card stalled, and `land stop` stops the card's land,
// each with everything it started, a detached suite too (process-tree.mjs stopAll). The first two end a rebase or CI fix
// run's hand-back with it, which tests and pushes in a process of its own
// ([A stop ends the card's hand-back too](../docs/adr/2026-12-22-1330-a-stop-ends-the-cards-hand-back-too.md)). Each marks the run so
// nothing relaunches it, writes the stop's words (stop-words.mjs stoppedWords) as a thread line, and says what it
// stopped. The owner's stop on a running agent's row is agent stop too, by BY_OWNER
// ([The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)). A bump moves the card's queued lands to its rank (owner-marks.mjs moveToRank). Each stop takes runner {ps, grace}:
// the ps that reads the process table, and the grace stopAll gives a stopped process before SIGKILL.
import path from 'node:path';
import { fail } from './checks.mjs';
import { cardName, appendMessage, appendStatus, loadToChange, parseKey } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { launchedAgents, landerSession, signalPid } from './headless.mjs';
import { earlierRun } from './earlier-run.mjs';
import { builderFile, builderFiles, closeRecord, launchedBuilds, markStalled, openRuns, pidLines, readRecord, startsBy, stopHeldMerge } from './runs.mjs';
import { bumpCard, forceItem, moveToRank } from './owner-marks.mjs';
import { ownerMessage } from './owner-words.mjs';
import { RANK } from './page-enums.mjs';
import { endStart, markStopped, openRecords, startingRecord, stopLanding } from './start-turn.mjs';
import { boardLaunched } from './card-agents.mjs';
import { builds, buildsCard, HELPER, kindOf, LANDER_AGENT, ownsBuild, plans, rowOf } from './agent-kinds.mjs';
import { endDropped } from './dropped-requests.mjs';
import { editItem } from './edit-item.mjs';
import { dropAsked, giveBack } from './stopped-brief.mjs';
import { landLock, landQueue } from './land-queue.mjs';
import { clearStoppedLand, handBacks, runningLand } from './land-marker.mjs';
import { settleLand } from './land-moves.mjs';
import { isLanding, landUnderWay, newestBuild, onlyChecked } from './land-records.mjs';
import { openLand } from './land-state.mjs';
import { BY_OWNER, orchestratorDid, stoppedWords } from './stop-words.mjs';
import { ps as livePs, startedAs } from '../hub/live.mjs';
import { stopAll } from '../shared/process-tree.mjs';

// [A stop that couldn't look stops nothing](../docs/adr/2026-12-25-0543-a-stop-that-couldnt-look-stops-nothing.md)
// Each stop looks for its processes before it changes anything, and refuses with this when ps gives no answer.
const NO_PS = 'ps gave no answer, so nothing was stopped; run it again';
// A second look at the card's agents, for one whose start named its process since the first look, which found those in
// found: with no answer now, those stand.
const lookAgain = (agents, found) => agents ?? (found.length ? found : fail(NO_PS));
// A pid as headless.mjs signalPid gives it, refused while whose it is can't be read.
const known = (pid) => (pid === undefined ? fail(NO_PS) : pid);
// runner for a stop whose record is changed already, so it can't be refused: when the process table can't be read, each
// leader's own process group stops, and unread gets the words that say so (process-tree.mjs stopAll).
const unrefused = (runner) => {
  const unread = [];
  return { unread, runner: { ...runner, unread: (why) => unread.push(why) } };
};

// A stall reason that names something to wait for (a quiet host, a landing task) is a block until a condition.
const WAIT_CONDITION = /\bwaiting\b|\bwait(s)? (for|until|on)\b|\buntil\b|\bonce (the|it|a|all|they|its)\b/i;

const stoppedLines = (ref, words, stopped) => [`${ref}: ${words}`, ...pidLines(stopped)];
// What a stop's words add when it ended a hand-back: a push it had sent by then stays on the pull request.
const HAND_BACK_WORDS = ', with its tests and push; a push already sent stays sent';

// The processes of card's hand-backs, each leading its lander's group (lander.mjs), so stopAll takes them as it takes an
// agent. A pid since reused started after its mark.
async function handBackPids(ref, runner) {
  const marks = await handBacks(ref);
  const started = await startsBy(runner)(marks.map((m) => m.pid));
  if (!started) fail(NO_PS);
  return marks.filter((m) => started.get(m.pid) <= m.at + 2000).map((m) => m.pid);
}

// Stops the run still going that the card's waiting resume waits on, or whose build is being checked (earlier-run.mjs):
// a stop of the check leaves its record open, which a process still up would read as running. It goes before the
// resume's mark does, so a stop that fails here leaves the mark and can be run again. → the processes it stopped, or
// null when none ran
async function stopEarlierRun(site, key, runner) {
  const record = await readRecord(await builderFile(site, key));
  const { item } = await loadToChange(site, key);
  const earlier = record?.rerun || item.resume_waits || openLand(item)?.state === 'checking' ? await earlierRun(record, runner) : null;
  if (earlier === undefined) fail(NO_PS);
  return earlier ? stopAll([earlier], runner) : null;
}

// The card's land, while its build is only being checked (onlyChecked), or null.
async function checkedLand(site, key) {
  const { source, item } = await readItem(site, key);
  const records = (await Promise.all((await builderFiles(source.dir, item.id)).map(readRecord))).filter(Boolean);
  const land = openLand(item);
  return onlyChecked(land, records) ? land : null;
}

// The check of the card's build, while the build is only being checked: {state, its land's, checking until a resume takes
// it over; pid of the check's process, the land pass's, which holds the card's lander claim, null while none runs}. Read
// before a stop releases that claim. The land is read again after the claim, which by then may be the one of a land
// started once the check passed. → or null when the build isn't
async function runningCheck(site, key, runner) {
  if (!await checkedLand(site, key)) return null;
  const pid = known(await landerSession(site, key, { own: true, starts: startsBy(runner) }));
  const land = await checkedLand(site, key);
  return land && { state: land.state, pid };
}

// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// Ends check (runningCheck), which fails no land: the card's build reads stopped, unless the stop of a waiting resume has
// already ended it so, and the check's process stops. → the processes it stopped
async function endCheck(site, key, check, runner, by) {
  await stopLanding(site, key, 'wait', by);
  return check.pid ? stopAll([check.pid], runner) : [];
}

// Whether a stop of the card's build stops a land: its land runs, or handing, its hand-backs, which push, does.
const stopsLand = async (site, key, handing) => handing.length > 0 || isLanding((await readItem(site, key)).item);

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// Marks the card's run (build or land) stopped, so nothing relaunches it, stops the processes leading leaders with
// everything they started (process-tree.mjs stopAll), and writes words as a thread line. → the processes it stopped
async function stopProcess(site, key, run, leaders, runner, by, words = stoppedWords(run, by)) {
  await markStopped(site, key, run, { by });
  const processes = leaders.length ? await stopAll(leaders, runner) : [];
  await settleLand(site, key);
  await appendStatus(site, key, 'run-stopped', { words });
  return processes;
}

const notOurs = (ref, name) => fail(`${ref}'s ${name} wasn't launched by the board, so it isn't the board's to stop; stop it in its own session`);
// Refuses a stop of a card's build with no agent or hand-back of the board's running, unless an open build record is one
// the board would launch again (a held launch, a pause, a process that died): that stop marks it.
async function refuseIdle(site, key, ref) {
  const running = (await openRecords(site, key)).filter(buildsCard);
  if (running.some((r) => boardLaunched(r) && !r.stopped)) return;
  if (running.length && !running.some(boardLaunched)) notOurs(ref, 'builder');
  fail(`${ref}'s builder isn't running`);
}

/** @typedef {{name: string, record: import('./stored.d.ts').RunRecord}} Run */
// The card's item file entry and its run records (all), each with its agent's name, and of those its open runs and the
// paused planners, which would resume (planner-resume.mjs).
/** @returns {Promise<{item: any, all: Run[], runs: Run[], waits: boolean}>} waits: whether a build of the card's waits to resume */
async function runsOf(site, key) {
  const { source, item } = await readItem(site, key);
  const { id } = parseKey(key);
  const all = await Promise.all((await builderFiles(source.dir, id)).map(async (file) => ({ name: path.basename(file, '.json').slice(id.length + 1) || 'main', record: await readRecord(file) })));
  return { item, all, runs: all.filter(({ record }) => record?.started && (!record.done || record.pause) && !record.stopped), waits: Boolean(item.resume_waits) || all.some(({ record }) => record?.rerun) };
}
// What a stop calls a run: a skill's is the /name the owner typed, and a helper's has its own.
const wordsFor = ({ name, record }) => (record.brief?.skill ? `/${record.brief.skill}` : record.kind === HELPER ? `helper ${name}` : rowOf(record, name).name);
const listed = (key, runs) => runs.map((run) => `agent stop ${key} --agent ${run.name} (${wordsFor(run)})`).join(', ');

// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// `agent stop`: the board's run on the card stops with everything it started, whatever its kind, and the runs beside it go
// on. The card's build is one run whichever record it is on, its start, resume and hand-back included (stopBuild). With
// several running the orchestrator's stops none and names each, for agent, the name of the one to stop. The owner's, by
// BY_OWNER, names its run by its record's start, started, from the run's row in the thread. → {lines}
/** @param {string} site @param {string} key @param {{agent?: string, started?: string, by?: string, ps?: any, grace?: number}} [options] */
export async function stopAgent(site, key, { agent, started, by, ...runner } = {}) {
  const ref = await cardName(site, key);
  if (by === BY_OWNER) return stopStarted(site, key, ref, started, { by, ...runner });
  const { runs, waits } = await runsOf(site, key);
  const beside = runs.filter(({ record }) => !buildsCard(record));
  const ours = beside.filter(({ record }) => boardLaunched(record));
  const named = beside.find(({ name }) => name === agent);
  if (named) return ours.includes(named) ? stopRun(site, key, ref, named, runner) : notOurs(ref, wordsFor(named));
  if (ownsBuild(agent)) return stopBuild(site, key, runner);
  const [build] = runs.filter(({ record }) => buildsCard(record) && boardLaunched(record));
  const coming = build || waits || (await handBacks(ref)).length || startingRecord(await builderFile(site, key)) || known(await landerSession(site, key, { starts: startsBy(runner) }));
  const running = [...(coming ? [build ?? { name: 'main', record: /** @type {any} */ ({}) }] : []), ...ours];
  if (agent !== undefined) fail(`${ref} has no agent ${agent} running${running.length ? `: stop one with ${listed(key, running)}` : ''}`);
  if (running.length > 1) fail(`${ref} has several agents running, so say which to stop: ${listed(key, running)}`);
  if (ours.length) return stopRun(site, key, ref, ours[0], runner);
  if (!coming && beside.length) notOurs(ref, wordsFor(beside[0]));
  return stopBuild(site, key, runner);
}

// The stop of the run whose record started at started. The row of the card's newest build runs on past its record, while
// it waits to resume, hands back or its land is under way, and then the stop ends that.
async function stopStarted(site, key, ref, started, options) {
  const { item, all, runs, waits } = await runsOf(site, key);
  const run = runs.find(({ record }) => record.started === started);
  if (run && !boardLaunched(run.record)) notOurs(ref, wordsFor(run));
  if (run && !buildsCard(run.record)) return stopRun(site, key, ref, run, options);
  if (run || startingRecord(await builderFile(site, key))?.started === started) return stopBuild(site, key, options);
  if (newestBuild(all.map(({ record }) => record))?.started === started) {
    if (waits || (await handBacks(ref)).length) return stopBuild(site, key, options);
    if (landUnderWay(item)) return stopLand(site, key, options);
  }
  fail(`${ref} has no agent running from then: it has just ended`);
}

// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// The owner's stop of every agent planning the card, for their Start: its briefs and Visual requests go first, so nothing
// launches from them meanwhile, then each of its planners' runs stops, a skill's and a paused one's too. One that ended by
// itself meanwhile is no fault.
/** @param {string} site @param {string} key @param {{ps?: any, grace?: number}} [runner] */
export async function stopPlanners(site, key, runner = {}) {
  const ref = await cardName(site, key);
  const planning = async () => (await runsOf(site, key)).runs.filter(({ record }) => plans(record));
  if (!await startsBy(runner)((await planning()).map(({ record }) => record.session?.pid).filter(Boolean))) fail(NO_PS);
  const dropped = await editItem(site, key, (item) => {
    const briefs = item.briefs ?? [];
    delete item.briefs;
    delete item.visual_requests;
    return briefs;
  });
  await endDropped(site, key, dropped, 'owner-stop');
  await Promise.all((await planning()).map((run) => stopRun(site, key, ref, run, { by: BY_OWNER, ...runner }).catch(async (e) => {
    const { record } = (await runsOf(site, key)).all.find(({ name }) => name === run.name);
    if (!record.done || record.stopped) throw e;
  })));
}

// Stops a run that isn't the card's build, a planner's or a helper's. Its record closes first, marked stopped, so the pass
// that finds its process gone writes no line of its own and a launch still to come finds it over (start-turn.mjs
// launchEnded). A planner the orchestrator briefs hands its request back (stopped-brief.mjs) before its processes stop, so
// a command that ends partway loses none, or after the owner's stop drops it, and its spawner's agent wait reads that a
// helper was stopped. ps is asked once for its process: with no answer nothing is stopped.
/** @param {string} site @param {string} key @param {string} ref @param {Run} run @param {{by?: string, ps?: any, grace?: number}} options */
async function stopRun(site, key, ref, { name, record }, { by, ...runner }) {
  const { pid = null, at = null } = record.session ?? {};
  const leaders = (await launchedAgents([{ pid, at }], { starts: startsBy(runner) }) ?? fail(NO_PS)).map((a) => a.pid);
  const called = wordsFor({ name, record });
  const words = stoppedWords(called, by, record.brief?.skill || record.kind === HELPER ? called : undefined);
  const file = await closeRecord(site, key, { agent: name, stopped: called, by, exited: record.kind === HELPER });
  if (!(await readRecord(file))?.stopped) fail(`${ref}'s ${called} has just ended`);
  // The owner's skill was never the orchestrator's to brief.
  const briefed = rowOf(record, name).owed && !record.brief?.skill;
  const owed = briefed && by !== BY_OWNER;
  if (owed) await giveBack(site, key, /** @type {any} */ (record.brief));
  else if (briefed) await dropAsked(site, key, record);
  const { unread, runner: sure } = unrefused(runner);
  const processes = leaders.length ? await stopAll(leaders, sure) : [];
  await appendStatus(site, key, 'run-stopped', { words });
  const lines = [...stoppedLines(ref, words, processes), ...unread];
  return { lines: owed ? [...lines, `what it was asked is yours again: brief it again with item_brief ${key} --kind ${kindOf(record)}, or answer it in the thread`] : lines };
}

// The stop of the card's build: its board-launched builder, lander or rebase run stops with every process under it, and
// its hand-back, marked so nothing relaunches it, with the stop's words as a thread line. A build whose builder hasn't
// run yet ends where its start is, one waiting to resume loses its earlier run, still going (stopEarlierRun), then its
// mark (start-turn.mjs endStart), and a lander's session that hasn't checked in stops with its land failed. runner
// {ps, grace} is process-tree.mjs stopAll's. → {lines}
/** @param {string} site @param {string} key @param {{by?: string, ps?: any, grace?: number}} [options] */
export async function stopBuild(site, key, { by, ...runner } = {}) {
  const ref = await cardName(site, key);
  const handing = await handBackPids(ref, runner);
  const found = await launchedBuilds(site, key, runner) ?? fail(NO_PS);
  const check = await runningCheck(site, key, runner);
  const earlier = await stopEarlierRun(site, key, runner);
  const ended =handing.length ? null : await endStart(site, key, by);
  if (ended === 'start') return { lines: stoppedLines(ref, `${stoppedWords('build', by)} before its builder ran`, []) };
  if (ended === 'resume' || (check?.state === 'checking' && !found.length && !handing.length)) {
    const { unread, runner: sure } = unrefused(runner);
    const processes = [...(earlier ?? []), ...(check ? await endCheck(site, key, check, sure, by) : [])];
    clearStoppedLand(ref, processes.map((p) => p.pid));
    const resume = ended === 'resume' ? `: its waiting resume${earlier ? ' and its last run, still going' : ''}` : '';
    const words = `${stoppedWords('build', by)}${resume}`;
    await appendStatus(site, key, 'run-stopped', { words });
    return { lines: [...stoppedLines(ref, words, processes), ...unread] };
  }
  const [agent] = lookAgain(await launchedBuilds(site, key, runner), found);
  const { unread, runner: sure } = unrefused(runner);
  if (!agent && !handing.length) {
    const lander = known(await landerSession(site, key, { starts: startsBy(runner) }));
    if (lander) {
      const stopped = await stopLandProcess(site, key, { pid: lander }, sure, by);
      await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land', by) });
      return { lines: [...stoppedLines(ref, stoppedWords('land', by), stopped), ...unread] };
    }
    await refuseIdle(site, key, ref);
  }
  const run = await stopsLand(site, key, handing) ? 'land' : 'build';
  const words = `${stoppedWords(run, by)}${handing.length ? HAND_BACK_WORDS : ''}`;
  const processes = [...(earlier ?? []), ...await stopProcess(site, key, run, [...(agent ? [agent.pid] : []), ...handing], sure, by, words)];
  clearStoppedLand(ref, processes.map((p) => p.pid));
  return { lines: [...stoppedLines(ref, words, processes), ...unread] };
}

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
// The orchestrator's stall of a card it can't restart (item stall): the card is flagged with the reason, each open build
// record is marked stopped so nothing relaunches it (the card keeps its slot), and its board-launched build stops as agent
// stop (stopBuild) stops it, its helpers with it, a build whose builder never ran going back to Todo, where the pull leaves
// a stalled card. A run already gone, or one a session runs, has nothing the board can stop. Its worktree stays. → its lines
export async function stallCard(site, key, reason, runner = {}) {
  const ref = await cardName(site, key);
  if (WAIT_CONDITION.test(reason ?? '')) fail(`${ref}: "${reason}" is a wait for a condition, which waits on nobody: use item set ${ref} --blocked-until "<condition>". stall is for a stuck task you can't restart`);
  const handing = await handBackPids(ref, runner);
  const agentsNow = async () => launchedAgents((await openRuns(site, key)).filter(builds), { starts: startsBy(runner) });
  const found = await agentsNow() ?? fail(NO_PS);
  const land = found.length || handing.length ? null : runningLand(ref);
  const ownLand = land && !land.merge && await stillRuns(land, runner) && await pgidOf(land.pid, runner) === land.pid;
  const check = await runningCheck(site, key, runner);
  const earlier = await stopEarlierRun(site, key, runner);
  const words = await markStalled(site, key, reason);
  if (!handing.length) await endStart(site, key);
  const agents = lookAgain(await agentsNow(), found);
  await markStopped(site, key, await stopsLand(site, key, handing) ? 'land' : 'build', { helpers: true });
  const { unread, runner: sure } = unrefused(runner);
  const lander = agents.length || handing.length ? null : await landerSession(site, key, { starts: startsBy(runner) });
  // The record is changed already, so this stop can't be refused.
  if (lander === undefined) unread.push("ps gave no answer, so its lander wasn't signalled");
  const leaders = [...agents.map((a) => a.pid), ...handing];
  const processes = leaders.length ? await stopAll(leaders, sure)
    : check ? await endCheck(site, key, check, sure)
    : lander ? await stopLandProcess(site, key, { pid: lander }, sure)
    : ownLand ? await stopLandProcess(site, key, land, sure) : [];
  clearStoppedLand(ref, processes.map((p) => p.pid));
  await settleLand(site, key, undefined, { what: 'stalled' });
  await appendMessage(site, key, { text: `stalled by orchestrator: ${words}` });
  return { lines: [`${ref} stalled: ${words}`, ...pidLines([...(earlier ?? []), ...processes]), ...unread] };
}

// pid's process group, or null once pid no longer runs.
/** @param {number} pid @param {{ps?: any}} runner @returns {Promise<number | null>} */
const pgidOf = async (pid, { ps = livePs }) => Number((await ps(['-o', 'pgid=', '-p', String(pid)]) ?? fail(NO_PS)).trim()) || null;
// Whether the process of land, a landing marker, is still the one that wrote it (hub/live.mjs startedAs).
const stillRuns = async (land, runner) => await startedAs(land, startsBy(runner)) ?? fail(NO_PS);

// Stops the land process the land pass started (land-pass.mjs startLand). The land is stored as failed first, so no pass
// finds it stopped and lands it again. → the processes it stopped
/** @param {string} site @param {string} key @param {{pid: number}} land @param {any} runner @param {string} [by] */
async function stopLandProcess(site, key, land, runner, by) {
  await stopLanding(site, key, 'land', by);
  return stopAll([land.pid], runner);
}
// The owner's stop of a land under way that no marked land runs: its check, whose process the land pass started, or its
// wait for its turn. A check stopped is no failed land, and its build reads stopped. → {lines}
async function stopLandUnderWay(site, key, ref, runner, by) {
  const pid = known(await signalPid(site, key, LANDER_AGENT, { starts: startsBy(runner) }));
  const earlier = openLand((await readItem(site, key)).item)?.state === 'checking' ? await stopEarlierRun(site, key, runner) : null;
  const { unread, runner: sure } = unrefused(runner);
  const checked = await stopLanding(site, key, 'land', by);
  const processes = [...(earlier ?? []), ...(pid ? await stopAll([pid], sure) : [])];
  clearStoppedLand(ref, processes.map((p) => p.pid));
  const words = stoppedWords(checked ? 'build' : 'land', by);
  await appendStatus(site, key, 'run-stopped', { words });
  return { lines: [...stoppedLines(ref, words, processes), ...unread] };
}

// The land pass's land process stops, its land failed until the orchestrator restarts it; a land run by the card's
// headless builder or lander stops that agent whole, since its done would otherwise be run again; the land a held card's
// Merge tap started stops alone, and the card's Merge shows again.
/** @param {string} site @param {string} key @param {{by?: string, ps?: any, grace?: number}} [options] */
export async function stopLand(site, key, { by, ...runner } = {}) {
  const ref = await cardName(site, key);
  const land = runningLand(ref);
  if (!land || !await stillRuns(land, runner)) return by === BY_OWNER ? stopLandUnderWay(site, key, ref, runner, by) : fail(`${ref} has no land running`);
  if ((await landLock())?.pid === land.pid) fail(`${ref} is fast-forwarding main now; it can't be stopped partway`);
  const group = await pgidOf(land.pid, runner);
  const agent = (await launchedBuilds(site, key, runner) ?? fail(NO_PS)).find((a) => a.pid === group);
  const { unread, runner: sure } = unrefused(runner);
  let processes;
  if (agent) processes = await stopProcess(site, key, 'land', [agent.pid], sure, by);
  else if (land.merge && group === land.pid) {
    await stopHeldMerge(site, key, by);
    processes = await stopAll([land.pid], sure);
    await settleLand(site, key);
    await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land', by) });
  } else if (group === land.pid) {
    processes = await stopLandProcess(site, key, land, sure, by);
    await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land', by) });
  } else fail(`${ref}'s land runs in a session the board didn't launch; stop it in that session`);
  clearStoppedLand(ref, processes.map((p) => p.pid));
  return { lines: [...stoppedLines(ref, stoppedWords('land', by), processes), ...unread] };
}

// The orchestrator's Force run on the card, on or off, at the owner's words in the message event quote names.
export async function force(site, key, { quote, off }) {
  await ownerMessage(site, quote, '--quote');
  const ref = await cardName(site, key);
  if (!await forceItem(site, key, !off, { who: 'claude' })) fail(off ? `${ref} isn't on Force run` : `${ref} is already on Force run or is done`);
  return { lines: [`${ref}: Force run ${off ? 'off' : 'on'}`] };
}

// The orchestrator's bump: the board's bump of the card, and its place in the land queue.
export async function bump(site, key) {
  const ref = await cardName(site, key);
  await bumpCard(site, key);
  const moved = await moveToRank(site, key);
  if (moved) await appendStatus(site, key, 'land-moved-first', { words: orchestratorDid('land', 'moved first') });
  return { lines: [`${ref} bumped${moved ? ': its land moved first' : ''}`] };
}

// The host's land queue, one line each: the land running, then the waiting ones in their order.
export async function queueLines() {
  const queue = await landQueue();
  if (!queue.length) return { lines: ['no land queued'] };
  const waiting = queue.filter((q) => !q.running);
  const mark = ({ first }) => (first === RANK.forced ? ' (Force run)' : first === RANK.soft ? ' (soft-bumped)' : first ? ' (bumped)' : '');
  return { lines: [...queue.filter((q) => q.running).map((q) => `${q.card} landing now`), ...waiting.map((q, i) => `${i + 1}. ${q.card}${mark(q)}`)] };
}
