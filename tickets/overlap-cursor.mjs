// [The Linear comment poll reads an overlap behind its mark](../docs/adr/2026-12-16-1115-the-linear-comment-poll-reads-an-overlap-behind-its-mark.md)
// A reader's place in entries read by their time, where one can share a time with another or turn up behind a newer one:
// {at, from, ids}. at is the newest time taken; from, where the reading started, behind which nothing is ever taken;
// ids, the time of each entry taken within OVERLAP_MS behind at, by its id. A cursor with only an at starts there.
export const OVERLAP_MS = 60_000;
/** @typedef {{ at: string, from?: string, ids?: Record<string, string> }} Cursor */

// The time the cursor reads after.
export function readAfter({ at, from = at }) {
  const behind = new Date(Date.parse(at) - OVERLAP_MS).toISOString();
  return behind > from ? behind : from;
}

export const unread = (cursor, id, time) => time > readAfter(cursor) && !Object.hasOwn(cursor.ids ?? {}, id);

// The cursor once it has taken entries, each [id, time].
export function passed({ at, from = at, ids = {} }, entries) {
  const taken = [...Object.entries(ids), ...entries];
  const next = { at: entries.reduce((newest, [, time]) => (time > newest ? time : newest), at), from };
  const after = readAfter(next);
  return { ...next, ids: Object.fromEntries(taken.filter(([, time]) => time > after)) };
}
