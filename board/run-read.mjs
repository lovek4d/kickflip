// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
// One agent run as its reader sheet shows it (app-reader.js openRunNotes, through GET /api/run): the notes log its agent
// keeps (runs.mjs builderNotes) and its activity, the latest steps of the stream-json log the board launched it with
// (headless.mjs launchBuilder). The page names a run by its card and its start, never by a file.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadItemFile, parseKey } from './cards.mjs';
import { sectionOf } from './domain.mjs';
import { readJSON } from './files.mjs';
import { logsDir } from './scripts.mjs';

export const runNotesDir = (site) => path.join(site, 'data', 'run-notes');
const STEPS = 50;
const CHUNK = 256 * 1024;
const ARG_CAP = 300;
const TEXT_CAP = 2000;

// The run on card key that started at run, among its open and past records (runs.mjs keepPastRun):
// {notes, activity, activityGone}, or null when no run of the card started then. notes is its notes log's markdown, else
// null. activity is the latest steps of its log, oldest first (stepsOf), and of the logs of the landers that fold into
// its row (domain.mjs sectionOf), which keep no notes because this is their log; else null when it keeps no log of its
// own: a run its session started itself, or a past record from before each run kept its own log, which names the next
// run's, launched after it was done. activityGone says its logs have expired (shared/retention.mjs run-logs) while its
// notes are kept.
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
  const ownLog = (r) => (r.session?.log && !(r.done && launchedAt(r.session.log) > Date.parse(r.done)) ? r.session.log : null);
  const logs = [...new Set(records.filter((r) => sectionOf(records, r) === run).map(ownLog).filter(Boolean))];
  if (!logs.length) return { notes, activity: null, activityGone: false };
  const read = (await Promise.all(logs.map((log) => lastSteps(path.join(logsDir(), path.basename(log)), steps)))).filter(Boolean);
  return read.length ? { notes, activity: read.flat().slice(-steps), activityGone: false } : { notes, activity: null, activityGone: true };
}

const readMissing = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
// When a run's log was launched, from its name (headless.mjs logFile): <role>-<card id>-<ISO time, ":" and "." as "-">.log.
function launchedAt(log) {
  const [, day, h, m, s, ms] = /(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.log$/.exec(log) || [];
  return day ? Date.parse(`${day}T${h}:${m}:${s}.${ms}Z`) : NaN;
}

// The last n steps of the stream-json log at file, oldest first, read backward a chunk at a time so a long log costs
// what its end does; null when the file is gone.
async function lastSteps(file, n) {
  let handle;
  try { handle = await fs.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    let end = (await handle.stat()).size;
    let head = Buffer.alloc(0);
    const steps = [];
    while (steps.length < n && end > 0) {
      const start = Math.max(0, end - CHUNK);
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      const text = Buffer.concat([chunk, head]);
      end = start;
      // The chunk's first line may begin before it; it waits for the next chunk, unless the file starts here.
      const newline = text.indexOf(10);
      if (start && newline < 0) { head = text; continue; }
      const cut = start ? newline + 1 : 0;
      head = text.subarray(0, cut);
      const lines = text.subarray(cut).toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0 && steps.length < n; i--) steps.push(...stepsOf(lines[i]).reverse().slice(0, n - steps.length));
    }
    return steps.reverse();
  } finally { await handle.close(); }
}

// One log line's steps: the agent's own text and tool calls, each {at, text} or {at, tool, arg}. Its thinking, the tool
// results and its subagents' steps (parent_tool_use_id) are left out, as is a line that is not stream-json.
function stepsOf(line) {
  let event;
  try { event = JSON.parse(line); } catch { return []; }
  if (event?.type !== 'assistant' || event.parent_tool_use_id || !Array.isArray(event.message?.content)) return [];
  const at = event.timestamp ?? null;
  return event.message.content.flatMap((c) => {
    if (c.type === 'text' && c.text?.trim()) return [{ at, text: c.text.trim().slice(0, TEXT_CAP) }];
    if (c.type === 'tool_use') return [{ at, tool: toolName(c.name), arg: mainArg(c.input).slice(0, ARG_CAP) }];
    return [];
  });
}
// An MCP tool's name as its server and tool, mcp__kickflip__builder_progress as "kickflip builder_progress".
const toolName = (name = '') => name.replace(/^mcp__([^_]+)__/, '$1 ');
// The argument that says what a tool call does: its command, file, pattern, address or words, else its first string.
const ARG_KEYS = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'text', 'description', 'prompt', 'skill', 'key'];
function mainArg(input) {
  if (!input || typeof input !== 'object') return '';
  const named = ARG_KEYS.find((k) => typeof input[k] === 'string' && input[k]);
  return named ? input[named] : Object.values(input).find((v) => typeof v === 'string') ?? '';
}
