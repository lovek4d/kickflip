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

// [Everything you send shows when you wrote it, by one rule](../docs/adr/2026-12-31-1832-everything-you-send-shows-when-you-wrote-it.md)
// The made of source, an event or a thread line, as a field for what is made from it to carry, which whenWritten
// (requests.mjs) reads; nothing where it has none.
/** @param {{made?: string}} source @returns {{made?: string}} */
export const madeOf = (source) => (source.made ? { made: source.made } : {});

// The change a page sent that the running code is taking, open until it has run: made as above, when each setting was
// last changed (times), the list it is to (list, for a list whose entries each keep a time), what it changed (entries),
// each kept as changed at made once it is in (page-changes.mjs), and late, whether what it sets was changed since made.
/** @type {AsyncLocalStorage<{open: boolean, made: string, times: Record<string, string>, list: string | null, entries: string[], late: boolean}>} */
export const taking = new AsyncLocalStorage();
// Whether the running tap on a task is older than the last change of what it sets, so it sets nothing.
export const lateTap = () => { const own = taking.getStore(); return Boolean(own?.open && own.late); };
// The running tap set nothing after all, so it moves no time.
export function setNothing() { const own = taking.getStore(); if (own?.open) own.entries = []; }
export const entryName = (list, id) => `${list} ${id}`;

// Whether the running change to a list may change its entry id: not when that one was changed since it was made, removed
// included. Always, for a change no page sent by itself.
// ([A change to a list goes by each entry's own time](../docs/adr/2026-12-31-1157-a-change-to-a-list-goes-by-each-entrys-own-time.md))
/** @param {string} id */
export function takesEntry(id) {
  const own = taking.getStore();
  if (!own?.open || !own.list) return true;
  const name = entryName(own.list, id);
  if (own.made < (own.times[name] ?? '')) return false;
  own.entries.push(name);
  return true;
}

// A thread line as it is written: the owner's keeps when they wrote it, and no other's does.
/** @template {{ts: string, who?: string}} T @param {T} line @returns {T & {made?: string}} */
export const asWritten = (line) => (line.who === 'love' ? { ...line, ...madeBefore(line.ts) } : line);
