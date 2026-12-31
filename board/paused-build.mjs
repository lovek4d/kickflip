// [A paused task's footer says it, and it draws no live status](../docs/adr/2026-12-31-1547-a-paused-tasks-footer-says-it-and-it-draws-no-live-status.md)
// A task's build while it is paused, and the words its card's footer and its run's row in the thread say it in.
import { blockSaid } from './block-words.mjs';
import { dueRerun } from './land-records.mjs';
import { saying } from '../shared/refs.mjs';
import { HOST_BUSY, HUB_PAUSED } from '../shared/usage-gate.mjs';

// The words of a pause by its why, a Said. Pause hub's says paused itself.
export const pauseSays = (why) => (why === HUB_PAUSED ? why : saying(why, (words) => `paused · ${words}`));

// What keeps the board from resuming task it's closed build it is to resume (land-records.mjs dueRerun), as a pause
// {cause, why, since}, or null: a block on it, else held, the words of what holds a launch of its kind, or null. since:
// when it was marked to resume, when its land last moved or heldAt, the thread's newest hold line, whichever is last.
export function resumeWait(it, { held, heldAt }) {
  if (it.builder) return null;
  const run = dueRerun(it);
  if (!run || !(it.blocked || held)) return null;
  const since = [run.rerun.at, it.land?.since, heldAt].filter(Boolean).sort().at(-1);
  if (!it.blocked) return { cause: 'usage', why: held, since };
  return it.ownerBlock ? { cause: 'held', why: 'blocked', since } : { cause: 'blocked', why: saying(blockSaid(it), (by) => `blocked ${by}`), since };
}

// Whether anything still pauses the card's build: a block, the owner's included, or a usage pause on its kind
// (usageHeld(kind, forcedAt)) or a usage limit that hasn't reset.
export const stillPaused = (it, pause, kind, { now, usageHeld }) => it.blocked || usageHeld(kind ?? 'claude', it.forcedAt)
  || Boolean(pause.until && now < Date.parse(pause.until));

// Task it's paused build, {cause, why, since}, or null: one stopped mid-way (its builder's pause) or one not resumed yet
// (its resumeWait). Once the block that stopped it mid-way has ended, why is what holds a launch of its kind
// (heldWords), else the full task limit where that keeps it paused (slotWait, domain.mjs pauseWork). Where the busy host
// alone holds its resume (launch-holds.mjs busyHolds), that is why.
export function pausedBuild(it) {
  const own = it.builder?.pause;
  const unblocked = !it.blocked && ['blocked', 'held'].includes(own?.cause);
  const why = (unblocked && (it.heldWords || (it.slotWait && 'waiting for a slot'))) || own?.words;
  const pause = own?.paused ? { cause: own.cause, why, since: own.since } : it.resumeWait;
  return pause ? { ...pause, ...(it.resumeBusy && { why: HOST_BUSY }) } : null;
}

// A work card's footer words between its phase and its bars, in the order they draw: the owner's block, what else blocks
// it, a stale build, and a build's pause. The browser draws each entry by its kind and compares none of the card's
// fields (docs/adr/2026-11-16-1200-the-server-sends-a-cards-footer-and-builder-words.md). A pause stands in for the
// block that caused it, so its cause's block is left out. Only In Progress shows one.
export function footerOf(it) {
  const inProgress = it.lane === 'progress';
  const paused = inProgress ? pausedBuild(it) : null;
  const pausing = inProgress && !paused ? it.builder?.pause : null;
  const cause = (paused ?? pausing)?.cause;
  const footer = [];
  if (it.ownerBlock && cause !== 'held') {
    footer.push({ kind: 'owner-block', until: it.ownerBlock.until, then: it.lane === 'todo' ? 'It starts on its own then, once nothing else blocks it.' : 'Claude picks it up again then.' });
  }
  if (cause !== 'blocked') {
    const tail = it.blockedUntil ? `${it.blockedBy.length ? ' and until' : 'blocked until'} ${it.blockedUntil}` : '';
    if (it.blockedBy.length || tail) footer.push({ kind: 'blocked', lead: 'blocked by ', deps: it.blockedBy, tail });
  }
  if (!it.stalled && it.stale) footer.push({ kind: 'stale', words: 'stale' });
  if (paused) footer.push({ kind: 'pause', paused: true, words: pauseSays(paused.why), since: paused.since });
  if (pausing) footer.push({ kind: 'pause', paused: false, words: saying(pausing.words, (why) => `pausing · ${why}`) });
  return footer;
}
