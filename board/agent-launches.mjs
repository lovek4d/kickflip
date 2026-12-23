// The board's launches of the agents that aren't its builds: a planner as its card's work, an agent beside that work and
// a helper, from a brief, the queue, a request, or a record whose launch is still due. runs.mjs tick and start call them.
// [An agent a failed read kept from launching stays due](../docs/adr/2026-12-23-0157-an-agent-a-failed-read-kept-from-launching-stays-due.md):
// a failed read is thrown through each launch here to leaveDue; any other failure gives the agent up.
import { HELPER, kindNow, runsBeside, VISUAL } from './agent-kinds.mjs';
import { neverLaunched } from './briefs-due.mjs';
import { appendHold, appendStatus, shownCard } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { launchBuilder, underClaim } from './headless.mjs';
import { launchOf, startBeside, startPlanner } from './planner-runs.mjs';
import { briefOn, dropBrief, restoreBrief } from './questions.mjs';
import { dropQueued, queuePlanner } from './run-files.mjs';
import { abandonPlanner, builderFile, heldNow, heldOn, readRecord, startHelper } from './runs.mjs';
import { helperWorktree } from './worktree.mjs';
import { pauseReasonFor, readUsageGate } from '../shared/usage-gate.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';

// Runs launch, an agent's on card key. One a failed read stopped says nothing on the card and marks the pass refused, for
// the minute's check to bring in the next: what it launches from (its brief, its queue entry, its request or its opened
// record) still stands, so it is due there again.
export async function leaveDue(key, io, pass, launch) {
  try { await launch(); } catch (e) {
    if (!isFailedRead(e)) throw e;
    pass.refused = true;
    io.log({ call: 'agent-launch', key, result: 'failed', reason: `It is tried again at the next check: ${e.message}`, inputs: {} });
  }
}

// The thread line of an agent of kind, a helper's its name, that couldn't start or launch, for error.
/** @returns {[string, any]} */
const failedLine = (kind, name, error) => (kind === HELPER ? ['helper-failed', { name, error }] : ['planner-failed', { kind: kind === VISUAL ? 'visual agent' : kind, error }]);

// Launches started, the agent whose record is open. One that can't launch leaves a thread line and its record closed.
// → launchBuilder's answer, or null when it was given up
async function launchOpened(site, started, io, claim) {
  try { return await launchBuilder(site, started, /** @type {any} */ ({ claim, launch: io.launch })); } catch (e) {
    if (isFailedRead(e)) throw e;
    await abandonPlanner(site, started.key, failedLine(started.kind, started.agent, e.message), started.agent);
    return null;
  }
}

// Whether an agent of kind goes beside the work on the card now (agent-kinds.mjs runsBeside).
export const goesBeside = async (site, key, kind) => runsBeside(kind, await shownCard(site, key));

// A planner, kind grill or prototype, opens on the card from its written brief, or from kept, the briefs entry of the
// run a Block stopped, and launches headless in the board's repo (startPlanner), unless an agent already works
// on it. One that can't start or launch leaves a thread line and its record closed. One due while the board's launches
// are held waits in queued-planners.json, with a thread line saying so, and launches when the hold lifts
// (launchQueuedPlanners); another of the same kind on the card replaces it. Only a pause holds it: a busy host holds
// no planner (docs/adr/2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md).
// (docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md)
// It opens under its launch claim, where its queue entry (queuedKey, when it has one) drops too, once its record holds
// what the entry kept. Refused, or stopped by a failed read, its written brief or queue entry stays due, and a kept brief
// with neither is queued.
export async function launchPlanner(site, key, kind, kept, io, pass, queuedKey = null) {
  const gate = readUsageGate({ dir: site });
  if (await heldOn(gate, site, key, 'claude', true)) {
    pass.held = true;
    await queuePlanner(site, key, kind, kept ? { kept } : {});
    io.log({ call: 'planner-queued', key, result: kind, reason: pauseReasonFor(gate, 'claude'), inputs: { kind, gate } });
    await appendHold(site, key, 'planner-held', { kind });
    return;
  }
  const keepDue = async () => { if (kept && !queuedKey) await queuePlanner(site, key, kind, { kept }); };
  let won = false;
  try {
    await underClaim(site, key, 'main', async (claim) => {
      won = true;
      let started;
      try { started = await startPlanner(site, key, kind, kept); } catch (e) {
        if (isFailedRead(e)) await keepDue();
        else if (queuedKey) await dropQueued(site, queuedKey);
        throw e;
      }
      if (queuedKey) await dropQueued(site, queuedKey);
      return started && launchOpened(site, started, io, claim);
    });
  } catch (e) {
    if (isFailedRead(e) || !(e instanceof BoardError)) throw e;
    await appendStatus(site, key, ...failedLine(kind, 'main', e.message));
  }
  if (won) return;
  pass.refused = true;
  io.log({ call: 'planner', key, result: 'claimed elsewhere', reason: 'Another process holds its launch claim.', inputs: { kind } });
  await keepDue();
}

// An agent beside the card's work (agent-kinds.mjs runsBeside), headless in the board's repo
// (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md, startBeside). One that can't
// start or launch leaves a thread line and its record, if any, closed.
export async function launchBeside(site, key, kind, io) {
  try {
    const started = await startBeside(site, key, kind);
    if (started) await launchOpened(site, started, io);
  } catch (e) {
    if (isFailedRead(e) || !(e instanceof BoardError)) throw e;
    await appendStatus(site, key, ...failedLine(kind, null, e.message));
  }
}

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A requested helper (name) opens its record (startHelper), one that writes in its own worktree off the card's
// branch, and launches headless. One that can't start or launch leaves a thread line and its record closed, which its
// spawner's agent wait reports.
export async function launchHelper(site, key, name, io) {
  try {
    const started = await startHelper(site, key, name, (opts) => helperWorktree(site, key.split('/')[1], name, opts));
    if (!started) return;
    io.log({ call: 'helper', key, result: 'launching', reason: 'A helper was asked for and pullOf let it launch.', inputs: { name, model: started.model, worktree: started.worktree } });
    await launchOpened(site, started, io);
  } catch (e) {
    if (isFailedRead(e) || !(e instanceof BoardError)) throw e;
    await abandonPlanner(site, key, failedLine(HELPER, name, e.message), name);
  }
}

// Launches the agent name on the card from its record, opened by a start whose launch was never made (briefs-due.mjs
// unlaunched). The record is read again under the launch claim, so one that launched meanwhile isn't launched twice. A
// brief the start left on the card, which the record holds, comes off it.
export async function launchUnlaunched(site, { key, name }, io, pass) {
  let won = false;
  await underClaim(site, key, name, async (claim) => {
    won = true;
    /** @type {any} */
    const record = await readRecord(await builderFile(site, key, undefined, name));
    if (!record || !neverLaunched(record)) return null;
    const kind = kindNow(record.kind);
    if (kind === HELPER) return launchOpened(site, { key, kind, model: record.model, agent: name, task: record.task, writes: record.writes, worktree: record.worktree?.path ?? null }, io, claim);
    if ((await briefOn(site, key, kind))?.brief.at === record.brief.brief.at) await dropBrief(site, key, kind);
    return launchOpened(site, { ...launchOf(key, kind, record.model, record.brief), agent: name }, io, claim);
  });
  if (!won) pass.refused = true;
  io.log({ call: 'agent-launch', key, result: won ? 'launching' : 'claimed elsewhere', reason: 'Its record was open and its launch never made.', inputs: { name } });
}

// The planners launchPlanner queued during a hold (due, launchesDue's planner entries), the bumped cards' first, then
// oldest asked first, each once, until a launch is held again.
export async function launchQueuedPlanners(site, due, io, pass) {
  for (const d of due) {
    const { queuedKey, key, agent: kind, kept } = d;
    if (await heldNow(site, pass, d)) return;
    io.log({ call: 'planner-queued', key, result: 'launching', reason: 'What it waited on has lifted.', inputs: { kind } });
    await leaveDue(key, io, pass, async () => {
      // A planner queued on a Todo card that has started since goes beside its build.
      if (await goesBeside(site, key, kind)) {
        await dropQueued(site, queuedKey);
        await restoreBrief(site, key, kept);
      } else await launchPlanner(site, key, kind, kept, io, pass, queuedKey);
    });
    io.stale();
  }
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// Each agent due from a written brief (due, launchesDue's brief entries), the bumped cards' first, launches: a Todo card's
// planner, or an agent beside whatever else runs on the card, so an agent's finish, which changes its record, brings in the
// card's next brief. Passes on a site run one at a time, and the starts read the card again, so a brief opens one record
// however stale items is.
const briefsPasses = new Map();
export function launchBriefs(site, due, io, pass) {
  const next = (briefsPasses.get(site) ?? Promise.resolve()).then(() => launchBriefed(site, due, io, pass));
  briefsPasses.set(site, next.catch(() => {}));
  return next;
}
async function launchBriefed(site, due, io, pass) {
  for (const d of due) {
    const { key, agent: kind } = d;
    if (await heldNow(site, pass, d)) return;
    io.stale();
    await leaveDue(key, io, pass, async () => {
      if (await goesBeside(site, key, kind)) await launchBeside(site, key, kind, io);
      else await launchPlanner(site, key, kind, null, io, pass);
    });
  }
}
