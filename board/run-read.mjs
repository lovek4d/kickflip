// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
// One agent run as its reader sheet shows it (app-reader.js openRunNotes, through GET /api/run): the notes log its agent
// keeps and what it was told (run-notes.mjs), and its activity, the latest steps of the log the board launched it with
// (headless.mjs launchRun), read through shared/run-log.mjs. The page names a run by its card and its start, never by a file.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadItemFile, parseKey } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { readJSON } from './files.mjs';
import { sectionOf } from './resumed-rows.mjs';
import { runNotesDir, toldOf } from './run-notes.mjs';
import { adapterOf, lastSteps, launchedAt, logsDir } from '../shared/run-log.mjs';

const STEPS = 200;

// What a run no agent has launched on yet will be told: its written brief.
/** @param {{text?: string, at: string}} brief */
const briefTold = ({ text = '', at }) => [{ id: 1, from: 'brief', text, at, line: 0, read: at }];

// The run on card key that started at run, among its open and past records (past-run.mjs), or whose brief was written
// then, which may have no record yet (thread.mjs withBriefs):
// {notes, told, report, activity, activityGone, subagents}, or null when the card has no such run. notes is its
// notes log's markdown, else null. told is what it was told (run-notes.mjs toldOf), which the page draws in its notes
// (ui-threads.js runNotes); a run from before the board kept that has none. report, for a reader that posted one (thread-posts.mjs postReport), is its markdown.
// activity is the latest steps of its log, oldest first (run-log.mjs lastSteps), and of the logs of the landers that fold into its row (resumed-rows.mjs sectionOf), which keep no notes because this is their log; else null when it keeps no log of its
// own: a run its session started itself, or a past record from before each run kept its own log, which names the next
// run's, launched after it was done. more says there may be steps before them: `before`, the first one's id, reads the
// ones before it, as {activity, more} alone.
// [Activity loads its earlier steps as the owner scrolls up](../docs/adr/2026-12-25-1400-activity-loads-earlier-steps-as-the-owner-scrolls-up.md)
// activityGone says its logs have expired (shared/retention.mjs run-logs) while its
// notes are kept. subagents, beside an activity read, is each subagent its logs start (run-log.mjs ADAPTERS subagents).
/** @returns {Promise<{notes?: any, told?: import('./stored.d.ts').Told[], report?: any, activity: any, more?: boolean, activityGone?: boolean, subagents?: any[]} | null>} */
export async function readRun(site, key, run, { steps = STEPS, before = null } = {}) {
  if (before !== null && !STEP_ID.test(before)) throw new BoardError('No such step.');
  // The item file, not the item: a read never brings an archived card back (cards.mjs loadToChange).
  const { file: slug, id } = parseKey(key);
  const { source, itemFile } = await loadItemFile(site, slug);
  const dir = path.join(source.dir, 'agents');
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => (n === `${id}.json` || n.startsWith(`${id}@`)) && n.endsWith('.json'));
  const records = (await Promise.all(names.map((n) => readJSON(path.join(dir, n), null)))).filter((r) => r?.started)
    .sort((a, b) => String(a.started).localeCompare(String(b.started)));
  const record = records.find((r) => r.started === run) ?? records.findLast((r) => r.brief?.brief?.at === run);
  if (!record) {
    const { brief } = itemFile.items.find((it) => it.id === id)?.briefs?.find((b) => b.brief?.at === run) ?? {};
    return brief ? { notes: null, told: briefTold(brief), activity: null, activityGone: false } : null;
  }
  // Each log with its run's kind, whose adapter reads it (run-log.mjs adapterOf), and whether its run is over.
  // A run that resumed has the log of each part before, too.
  const partsOf = (r) => [...(r.pauses ?? []).filter((p) => p.log).map((p) => [p.log, { kind: r.kind, over: true }]), ...(ownLog(r) ? [[ownLog(r), { kind: r.kind, over: Boolean(r.done) }]] : [])];
  const logs = [...new Map(records.filter((r) => sectionOf(records, r) === record.started).flatMap(partsOf))];
  const fileOf = (log) => path.join(logsDir(), path.basename(log));
  if (before !== null) return await stepsOf(logs, fileOf, steps, before) ?? { activity: [], more: false };
  const kept = async (name) => (name ? readMissing(path.join(runNotesDir(site), path.basename(name))) : null);
  const { report: posted } = record;
  const told = record.told ? await toldOf(site, record) : !record.session && record.brief?.brief && briefTold(record.brief.brief);
  const read = { notes: await kept(record.notes), ...(told && { told }), ...(posted && { report: await kept(posted) }) };
  if (!logs.length) return { ...read, activity: null, activityGone: false };
  const latest = await stepsOf(logs, fileOf, steps);
  if (!latest) return { ...read, activity: null, activityGone: true };
  const subagents = logs.flatMap(([log, { kind, over }]) => adapterOf(kind).subagents(fileOf(log), { over }));
  return { ...read, ...latest, activityGone: false, subagents };
}

// A step's id across a run's logs: "<its log's place among them>:<run-log.mjs lastSteps' id>".
const STEP_ID = /^(\d+):(\d+):\d+$/;
// {activity, more}: the last n steps of logs, taken as one in their order, before the step `before`, else at their end,
// an earlier log read only when the later ones hold too few; null when every log read is gone.
async function stepsOf(logs, fileOf, n, before = null) {
  const [, last, offset] = before === null ? [] : STEP_ID.exec(before).map(Number);
  let activity = [];
  let found = false;
  for (let k = Math.min(last ?? logs.length - 1, logs.length - 1); k >= 0 && activity.length < n; k--) {
    const [log, { kind }] = logs[k];
    const got = await lastSteps(fileOf(log), n - activity.length, kind, k === last ? offset : undefined);
    if (!got) continue;
    found = true;
    activity = [...got.map((step) => ({ ...step, id: `${k}:${step.id}` })), ...activity];
  }
  return found ? { activity, more: activity.length >= n } : null;
}

// The log a run's record names when it is the run's own (readRun).
export const ownLog = (r) => (r.session?.log && !(r.done && launchedAt(r.session.log) > Date.parse(r.done)) ? r.session.log : null);

const readMissing = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
