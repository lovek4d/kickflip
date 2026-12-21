// The judgment calls nobody verified yet on a card's builder records: a land's refusal over them, and the hand-back they
// ask for ([A builder records its judgment calls and the session verifies them before land](../docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md)).
import path from 'node:path';
import { fail } from './checks.mjs';
import { parseKey, setItem } from './cards.mjs';
import { endLand } from './land-moves.mjs';
import { CALL, unverifiedCalls } from './land-records.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';

// The card's records holding unverified calls, each {agent, calls}.
async function owingCalls(site, key, dir) {
  const { id } = parseKey(key);
  const files = await builderFiles(path.dirname(path.dirname(await builderFile(site, key, dir))), id);
  const owing = await Promise.all(files.map(async (file) => (
    { agent: path.basename(file, '.json').slice(String(id).length + 1) || 'main', calls: unverifiedCalls(await readRecord(file)) })));
  return owing.filter((r) => r.calls.length);
}

// A land's check as it starts: refuses while a builder record on the card holds unverified calls, naming the commands
// per agent.
/** @param {any} site @param {string} key @param {{dir?: string}} [opts] */
export async function checkCallsVerified(site, key, { dir } = {}) {
  const owing = (await owingCalls(site, key, dir)).map(({ agent }) => (agent === 'main' ? '' : ` --agent ${agent}`));
  if (!owing.length) return;
  fail(`land: ${key} has judgment calls nobody verified yet; check them with ${owing.map((a) => `builder calls ${key}${a}`).join(', ')}, then run ${owing.map((a) => `builder verified ${key}${a}`).join(', ')}`);
}

// Closes the card's records as handed back with the Next calls ask for, a question first. → {lines}
async function handBack(site, key, calls) {
  const next = calls.some((c) => c.kind === CALL.question) ? "Answer the builder's questions" : "Verify the builder's judgment calls";
  const set = await setItem(site, key, { handBack: true, next });
  await endLand(site, key);
  return { lines: [`handed back: Next "${next}"`, ...set.lines] };
}

// `builder done`'s hand-back for a record with unverified calls, once tested passes. → {lines}, or null when the record
// has none.
/** @param {any} site @param {string} key @param {{dir?: string, agent?: string, next?: string}} f @param {() => any} [tested] */
export async function handBackCalls(site, key, { dir, agent = 'main', next }, tested = () => {}) {
  const record = await readRecord(await builderFile(site, key, dir, agent));
  const calls = record && !record.done ? unverifiedCalls(record) : [];
  if (!calls.length) return null;
  if (next !== undefined) fail(`builder done sets ${key}'s Next itself while its record has judgment calls; run it without --next`);
  await tested();
  return handBack(site, key, calls);
}

// [A land checks for judgment calls again before main moves](../docs/adr/2026-12-20-1750-a-land-checks-for-judgment-calls-again-before-main-moves.md)
// The hand-back of a finish that found calls recorded since it started. → {said, lines}
export async function handBackLateCalls(site, key) {
  const calls = (await owingCalls(site, key)).flatMap((r) => r.calls);
  return { said: 'not finished: a judgment call came in while it ran, so the build waits for its check', ...await handBack(site, key, calls) };
}
