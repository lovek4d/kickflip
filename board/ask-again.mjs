import { STAGED_PHASES } from './briefs-due.mjs';
import { appendCommand, leftTodo, loadToChange } from './cards.mjs';
import { editItem } from './edit-item.mjs';
import { talkOver } from './todo-phase.mjs';

// A question published on a staged or ready card leaves the owner something to decide, so the card is discussing again.
// Its line says the Start came off.
export async function askAgain(site, key) {
  if (!(await loadToChange(site, key).catch(() => null))) return;
  const moved = await editItem(site, key, (item) => {
    if (!STAGED_PHASES.includes(item.phase) || leftTodo(item)) return false;
    talkOver(item);
    return true;
  });
  if (moved) await appendCommand(site, key, { command: 'discussing' });
}
