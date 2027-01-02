// [The orchestrator looks at each long run every 30 minutes](../docs/adr/2026-12-24-1440-the-orchestrator-looks-at-each-long-run-every-30-minutes.md)
// The looks the orchestrator is woken for at the runs that have gone on a while, to catch one that is busy and getting
// nowhere: a silent one is silence.mjs's. Each look says what the run did since the last, from stored records alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { HELPER, LANDER_AGENT, kindNow, plans } from './agent-kinds.mjs';
import { resumeWith } from './builder-message-next.mjs';
import { readThreadLog, threadFile } from './cards.mjs';
import { editJSON, readJSON } from './files.mjs';
import { gitAsync } from './git.mjs';
import { alive, builderFile, readRecord } from './runs.mjs';
import { endRun } from './silence.mjs';
import { keptInLine } from './snapshot.mjs';
import { spanWords } from './wait-step.mjs';
import { builderRepo, startRef } from './worktree.mjs';
import { spoken, withRefs } from '../shared/refs.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { readUsageGate } from '../shared/usage-gate.mjs';

// How long a run goes from its launch, and then between looks.
export const LOOK_AFTER = 30 * 60000;
// A look is at a run that is busy. One with no activity for this long is silence.mjs's, which calls it quiet at 30
// minutes, so the two never wake for one run together.
const BUSY_WITHIN = 10 * 60000;

const latest = (...times) => times.filter(Boolean).map(String).sort().at(-1);
const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A card's runs under way: started and not ended, launched, nor about to be launched again.
const underWay = (it) => it.agents.filter((a) => a.started && !a.done && !a.unlaunched && !a.rerun);
// Whether the board knows what card it waits on, or already asks the orchestrator to see to its run: its command is in
// the host's line or its land runs (inLine), a hold or pause keeps it, it waits on its own ask, it is stale or stalled.
const kept = (it, inLine) => Boolean(inLine[it.key] || it.builder?.held || it.builder?.pause?.paused || it.stale || it.stalled
  || it.waits.some((w) => w.kind === 'ask'));

// When the session's last wake that has printed its waits began, from data/watcher.json: the wake of a watcher that has
// exited, else of the one before the watcher that runs.
const lastWake = (watcher) => String((watcher?.exited_at && watcher.woke_at) || watcher?.last_wake || '');

// What the run did in its worktree since from: its own commits, not the base's a rebase took in, and the files they or
// its uncommitted edits changed. → words, none where git can't say
async function workSince(site, key, dir, from) {
  const at = builderRepo(site, { id: key.split('/')[1] });
  const lines = async (...args) => {
    const { ok, out } = await gitAsync(dir, '-c', 'core.quotePath=false', ...args);
    return ok ? out.split('\n').filter(Boolean) : null;
  };
  const range = [`--since=${Math.floor(Date.parse(from) / 1000)}`, 'HEAD', '--not', startRef(at)];
  const [commits, committed, edited, added] = await Promise.all([lines('log', '--format=%H', ...range), lines('log', '--format=', '--name-only', ...range),
    lines('diff', '--name-only', 'HEAD'), lines('ls-files', '--others', '--exclude-standard')]);
  if (!commits || !committed || !edited || !added) return [];
  const files = new Set(committed);
  for (const file of [...edited, ...added]) {
    const stat = await fs.stat(path.join(dir, file)).catch(() => null);
    if (stat && stat.mtimeMs > Date.parse(from)) files.add(file);
  }
  return [counted(commits.length, 'commit'), `${counted(files.size, 'file')} changed`];
}

/** @param {{failed?: number}} line */
const resultOf =({ failed }) => (failed === undefined ? 'stopped' : failed ? `${failed} failed` : 'passed');
const nameOf = (run) => (run.name === LANDER_AGENT ? 'lander' : run.kind === HELPER ? `helper ${run.name}` : run.skill ? `/${run.skill} skill` : plans(run) ? `${kindNow(run.kind)} agent` : 'builder');
// Run of card key as a look tells it, at now: how long it has gone since launched, the newest status line it wrote, and
// since from, its last look or its launch, its work and its task's test runs. A test run's lines, its waits and result
// among them, are on the card's newest build whichever agent ran it (run-lines.mjs testReport), so they are no run's own.
async function tellRun(site, key, run, { record, launched, from, now }) {
  const lines = (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === 'status');
  const newest = lines.filter((m) => m.run === run.started && !m.live && !m.test).reduce((a, b) => (a && a.ts > b.ts ? a : b), null);
  const tests = lines.filter((m) => m.test === 'end' && m.ts > from);
  const did = [
    ...(record.worktree?.path ? await workSince(site, key, record.worktree.path, from) : []),
    ...(plans(run) ? [] : [tests.length ? `${counted(tests.length, 'test run')} on its task (${tests.map(resultOf).join(', ')})` : 'no test run on its task']),
  ];
  const stop = plans(run) || run.kind === HELPER ? endRun(key, run) : `${resumeWith(key, 'what to change')}, or ${endRun(key, run)}`;
  return `Its ${nameOf(run)}, ${spanWords(now - Date.parse(launched))} in${newest ? `: "${spoken(withRefs(newest.text, newest.refs)).replace(/\s+/g, ' ')}"` : ''}. ${did.length ? `Since ${from === launched ? 'it started' : 'the last look'}: ${did.join(', ')}. ` : ''}`
    + `If it goes in circles: ${stop}${run.log ? ` (its log: ${path.join(logsDir(), run.log)})` : ''}`;
}

const ENDING = 'Leave a run that is getting on: a look asks for nothing more, and is not repeated. One goes in circles when the same tests keep failing or its work is made and undone: read its log first, and say in its thread what you did';
const nextOf = (runs) => `${runs.map((r) => r.words).join('. ')}. ${ENDING}`;

// The board's looks now, as waits on the orchestrator beside the cards' own (domain.mjs orchestratorWaits): one per
// card of built with a run LOOK_AFTER past its launch or its last look, naming each such run. The record of each run
// named keeps when (looked_at), which saveLooks writes once the list is stored. A look of previous, the stored list, stays
// as it was told until the session has woken since, but for its runs that ended; its card gets no other meanwhile.
// hidden: the Orchestrator sheet leaves it out (wait-order.mjs shownWaits). inLine is snapshot.mjs keptInLine's; paused,
// whether the hub pauses all work.
// → [{key, ref, title, kind, since, picked, next, bumpedAt, hidden, runs: [{name, started, words}]}]
/** @param {string} site @param {{items: any[]}} built @param {any[]} previous
 *  @param {{now?: () => Date, inLine?: Record<string, true>, paused?: boolean}} [reads] */
export async function lookWaits(site, built, previous, { now = () => new Date(), inLine, paused = readUsageGate().state === 'paused' } = {}) {
  const woke = lastWake(await readJSON(path.join(site, 'data', 'watcher.json'), null));
  const told = new Map(previous.filter((w) => w.kind === 'look').map((w) => [w.key, w]));
  const busy = built.items.filter((it) => it.kind === 'work' && underWay(it).length);
  if (!busy.length) return [];
  const waitsInLine = inLine ?? await keptInLine(site, await alive(site));
  const looks = [];
  for (const it of busy) {
    const was = told.get(it.key);
    const still = was && woke <= was.since ? was.runs.filter((r) => underWay(it).some((a) => a.name === r.name && a.started === r.started)) : [];
    if (still.length) {
      looks.push({ ...was, runs: still, next: nextOf(still) });
      continue;
    }
    if (paused || kept(it, waitsInLine)) continue;
    const at = now().getTime();
    const due = [];
    for (const run of underWay(it).filter((a) => !a.waits)) {
      // A run beside the work is judged by itself, and any other by the card's builder line.
      const active = it.besideRuns?.find((r) => r.name === run.name)?.silentSince ?? it.builder?.silentSince;
      if (at - Date.parse(active) >= BUSY_WITHIN) continue;
      const record = await readRecord(await builderFile(site, it.key, undefined, run.name));
      if (!record) continue;
      const launched = latest(run.started, record.session?.at);
      const from = latest(launched, record.looked_at);
      if (at - Date.parse(from) >= LOOK_AFTER) due.push({ name: run.name, started: run.started, words: await tellRun(site, it.key, run, { record, launched, from, now: at }) });
    }
    if (!due.length) continue;
    // Taken once the records are read, so a wake while they were is no wake that printed this.
    const since = now().toISOString();
    looks.push({ key: it.key, ref: it.ref, title: it.title, kind: 'look', since, picked: null, bumpedAt: it.bumpedAt || null, hidden: true, runs: due, next: nextOf(due) });
  }
  return looks;
}

// Marks each run the looks among waits name as looked at then (looked_at), once waits is the stored list: a check that
// failed before that opened no look, so its runs stay due. Every check marks them, so one cut off here is made up for.
/** @param {string} site @param {any[]} waits */
export async function saveLooks(site, waits) {
  for (const { key, since, runs } of waits.filter((w) => w.kind === 'look')) {
    for (const { name, started } of runs) {
      // A record gone or begun again since isn't the run the look was at. No build reads the mark, so no board is told.
      await editJSON(await builderFile(site, key, undefined, name), (record) => { if (record.started === started) record.looked_at = since; }, { told: false });
    }
  }
}
