// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What a board's orchestrator used, by local day, in data/orchestrator-usage.json (stored.d.ts OrchestratorUsage). It is
// one session that runs for weeks, with no log of its runs, so its calls are read from its transcript, which holds each
// call's tokens and no price: the cost is an estimate, the tokens at PRICES. Its helpers' calls are in transcripts of
// their own and aren't counted.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boardAt } from '../hub/boards.mjs';
import { transcriptFile } from '../hub/session-activity.mjs';
import { localDay } from '../shared/retention.mjs';
import { readJSON, replaceJSON } from './files.mjs';

/** @typedef {import('./stored.d.ts').OrchestratorUsage} OrchestratorUsage */

// USD for a million tokens, a cache write by how long it is kept. A call of a model with no price counts as unpriced.
const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, read: 0.2, write5m: 5, write1h: 8 },
  'claude-sonnet-5-5': { input: 2, output: 10, read: 0.1, write5m: 2.5, write1h: 4 },
};
// The model of an entry Claude Code wrote itself, with no call behind it.
const NO_CALL = '<synthetic>';
const CHUNK = 4 * 1024 * 1024;
const NEWLINE = 10;

const usageFile = (site) => path.join(site, 'data', 'orchestrator-usage.json');
/** @type {(site: string) => Promise<OrchestratorUsage>} */
export const storedUsage = (site) => readJSON(usageFile(site), {});

// The whole lines of the file from the byte offset on, a chunk at a time: → {lines, end: the offset after the last one}
async function* linesFrom(file, offset) {
  const handle = await fs.open(file);
  try {
    let rest = Buffer.alloc(0);
    for (let at = offset; ;) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(CHUNK), 0, CHUNK, at);
      if (!bytesRead) return;
      at += bytesRead;
      rest = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      const cut = rest.lastIndexOf(NEWLINE) + 1;
      if (!cut) continue;
      yield { lines: rest.subarray(0, cut).toString('utf8').split('\n'), end: at - (rest.length - cut) };
      rest = rest.subarray(cut);
    }
  } finally { await handle.close(); }
}

// Adds one call's tokens, and their cost at its model's price, to its day.
function count(days, { timestamp, message: { model, usage } }) {
  const day = days[localDay(new Date(timestamp))] ??= { calls: 0, cost: 0, unpriced: 0, tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 } };
  const write = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const [input, output, read] = [usage.input_tokens ?? 0, usage.output_tokens ?? 0, usage.cache_read_input_tokens ?? 0];
  day.calls += 1;
  day.tokens.input += input;
  day.tokens.output += output;
  day.tokens.cache_read += read;
  day.tokens.cache_write += write;
  const price = PRICES[model];
  if (price) day.cost += (input * price.input + output * price.output + read * price.read + hour * price.write1h + (write - hour) * price.write5m) / 1e6;
  else day.unpriced += 1;
}

const reading = new Set();

// Counts the calls the orchestrator's transcript gained since the last read, which the file keeps with the days, so a
// read cut off counts nothing twice. One call is several lines in a row, one for each part of its message, each with the
// call's whole usage: its message id counts once. A transcript shorter than what was read was written anew, so it is
// read from its start, for the calls after the last one counted.
export async function readUsage(site, { home = os.homedir() } = {}) {
  const { repo, session } = boardAt(site)?.owner ?? {};
  const file = session && transcriptFile(repo ?? site, session, home);
  if (!file || reading.has(site)) return;
  reading.add(site);
  try {
    const stored = await storedUsage(site);
    const was = stored.sessions?.[session] ?? { offset: 0, last: null, at: '' };
    const { size } = await fs.stat(file);
    if (size === was.offset) return;
    const anew = size < was.offset;
    const days = structuredClone(stored.days ?? {});
    let { offset, last, at } = anew ? { ...was, offset: 0 } : was;
    for await (const { lines, end } of linesFrom(file, offset)) {
      for (const line of lines) {
        if (!line.includes('"type":"assistant"')) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        const { type, isSidechain, timestamp, message } = entry;
        if (type !== 'assistant' || isSidechain || !message?.usage || message.model === NO_CALL || message.id === last) continue;
        if (anew && timestamp <= was.at) continue;
        count(days, entry);
        last = message.id;
        at = timestamp;
      }
      offset = end;
    }
    if (offset !== was.offset) await replaceJSON(usageFile(site), { days, sessions: { ...stored.sessions, [session]: { offset, last, at } } }, { told: false });
  } finally { reading.delete(site); }
}
