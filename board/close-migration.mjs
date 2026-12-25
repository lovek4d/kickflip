// [Every close goes through one place, which stores why](../docs/adr/2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md)
// The cause of every task closed before it was stored (migrations.mjs MIGRATIONS).
import { storeClose } from './close-cause.mjs';
import { changeEveryTask } from './every-task.mjs';

// Each task in Done, the archive's included, closed by the owner's own Done where the board had kept that (owner_closed,
// which goes), else earlier. → a line per file changed
/** @param {string} site */
export const storeCloses = (site) => changeEveryTask(site, (key, item) => {
  const byOwner = item.owner_closed;
  delete item.owner_closed;
  if (item.lane !== 'done' || item.closed) return byOwner !== undefined;
  storeClose(item, byOwner ? 'tap' : 'earlier', item.closed_at ?? item.lane_at ?? item.created);
  return true;
}, (tasks) => `stored what closed ${tasks}`);
