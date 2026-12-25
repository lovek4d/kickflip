// A task's script offers: the offer a thread line carries, its state as the board reads it, and a finished run's result
// (docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { appendEvent } from '../hub/boards.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { loadItemFile, parseKey, readArchive, readThreadLog, threadFile } from './cards.mjs';
import { fail } from './checks.mjs';
import { SCRIPT_EVENTS, scriptStateOf } from './domain.mjs';
import { readEvents } from './files.mjs';
import { lastClosedAt } from './land-records.mjs';
import { SCRIPT_LIMIT, diedRuns, logTail, readRunnerPid, runsAs, scriptLogName, scriptSha } from './scripts.mjs';
import { boardTarget } from './settings.mjs';

// The offer of the script in file, as its thread line stores it (thread --script).
export function scriptOf(file) {
  const body = readFileSync(String(file), 'utf8');
  if (!body.trim()) fail(`--script ${file} is empty: offer the script the owner should run`);
  if (body.length > SCRIPT_LIMIT) fail(`--script runs to ${body.length} characters, past a script's ${SCRIPT_LIMIT}: offer a shorter one`);
  return { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, body, sha: scriptSha(body), ...runsAs() };
}
// The script offer id on card key as the board reads it (domain.mjs scriptStateOf): {offer: the line's script, state}.
export async function readScriptOffer(site, key, id) {
  const offers = (await readThreadLog(threadFile(site, key))).filter((m) => m.script);
  const offer = offers.find((m) => m.script.id === id)?.script;
  if (!offer) fail(`${key} has no script ${id}`);
  const events = (await readEvents(site)).filter((e) => e.data?.key === key);
  const tap = events.filter((e) => e.kind === 'card-done').map((e) => String(e.ts)).sort().pop();
  // Read where the card is, so an archived one stays in the archive.
  const { file: slug, id: card } = parseKey(key);
  const item = (await loadItemFile(site, slug)).itemFile.items.find((it) => it.id === card)
    ?? (await readArchive(site)).find((a) => a.key === key)?.item ?? {};
  return { offer, state: scriptStateOf(offer, events, offers, lastClosedAt(item, tap)).state };
}
// The id of card key's script offer still waiting on its Run, or null.
export async function waitingScript(site, key) {
  const id = (await readThreadLog(threadFile(site, key))).findLast((m) => m.script)?.script.id;
  return id && (await readScriptOffer(site, key, id)).state === 'waiting' ? id : null;
}
// A tapped script run whose runner died (a reboot, a kill) is recorded failed, with the log's tail as its output so far
// (scripts.mjs diedRuns), through the server's append. → how many were
export async function failDeadScriptRuns(site, now, append) {
  const died = diedRuns(await readEvents(site), { pidOf: readRunnerPid, alive: pidAlive, now });
  for (const { key, id, ms } of died) {
    await append(SCRIPT_EVENTS.result, { key, id, exit: null, died: true, timedOut: false, output: logTail(path.join(logsDir(), scriptLogName(id))), ms, log: scriptLogName(id) });
  }
  return died.length;
}
// A finished run of script id on card key ({exit, output, timedOut, ms}) as its script-result event, through the board
// server so it wakes the watcher (hub/boards.mjs appendEvent).
export async function recordScriptResult(site, key, id, result) {
  return appendEvent(boardTarget(site), SCRIPT_EVENTS.result, { key, id, ...result, log: scriptLogName(id) });
}
