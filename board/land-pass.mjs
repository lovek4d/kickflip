// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The board server's land pass, part of runs.mjs tick: the one place a verified card's land starts, and the check of a
// build its builder handed off, which takes the same steps: one at a time for a card, started again once if it stops.
import path from 'node:path';
import { boardAt } from '../hub/boards.mjs';
import { gateFor, launchHeldWords, readUsageGate } from '../shared/usage-gate.mjs';
import { builds, LANDER_AGENT } from './agent-kinds.mjs';
import { appendHold, appendHoldEnd, appendStatus } from './cards.mjs';
import { LANDER, landSkipOf, landWordsOf } from './domain.mjs';
import { firstIn } from './forced.mjs';
import { editJSON } from './files.mjs';
import { landByBuilder, pidAlive, underClaim } from './headless.mjs';
import { landTo } from './land-moves.mjs';
import { landStep } from './land-step.mjs';
import { landable } from './landable.mjs';
import { startLander } from './lander.mjs';
import { runWorks } from './run-alive.mjs';
import { buildNow, fileOf, LANDERS, readLanders, saveRun, trackLaunch } from './run-files.mjs';
import { ENDED_FIRST } from './launch-attempt.mjs';
import { resumeWaiting } from './resume.mjs';
import { openRuns, relaunchLander } from './runs.mjs';

// The land steps that write the card's held line: a hold or a skip.
const LAND_WAITS = ['held', 'rate-limited', 'blocked', 'done-asked', 'asking', 'worktree-gone'];

// Starts key's land as the CLI's `land run`, detached, so the end of the server that started it leaves it running.
// → startLander's
export async function startLand(site, key) {
  const land = startLander(key, ['--site', boardAt(site)?.route ?? path.basename(site), 'land', 'run', key]);
  if (!land.pid) throw (await land.ended).error;
  return land;
}

// readLanders' entry as landers.json holds it.
const storedOf = ({ alive: _, limited, ...entry }) => ({ ...entry, ...(limited ? { limited } : {}) });
// readLanders', each run seen ending on the usage limit marked so in the file, since the limit's reset clears what
// runLimit reads.
async function landersNow(site) {
  const landers = await readLanders(site);
  const limited = Object.entries(landers).filter(([, entry]) => entry.limited);
  if (limited.length) await editJSON(fileOf(site, LANDERS), (stored) => { for (const [key, { pid, at }] of limited) if (stored[key]?.pid === pid && stored[key].at === at) stored[key].limited = true; });
  return landers;
}

// Each card whose stored land waits (landable) takes the one step land-step.mjs landStep gives it: running and a skip
// (domain.mjs landSkipOf) leave it, held waits, launch lands it, and fault stores the land as failed, with the
// exited-twice line on the card, unless it already is. A launch is the land itself, a plain process (startLand, or a test's io.startLand), and
// an agent's session only for a land that needs one (landable's session): its builder's first (headless.mjs
// landByBuilder), a relaunch a fresh lander. Either takes the card's lander claim, so one of them runs at a time. A
// lander whose process has gone while its own record is still open stopped partway: its card is handed back again
// (relaunchLander) and takes its step in this pass, the words it was resumed with going to the lander after it. A lander
// the orchestrator stopped (stopped), or one paused or marked to resume (buildNow's resumes), is neither sent back nor
// relaunched. A gone lander's entry stays while its card's land still waits, so its relaunch is counted, and is dropped
// after (landed, archived, or built again). Forced cards' lands go first, then bumped ones'; each runs on its card's own slot
// (docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md).
// A land under way can stop without writing anything, so while one runs the pass asks for the minute check's next pass
// (pass.refused). The words a builder resume left waiting on a land go first (resume.mjs resumeWaiting), so the build a
// failed land leaves goes back to its builder rather than land again.
export async function launchLanders(site, items, stopped, io, pass) {
  await resumeWaiting(site, io, pass);
  const status = Object.fromEntries(items.map((i) => [i.key, i.waitsOn === 'checking' ? 'checking'
    : i.lane !== 'done' && i.agents?.some((a) => a.started && !a.done && (a.name === LANDER_AGENT || a.label === LANDER)) ? 'landing' : null]));
  const sent = await landersNow(site);
  const gone = Object.entries(sent).filter(([key, entry]) => entry.pid && !entry.alive && !stopped.has(key) && status[key] !== 'checking').map(([key]) => key);
  for (const key of gone.filter((k) => status[k] === 'landing')) {
    // The entry's pid is the launched process; a lander resumed beside it (its own session) may still be landing.
    if (await runWorks(site, key, (await openRuns(site, key)).some((r) => builds(r) && Number.isInteger(r.pid) && pidAlive(r.pid)))) continue;
    const { stopped: stoppedNow, resumes } = await buildNow(site, key);
    if (stoppedNow || resumes) continue;
    await relaunchLander(site, key, sent[key].words);
    io.log({ call: 'lander', key, result: 'handed back again', reason: 'Its lander exited with its record still open.', inputs: storedOf(sent[key]) });
  }
  const waiting = await landable(site);
  for (const key of gone) if (status[key] !== 'landing' && !waiting.some((c) => c.key === key)) await saveRun(site, LANDERS, key, storedOf(sent[key]), null);
  const gate = readUsageGate();
  const cards = new Map(items.map((i) => [i.key, i]));
  // The owner's Done closes a task as drawn before it is stored; a reopened one is open.
  const due = waiting.filter((c) => cards.has(c.key) && cards.get(c.key).lane !== 'done');
  if (items.some((i) => ['checking', 'landing'].includes(i.land?.state))) pass.refused = true;
  for (const { key } of firstIn(items)(due)) {
    if (io.stopping?.()) break;
    // As they are now: an earlier launch of this pass took long enough for a stop, or a restart that drops the entry.
    const c = (await landable(site)).find((d) => d.key === key);
    if (!c) continue;
    const last = (await landersNow(site))[key];
    const was = last && storedOf(last);
    // A land that comes to need a session starts its count over: the process that ended was no try of that session.
    const entry = last && (last.alive || Boolean(last.session) === Boolean(c.session)) ? last : undefined;
    const step = landStep({ land: c.land, verified: c.verified, entry, alive: last?.alive, limited: last?.limited, skip: landSkipOf(cards.get(c.key), c.skip), session: Boolean(c.session), held: launchHeldWords(gateFor(gate, cards.get(c.key).forcedAt), c.kind ?? 'claude', true) });
    const inputs = { verified: c.verified, before: was ?? null };
    const at = new Date().toISOString();
    if (step.step === 'held') pass.held = true;
    // No change of the board's data says the reset has passed, so the minute check's passes look.
    if (step.step === 'running' || step.step === 'rate-limited') pass.refused = true;
    if (LAND_WAITS.includes(step.step)) await appendHold(site, c.key, 'held', { words: landWordsOf(step) });
    if (step.step === 'fault' && c.land.state !== 'failed') {
      const { base, error, check } = c.land;
      io.log({ call: 'lander', key: c.key, result: 'handed back', reason: check ? 'Its check was started again and stopped again before it finished.' : 'Its lander was relaunched and exited again without landing.', inputs });
      await landTo(site, c.key, 'failed', check ? { check, reason: 'its check stopped twice before it finished' }
        : { reason: `its merge stopped twice${base ? `, and ${base} didn't reach origin: ${error}` : ' before it finished'}` });
      await appendStatus(site, c.key, 'exited-twice', { run: check ? 'quick check' : 'merge run' });
    }
    if (step.step !== 'launch') continue;
    const line = { call: 'lander', key: c.key, reason: c.land.check ? (step.relaunched ? 'Its check stopped before it finished, the first time.' : 'Its handed-off build waits for its check.')
      : step.relaunched ? 'Its lander exited without landing, the first time.' : c.session ? `Its build waits to land, and an agent takes it: ${c.session}.` : 'Its build waits to land.', inputs };
    const next = { verified: c.verified, at, ...(c.session ? { session: true } : {}), relaunched: step.relaunched };
    try {
      const launched = c.session
        ? await landByBuilder(site, c, { why: c.land.refused, fresh: step.fresh, launch: io.launch })
        : await underClaim(site, c.key, LANDER_AGENT, async (claim) => {
          const land = await (io.startLand ?? startLand)(site, c.key);
          claim.settle(land.pid);
          return land;
        });
      if (!launched) { pass.refused = true; io.log({ ...line, result: 'claimed elsewhere' }); continue; }
      if (launched.runEnded) { io.log({ ...line, result: 'ended', reason: ENDED_FIRST }); continue; }
      await saveRun(site, LANDERS, c.key, was, { ...next, pid: launched.pid, log: launched.log });
      io.log({ ...line, result: launched.resumed ? 'resumed its builder' : 'launched' });
      pass.refused = true;
      if (!c.session) await appendHoldEnd(site, c.key);
      await trackLaunch(site, c.key, null);
    } catch (e) {
      // A stopping server's refusal (server-work.mjs launcher): the land stays as it is, for the next server.
      if (e.hold) break;
      io.log({ ...line, result: 'failed', reason: `${line.reason} The launch failed: ${e.message}` });
      await saveRun(site, LANDERS, c.key, was, { ...next, pid: null });
      await appendStatus(site, c.key, 'lander-failed', { error: e.message });
    }
  }
}
