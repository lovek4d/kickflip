// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What each agent run the board launched came to: its cost, tokens, working time and how it ended, as one entry in the
// runs list of its record (stored.d.ts RunFigures). A run is written down once its process is gone, since its log's last
// result comes after its builder done. Until then data/open-runs.json holds it, so a resume that takes the record's
// session over loses no run. An entry is named by its log, so no run is kept twice.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { launchedAgents, pidAlive } from './headless.mjs';
import { fileOf, LANDERS, REBASES, TRACKED } from './run-files.mjs';
import { HELPER, plans } from './agent-kinds.mjs';
import { processStarts } from '../hub/live.mjs';
import { firstLine } from '../shared/failure.mjs';
import { removeRunDirs } from '../shared/run-dir.mjs';
import { adapterOf, providerOf, launchedAt, logsDir, runFigures } from '../shared/run-log.mjs';

/** @typedef {import('./stored.d.ts').RunRecord} RunRecord */
/** @typedef {import('./stored.d.ts').RunFigures} RunFigures */
/** @typedef {import('./stored.d.ts').OpenRun} OpenRun */

const openFile = (site) => path.join(site, 'data', 'open-runs.json');

// What a record says its run is: a planner's or helper's kind, else its label (Builder, Lander, Rebase, Fix CI); nothing
// for a record no run has started, as a lander's first launch finds it.
/** @param {Partial<RunRecord> | null} record */
const factsOf = (record) => (record?.started
  ? { role: plans(record) || record.kind === HELPER ? record.kind : (record.label ?? 'Builder').toLowerCase(), kind: providerOf(record.kind) ?? null,
    model: record.model ?? (providerOf(record.kind) === record.kind ? null : record.kind) ?? null, ...(record.effort && { effort: record.effort }) }
  : { role: null, kind: null, model: null, ...(record?.effort && { effort: record.effort }) });

// The log file names (in ~/.claude/kickflip/logs) of the runs of the board at site whose process lives: its open runs,
// the one place a planner, reader or helper is tracked, and its tracked builders, landers and rebase runs, as a land's
// own process is in landers.json alone.
export async function liveLogs(site) {
  const open = Object.entries(await readJSON(openFile(site), {})).map(([log, run]) => ({ ...run, log }));
  const tracked = await Promise.all([TRACKED, LANDERS, REBASES].map(async (name) => Object.values(await readJSON(fileOf(site, name), {}))));
  return [...open, ...tracked.flat()].filter((run) => Number.isInteger(run?.pid) && run.log && pidAlive(run.pid)).map((run) => path.basename(run.log));
}

// Notes the run just launched on the record at file, whose process and log its session names.
export async function trackRun(site, file, record) {
  const { pid, log, at } = record.session;
  if (!pid || !log) return;
  await editJSON(openFile(site), (open) => { open[log] = { file: path.relative(site, file), pid, at, ...factsOf(record) }; }, { told: false });
}

// How a run ended, and why as its error's first line: its thread's line folds the whole. own is its record while that still holds the run's own session, else null: a stop is marked there,
// and a run with no result whose record was closed before it went was ended with its card. A Codex log holds no result,
// so there the closed record says it finished.
/** @param {{log: string, at: string | null, kind: string | null}} run @param {{failure: string | null, result: boolean}} figures @param {RunRecord | null} own */
function endOf(run, { failure, result }, own) {
  const after = (time) => Boolean(time) && (!run.at || String(time) >= run.at);
  const closed = Boolean(own?.done) && after(own.done) && !own.exited;
  if (after(own?.stopped?.at) || (closed && own.hold_stopped)) return { end: 'stopped' };
  if (failure === null) return { end: 'finished' };
  if (result) return { end: 'failed', why: firstLine(failure) };
  if (closed) return { end: adapterOf(run.kind).results ? 'stopped' : 'finished' };
  return { end: 'crashed', why: failure };
}

// Adds the figures of run, read from its log, to the record at file, unless it has them. A record that is gone, its task
// dropped, takes none.
/** @param {string} file @param {{log: string, at: string | null, role: string | null, kind: string | null, model: string | null, effort?: string}} run */
async function keepRun(file, run, read) {
  if (!existsSync(file)) return false;
  const figures = read ?? { cost: null, tokens: null, ms: null, ended: null, failure: 'its log is gone', result: false };
  const launched = launchedAt(run.log);
  return editJSON(file, (record) => {
    record.runs ??= [];
    if (record.runs.some((r) => r.log === run.log)) return false;
    const own = record.session?.log === run.log ? record : null;
    const known = own?.started ? factsOf(own) : run;
    record.runs.push({
      log: run.log, role: known.role ?? run.log.split('-')[0], kind: known.kind, model: known.model, ...(known.effort && { effort: known.effort }),
      started: Number.isNaN(launched) ? run.at : new Date(launched).toISOString(), ended: figures.ended ?? own?.done ?? null,
      ms: figures.ms, cost: figures.cost, tokens: figures.tokens, ...endOf({ ...run, kind: known.kind }, figures, own),
    });
    record.runs.sort((a, b) => String(a.started).localeCompare(String(b.started)));
    return true;
  }, { told: false });
}

// The runs the record at file holds now, as the field a start writing that record anew keeps.
export async function runsOf(file) {
  const runs = /** @type {RunRecord | null} */ (await readJSON(file, null))?.runs;
  return runs ? { runs } : {};
}

// Keeps the figures of each open run whose process is gone, or of those of the record at file alone, and removes its temp
// folder (shared/run-dir.mjs). With no answer from ps it keeps none, and the next minute asks again.
// → the runs this call settled, each with file, its record's path
/** @param {string} site @param {{file?: string, starts?: import('../hub/live.mjs').Starts, home?: string}} [options] */
export async function settleRuns(site, { file, starts = processStarts, home } = {}) {
  const open = Object.entries(/** @type {Record<string, OpenRun>} */ (await readJSON(openFile(site), {})))
    .map(([log, run]) => ({ ...run, log, file: path.resolve(site, run.file) })).filter((run) => !file || run.file === file);
  if (!open.length) return [];
  const live = await launchedAgents(open, { starts });
  if (live === null) return [];
  const gone = open.filter((run) => !live.includes(run));
  if (!gone.length) return [];
  for (const run of gone) await keepRun(run.file, run, await runFigures(path.join(logsDir(home), run.log)));
  await removeRunDirs(gone.map((run) => run.pid), home);
  return editJSON(openFile(site), (runs) => {
    const ours = gone.filter(({ log }) => runs[log]);
    for (const { log } of ours) delete runs[log];
    return ours;
  }, { told: false });
}