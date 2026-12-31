// [One launch attempt decides what a start that didn't launch leaves](../docs/adr/2026-12-23-1636-one-launch-attempt-decides-what-a-start-that-didnt-launch-leaves.md)
// One try at launching an agent, for every kind the board launches but a land (land-pass.mjs): what the try came to,
// and whether the launch is still due after it. Each kind says only how it opens, launches and saves, and what it leaves.
import { BoardError } from './checks.mjs';
import { launchedPid, underClaim } from './headless.mjs';
import { holdError } from './held-starts.mjs';
import { gateOn } from './owner-marks.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';
import { heldFor, pauseReasonFor, readUsageGate } from '../shared/usage-gate.mjs';

// Why a launch answered ended (headless.mjs launchClaimed), for the audit log.
export const ENDED_FIRST = 'Its run was stopped or closed before its agent was up.';

// Runs launch, an agent's on card key. One a failed read stopped says nothing on the card and marks the pass refused, for
// the minute's check to bring in the next: what it launches from still stands, so it is due there again.
export async function leaveDue(key, io, pass, launch) {
  try { await launch(); } catch (e) {
    if (!isFailedRead(e)) throw e;
    pass.refused = true;
    io.log({ call: 'agent-launch', key, result: 'failed', reason: `It is tried again at the next check: ${e.message}`, inputs: {} });
  }
}

// The last failure of each launch that is tried again, {at, said: whether the card's line says so}, by its site, card,
// call and the run it is of. Cleared once it launches.
const failures = new Map();

/**
 * What a kind of launch gives attemptLaunch.
 * @typedef {Object} Launch
 * @property {string} key the card
 * @property {string} [agent] the run's agent, whose launch claim this is: main unless named
 * @property {{call: string, reason: string, inputs?: any}} entry the audit log's record of it, without its result
 * @property {string} [kind] whose usage holds it, claude unless its open answers one
 * @property {boolean} [builds] whether its agent writes a task's code, whose launch a busy host holds
 * @property {boolean} [claimed] whether it opens under its launch claim; without, launch takes the claim itself
 * @property {() => any} open opens its run → what launch takes, or null when there is nothing to launch any more
 * @property {(opened: any) => any} [opened] what else its open leaves, once the run is open
 * @property {(opened: any, claim: any) => Promise<any>} launch → headless.mjs launchRun's answer
 * @property {(launched: any, opened: any) => any} [up] saves the launch
 * @property {(opened: any) => any} [ended] gives back what its open took, its run having ended first
 * @property {(launched: any) => string} [says] the audit log's result for it; without, its run's
 * record alone tells of the launch
 * @property {(why: 'held' | 'claimed' | 'unread' | 'failed', opened: any, pid: number | null, error?: Error) => any} [due] leaves the
 * launch due. opened is null when it never opened, pid the agent's when one runs though a step after its spawn failed,
 * error what a failed one failed with, which its request keeps
 * @property {(error: Error) => any} [refused] its open refused: gives it up, with its line; none leaves the audit log's alone
 * @property {(error: Error, opened: any) => any} failed it couldn't launch: its line, and what giving it up undoes
 * @property {{of?: string, after?: number}} [retries] a failed launch is tried again, not given up: of names the run,
 * which says so once, and after is how many ms later at the earliest
 */

// Tries run once. What each outcome leaves, for every kind:
// - a stopping server (io.stopping): nothing is opened, so it stays due for the next server.
// - launched: saved (up).
// - ended: a stop or a close ended its run first, and has said so on the card.
// - held: a hold began since the pass looked. Still due, once it lifts.
// - claimed elsewhere: another process holds its launch claim. Still due.
// - a failed read, an agent that runs although a step after its spawn failed, or an error its open doesn't know. Still
//   due, with nothing said on the card.
// - refused (its open) or failed (its launch): the kind's own line, given up unless it retries.
// Still due means due() keeps what it launches from and the pass is marked, so the minute's check brings in the next.
/** @param {string} site @param {Launch} run @param {any} io @param {{held?: boolean, refused?: boolean}} pass */
export async function attemptLaunch(site, run, io, pass) {
  if (io.stopping?.()) return;
  const { key, agent = 'main', retries } = run;
  const log = (result, reason = run.entry.reason, read = {}) => io.log({ ...run.entry, inputs: { ...run.entry.inputs, ...read }, key, result, reason });
  const because = (words, e) => `${run.entry.reason} ${words}: ${e.message}`;
  const failure = [site, key, run.entry.call, retries?.of].join(' ');
  const last = failures.get(failure);
  if (retries?.after && last && Date.now() - last.at < retries.after) { pass.refused = true; return; }

  let opening = false;
  let opened = null;
  const openAndLaunch = async (claim) => {
    opening = true;
    opened = await run.open();
    opening = false;
    if (!opened) return null;
    io.stale();
    await run.opened?.(opened);
    const gate = await gateOn(site, key);
    const kind = opened.kind ?? run.kind ?? 'claude';
    if (heldFor(gate, kind, run.builds)) throw holdError(pauseReasonFor(gate, kind), gate, kind);
    return run.launch(opened, claim);
  };
  let launched = null;
  let reached = !run.claimed;
  try {
    launched = await (run.claimed ? underClaim(site, key, agent, (claim) => { reached = true; return openAndLaunch(claim); }) : openAndLaunch());
  } catch (e) {
    const pid = opened && launchedPid(site, key, opened.agent ?? agent);
    const unknown = opening && !(e instanceof BoardError);
    if (e.hold && !pid) {
      pass.held = true;
      log('held', e.message, { gate: readUsageGate() });
      await run.due?.('held', opened, null);
    } else if (pid || unknown || isFailedRead(e)) {
      if (unknown && !isFailedRead(e)) console.error(`The launch of ${key} failed:`, e);
      pass.refused = true;
      if (retries) failures.set(failure, { said: false, ...last, at: Date.now() });
      log('failed', because('It is tried again at the next check', e));
      await run.due?.('unread', opened, pid);
    } else if (opening && !retries) {
      log('refused', because('The start refused', e));
      await run.refused?.(e);
    } else if (retries) {
      pass.refused = true;
      failures.set(failure, { said: true, at: Date.now() });
      log('failed', because('The launch failed', e));
      await run.due?.('failed', opened, null, e);
      if (!last?.said) await run.failed(e, opened);
    } else {
      log('failed', because('The launch failed', e));
      await run.failed(e, opened);
    }
    io.stale();
    return;
  }
  // Nothing to launch any more.
  if (reached && !opened) return;
  if (!launched) {
    pass.refused = true;
    log('claimed elsewhere', `${run.entry.reason} Another process holds its launch claim.`);
    await run.due?.('claimed', opened, null);
    return;
  }
  failures.delete(failure);
  if (launched.runEnded) {
    log('ended', ENDED_FIRST);
    await run.ended?.(opened);
  } else {
    await run.up?.(launched, opened);
    if (run.says) log(run.says(launched));
  }
  io.stale();
}
