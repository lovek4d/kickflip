// [A second land of a task refuses while its first runs](../docs/adr/2026-12-10-1300-a-second-land-of-a-task-refuses-while-its-first-runs.md)
// One land per card: ~/.claude/kickflip/landing/<card> {pid, at, merge?} while it runs, merge marking the land a held
// card's Merge tap started (finish.mjs landHeld). The marker is the host's, so it holds across every process that
// lands: the land pass's land run, the Merge tap, and a typed land of a card the pass can't land.
import fs from 'node:fs';
import path from 'node:path';
import { beforeBoot } from '../hub/live.mjs';
import { withHold } from '../shared/hold.mjs';
import { BoardError } from './checks.mjs';
import { alive, clearStoppedAsks, kickflipDir, living, untilGone } from './land-queue.mjs';

const markerOf = (card) => path.join(kickflipDir(), 'landing', encodeURIComponent(card));
const readMarker = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
// [A claim names a program, not just a number](../docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md)
const live = (held) => Number.isInteger(held?.pid) && !beforeBoot(held.at) && alive(held.pid);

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
      if (!merge) throw alreadyLanding(card, held);
      joined = true;
      await untilGone([file]);
    }
  }
  try { return await fn(); } finally { fs.rmSync(file, { force: true }); }
}

const alreadyLanding = (card, held) => new BoardError(`${card} is already landing (pid ${held.pid}, since ${held.at}); its outcome comes as its thread line, so don't land it again`);
// Refuses a finish of card while a land of it runs.
export function refuseLanding(card) {
  const held = runningLand(card);
  if (held) throw alreadyLanding(card, held);
}

// The live land of card, its landing marker {pid, at, merge?}, or null.
export function runningLand(card) {
  const held = readMarker(markerOf(card));
  return live(held) ? held : null;
}

// A rebase or CI fix run's `builder done` tests and pushes in its own command, which no land marks, and outlives the
// run's session when that ends first. So it is marked too: ~/.claude/kickflip/handing/<card>/<pid> {hold} while it runs,
// hold saying it is alive (shared/hold.mjs).
// [A second hand-back is refused while the first runs](../docs/adr/2026-12-31-0248-a-second-hand-back-is-refused-while-the-first-runs.md)
const handingOf = (card) => path.join(kickflipDir(), 'handing', encodeURIComponent(card));

// fn, card's hand-back, run under its mark. Refused while an earlier one runs: the mark is written before the others are
// read, so of two made at once, the later sees the earlier.
export async function handingBack(card, fn) {
  const file = path.join(handingOf(card), String(process.pid));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withHold(async (hold) => {
    fs.writeFileSync(file, JSON.stringify({ hold: hold.name }));
    try {
      const marks = await handBacks(card);
      const own = marks.find((m) => m.pid === process.pid);
      const first = marks.find((m) => m.at < own.at || (m.at === own.at && m.pid < own.pid));
      if (first) throw new BoardError(`${card}'s builder done is already running (pid ${first.pid}, since ${new Date(first.at).toISOString()}) and hands back by itself, so don't run it again while it does. It takes no commit made since its tests began: if you made one, run builder done again once it ends`);
      return await fn();
    } finally { fs.rmSync(file, { force: true }); }
  });
}

// Card's running hand-backs, each {pid, at: when it was marked}. The mark of one that is over is taken off.
export async function handBacks(card) {
  let pids;
  try { pids = fs.readdirSync(handingOf(card)); } catch { return []; }
  const marks = await Promise.all(pids.map(async (name) => {
    const file = path.join(handingOf(card), name);
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    if (at && await living(readMarker(file) ?? {}, Number(name))) return { pid: Number(name), at };
    fs.rmSync(file, { force: true });
    return null;
  }));
  return marks.filter(Boolean);
}
export const runningHandBack = async (card) => (await handBacks(card)).length > 0;

// Whether card's finish, a land or such a hand-back, runs in a process of its own: its run counts as working however
// its session's process stands (runs.mjs).
export const runningFinish = async (card) => Boolean(runningLand(card)) || runningHandBack(card);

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
