// [One rule says whether a run works](../docs/adr/2026-12-31-1148-one-rule-says-whether-a-run-works.md)
// A run works while its agent is up, or while its card is finishing: its land, or a rebase or CI fix run's builder
// done, runs in a process of its own, which outlives the session that started it (land-marker.mjs runningFinish). Each
// reader takes its own look at the agent and asks runWorks; only news goes by the agent alone (liveRun), since no
// finish reads it. The run-state files read here are run-files.mjs's, their shapes at the top of runs.mjs.
import { builds } from './agent-kinds.mjs';
import { cardName, refsOf } from './cards.mjs';
import { keyRef } from './domain.mjs';
import { readJSON } from './files.mjs';
import { hasBuilder, launchLives, pidAlive } from './headless.mjs';
import { runningFinish } from './land-marker.mjs';
import { fileOf, LANDERS, readLanders, REBASES, TRACKED } from './run-files.mjs';
import { openRecords } from './start-turn.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { limitStop } from '../shared/usage-gate.mjs';

export const finishing = async (site, key) => runningFinish(await cardName(site, key));

// Whether a run of key's card works, up being whether its agent is, as the reader sees it.
/** @param {any} site @param {string} key @param {unknown} up */
export const runWorks = async (site, key, up) => Boolean(up) || finishing(site, key);

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The card's open builder records, each as {kind, beside?, pid, at}: the process the board launched (null for an agent a
// session started) and when its session was recorded.
export async function openRuns(site, key) {
  return (await openRecords(site, key)).map((r) => ({ kind: r.kind ?? null, ...(r.beside ? { beside: true } : {}), pid: r.session?.pid ?? null, at: r.session?.at ?? null }));
}

// Whether a run of an open build of the card's that the board launched works.
export async function buildLives(site, key) {
  const open = (await openRuns(site, key)).filter((r) => r.pid && builds(r));
  return open.length > 0 && runWorks(site, key, await hasBuilder(open));
}

// docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md
// Whether the card's agent's open record has a run that will read its news: a launch of it is under way, its process
// lives, or it has none the board knows of (a session's own build).
export const liveRun = (site, key, agent, record) => !record.done
  && (!Number.isInteger(record.session?.pid) || pidAlive(record.session.pid) || launchLives(site, key, agent));

// docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md
// {<key>: whether its headless run works}: a card's tracked builder, else its lander (domain.mjs builderOf). A gone one
// reads false once handedBack (revive), else untracked until the next minute's pass relaunches it. One a hold keeps
// (pid null, not failed) reads 'held' until revive launches it. Rebase runs (data/rebases.json) read the same way.
export async function alive(site) {
  const map = Object.create(null);
  const headless = await readJSON(fileOf(site, TRACKED), {});
  const landers = await readLanders(site);
  const rebases = await readJSON(fileOf(site, REBASES), {});
  for (const [key, entry] of [...Object.entries(landers), ...Object.entries(rebases), ...Object.entries(headless)]) {
    if (entry?.pid === null && !entry.failed && routeRecord(headless, key) === entry) map[key] = 'held';
    if (!Number.isInteger(entry?.pid)) continue;
    if (await runWorks(site, key, pidAlive(entry.pid))) map[key] = true;
    else if (entry.handedBack) map[key] = false;
    else delete map[key];
  }
  return map;
}

// docs/adr/2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md
// How key's tracked headless build (entry, headless-builders.json's) is now, as dead-run.mjs buildStep reads it: alive,
// whether it works, and limited, the reset its gone run waits for, having ended on a usage limit Keep going leaves
// (shared/usage-gate.mjs limitStop), or null.
export async function trackedRun(site, key, entry) {
  const alive = entry.pid !== null && await runWorks(site, key, pidAlive(entry.pid));
  return { alive, limited: entry.pid !== null && !alive ? limitStop(entry.log) : null };
}
// Each tracked build's entry with trackedRun's, for the launches due.
export const readTracked = async (site) => Object.fromEntries(await Promise.all(Object.entries(await readJSON(fileOf(site, TRACKED), {}))
  .map(async ([key, entry]) => [key, { ...entry, ...await trackedRun(site, key, entry) }])));

// The keys of the tracked runs whose card is finishing, whose resume waits for that (domain.mjs launchesDue).
export async function finishingRuns(site) {
  const files = await Promise.all([TRACKED, LANDERS, REBASES].map((name) => readJSON(fileOf(site, name), {})));
  const keys = [...new Set(files.flatMap((file) => Object.keys(file)))];
  // One lookup names every card: each board read asks this.
  const refs = await refsOf(site, keys);
  const on = await Promise.all(keys.map((key) => runningFinish(keyRef(key, refs))));
  return keys.filter((_, i) => on[i]);
}
