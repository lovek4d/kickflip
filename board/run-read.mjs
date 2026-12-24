// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
// One agent run as its reader sheet shows it (app-reader.js openRunNotes, through GET /api/run): the notes log its agent
// keeps and what it was told (run-notes.mjs), and its activity, the latest steps of the log the board launched it with
// (headless.mjs launchBuilder), read through shared/run-log.mjs. The page names a run by its card and its start, never by a file.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadItemFile, parseKey } from './cards.mjs';
import { readJSON } from './files.mjs';
import { sectionOf } from './resumed-rows.mjs';
import { runNotesDir, toldOf } from './run-notes.mjs';
import { adapterOf, lastSteps, launchedAt, logsDir } from '../shared/run-log.mjs';

const STEPS = 200;

// The run on card key that started at run, among its open and past records (past-run.mjs):
// {notes, told, report, activity, activityGone, subagents}, or null when no run of the card started then. notes is its
// notes log's markdown, else null. told is what it was told (run-notes.mjs toldOf), which the page draws in its notes
// (ui-threads.js runNotes); a run from before the board kept that has none. report, for a reader that posted one (thread-posts.mjs postReport), is its markdown.
// activity is the latest steps of its log, oldest first (run-log.mjs lastSteps), and of the logs of the landers that fold into its row (resumed-rows.mjs sectionOf), which keep no notes because this is their log; else null when it keeps no log of its
// own: a run its session started itself, or a past record from before each run kept its own log, which names the next
// run's, launched after it was done. activityGone says its logs have expired (shared/retention.mjs run-logs) while its
// notes are kept. subagents, beside an activity read, is each subagent its logs start (run-log.mjs ADAPTERS subagents).
/** @returns {Promise<{notes: any, told?: import('./stored.d.ts').Told[], report?: any, activity: any, activityGone: boolean, subagents?: any[]} | null>} */
export async function readRun(site, key, run, { steps = STEPS } = {}) {
  // The item file, not the item: a read never brings an archived card back (cards.mjs loadItem).
  const { file: slug, id } = parseKey(key);
  const { source } = await loadItemFile(site, slug);
  const dir = path.join(source.dir, 'agents');
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => (n === `${id}.json` || n.startsWith(`${id}@`)) && n.endsWith('.json'));
  const records = (await Promise.all(names.map((n) => readJSON(path.join(dir, n), null)))).filter((r) => r?.started)
    .sort((a, b) => String(a.started).localeCompare(String(b.started)));
  const record = records.find((r) => r.started === run);
  if (!record) return null;
  const kept = async (name) => (name ? readMissing(path.join(runNotesDir(site), path.basename(name))) : null);
  const { report: posted } = record;
  const read = { notes: await kept(record.notes), ...(record.told && { told: await toldOf(site, record) }), ...(posted && { report: await kept(posted) }) };
  // Each log with its run's kind, whose adapter reads it (run-log.mjs adapterOf), and whether its run is over.
  const logs = new Map(records.filter((r) => sectionOf(records, r) === run && ownLog(r)).map((r) => [ownLog(r), { kind: r.kind, over: Boolean(r.done) }]));
  if (!logs.size) return { ...read, activity: null, activityGone: false };
  const fileOf = (log) => path.join(logsDir(), path.basename(log));
  const latest = (await Promise.all([...logs].map(([log, { kind }]) => lastSteps(fileOf(log), steps, kind)))).filter(Boolean);
  if (!latest.length) return { ...read, activity: null, activityGone: true };
  const subagents = [...logs].flatMap(([log, { kind, over }]) => adapterOf(kind).subagents(fileOf(log), { over }));
  return { ...read, activity: latest.flat().slice(-steps), activityGone: false, subagents };
}

// The log a run's record names when it is the run's own (readRun).
export const ownLog = (r) => (r.session?.log && !(r.done && launchedAt(r.session.log) > Date.parse(r.done)) ? r.session.log : null);

const readMissing = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
