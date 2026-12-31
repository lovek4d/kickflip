// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)
// The one mark of that hold, item.done_asked: when the owner was last asked for Done on a task with a build to land. The
// ask itself (waits_on_owner, owner-ask.mjs) ends at the next words on the task; the hold stays until builder verified,
// builder resume, the owner's Merge or the task's close lifts it, so no message lands a build the owner chose to close.
// It imports nothing: what reads and writes the item both use it.

// Whether item's build is held: nothing lands it, and no failed check or land of it resumes its builder. An ask still
// standing holds it too, as one stored before the mark was.
export const doneAsked = (item) => Boolean(item.done_asked) || item.waits_on_owner?.on === 'close';

// Stores the ask for the owner's Start or Done (on: implement | close) on item.
export function askOwner(item, on) {
  const at = new Date().toISOString();
  item.waits_on_owner = { on, at };
  if (on === 'close' && ['progress', 'review'].includes(item.lane)) item.done_asked = at;
}

export function liftDoneAsk(item) {
  delete item.done_asked;
  if (item.waits_on_owner?.on === 'close') delete item.waits_on_owner;
}

// The owner's Merge on a held card. tapped, the tap's time, is the go that the land it starts, and a lander after it,
// finish on, and lifts a hold.
export function tapOn(item) {
  item.merge_ready.tapped = new Date().toISOString();
  liftDoneAsk(item);
}

// What the orchestrator reads on a held build once the ask has ended.
export const heldNote = (key) => `Its land is held since you asked for Done on it: builder verified ${key} lands it, builder resume ${key} --text "<what to change>" sends it back, and the owner's Merge or a reopen lifts the hold too`;
