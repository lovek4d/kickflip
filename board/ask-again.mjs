// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
import { appendCommand, leftTodo, loadToChange } from './cards.mjs';
import { editItem } from './edit-item.mjs';
import { moveTodo } from './todo-phase.mjs';

// A question published on a ready card leaves the owner something to decide, so it is staged again, its Start kept: no
// build starts, and its staging check opens once no question is open (domain.mjs orchestratorWaitsOf).
export async function askAgain(site, key) {
  if (!(await loadToChange(site, key).catch(() => null))) return;
  // The line and the wait share one moment, as questions.mjs stage writes them.
  const at = new Date().toISOString();
  const moved = await editItem(site, key, (item) => {
    if (item.phase !== 'ready' || leftTodo(item)) return false;
    moveTodo(item, 'staging', { at });
    return true;
  });
  if (moved) await appendCommand(site, key, { command: 'staged', ts: at });
}
