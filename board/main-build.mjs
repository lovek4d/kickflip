// The base branch's build as its board shows it (domain.mjs buildBoard), read from its stored run (hub/try.mjs,
// data/try.json): the bar over the lanes and its sheet.
import { buildNameOf, buildScriptOf } from './build-script.mjs';

// tries: the board's try.json. kind: what the board builds, web or app. main, mainLog and mainLogTimes are the snapshot's.
// → null for a board whose base branch has no build
export function mainShown(tries, { main, mainLog, mainLogTimes }, kind) {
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
    pull: tries.pull ? { running: tries.pull.running === true, error: tries.pull.error || null } : null,
    // The script main's run used: its board's build target, the repo's .kickflip/ one, or the board's scripts/ one in
    // kickflip for a run that keeps when that script was saved (hub/try-main.mjs savedOf).
    script: run.saved ? `scripts/${buildNameOf(run.target)} in kickflip` : buildScriptOf(run.target),
    // A failing build's last lines and times, for Main's sheet
    // (docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md).
    log: run.state === 'failed' ? mainLog || [] : null, logTimes: mainLogTimes || null };
}
