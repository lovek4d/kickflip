// The GitHub poll's repo steps (hub.mjs runPoll): each board's branches fetched and its Main pulled, with Main built
// again on the boards a pull or a merge brought commits.
import { fetchTryBranches } from './fetch-branches.mjs';
import { pullMains, tryTick } from './try.mjs';

// merged: the routes a PR merged on since the last poll, fetched first
// (docs/adr/2026-11-03-1619-a-merge-refreshes-its-boards-main-at-once.md). manifest and tryManifest each read the
// manifest now, tryManifest's without the boards no try run may start for. A step that fails is logged, and the rest
// still run.
export async function pollRepos({ merged, manifest, tryManifest, log }) {
  const fetched = (what, options) => fetchTryBranches({ manifest: manifest(), log, ...options }).catch((e) => log(`${what} failed:`, e.message));
  const refresh = (what, routes) => { tryTick({ manifest: tryManifest(), routes }).catch((e) => log(`${what} refresh failed:`, e.message)); };
  if (merged.length) {
    await fetched('merge fetch', { routes: merged });
    log(`merged on ${merged.join(', ')}: fetched and refreshing Main`);
    refresh('merge', merged);
  }
  await fetched('fetch');
  // docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md
  try {
    const pulled = await pullMains({ manifest: manifest() });
    if (pulled.length) refresh('pull', pulled);
  } catch (e) { log('pull failed:', e.message); }
}
