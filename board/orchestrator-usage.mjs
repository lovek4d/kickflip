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

// USD for a million tokens, a cache write by how long it is kept, from https://platform.claude.com/docs/en/about-claude/pricing.
// long is the price of a whole call whose prompt, cache reads and writes included, is over its tokens. A call of a model
// with no price counts as unpriced.
const PRICES = {
  'claude-opus-5-6': { input: 4, output: 20, read: 0.2, write5m: 5, write1h: 8 },
  'claude-sonnet-5-6': { input: 2, output: 10, read: 0.1, write5m: 2.5, write1h: 4 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, read: 0.01, write5m: 0.125, write1h: 0.2,
    long: { tokens: 100_000, input: 0.5, output: 2.5, read: 0.05, write5m: 0.625, write1h: 1 } },
  'claude-fable-5-2': { input: 8, output: 40, read: 0.2, write5m: 10, write1h: 16 },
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

// The whole lines of the file from the byte offset on, up to the byte to, a chunk at a time: → {lines, end: the offset
// after the last one}
async function* linesFrom(file, offset, to = Infinity) {
  const handle = await fs.open(file);
  try {
    let rest = Buffer.alloc(0);
    for (let at = offset; ;) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(CHUNK), 0, Math.min(CHUNK, to - at), at);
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

// The call a transcript's line holds: the orchestrator's own, not a helper's or an entry with no call behind it. Else null.
function callOn(line) {
  if (!line.includes('"type":"assistant"')) return null;
  let entry;
  try { entry = JSON.parse(line); } catch { return null; }
  const { type, isSidechain, message } = entry;
  return type === 'assistant' && !isSidechain && message?.usage && message.model !== NO_CALL ? entry : null;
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
  const listed = PRICES[model];
  const price = listed?.long && input + read + write > listed.long.tokens ? listed.long : listed;
  if (price) day.cost += (input * price.input + output * price.output + read * price.read + hour * price.write1h + (write - hour) * price.write5m) / 1e6;
  else day.unpriced += 1;
}

// [A day with unpriced calls is counted again when a price is added](../docs/adr/2026-12-23-2359-a-day-with-unpriced-calls-is-counted-again-when-a-price-is-added.md)
// The stored days, those with unpriced calls counted again from every session's transcript as far as it was read. A day
// is replaced only when they still hold all its calls, token for token, so one whose transcript is gone or written anew
// stays as it is.
async function recounted({ days = {}, sessions = {} }, folder, home) {
  const owed = Object.keys(days).filter((day) => days[day].unpriced);
  if (!owed.length) return structuredClone(days);
  const again = {};
  for (const [session, { offset }] of Object.entries(sessions)) {
    const file = transcriptFile(folder, session, home);
    if (!file) continue;
    let last = null;
    for await (const { lines } of linesFrom(file, 0, offset)) {
      for (const line of lines) {
        const entry = callOn(line);
        if (!entry || entry.message.id === last) continue;
        count(again, entry);
        last = entry.message.id;
      }
    }
  }
  const whole = (day) => again[day]?.calls === days[day].calls && Object.entries(days[day].tokens).every(([kind, n]) => again[day].tokens[kind] === n);
  return { ...structuredClone(days), ...Object.fromEntries(owed.filter(whole).map((day) => [day, again[day]])) };
}

const reading = new Set();

// Counts the calls the orchestrator's transcript gained since the last read, which the file keeps with the days, so a
// read cut off counts nothing twice. One call is several lines in a row, one for each part of its message, each with the
// call's whole usage: its message id counts once. A transcript shorter than what was read was written anew, so it is
// read from its start, for the calls after the last one counted. The file also keeps which models had a price, so a
// change to that list has the unpriced days counted again, once.
export async function readUsage(site, { home = os.homedir() } = {}) {
  const { repo, session } = boardAt(site)?.owner ?? {};
  const file = session && transcriptFile(repo ?? site, session, home);
  if (!file || reading.has(site)) return;
  reading.add(site);
  try {
    const stored = await storedUsage(site);
    const was = stored.sessions?.[session] ?? { offset: 0, last: null, at: '' };
    const { size } = await fs.stat(file);
    const priced = Object.keys(PRICES);
    const repriced = priced.join() !== stored.priced?.join();
    if (size === was.offset && !repriced) return;
    const anew = size < was.offset;
    const days = repriced ? await recounted(stored, repo ?? site, home) : structuredClone(stored.days ?? {});
    let { offset, last, at } = anew ? { ...was, offset: 0 } : was;
    for await (const { lines, end } of linesFrom(file, offset)) {
      for (const line of lines) {
        const entry = callOn(line);
        if (!entry || entry.message.id === last) continue;
        if (anew && entry.timestamp <= was.at) continue;
        count(days, entry);
        last = entry.message.id;
        at = entry.timestamp;
      }
      offset = end;
    }
    if (offset !== was.offset || repriced) await replaceJSON(usageFile(site), { days, sessions: { ...stored.sessions, [session]: { offset, last, at } }, priced }, { told: false });
  } finally { reading.delete(site); }
}
