// The base branch's build as its board shows it (domain.mjs buildBoard), read from its stored run (hub/try.mjs,
// data/try.json): the bar over the lanes and its build sheet.

// tries: the board's try.json. kind: what the board builds, web or app. main is the snapshot's.
// → null for a board whose base branch has no build
export function mainShown(tries, { main }, kind) {
  const run = tries.main;
  if (!run?.script || !run.sha) return null;
  const web = kind === 'web';
  const running = run.state === 'running';
  return { slug: run.slug, branch: run.branch || 'main', sha: run.sha.slice(0, 7), at: run.at,
    kind, state: run.state || null, since: run.since || null, url: web ? null : main?.install?.url || null,
    // While it builds or waits: what it waits behind, whether the owner started it or took it over, and whether it
    // builds the branch's newest commit, which a tap then takes over instead of starting again
    // ([The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)).
    waits: running && run.waits || null, tap: running && run.tap === true, newest: running && run.newest === true,
    // A web Main rebuilding, or whose new build failed, keeps its old server on the port: serving is that server's commit
    // (hub/try.mjs launchMain).
    port: web ? (run.state === 'ready' ? run.https : run.serving?.https) || null : null,
    serving: web && run.serving ? { sha: run.serving.sha.slice(0, 7), at: run.serving.at } : null,
    // A local board's pull from origin (hub/try.mjs pullMain), which Main's refresh icon shows.
    pull: tries.pull ? { running: tries.pull.running === true, error: tries.pull.error || null } : null };
}
