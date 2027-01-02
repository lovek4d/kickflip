// [A landed task that still waits on you counts as open everywhere](../docs/adr/2027-01-01-1656-a-landed-task-that-still-waits-on-you-counts-as-open-everywhere.md)
// It works out no lane and imports nothing, so the thread's modules may reach it (thread.test.mjs).

// What is left on a card stored Done: a Next set since it closed, or null. A close clears the Next it had
// (apply-change.mjs).
/** @param {{lane?: string, next?: string, next_at?: string, closed_at?: string}} item */
export const nextLeft = (item) => (item.lane === 'done' && item.next && item.next_at && String(item.next_at) >= String(item.closed_at || '') ? String(item.next) : null);
// Whether something keeps a landed task open until the owner's Done: its owner step, its release or its Next.
/** @param {{lane?: string, owner_step?: string, release?: unknown, next?: string, next_at?: string, closed_at?: string}} item */
export const holdsOpen = (item) => Boolean(item.owner_step || item.release || nextLeft(item));
// Whether the stored task is over for the owner. Its lane alone says only that its work landed or it closed: one that
// something holds open is drawn In Review (domain.mjs workItem).
/** @param {Parameters<typeof holdsOpen>[0]} item */
export const isOver = (item) => item.lane === 'done' && !holdsOpen(item);
