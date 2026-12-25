// [The board stores who let a task start](../docs/adr/2026-12-25-0306-the-board-stores-who-let-a-task-start.md)
// The go-ahead of every task on a board from before it was stored (migrations.mjs MIGRATIONS).
import { implementAsk } from './ask-start.mjs';
import { inIntake } from './asks.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { leftTodo } from './cards.mjs';
import { changeEveryTask } from './every-task.mjs';
import { readEvents } from './files.mjs';
import { cancelStart, letStart } from './go-ahead.mjs';
import { startedBy } from './implement-on-record.mjs';

// Each task staged, ready or past Todo, the archive's included, gets one whose cause is earlier, so nothing ready, building
// or landing stops for the check. A New ask that came with its Start gets that Start. A task whose Start the owner
// cancelled, with none since, stores the Cancel. → a line per file changed
/** @param {string} site */
export async function storeStarts(site) {
  const events = await readEvents(site);
  const asks = new Map(events.filter((e) => e.kind === 'ask').map((e) => [e.id, e]));
  const cancels = new Map(events.filter((e) => e.kind === 'card-cancel').map((e) => [e.data?.key, String(e.ts)]));
  return changeEveryTask(site, (key, item) => {
    if (item.go_ahead || item.start_cancelled) return false;
    if (leftTodo(item) || STAGED_PHASES.includes(item.phase)) letStart(item, 'earlier', item.staged_at ?? item.ready_at ?? item.lane_at ?? item.created);
    else if (item.from_ask && inIntake(item) && implementAsk(events, item.from_ask)) letStart(item, startedBy(asks.get(item.from_ask)), asks.get(item.from_ask).ts);
    else if (cancels.has(key)) cancelStart(item, cancels.get(key));
    else return false;
    return true;
  }, (tasks) => `stored who let ${tasks} start`);
}
