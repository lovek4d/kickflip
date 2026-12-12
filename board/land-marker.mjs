// [A second land of a task refuses while its first runs](../docs/adr/2026-12-10-1300-a-second-land-of-a-task-refuses-while-its-first-runs.md)
// One land per card: ~/.claude/kickflip/landing/<card> {pid, at, merge?} while it runs, merge marking the land a held
// card's Merge tap started (finish.mjs landHeld). The marker is the host's, so it holds across every process that
// lands: builder done and builder verified from the CLI or a tool call, land, a lander and the Merge tap.
import fs from 'node:fs';
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { alive, clearStoppedAsks, kickflipDir, untilGone } from './land-queue.mjs';

const markerOf = (card) => path.join(kickflipDir(), 'landing', encodeURIComponent(card));
const readMarker = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const live = (held) => Number.isInteger(held?.pid) && alive(held.pid);

// fn run under card's marker. A land asked for a card already landing refuses, naming the land that runs; a Merge tap's
// (merge) joins it instead (docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md): it waits for that land to
// end and → {joined: true}, so the caller reads what became of the card. A marker whose process is gone is taken over.
export async function landingAlone(card, fn, { merge = false } = {}) {
  const file = markerOf(card);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let joined = false;
  for (;;) {
    if (joined && !fs.existsSync(file)) return { joined: true };
    try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), ...(merge ? { merge } : {}) }), { flag: 'wx' }); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const held = readMarker(file);
      if (!live(held)) { fs.rmSync(file, { force: true }); continue; }
      if (!merge) throw new BoardError(`${card} is already landing (pid ${held.pid}, since ${held.at}); its outcome comes as its thread line, so don't land it again`);
      joined = true;
      await untilGone([file]);
    }
  }
  try { return await fn(); } finally { fs.rmSync(file, { force: true }); }
}

// The live land of card, its landing marker {pid, at, merge?}, or null.
export function runningLand(card) {
  const held = readMarker(markerOf(card));
  return live(held) ? held : null;
}

// A land of card whose process is gone without removing its marker, as a land killed with its caller leaves it: the
// marker {pid, at, merge?}, taken off, or null.
export function takeStoppedLand(card) {
  const held = readMarker(markerOf(card));
  if (!held || live(held)) return null;
  fs.rmSync(markerOf(card), { force: true });
  return held;
}

// After a stop: card's landing marker and the queued asks whose process was one of pids leave, so neither reads as
// waiting.
export function clearStoppedLand(card, pids) {
  if (pids.includes(readMarker(markerOf(card))?.pid)) fs.rmSync(markerOf(card), { force: true });
  clearStoppedAsks(pids);
}
