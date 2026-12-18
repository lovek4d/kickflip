// The cards the board's land pass may land, read from their stored land and run records.
import { existsSync } from 'node:fs';
import { HELPER, byLatestRun } from './agent-kinds.mjs';
import { cardName } from './cards.mjs';
import { itemSources, readJSON } from './files.mjs';
import { runningLand } from './land-marker.mjs';
import { handedBackAt, landLeftAt, unverifiedCalls } from './land-records.mjs';
import { readLand, WAITING } from './land-state.mjs';
import { cardQuestions } from './questions.mjs';
import { builderFiles, isLanding, readRecord } from './runs.mjs';
import { unpushedOf } from './unpushed.mjs';
import { providerOf } from '../shared/run-log.mjs';

// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// The cards whose verified build waits to land: handed back (land-records.mjs handedBackAt), or closed without the mark
// (landLeftAt) with a land that waits (land-state.mjs WAITING) or the landing line as its latest status line
// (isLanding), every call on their records verified. A lander lands one with no skip; skip says why one gets none
// (land-step.mjs landStep reads it as the card's step): {step: 'worktree-gone'}, else {step: 'resuming'} while its build
// waits on the board to resume its builder (rerun: the orchestrator's builder resume, a failed land), else
// {step: 'asking'} while a question on it is open, else {step: 'running'} while a land of it runs. unpushed is
// {base, error} when its land stopped with its commit on base, not origin (unpushedOf), or null. What blocks the card,
// and whether it finished, are the built card's (domain.mjs landSkipOf, finished): the snapshot reader calls this before
// any card is built (snapshot.mjs readSnapshot), so its callers apply them.
// → [{key, verified, kind, model, skip, unpushed}], verified the newest verification's time, and kind and model the newest
// record's, so the lander runs as the agent that built the card.
export async function landable(site) {
  const out = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const item of itemFile?.items || []) {
      const records = (await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readRecord(f)))).filter(Boolean);
      const key = `${source.slug}/${item.id}`;
      // The thread is read only for a build whose stored land doesn't say it waits.
      if (!handedBackAt(records) && !(landLeftAt(item, records) && (WAITING.includes(readLand(item)?.state) || await isLanding(site, key)))) continue;
      const verified = records.map((r) => r.verified?.at).filter(Boolean).sort().at(-1);
      if (!verified || records.some((r) => unverifiedCalls(r).length)) continue;
      const builds = records.filter((r) => r.kind !== HELPER).sort(byLatestRun);
      const newest = builds.findLast((r) => r.worktree?.path);
      const skip = !newest || !existsSync(newest.worktree.path) ? { step: 'worktree-gone' }
        : records.some((r) => r.rerun) ? { step: 'resuming' }
        : (await cardQuestions(site, key)).asked.some((q) => q.state === 'open') ? { step: 'asking' }
        : runningLand(await cardName(site, key)) ? { step: 'running' } : null;
      const built = newest ?? builds.at(-1);
      out.push({ key, verified, kind: providerOf(built?.kind), model: built?.model, skip, unpushed: newest ? await unpushedOf(site, key, newest.worktree) : null });
    }
  }
  return out;
}
