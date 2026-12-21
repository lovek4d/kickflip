// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// The moves the board's steps make on a stored card's land, each read, checked and written under the item file's lock
// (land-state.mjs holds the table and writes the state).
import { isDeepStrictEqual } from 'node:util';
import { builds, HELPER } from './agent-kinds.mjs';
import { cardName, loadItem, parseKey } from './cards.mjs';
import { editJSON } from './files.mjs';
import { runningLand } from './land-marker.mjs';
import { waitsToLand } from './land-records.mjs';
import { dropLand, endTry, moveLand, readLand, startTry } from './land-state.mjs';
import { builderFiles, readRecord } from './runs.mjs';

// change, which moves or drops the land of the item it is given, on the card at key. A change that leaves the land as it
// is writes nothing.
async function changeLand(site, key, change) {
  const { source, item } = await loadItem(site, key);
  const tried = structuredClone(item);
  change(tried);
  if (isDeepStrictEqual(tried.land, item.land)) return;
  const { id } = parseKey(key);
  await editJSON(source.file, (itemFile) => change(itemFile.items.find((it) => it.id === id)));
}

// The card's land goes to state `to` with fields. A card in Done has no land to move.
export const landTo = (site, key, to, fields) => changeLand(site, key, (item) => { if (item.lane !== 'done') moveLand(item, to, fields); });

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
// What land.mjs landInTurn tells of the land's test runs, kept on the card's land. A card closed or handed back under
// its land has no landing land to keep them.
export function landTries(site, key) {
  const kept = (change) => changeLand(site, key, (item) => { if (readLand(item)?.state === 'landing') change(item); });
  return {
    start: (moved) => kept((item) => startTry(item, moved)),
    end: (result) => kept((item) => endTry(item, result)),
  };
}

// The card's build starts over, or hands back with calls to verify: it has no land until it is verified.
export const endLand = (site, key) => changeLand(site, key, dropLand);

// The card's land once no land of it runs, as its run records leave it: a build whose run was stopped failed, one that
// runs or waits on the board to resume it is fixing what the land hit (reason), a verified one that closed is verified,
// to land again, and any other has no land. A build still at work with no land has none yet. A land another process runs,
// a landed one and a card in Done stay as they are, and so does a land already in that state. marked {file, record}
// settles it as though the record at file already read so, ahead of the write (build-resume.mjs markRerun).
export async function settleLand(site, key, reason = 'its land stopped before it finished', marked) {
  const running = runningLand(await cardName(site, key));
  if (running && running.pid !== process.pid) return;
  const { source, item: { id } } = await loadItem(site, key);
  const records = (await Promise.all((await builderFiles(source.dir, id)).map((f) => (f === marked?.file ? marked.record : readRecord(f))))).filter(Boolean);
  const build = records.find((r) => r.started && builds(r) && ![HELPER, 'install'].includes(r.kind) && (!r.done || r.rerun));
  await changeLand(site, key, (item) => {
    const land = readLand(item);
    if (item.lane === 'done' || land?.state === 'landed') return;
    const to = build ? land && (build.stopped ? 'failed' : 'fixing') : waitsToLand(item, records) ? 'verified' : null;
    if (to === land?.state) return;
    if (to === 'failed') moveLand(item, to, { reason: 'its run was stopped' });
    else if (to === 'fixing') moveLand(item, to, { from: build.rerun?.from ?? 'land', reason });
    else if (to) moveLand(item, to);
    else if (!build) dropLand(item);
  });
}

// The builder fixing the card's land closed its record without finishing. What a failed land resumed it for (from land)
// leaves a verified build, which waits to land again: the land's own tests judge the fix. New work the orchestrator
// resumed it for is unfinished, so the build has no land until it is verified again.
export const leaveFix = async (site, key, { from }) => (from === 'land' ? settleLand(site, key) : endLand(site, key));
