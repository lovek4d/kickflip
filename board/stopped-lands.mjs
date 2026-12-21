import { builds } from './agent-kinds.mjs';
import { pidAlive } from './headless.mjs';
import { appendStatus, cardName } from './cards.mjs';
import { takeStoppedLand } from './land-marker.mjs';
import { settledLand } from './land-moves.mjs';
import { hasOpenRecord, openRuns, relaunchLander, stopHeldMerge } from './runs.mjs';

// docs/adr/2026-12-11-0930-a-land-stops-with-its-caller-and-the-board-says-so.md
// A land killed with its caller (the Bash tool's task stopped, a closed terminal) leaves its landing marker with a dead
// pid and no result. Each card in Landing with such a marker (land-marker.mjs takeStoppedLand) has it taken off and gets
// a fault line saying the land stopped with its caller. A held Merge's land shows its Merge again; a record left open
// with no live process is handed back (relaunchLander), the verified build waiting to land again as launchLanders
// leaves one whose lander exited; a builder still running keeps its record, and lands again itself. A stored land whose
// process is gone, with or without a marker, settles as the card's records leave it (land-moves.mjs settledLand).
// → how many stopped lands it found
export async function closeStoppedLands(site, items, io) {
  let stopped = 0;
  for (const item of items) {
    if (item.finished) continue;
    if (item.land?.state === 'landing') await settledLand(site, item.key);
    if (item.builder?.phase !== 'landing') continue;
    const marker = takeStoppedLand(await cardName(site, item.key));
    if (!marker) continue;
    stopped++;
    await appendStatus(site, item.key, 'land-failed', { why: `its land stopped with its caller (process ${marker.pid} is gone); land it again with builder verified or land` });
    let handed = false;
    if (marker.merge) await stopHeldMerge(site, item.key);
    else if (await hasOpenRecord(site, item.key) && !(await openRuns(site, item.key)).some((r) => builds(r) && Number.isInteger(r.pid) && pidAlive(r.pid))) {
      await relaunchLander(site, item.key);
      handed = true;
    }
    io.log({ call: 'lander', key: item.key, result: handed ? 'handed back' : 'fault line', reason: 'Its land stopped with its caller.', inputs: marker });
  }
  return stopped;
}
