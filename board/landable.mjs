// The cards the board's land pass may land, read from their stored land.
import { existsSync } from 'node:fs';
import { HELPER, builds, byLatestRun } from './agent-kinds.mjs';
import { cardName } from './cards.mjs';
import { doneAsked } from './done-ask.mjs';
import { itemSources, readKept } from './files.mjs';
import { runningLand } from './land-marker.mjs';
import { landRests, landRound, unverifiedCalls } from './land-records.mjs';
import { openLand, STEPS } from './land-state.mjs';
import { cardQuestions } from './questions.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { providerOf } from '../shared/run-log.mjs';

// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The cards the land pass has a step for (land-state.mjs STEPS) in the board's hands (land-records.mjs landRests): a
// stored land that waits, every call on its records verified, and a build being checked, which needs no session and
// waits on no question. A lander lands one with no skip; skip says why one gets none (land-step.mjs landStep
// reads it as the card's step): {step: 'worktree-gone'}, else {step: 'asking'} while a question on it is open, else
// {step: 'running'} while a land of it runs, else {step: 'done-asked'} while it is held since an ask for Done
// (done-ask.mjs). What blocks the card, and whether it is in Done, are the built card's
// (domain.mjs landSkipOf, lane): the snapshot reader calls this before any card is built (snapshot.mjs
// readSnapshot), so its callers apply them. session is why a land needs an agent's session rather than the plain
// process (land-pass.mjs launchLanders), or null: it was refused and the board can't resume its builder with that, or the
// owner answered an ask the builder deferred since the build was made ready, which may change it.
// → [{key, land, verified, kind, model, skip, session}], verified the land's round (landRound), and kind and model the newest
// record's, so the lander runs as the agent that built the card.
export async function landable(site) {
  const out = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readKept(source.file, null);
    for (const item of itemFile?.items || []) {
      const land = openLand(item);
      if (item.lane === 'done' || !STEPS.includes(land?.state)) continue;
      const records = (await Promise.all((await builderFiles(source.dir, item.id)).map((f) => readRecord(f)))).filter(Boolean);
      if (!landRests(item, records) || (!land.check && records.some((r) => unverifiedCalls(r).length))) continue;
      const key = `${source.slug}/${item.id}`;
      const own = records.filter((r) => builds(r) && r.kind !== HELPER).sort(byLatestRun);
      const newest = own.findLast((r) => r.worktree?.path);
      const { asked } = await cardQuestions(site, key);
      const skip = !newest || !existsSync(newest.worktree.path) ? { step: 'worktree-gone' }
        : land.check ? null
        : asked.some((q) => q.state === 'open') ? { step: 'asking' }
        : runningLand(await cardName(site, key)) ? { step: 'running' }
        : doneAsked(item) ? { step: 'done-asked' } : null;
      const built = newest ?? own.at(-1);
      const verified = landRound(records, land);
      const answered = asked.some((q) => q.ask && q.answers.some((a) => String(a.ts) > verified));
      const session = land.check ? null : land.refused ? `its land was refused: ${land.refused}` : answered ? "the owner answered the builder's deferred asks" : null;
      out.push({ key, land, verified, kind: providerOf(built?.kind), model: built?.model, skip, session });
    }
  }
  return out;
}
