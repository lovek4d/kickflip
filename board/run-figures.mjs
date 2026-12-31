// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What each agent run the board launched came to: its cost, tokens, working time and how it ended, as one entry in the
// runs list of its record (stored.d.ts RunFigures). A run is written down once its process is gone, since its log's last
// result comes after its builder done. Until then data/open-runs.json holds it, so a resume that takes the record's
// session over loses no run. An entry is named by its log, so no run is kept twice.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { editJSON, itemSources, readJSON } from './files.mjs';
import { launchedAgents, pidAlive } from './headless.mjs';
import { fileOf, LANDERS, REBASES, TRACKED } from './run-files.mjs';
import { HELPER, plans } from './agent-kinds.mjs';
import { ownLog } from './run-read.mjs';
import { worktreePath } from './worktree.mjs';
import { processStarts } from '../hub/live.mjs';
import { firstLine } from '../shared/failure.mjs';
import { removeRunDirs } from '../shared/run-dir.mjs';
import { AGENT_LOG, adapterOf, providerOf, launchedAt, logsDir, runFigures } from '../shared/run-log.mjs';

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

// The migration that keeps the figures of every run whose log is still there (migrations.mjs run-figures). A log belongs
// to the record that names it as its own; a resume took the rest off their records, so each of those goes to the main
// record of the task whose worktree on this board it ran in. A run still going is tracked, and kept as it ends.
// → a line when it kept any
/** @param {string} site @param {{starts?: import('../hub/live.mjs').Starts, home?: string}} [options] */
export async function fillInRuns(site, { starts = processStarts, home } = {}) {
  const logs = logsDir(home);
  // A land process's own log (lander.mjs startLander), lander-<slug>__<id>, is no agent's.
  const left = new Set((await fs.readdir(logs).catch(() => [])).filter((name) => AGENT_LOG.test(name) && !name.includes('__') && !Number.isNaN(launchedAt(name))));
  /** @type {{file: string, run: {log: string, at: string | null, role: string | null, kind: string | null, model: string | null}, record: RunRecord}[]} */
  const due = [];
  const trees = new Map();
  const ids = new Set();
  for (const source of await itemSources(site)) {
    const dir = path.join(source.dir, 'agents');
    const names = (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json'));
    for (const name of names) {
      const [id, agent] = name.slice(0, -'.json'.length).split('@');
      /** @type {RunRecord | null} */
      const record = await readJSON(path.join(dir, name), null).catch(() => null);
      if (!record?.started) continue;
      // A past run's record (past-run.mjs) is read for what its run was; the live record keeps the list.
      const main = path.join(dir, `${id}.json`);
      const file = agent?.startsWith('past-') && names.includes(`${id}.json`) ? main : path.join(dir, name);
      ids.add(id);
      if (!agent) for (const tree of [record.worktree?.path, worktreePath(site, id)]) if (tree) trees.set(tree, main);
      const log = record.session?.log;
      if (log && left.has(log)) due.push({ file, record, run: { log, at: record.session.at ?? null, ...factsOf(record) } });
    }
  }
  const running = await launchedAgents(due.map((d) => d.record.session), { starts });
  let kept = 0;
  for (const { file, record, run } of due) {
    // With no answer from ps a run may still go, so it is tracked, and the next minute keeps it.
    const live = record.session.pid && (running === null || running.includes(record.session));
    if (live) await trackRun(site, file, record);
    // A record from before each run kept its own log names the next run's (run-read.mjs ownLog).
    else if (!ownLog(record)) continue;
    else if (await keepRun(file, run, await runFigures(path.join(logs, run.log)))) kept += 1;
    left.delete(run.log);
  }
  for (const log of left) {
    // Another board's task can have the same id, so the folder the run worked in settles whose it is.
    if (!ids.has(/^[a-z]+-(.+)-\d{4}-\d\d-\d\dT/.exec(log)[1])) continue;
    const read = await runFigures(path.join(logs, log));
    const file = read?.cwd && trees.get(read.cwd);
    if (file && await keepRun(file, { log, at: null, role: null, kind: 'claude', model: null }, read)) kept += 1;
  }
  return kept ? [`kept the figures of ${kept} run${kept === 1 ? '' : 's'}`] : [];
}
