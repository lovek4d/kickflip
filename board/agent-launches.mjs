// The board's launches of the agents that aren't its builds: a planner as its card's work, an agent beside that work and
// a helper, from a brief, the queue, a request, or a record whose launch is still due. runs.mjs tick and start call them.
// [One launch attempt decides what a start that didn't launch leaves](../docs/adr/2026-12-23-1636-one-launch-attempt-decides-what-a-start-that-didnt-launch-leaves.md):
// each is one attemptLaunch. What it launches from (its brief, its queue entry, its request or its opened record) stands
// until its record has opened, so one that is still due needs nothing put back; one that can't start or launch is given
// up, with a thread line and its record, if any, closed.
import { HELPER, kindNow, rowOf, runsBeside } from './agent-kinds.mjs';
import { neverLaunched } from './briefs-due.mjs';
import { appendHold, appendStatus, shownCard } from './cards.mjs';
import { launchRun } from './headless.mjs';
import { attemptLaunch, leaveDue } from './launch-attempt.mjs';
import { launchOf, startBeside, startPlanner } from './planner-runs.mjs';
import { briefOn, dropBrief, restoreBrief } from './questions.mjs';
import { dropQueued, queuePlanner } from './run-files.mjs';
import { abandonPlanner, builderFile, heldNow, readRecord, startHelper } from './runs.mjs';
import { helperWorktree } from './worktree.mjs';

// The thread line of an agent of kind, a helper's its name, that couldn't start or launch, for error.
/** @returns {[string, any]} */
const failedLine = (kind, name, error) => (kind === HELPER ? ['helper-failed', { name, error }] : ['planner-failed', { kind: rowOf({ kind }).name, error }]);

// How every agent here launches once its record is open, and is given up: attemptLaunch's launch and failed.
const opened = (site, io) => ({
  launch: (started, claim) => launchRun(site, started, /** @type {any} */ ({ claim, launch: io.launch })),
  failed: (e, started) => abandonPlanner(site, started.key, failedLine(started.kind, started.agent, e.message), started.agent),
});

// Whether an agent of kind, skill for the owner's, goes beside the work on the card now (agent-kinds.mjs runsBeside).
export const goesBeside = async (site, key, kind, skill = false) => runsBeside(kind, await shownCard(site, key), skill);

// A planner, kind grill or prototype, opens on the card from its written brief, or from kept, the briefs entry of the
// run a Block stopped, and launches headless in the board's repo (startPlanner), unless an agent already works
// on it. One that can't start or launch leaves a thread line and its record closed. One due while the board's launches
// are held waits in queued-planners.json, with a thread line saying so, and launches when the hold lifts
// (launchQueuedPlanners); another of the same kind on the card replaces it. Only a pause holds it: a busy host holds
// no planner (docs/adr/2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md).
// (docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md)
// It opens under its launch claim, where its queue entry (queuedKey, when it has one) drops too, once its record holds
// what the entry kept. Still due before its record opened, its written brief or queue entry stands, and a kept brief with
// neither is queued.
export async function launchPlanner(site, key, kind, kept, io, pass, queuedKey = null) {
  const dropEntry = async () => { if (queuedKey) await dropQueued(site, queuedKey); };
  await attemptLaunch(site, {
    ...opened(site, io),
    key,
    planner: true,
    claimed: true,
    entry: { call: 'planner', reason: queuedKey ? 'What it waited on has lifted.' : 'Its brief is due.', inputs: { kind } },
    open: async () => {
      const started = await startPlanner(site, key, kind, kept);
      // An agent already works on the card.
      if (!started) await dropEntry();
      return started;
    },
    opened: dropEntry,
    says: queuedKey ? () => 'launched' : undefined,
    due: async (why, started) => {
      if (why === 'held') await appendHold(site, key, 'planner-held', { kind });
      if (!started && !queuedKey && (kept || why === 'held')) await queuePlanner(site, key, kind, kept ? { kept } : {});
    },
    refused: async (e) => {
      await dropEntry();
      await appendStatus(site, key, ...failedLine(kind, 'main', e.message));
    },
  }, io, pass);
}

// An agent beside the card's work (agent-kinds.mjs runsBeside), headless in the board's repo
// (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md, startBeside). Its launch claim is named
// for its brief, which its open reads, so its launch takes it. skill: the reader is one running the owner's skill.
export const launchBeside = (site, key, kind, io, pass, skill = false) => attemptLaunch(site, {
  ...opened(site, io),
  key,
  planner: true,
  entry: { call: 'planner', reason: 'Its brief is due beside the work.', inputs: { kind, ...(skill ? { skill } : {}) } },
  open: () => startBeside(site, key, kind, skill),
  refused: (e) => appendStatus(site, key, ...failedLine(kind, null, e.message)),
}, io, pass);

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A requested helper (name) opens its record (startHelper), one that writes in its own worktree off the card's
// branch, and launches headless. One given up has its record closed, which its spawner's agent wait reports.
export const launchHelper = (site, key, name, io, pass) => attemptLaunch(site, {
  ...opened(site, io),
  key,
  agent: name,
  entry: { call: 'helper', reason: 'A helper was asked for.', inputs: { name } },
  says: () => 'launched',
  open: () => startHelper(site, key, name, (opts) => helperWorktree(site, key.split('/')[1], name, opts)),
  refused: (e) => abandonPlanner(site, key, failedLine(HELPER, name, e.message), name),
}, io, pass);

// Launches the agent name on the card from its record, opened by a start whose launch was never made (briefs-due.mjs
// unlaunched). The record is read again under the launch claim, so one that launched meanwhile isn't launched twice. A
// brief the start left on the card, which the record holds, comes off it.
export const launchUnlaunched = (site, { key, name, planner }, io, pass) => attemptLaunch(site, {
  ...opened(site, io),
  key,
  agent: name,
  planner,
  claimed: true,
  entry: { call: 'agent-launch', reason: 'Its record was open and its launch never made.', inputs: { name } },
  says: () => 'launched',
  open: async () => {
    /** @type {any} */
    const record = await readRecord(await builderFile(site, key, undefined, name));
    if (!record || !neverLaunched(record)) return null;
    const kind = kindNow(record.kind);
    if (kind === HELPER) return { key, kind, model: record.model, agent: name, task: record.task, writes: record.writes, worktree: record.worktree?.path ?? null };
    const skill = Boolean(record.brief.skill);
    if ((await briefOn(site, key, kind, skill))?.brief.at === record.brief.brief.at) await dropBrief(site, key, kind, skill);
    return { ...launchOf(key, kind, record.model, record.brief), agent: name };
  },
}, io, pass);

// The planners launchPlanner queued during a hold (due, launchesDue's planner entries), the bumped cards' first, then
// oldest asked first, each once, until a launch is held again.
export async function launchQueuedPlanners(site, due, io, pass) {
  for (const d of due) {
    const { queuedKey, key, agent: kind, kept } = d;
    if (await heldNow(site, pass, d)) return;
    io.stale();
    await leaveDue(key, io, pass, async () => {
      // A planner queued on a Todo card that has started since goes beside its build.
      if (await goesBeside(site, key, kind, Boolean(kept?.skill))) {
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
    const { key, agent: kind, skill } = d;
    if (await heldNow(site, pass, d)) return;
    io.stale();
    await leaveDue(key, io, pass, async () => {
      if (await goesBeside(site, key, kind, skill)) await launchBeside(site, key, kind, io, pass, skill);
      else await launchPlanner(site, key, kind, null, io, pass);
    });
  }
}
