// The cards the board's land pass may land, read from their stored land.
import { existsSync } from 'node:fs';
import { HELPER, builds, byLatestRun } from './agent-kinds.mjs';
import { cardName } from './cards.mjs';
import { itemSources, readJSON } from './files.mjs';
import { runningLand } from './land-marker.mjs';
import { landRests, landRound, unverifiedCalls } from './land-records.mjs';
import { openLand, WAITING } from './land-state.mjs';
import { cardQuestions } from './questions.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { providerOf } from '../shared/run-log.mjs';

// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// The cards whose stored land waits (land-state.mjs WAITING) in the board's hands (land-records.mjs landRests), every
// call on their records verified. A lander lands one with no skip; skip says why one gets none (land-step.mjs landStep
// reads it as the card's step): {step: 'worktree-gone'}, else {step: 'asking'} while a question on it is open, else
// {step: 'running'} while a land of it runs. What blocks the card, and whether it finished, are the built card's
// (domain.mjs landSkipOf, finished): the snapshot reader calls this before any card is built (snapshot.mjs
// readSnapshot), so its callers apply them.
// → [{key, land, verified, kind, model, skip}], verified the land's round (landRound), and kind and model the newest
// record's, so the lander runs as the agent that built the card.
export async function landable(site) {
  const out = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const item of itemFile?.items || []) {
      const land = openLand(item);
      if (item.lane === 'done' || !WAITING.includes(land?.state)) continue;
      const records = (await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readRecord(f)))).filter(Boolean);
      if (!landRests(item, records) || records.some((r) => unverifiedCalls(r).length)) continue;
      const key = `${source.slug}/${item.id}`;
      const own = records.filter((r) => builds(r) && r.kind !== HELPER).sort(byLatestRun);
      const newest = own.findLast((r) => r.worktree?.path);
      const skip = !newest || !existsSync(newest.worktree.path) ? { step: 'worktree-gone' }
        : (await cardQuestions(site, key)).asked.some((q) => q.state === 'open') ? { step: 'asking' }
        : runningLand(await cardName(site, key)) ? { step: 'running' } : null;
      const built = newest ?? own.at(-1);
      out.push({ key, land, verified: landRound(records), kind: providerOf(built?.kind), model: built?.model, skip });
    }
  }
  return out;
}
