// A builder's judgment calls on its open record: recording one, and printing them. The board's logic reads a call's
// stored kind and checks, never its words
// ([A task's state is stored where its sentence is written](../docs/adr/2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md)).
import { fail, text } from './checks.mjs';
import { loadToChange } from './cards.mjs';
import { editJSON } from './files.mjs';
import { CALL, unverifiedCalls } from './land-records.mjs';
import { builderFile, builderReply, readRecord } from './runs.mjs';

// What a call reads as in the thread, by its kind.
const worded = (kind, words, checks) => ({
  [CALL.question]: `Question: ${words}`,
  [CALL.notCaused]: `Not caused by this change: ${checks.join(', ')}, ${words}`,
})[kind] ?? words;

// [A list on a build record changes only under its file's lock](../docs/adr/2026-12-22-0700-a-list-on-a-build-record-changes-only-under-its-files-lock.md)
/** @param {string} file @param {import('./stored.d.ts').RunCall} call */
export const addCall = (file, call) => editJSON(file, (record) => { record.calls = [...(record.calls || []), call]; });

/** @param {any} site @param {string} key @param {string} call @param {{dir?: string, agent?: string, kind?: import('./stored.d.ts').RunCall['kind'], check?: string[]}} f */
export async function recordCall(site, key, call, { dir, agent = 'main', kind, check: checks = [] }) {
  const words = text(call, 'builder call');
  if (/\n/.test(words)) fail('builder call takes one line; record each call on its own');
  if (kind !== undefined && !Object.values(CALL).includes(kind)) fail(`builder call --kind takes ${Object.values(CALL).join(' or ')}, not "${kind}"`);
  if ((kind === CALL.notCaused) !== checks.length > 0) fail(`builder call --kind ${CALL.notCaused} and --check "<failing check>" go together`);
  const file = await builderFile(site, key, dir, agent);
  const record = await readRecord(file);
  if (record?.done && (record.handed_back || record.finished)) fail(`${key}'s build has handed back, so builder call records nothing more on it: put the call in your last message`);
  if (!record?.started || record.done) fail(`builder call needs an open builder record on ${key}; run builder start first`);
  if (checks.length) {
    const failing = dir ? [] : (await loadToChange(site, key)).item.fix_run?.failing ?? [];
    const unknown = checks.filter((c) => !failing.includes(c));
    if (unknown.length) fail(`--check "${unknown.join('", "')}" is no failing check of ${key}'s fix run, which has ${failing.length ? `"${failing.join('", "')}"` : 'none'}`);
  }
  const stored = { at: new Date().toISOString(), ...(kind && { kind }), ...(checks.length && { checks }), text: worded(kind, words, checks) };
  await addCall(file, stored);
  return { file, lines: await builderReply(site, key, { dir, agent }) };
}

// → {lines}: each call numbered, then whether the session verified them, then the failing tests a rebase run handed
// back with (finish.mjs testHandBack).
/** @param {any} site @param {string} key @param {{dir?: string, agent?: string}} f */
export async function listCalls(site, key, { dir, agent = 'main' }) {
  const record = await readRecord(await builderFile(site, key, dir, agent));
  const calls = record?.calls || [];
  if (!calls.length) return { lines: ['no judgment calls recorded'] };
  const { verified } = record;
  const state = !unverifiedCalls(record).length ? `verified ${verified.at}${verified.note ? `: ${verified.note}` : ''}` : 'not verified yet';
  return { lines: [...calls.map((c, i) => `${i + 1}. ${c.text}`), state, ...(record.failing ? [record.failing] : [])] };
}
