// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
// One agent run as its reader sheet shows it (app-reader.js openRunNotes, through GET /api/run): the notes log its agent
// keeps (runs.mjs builderNotes) and its activity, the latest steps of the log the board launched it with
// (headless.mjs launchBuilder), read through shared/run-log.mjs. The page names a run by its card and its start, never by a file.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadItemFile, parseKey } from './cards.mjs';
import { providerOf, sectionOf } from './domain.mjs';
import { readJSON } from './files.mjs';
import { lastSteps, launchedAt, logsDir, subagentsOf } from '../shared/run-log.mjs';

export const runNotesDir = (site) => path.join(site, 'data', 'run-notes');
const STEPS = 200;

// The run on card key that started at run, among its open and past records (runs.mjs keepPastRun):
// {notes, activity, activityGone, subagents}, or null when no run of the card started then. notes is its notes log's markdown, else
// null. activity is the latest steps of its log, oldest first (run-log.mjs lastSteps), and of the logs of the landers that fold into
// its row (domain.mjs sectionOf), which keep no notes because this is their log; else null when it keeps no log of its
// own: a run its session started itself, or a past record from before each run kept its own log, which names the next
// run's, launched after it was done. activityGone says its logs have expired (shared/retention.mjs run-logs) while its
// notes are kept. subagents, beside an activity read, is each subagent its Claude logs start (run-log.mjs subagentsOf).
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
  const notes = record.notes ? await readMissing(path.join(runNotesDir(site), path.basename(record.notes))) : null;
  // Each log with the adapter it is read through, a Codex build's or lander's plain text, else Claude's stream-json,
  // and whether its run is over.
  const logs = new Map(records.filter((r) => sectionOf(records, r) === run && ownLog(r)).map((r) => [ownLog(r), { kind: providerOf(r.kind) === 'codex' ? 'codex' : 'claude', over: Boolean(r.done) }]));
  if (!logs.size) return { notes, activity: null, activityGone: false };
  const fileOf = (log) => path.join(logsDir(), path.basename(log));
  const read = (await Promise.all([...logs].map(([log, { kind }]) => lastSteps(fileOf(log), steps, kind)))).filter(Boolean);
  if (!read.length) return { notes, activity: null, activityGone: true };
  const subagents = [...logs].filter(([, { kind }]) => kind === 'claude').flatMap(([log, { over }]) => subagentsOf(fileOf(log), { over }));
  return { notes, activity: read.flat().slice(-steps), activityGone: false, subagents };
}

// The log a run's record names when it is the run's own (readRun).
export const ownLog = (r) => (r.session?.log && !(r.done && launchedAt(r.session.log) > Date.parse(r.done)) ? r.session.log : null);

const readMissing = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
