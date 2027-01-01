// [The board stores who let a task start](../docs/adr/2026-12-25-0306-the-board-stores-who-let-a-task-start.md)
// A task's go-ahead, item.go_ahead {by, at}: who or what let it start, and when. todo-phase.mjs moveTodo asks for it
// before a task is staged or ready, and only cancelStart takes it off; every builder start (ready-gate.mjs) and every land
// (finish.mjs landCard) reads it. It stays on a task past Todo for good, so a rework goes on the first one.
import { fail } from './checks.mjs';

// What may let a task start: the owner's own Start; a switch they turned on (Auto start); a split, for each part of a split task with Auto start on; a schedule; a standing rule they approved,
// which nothing writes yet; and earlier, a task already past its Start when the board began to store this.
export const CAUSES = ['tap', 'switch', 'split', 'schedule', 'rule', 'earlier'];

/** @typedef {import('./stored.d.ts').Item} Item */

/** @param {Pick<Item, 'go_ahead' | 'start_cancelled'>} item @param {string} by one of CAUSES @param {string} [at] */
export function letStart(item, by, at = new Date().toISOString()) {
  if (!CAUSES.includes(by)) throw new Error(`"${by}" is nothing that lets a task start`);
  item.go_ahead = { by, at };
  delete item.start_cancelled;
}

// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// The owner's cancel gives its time, byOwner, after which only their own Start lets the task go ahead: Auto start leaves it
// to them.
/** @param {Pick<Item, 'go_ahead' | 'start_cancelled'>} item @param {string} [byOwner] */
export function cancelStart(item, byOwner) {
  delete item.go_ahead;
  if (byOwner) item.start_cancelled = byOwner;
}

// name is what the refusal calls the task.
/** @param {string} name @param {Pick<Item, 'go_ahead'>} item */
export function refuseNoStart(name, item) {
  if (!item.go_ahead) fail(`${name} has had no Start, so it isn't staged and no build starts on it: in Todo, ask for the owner's Start with thread --implement, or stage it with item implement while Auto start is on`);
}
