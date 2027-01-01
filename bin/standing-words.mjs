// What an orchestrator is told once and keeps while its context lasts: the rules, the board's settings and the
// instruction to keep its terminal quiet (the standing words), and the steps that waits share. The
// watcher (wait-events.mjs) keeps what it has told a session in data/.waits-shown-<session>.json and says a word again
// only when it changes or the session's context was compacted; board.mjs standing and board.mjs waits print them whole
// ([The standing words print once while a context lasts](../docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md)).
import fs from 'node:fs';
import path from 'node:path';
import { readHubRules, ruleLines, rulesFor } from '../hub/rules.mjs';
import { readBoardRules, readBoardSettings, settingsLines } from '../board/settings.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { waitLine } from './event-lines.mjs';

export const QUIET = "quiet The owner doesn't read this session's terminal. Answer a prompt typed in it in full. A wake, a task "
  + "notification or a builder's result is not one: write no text of your own, since board.mjs and this watcher print one "
  + "line for each thing done. Talk and questions go on the board, never AskUserQuestion; only a failure the board can't "
  + 'show, such as the hub being down, gets one line here. Each message to the owner stands alone in its task\'s thread: name tasks '
  + 'by key (T-96); a bare #N names a PR or issue, and a pointer such as "above" or "here" must make sense in that thread, never point into this session.';

// What the orchestrator does while a setting is on, by the setting. Each is a standing word only while it is on, so a
// session running as the setting changes is told the instruction, or that it no longer holds.
export const WHILE_ON = {
  auto_start: 'with auto-start on: start each ready task yourself with item implement',
  auto_close: 'with auto-close on: close each task that owes the owner nothing with item set --done',
};

// The standing words of the board in dir, {id: line}: a setting's id is its name, so a new value replaces the old, and a
// rule's its text. A file that can't be read throws, so no rule reads as removed.
/** @param {string} dir @returns {Promise<Record<string, string>>} */
export const standingWords = (dir) => sureRead("the rules and settings aren't known", async () => {
  const settings = await readBoardSettings(dir);
  return {
    ...Object.fromEntries(ruleLines(rulesFor(readHubRules(), 'orchestrator'), rulesFor(await readBoardRules(dir), 'orchestrator')).map((l) => [`rule ${l}`, `rule ${l}`])),
    ...Object.fromEntries(Object.entries(settings).map(([k, v]) => [`setting ${k}`, settingsLines({ [k]: v })[0]])),
    ...Object.fromEntries(Object.entries(WHILE_ON).filter(([k]) => settings[k]).map(([k, line]) => [`with ${k}`, line])),
    quiet: QUIET,
  };
});

// The lines that tell a session its standing words, before being those it was told: each new or changed one, each gone
// one as `no longer: <line>`, and, while any it was told still holds, one line naming the command that prints them all.
/** @param {string} route @param {Record<string, string>} words @param {Record<string, string>} [before] */
export function standingLines(route, words, before = {}) {
  const ids = Object.keys(words);
  const fresh = ids.filter((id) => words[id] !== before[id]);
  const gone = Object.keys(before).filter((id) => !Object.hasOwn(words, id));
  const lines = [...fresh.map((id) => words[id]), ...gone.map((id) => `no longer: ${before[id]}`)];
  if (fresh.length < ids.length) lines.push(`standing: the ${lines.length ? 'other ' : ''}rules, settings and quiet line you were told still hold (whole again: board.mjs --site ${route} standing)`);
  return lines;
}

// The lines for the waits on the orchestrator, before being what the session was told of them ({waits: {id: line}, steps:
// {words: true}}): a wait prints when it is new or its line changed (picked up, bumped, re-owed, a new next step); the
// rest collapse into one `waits still waiting: <kind> <ref>, <ref> · <kind> …` line naming every one, grouped by kind in
// the list's order, so `rg '^waits'` still reads them all. A wait's how lists the parts of its next that other waits
// share: each prints the first time, and is left out from then on, kept by its words so that reworded it prints again.
// → {lines, told: {waits, steps}}
/** @param {string} route @param {any[]} waits @param {{waits?: Record<string, string>, steps?: Record<string, any>}} [before] */
export function waitLines(route, waits, before = {}) {
  /** @type {{waits: Record<string, string>, steps: Record<string, any>}} */
  const told = { waits: {}, steps: { ...before.steps } };
  const lines = [];
  const still = new Map();
  for (const w of waits) {
    const id = `${w.kind} ${w.key}`;
    told.waits[id] = waitLine(w);
    if (before.waits?.[id] === told.waits[id]) {
      still.set(w.kind, [...(still.get(w.kind) || []), w.ref]);
      continue;
    }
    const words = (part) => part.replaceAll(w.key, '<key>');
    const how = w.how ?? [];
    const known = how.filter((part) => Object.hasOwn(told.steps, words(part)));
    const short = known.reduce((next, part) => next.replaceAll(part, ''), w.next);
    lines.push(known.length ? waitLine({ ...w, next: `${short} (how, whole: board.mjs --site ${route} waits ${w.key})` }) : told.waits[id]);
    for (const part of how) told.steps[words(part)] = true;
  }
  if (still.size) lines.push(`waits still waiting: ${[...still].map(([kind, refs]) => `${kind} ${refs.join(', ')}`).join(' · ')} (their next steps again: board.mjs --site ${route} waits)`);
  return { lines, told };
}

// What the watcher told a session, {at, waits, steps, standing}, and when that session's context was last compacted. Each
// has one writer, the watcher and the SessionStart hook, so neither can undo the other's.
export const toldFile = (dir, session) => path.join(dir, 'data', `.waits-shown-${session}.json`);
const compactedFile = (dir, session) => path.join(dir, 'data', `.compacted-${session}`);

// What the session's context still holds of what it was told: nothing once it was compacted since, or when either file
// can't be read.
export function readTold(dir, session) {
  try {
    const told = JSON.parse(fs.readFileSync(toldFile(dir, session), 'utf8'));
    const compacted = fs.statSync(compactedFile(dir, session), { throwIfNoEntry: false });
    return compacted && !(compacted.mtimeMs < told.at) ? {} : told;
  } catch { return {}; }
}
// Marks the session's context compacted now.
export const markCompacted = (dir, session) => fs.writeFileSync(compactedFile(dir, session), `${new Date().toISOString()}\n`);
