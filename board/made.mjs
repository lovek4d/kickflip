// [A task's sends go in the order written](../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
// When the owner wrote what the running request sends, by the page's clock (page-changes.mjs), for the events and lines
// it writes: each keeps that time as made, beside its ts, which stays when it arrived.
import { AsyncLocalStorage } from 'node:async_hooks';

/** @type {AsyncLocalStorage<{made: string, open: boolean}>} */
const writing = new AsyncLocalStorage();

// Runs run(), which takes a request whose words were written at made, an ISO time. What it starts that writes after it
// has ended is no part of the send.
/** @param {string} made @param {() => Promise<any>} run */
export async function writtenAt(made, run) {
  const own = { made, open: true };
  try { return await writing.run(own, run); } finally { own.open = false; }
}

// {made} for an event or line that arrived at ts, or nothing: for one no such request writes, and for one a clock ahead
// of the board's wrote, which counts as written when it arrived.
/** @param {string} ts @returns {{made?: string}} */
export function madeBefore(ts) {
  const own = writing.getStore();
  return own?.open && own.made < ts ? { made: own.made } : {};
}

// A thread line as it is written: the owner's keeps when they wrote it, and no other's does.
/** @template {{ts: string, who?: string}} T @param {T} line @returns {T & {made?: string}} */
export const asWritten = (line) => (line.who === 'love' ? { ...line, ...madeBefore(line.ts) } : line);
