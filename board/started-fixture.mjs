// The owner's Start on the tasks a test writes into an item file by hand
// ([The board stores who let a task start](../docs/adr/2026-12-25-0306-the-board-stores-who-let-a-task-start.md)): a board
// stores one on every task past it, and starts, lands and merges none without.

// What the owner's Start stores on a task (go-ahead.mjs), for a test that seeds one past it.
export const STARTED = { go_ahead: { by: 'tap', at: '2026-10-22T10:00:00.000Z' } };
// items as an item file holds them: a task staged, ready or past Todo has had its Start, unless the test names its
// go_ahead, undefined for none.
export const withStarts = (items) => items.map((it) => (
  !('go_ahead' in it) && (['staging', 'ready'].includes(it.phase) || ['progress', 'review', 'done'].includes(it.lane) || it.prs) ? { ...it, ...STARTED } : it));
