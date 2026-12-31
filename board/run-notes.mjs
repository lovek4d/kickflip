// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// [An agent's notes show everything it was told](../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
// A run's notes, in the board's data/run-notes/, which the owner reads from its row in the thread (run-read.mjs readRun):
// - its log, markdown its agent keeps in a file of its own and sends whole with `builder notes` each time it grows
//   (record.notes names it);
// - what it was told, which the board alone writes (record.told names it): {entries: [{id, at, from, text, line, read?}]},
//   oldest first. from: brief, pause (the words it resumed with once a pause cleared), ask (its own question to the
//   orchestrator, kept as it asks), or a piece of news (builder-news.mjs NEWS_FROM). line: how many lines its log held then, so the page draws the entry there
//   (ui-threads.js runNotes). read: when its agent got it; an entry with none waits for it.
// Both are named for the card and the run's start, and a run that becomes a past one keeps them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fail, needSite } from './checks.mjs';
import { editJSON, keeper, readJSON, readKept, replace } from './files.mjs';
import { builderFile, readRecord } from './runs.mjs';
import { failedRead } from '../shared/sure-read.mjs';

/** @typedef {import('./stored.d.ts').RunRecord} RunRecord */
/** @typedef {import('./stored.d.ts').Told} Told */

export const runNotesDir = (site) => path.join(site, 'data', 'run-notes');
const nameOf = (key, record) => `${key.replace('/', '__')}-${Date.parse(record.started)}`;
const toldFile = (site, name) => path.join(runNotesDir(site), path.basename(name));

const LOG_CAP = 200 * 1024;
/** @param {any} site @param {string} key @param {string} notes @param {{agent?: string}} f */
export async function builderNotes(site, key, notes, { agent = 'main' }) {
  needSite(site);
  if (!notes.trim()) fail('builder notes needs the notes in its file; it is empty');
  if (Buffer.byteLength(notes) > LOG_CAP) fail(`builder notes takes ${LOG_CAP / 1024} KiB at most; keep the log to what the owner needs`);
  const file = await builderFile(site, key, undefined, agent);
  const record = await readRecord(file);
  if (!record?.started || record.done) fail(`builder notes needs an open builder record on ${key}; run builder start first`);
  const name = `${nameOf(key, record)}.md`;
  await replace(path.join(runNotesDir(site), name), notes);
  if (record.notes !== name) await editJSON(file, (r) => { r.notes = name; });
  return { file, lines: [] };
}

// How many lines the run's log holds.
export async function logLines(site, record) {
  const log = record.notes ? await fs.readFile(path.join(runNotesDir(site), record.notes), 'utf8') : '';
  return log ? log.replace(/\n$/, '').split('\n').length : 0;
}

/** What the run was told, oldest first.
 * @param {string} site @param {Partial<RunRecord>} record @returns {Promise<Told[]>} */
export const toldOf = async (site, record) => (record.told ? (await readJSON(toldFile(site, record.told), {})).entries ?? [] : []);

// The run's notes and what it was told as the board's sync carries them (run-read.mjs taskRuns), frozen and read again only
// once their files move: {notes, null with none, told, undefined for a run from before the board kept that}.
const texts = keeper();
export async function keptNotes(site, record) {
  const file = record.notes && path.join(runNotesDir(site), path.basename(record.notes));
  const notes = file ? await texts.read(file, () => fs.readFile(file, 'utf8')).catch((e) => { if (e.code !== 'ENOENT') failedRead(file, e); return null; }) : null;
  return { notes, told: record.told ? (await readKept(toldFile(site, record.told), {})).entries ?? [] : undefined };
}

// Whether an entry is news, which the agent's next command or resume gives it; a brief and a cleared pause's words are
// the prompt of the launch they are written for, and an ask is the agent's own.
const isPrompt = (entry) => ['brief', 'pause'].includes(entry.from);
const isNews = (entry) => !isPrompt(entry) && entry.from !== 'ask';

// The news waiting for the run's agent.
export const unreadNews = async (site, record) => (await toldOf(site, record)).filter((e) => !e.read && isNews(e));

// Whether news came to the run's agent since the ISO time since: news it read after it, or hasn't read yet.
export const newsSince = async (site, record, since) => (await toldOf(site, record)).some((e) => isNews(e) && (!e.read || e.read >= since));

// Writes what the run is told. Called inside the edit of its record, which it names the file on, so the words are kept
// before the record says anything of them. A launch's prompt takes the place of one whose launch never came up. → the entry
/** @param {string} site @param {string} key @param {RunRecord} record @param {{from: string, text: string, at?: string, read?: string}} said */
export async function tell(site, key, record, { from, text, at = new Date().toISOString(), read }) {
  record.told ??= `${nameOf(key, record)}.told.json`;
  const line = await logLines(site, record);
  return editJSON(toldFile(site, record.told), (told) => {
    const kept = (told.entries ?? []).filter((e) => !isPrompt({ from }) || !isPrompt(e) || e.read);
    const entry = { id: Math.max(0, ...kept.map((e) => e.id)) + 1, at, from, text, line, ...(read ? { read } : {}) };
    told.entries = [...kept, entry];
    return entry;
  });
}

// Marks the run's entries read, those of ids or, with none given, all its waiting news. → the ones this call marked, so
// two takes at once never both give one
/** @param {string} site @param {Partial<RunRecord>} record @param {number[]} [ids] @returns {Promise<Told[]>} */
export async function markTold(site, record, ids) {
  if (!record.told) return [];
  return editJSON(toldFile(site, record.told), (told) => {
    const read = new Date().toISOString();
    const taken = (told.entries ?? []).filter((e) => !e.read && (ids ? ids.includes(e.id) : isNews(e)));
    for (const e of taken) e.read = read;
    return taken;
  });
}

// Takes the news waiting for the run out of what it was told: it goes to another run, or to none.
export async function dropNews(site, record) {
  if (!record.told) return;
  await editJSON(toldFile(site, record.told), (told) => { told.entries = (told.entries ?? []).filter((e) => e.read || !isNews(e)); });
}
