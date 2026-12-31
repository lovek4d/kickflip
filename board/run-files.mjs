// The run-state files that track the runs the board launches (their shapes are at the top of runs.mjs): their names, the
// reads more than one module makes, and each save, an edit of one run's entry
// ([A launch pass saves each launch as it makes it](../docs/adr/2026-12-22-1438-a-launch-pass-saves-each-launch-as-it-makes-it.md)).
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { LANDER_AGENT, queuedPlannerKey, REBASE_LABEL } from './agent-kinds.mjs';
import { openBuild } from './builder-news.mjs';
import { readItem } from './done-archive.mjs';
import { editJSON, readJSON } from './files.mjs';
import { pidAlive } from './headless.mjs';
import { heldStarts, stoppedByHold } from './held-starts.mjs';

export const fileOf = (site, name) => path.join(site, 'data', name);
export const TRACKED = 'headless-builders.json';
export const LANDERS = 'landers.json';
export const REBASES = 'rebases.json';
// {<key>: {<head>: fix}}: the failing checks the newest fix run on each red head was started for (ci-fix.mjs withFix).
export const FIXES = 'fixes.json';
const QUEUED = 'queued-planners.json';

// Saves what a launch pass decided on key's entry of the file name, was as the pass read it (undefined for none): entry,
// or null to drop it. An entry another process changed or dropped meanwhile stands. A launch, whose entry has a process
// was hadn't, is saved whatever the file holds, since that process runs; over an entry dropped meanwhile, as the
// orchestrator's `lander` drops one, it counts its relaunches from none.
/** @param {string} site @param {string} name @param {string} key @param {any} was @param {any} entry */
export const saveRun = (site, name, key, was, entry) => editJSON(fileOf(site, name), (runs) => {
  const launched = Boolean(entry?.pid) && entry.pid !== was?.pid;
  if (!launched && !isDeepStrictEqual(runs[key], was)) return;
  if (!entry) delete runs[key];
  else runs[key] = was && !runs[key] ? { ...entry, relaunched: 0 } : entry;
});

// The card's build record as it is now, for a pass whose board was read before its other launches: open, whether one is;
// stopped, whether the orchestrator stopped it since it started; paused, whether it stands paused; resumes, whether it
// goes on by its own resume, paused or marked to rerun, so its gone process is no run that died; and the record itself.
/** @param {string} site @param {string} key */
export async function buildNow(site, key) {
  const record = (await openBuild(site, key))?.record;
  const paused = Boolean(record?.pause?.paused);
  return { open: Boolean(record), stopped: record?.stopped?.at >= record?.started, paused, resumes: paused || Boolean(record?.rerun), record };
}

// Sets a key's headless-builders.json entry, or with null drops it (a lander takes the card over from its builder).
export async function trackLaunch(site, key, entry) {
  await editJSON(fileOf(site, TRACKED), (tracked) => { if (entry) tracked[key] = entry; else delete tracked[key]; });
}

// Tracks the resumed run of the card's build record, agent's, as a fresh launch, {kind, pid, log}, in the file whose pass
// starts it again if it dies: a lander's stays in landers.json, with the verification it lands and the words it resumed
// with, a rebase run's that the rebase pass launched in rebases.json, with its conflict, and any other is a build's.
/** @param {string} site @param {string} key @param {string} agent @param {any} record @param {{kind: string, pid: number, log?: string}} launched */
export async function trackResumed(site, key, agent, record, { kind, pid, log }) {
  const launched = { at: new Date().toISOString(), pid, log, relaunched: 0 };
  if (agent === LANDER_AGENT) {
    const lander = (await readJSON(fileOf(site, LANDERS), {}))[key];
    const words = record.rerun?.text ?? lander?.words;
    return saveRun(site, LANDERS, key, lander, { verified: lander?.verified, session: true, ...(words && { words }), ...launched });
  }
  const { item } = await readItem(site, key);
  const rebase = record.label === REBASE_LABEL && item.rebase_run && (await readJSON(fileOf(site, REBASES), {}))[key];
  if (!rebase?.pid) return trackLaunch(site, key, { kind, model: record.model, pid, log, relaunched: false });
  const { conflict, of, past } = rebase;
  await saveRun(site, REBASES, key, rebase, { conflict, of, past, ...launched });
}

// data/landers.json, each entry read with whether its process lives (alive) and, once gone, whether the
// usage limit or a busy host stopped its run (limited, held-starts.mjs), as landStep reads them.
export async function readLanders(site) {
  const held = await heldStarts(site);
  return Object.fromEntries(Object.entries(await readJSON(fileOf(site, LANDERS), {})).map(([key, entry]) => {
    const alive = Number.isInteger(entry.pid) && pidAlive(entry.pid);
    return [key, { ...entry, alive, limited: !alive && stoppedByHold(held, key, entry) }];
  }));
}

// data/queued-planners.json, as the snapshot shows it.
export const queuedPlanners = (site) => readJSON(fileOf(site, QUEUED), {});

export const queuePlanner = (site, key, kind) => editJSON(fileOf(site, QUEUED), (queued) => { queued[queuedPlannerKey(key, kind)] = { kind }; });
export const dropQueued = (site, queuedKey) => editJSON(fileOf(site, QUEUED), (queued) => { delete queued[queuedKey]; });
