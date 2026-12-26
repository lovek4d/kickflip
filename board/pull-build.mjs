// Starts tasks' builds in a test as the board does, through its pull
// ([Only the pull starts a ready task](../docs/adr/2026-12-26-0430-only-the-pull-starts-a-ready-task.md)).
import path from 'node:path';
import { editJSON } from './files.mjs';

// Marks each of ids in site's items.json ready, with the owner's Start behind it, which board (start-board.mjs
// startBoard's) hears as it hears any save. → once the pull that takes them has finished
export async function pullBuild(board, site, ...ids) {
  const go_ahead = { by: 'tap', at: new Date().toISOString() };
  await editJSON(path.join(site, 'data', 'items.json'), ({ items }) => {
    for (const item of items) if (ids.includes(item.id)) Object.assign(item, { phase: 'ready', go_ahead });
  });
  await board.settled();
}
