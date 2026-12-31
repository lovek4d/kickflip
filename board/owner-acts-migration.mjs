// [One check stops the orchestrator acting over what the owner did unseen](../docs/adr/2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md)
// Stores each Start the orchestrator hadn't been handed (start_unread) among its task's owner_acts.
import { changeEveryTask } from './every-task.mjs';
import { noteAct } from './unseen-acts.mjs';

/** @param {any} item */
function change(item) {
  if (item.start_unread === undefined) return false;
  noteAct(item, 'start', item.start_unread);
  delete item.start_unread;
  return true;
}

// → a line per file changed
/** @param {string} site */
export const storeOwnerActs = (site) => changeEveryTask(site, (_key, item) => change(item), (tasks) => `the unseen Start of ${tasks} kept with what else the owner did there`);
