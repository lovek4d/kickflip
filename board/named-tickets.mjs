// The tickets a board's tasks already name, so the issue pull files each issue once.
import { heldTasks } from './held-tasks.mjs';

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
// The tickets a task on the board names, in any lane, its Done archive included: each stored ticket and #n for a
// GH-<n> id. → a Set
export async function namedTickets(site) {
  const { files, archived } = await heldTasks(site, "the issues tasks already name aren't known");
  const named = new Set();
  for (const item of [...files.flatMap(({ itemFile }) => itemFile.items || []), ...archived.map((a) => a.item)]) {
    if (item?.ticket) named.add(String(item.ticket));
    const n = /^GH-([1-9]\d*)$/.exec(String(item?.id ?? ''))?.[1];
    if (n) named.add(`#${n}`);
  }
  return named;
}
