// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
// Takes the phases that named an agent's work off every task. Each read discussing, so its task is stored so, and keeps
// that word as one talked about does.
import { READER } from './agent-kinds.mjs';
import { changeEveryTask } from './every-task.mjs';
import { talk } from './lane-of.mjs';

const GONE = ['grilling', 'prototyping', 'reading'];

/** @param {any} item */
function change(item) {
  // A task's phase in Todo: the one it is in, or the one it left Todo in. In Progress a build reads too, which stays.
  const field = (item.lane ?? 'todo') === 'todo' ? 'phase' : 'todo_phase';
  const was = item[field];
  if (!GONE.includes(was)) return false;
  const { triaged } = item;
  // A triage into the phase the task is in still owes its investigation. One into another phase owes none, which the move
  // to discussing must not bring back.
  if (triaged?.phase === was) triaged.phase = 'discussing';
  else if (triaged) triaged.investigated_at ??= triaged.at;
  // The reader of a task in reading is the task's own work.
  if (was === 'reading') for (const brief of item.briefs ?? []) if (brief.kind === READER && !brief.skill) brief.own = true;
  // Its ask for the owner's Start didn't show there.
  if (field === 'phase' && item.waits_on_owner?.on === 'implement') delete item.waits_on_owner;
  item[field] = 'discussing';
  talk(item, item.created);
  return true;
}

// → a line per file changed
/** @param {string} site */
export const dropAgentPhases = (site) => changeEveryTask(site, (_key, item) => change(item), (tasks) => `${tasks} to discussing`);
