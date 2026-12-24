// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The orchestrator's stops of a card, so its session never needs a raw kill: `builder stop` stops the card's
// board-launched run, `item stall` stops it and flags the card stalled, and `land stop` stops the card's land, each with
// everything it started, a detached suite too (process-tree.mjs stopAll). The first two end a rebase or CI fix run's
// hand-back with it, which tests and pushes in a process of its own
// ([A stop ends the card's hand-back too](../docs/adr/2026-12-22-1330-a-stop-ends-the-cards-hand-back-too.md)). Each marks the card so
// nothing relaunches the run, writes the stop's words (domain.mjs stoppedWords) as a thread line, and says what it
// stopped. A bump moves the card's queued lands first (land-queue.mjs moveQueuedLand). Each stop takes runner {ps, grace}:
// the ps that reads the process table, and the grace stopAll gives a stopped process before SIGKILL.
import { BoardError } from './checks.mjs';
import { cardName, appendMessage, appendStatus } from './cards.mjs';
import { landerSession } from './headless.mjs';
import { earlierRun } from './earlier-run.mjs';
import { builderFile, bumpCard, isLanding, launchedBuilds, markStalled, pidLines, readRecord, startsBy, stopHeldMerge } from './runs.mjs';
import { boardLaunched, endStart, markStopped, openRecords } from './start-turn.mjs';
import { builds } from './agent-kinds.mjs';
import { landLock, landQueue, moveQueuedLand } from './land-queue.mjs';
import { clearStoppedLand, handBacks, runningLand } from './land-marker.mjs';
import { landTo, settledLand, settleLand } from './land-moves.mjs';
import { orchestratorDid, stoppedWords } from './domain.mjs';
import { ps as livePs } from '../hub/live.mjs';
import { stopAll } from '../shared/process-tree.mjs';

const fail = (msg) => { throw new BoardError(msg); };
const NO_ANSWER = 'ps gave no answer, so nothing was stopped; run it again';

// A stall reason that names something to wait for (a quiet host, a landing task) is a block until a condition.
const WAIT_CONDITION = /\bwaiting\b|\bwait(s)? (for|until|on)\b|\buntil\b|\bonce (the|it|a|all|they|its)\b/i;

const stoppedLines = (ref, words, stopped) => [`${ref}: ${words}`, ...pidLines(stopped)];
// What a stop's words add when it ended a hand-back: a push it had sent by then stays on the pull request.
const HAND_BACK_WORDS = ', with its tests and push; a push already sent stays sent';

// The processes of card's hand-backs, each leading its lander's group (lander.mjs), so stopAll takes them as it takes an
// agent. A pid since reused started after its mark.
function handBackPids(ref, runner) {
  const marks = handBacks(ref);
  const started = startsBy(runner)(marks.map((m) => m.pid));
  if (!started) fail(NO_ANSWER);
  return marks.filter((m) => started.get(m.pid) <= m.at + 2000).map((m) => m.pid);
}

// Stops the run still going that the card's waiting resume waits on (earlier-run.mjs). It goes before the resume's mark
// does, so a stop that fails here leaves the mark and can be run again. → the processes it stopped, or null when none ran
async function stopEarlierRun(site, key, runner) {
  const record = await readRecord(await builderFile(site, key));
  const earlier = record?.rerun ? earlierRun(record, runner) : null;
  if (earlier === undefined) fail(NO_ANSWER);
  return earlier ? stopAll([earlier], runner) : null;
}

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// Marks the card's run (build or land) stopped, so nothing relaunches it, stops the processes leading leaders with
// everything they started (process-tree.mjs stopAll), and writes words as a thread line. → the processes it stopped
async function stopProcess(site, key, run, leaders, runner, words = stoppedWords(run)) {
  await markStopped(site, key, run);
  const processes = await stopAll(leaders, runner);
  await settleLand(site, key);
  await appendStatus(site, key, 'run-stopped', { words });
  return processes;
}

// Refuses a stop of a card with no agent or hand-back of the board's running, unless an open build record is one the
// board would launch again (a held launch, a pause, a process that died): that stop marks it.
async function refuseIdle(site, key, ref) {
  const open = await openRecords(site, key);
  const running = open.filter(builds);
  if (running.some((r) => boardLaunched(r) && !r.stopped)) return;
  if (!running.length && open.length) fail(`${ref} has a ${open[0].kind} planner running, not a build; builder stop stops builds, landers and rebase runs`);
  if (running.length && !running.some(boardLaunched)) fail(`${ref}'s builder wasn't launched by the board, so it isn't the board's to stop; stop it in its own session`);
  fail(`${ref}'s builder isn't running`);
}

// The orchestrator's `builder stop`: the card's board-launched builder, lander or rebase run stops with every process
// under it, and its hand-back, marked so nothing relaunches it, with the stop's words as a thread line. A build whose
// builder hasn't run yet ends where its start is, one waiting to resume loses its earlier run, still going
// (stopEarlierRun), then its mark (start-turn.mjs endStart), and a lander's session that hasn't checked in stops with its land failed. runner {ps, grace} is
// process-tree.mjs stopAll's. → {lines}
export async function stopBuild(site, key, runner = {}) {
  const ref = await cardName(site, key);
  const handing = handBackPids(ref, runner);
  const earlier = await stopEarlierRun(site, key, runner);
  const ended = handing.length ? null : await endStart(site, key);
  if (ended === 'start') return { lines: stoppedLines(ref, `${stoppedWords('build')} before its builder ran`, []) };
  if (ended === 'resume') {
    const words = `${stoppedWords('build')}: its waiting resume${earlier ? ' and its last run, still going' : ''}`;
    await appendStatus(site, key, 'run-stopped', { words });
    return { lines: stoppedLines(ref, words, earlier ?? []) };
  }
  const [agent] = await launchedBuilds(site, key, runner);
  if (!agent && !handing.length) {
    const lander = await landerSession(site, key);
    if (lander) {
      const stopped = await stopLandProcess(site, key, { pid: lander }, runner);
      await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land') });
      return { lines: stoppedLines(ref, stoppedWords('land'), stopped) };
    }
    await refuseIdle(site, key, ref);
  }
  const run = await isLanding(site, key) ? 'land' : 'build';
  const words = `${stoppedWords(run)}${handing.length ? HAND_BACK_WORDS : ''}`;
  const processes = [...(earlier ?? []), ...await stopProcess(site, key, run, [...(agent ? [agent.pid] : []), ...handing], runner, words)];
  clearStoppedLand(ref, processes.map((p) => p.pid));
  return { lines: stoppedLines(ref, words, processes) };
}

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
// The orchestrator's stall of a card it can't restart (item stall): the card is flagged with the reason, each open build
// record is marked stopped so nothing relaunches it (the card keeps its slot), and its board-launched run stops as builder stop
// (runs.mjs stop) stops it, a build whose builder never ran going back to Todo, where the pull leaves a stalled card. A
// run already gone, or one a session runs, has nothing the board can stop. Its worktree stays. → its lines
export async function stallCard(site, key, reason, runner = {}) {
  const ref = await cardName(site, key);
  if (WAIT_CONDITION.test(reason ?? '')) fail(`${ref}: "${reason}" is a wait for a condition, which waits on nobody: use item set ${ref} --blocked-until "<condition>". stall is for a stuck task you can't restart`);
  const handing = handBackPids(ref, runner);
  const earlier = await stopEarlierRun(site, key, runner);
  const words = await markStalled(site, key, reason);
  if (!handing.length) await endStart(site, key);
  await markStopped(site, key, await isLanding(site, key) ? 'land' : 'build');
  const agent = (await launchedBuilds(site, key, runner))[0];
  const lander = agent || handing.length ? null : await landerSession(site, key);
  const leaders = [...(agent ? [agent.pid] : []), ...handing];
  const land = runningLand(ref);
  const processes = leaders.length ? await stopAll(leaders, runner)
    : lander ? await stopLandProcess(site, key, { pid: lander }, runner)
    : land && !land.merge && startedAs(land, runner) && pgidOf(land.pid, runner) === land.pid ? await stopLandProcess(site, key, land, runner) : [];
  clearStoppedLand(ref, processes.map((p) => p.pid));
  // A failed land stays failed: settled as its verified build's, the next pass would land it again.
  if ((await settledLand(site, key))?.state !== 'failed') await settleLand(site, key);
  await appendMessage(site, key, { text: `stalled by orchestrator: ${words}` });
  return { lines: [`${ref} stalled: ${words}`, ...pidLines([...(earlier ?? []), ...processes])] };
}

const pgidOf = (pid, { ps = livePs }) => Number(ps(['-o', 'pgid=', '-p', String(pid)])?.trim()) || null;
// Whether the process of land, a landing marker, is still the one that wrote it: a pid since reused started after.
const startedAs = (land, runner) => startsBy(runner)([land.pid])?.get(land.pid) <= Date.parse(land.at) + 2000;

// Stops the land process the land pass started (land-pass.mjs startLand). The land is stored as failed first, so no pass
// finds it stopped and lands it again. → the processes it stopped
async function stopLandProcess(site, key, land, runner) {
  await landTo(site, key, 'failed', { reason: 'its land was stopped' });
  return stopAll([land.pid], runner);
}

// The land pass's land process stops, its land failed until the orchestrator restarts it; a land run by the card's
// headless builder or lander stops that agent whole, since its done would otherwise be run again; the land a held card's
// Merge tap started stops alone, and the card's Merge shows again.
export async function stopLand(site, key, runner = {}) {
  const ref = await cardName(site, key);
  const land = runningLand(ref);
  if (!land || !startedAs(land, runner)) fail(`${ref} has no land running`);
  if (landLock()?.pid === land.pid) fail(`${ref} is fast-forwarding main now; it can't be stopped partway`);
  const group = pgidOf(land.pid, runner);
  const agent = (await launchedBuilds(site, key, runner)).find((a) => a.pid === group);
  let processes;
  if (agent) processes = await stopProcess(site, key, 'land', [agent.pid], runner);
  else if (land.merge && group === land.pid) {
    await stopHeldMerge(site, key);
    processes = await stopAll([land.pid], runner);
    await settleLand(site, key);
    await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land') });
  } else if (group === land.pid) {
    processes = await stopLandProcess(site, key, land, runner);
    await appendStatus(site, key, 'run-stopped', { words: stoppedWords('land') });
  } else fail(`${ref}'s land runs in a session the board didn't launch; stop it in that session`);
  clearStoppedLand(ref, processes.map((p) => p.pid));
  return { lines: stoppedLines(ref, stoppedWords('land'), processes) };
}

// The orchestrator's bump: the board's bump of the card, and its place in the land queue.
export async function bump(site, key) {
  const ref = await cardName(site, key);
  await bumpCard(site, key);
  const moved = moveQueuedLand(site, key, true);
  if (moved) await appendStatus(site, key, 'land-moved-first', { words: orchestratorDid('land', 'moved first') });
  return { lines: [`${ref} bumped${moved ? ': its land moved first' : ''}`] };
}

// The host's land queue, one line each: the land running, then the waiting ones in their order.
export function queueLines() {
  const queue = landQueue();
  if (!queue.length) return { lines: ['no land queued'] };
  const waiting = queue.filter((q) => !q.running);
  return { lines: [...queue.filter((q) => q.running).map((q) => `${q.card} landing now`), ...waiting.map((q, i) => `${i + 1}. ${q.card}${q.first ? ' (bumped)' : ''}`)] };
}
