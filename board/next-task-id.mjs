// The number a board's next task takes.
import { heldTasks } from './held-tasks.mjs';

// The next task's id, T-<n> past the highest on the board, its Done archive included, so a key is never reused. Run under
// the tickets lock (cards.mjs ticketWrite).
// A card dropped from its item file (dropCard) leaves its number there as last_task.
export async function nextTaskId(site) {
  const { files, archived } = await heldTasks(site, "the next task number isn't known and nothing was changed");
  const ids = [...files.flatMap(({ itemFile }) => (itemFile.items || []).map((it) => it.id)), ...archived.map((a) => a.item?.id)];
  const dropped = files.map(({ itemFile }) => Number(itemFile.last_task) || 0);
  return `T-${Math.max(0, ...dropped, ...ids.map((id) => Number(/^T-([1-9]\d*)$/.exec(String(id))?.[1] || 0))) + 1}`;
}
