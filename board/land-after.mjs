// [One place says what a stop or a restart does to a landing](../docs/adr/2026-12-31-1547-one-place-says-what-a-stop-or-a-restart-does-to-a-landing.md)
// What a card's land becomes once something happened to its build's run. It reads and writes nothing: land-moves.mjs reads
// the records, asks, and makes the move under the item file's lock.
import { goingBuild, onlyChecked, waitsToLand } from './land-records.mjs';
import { landStopped } from './stop-words.mjs';

/**
 * What happened, with what the answer needs beside the card:
 * - started: a new build started, or one was handed back with calls to verify. It has no land until it is verified.
 * - handed-off: the build waits for the board's check of it. check is its {at, commit}.
 * - checked: that check passed, which leaves the build to the orchestrator.
 * - up: a resumed builder is up, so a land that had failed is over.
 * - stopped: a stop of run, by whom when the owner. build is a running agent of the build's, land a land's own process or
 *   its wait for its turn, and wait what the build had coming with no agent of its own: its check, or a resume.
 * - left: the builder fixing the land closed without finishing. What a failed land resumed it for leaves a verified
 *   build, which the land's own tests judge; anything else is unfinished work, with no land until it is verified again.
 * - stalled: the orchestrator flagged the card. A failed land stays failed, or the next pass would land it again.
 * - settled: no land of the card runs any more, so its run records say where it stands. reason is what a builder about
 *   to resume is to fix. refused is what a verified land was refused for when the board can't resume its builder with it,
 *   kept for the lander session the pass starts (landable.mjs). unpushed is {base, error?} when its commit is on the base
 *   branch but not on origin.
 * @typedef {'started' | 'handed-off' | 'checked' | 'up' | 'stopped' | 'left' | 'stalled' | 'settled'} Happened
 * @typedef {{run?: 'build' | 'land' | 'wait', by?: string, check?: any, reason?: string, refused?: string, unpushed?: any}} Facts
 */

// item's land after what happened, land the one it has (land-state.mjs readLand) and records its run records.
// → land itself when it stays as it is, null for none, else {state, ...fields} to move to
/** @param {Happened} what @param {{item: any, land: any, records?: any[]} & Facts} card @returns {any} */
export function landAfter(what, { item, land, records = [], ...facts }) {
  if (what === 'started' || what === 'checked') return null;
  if (what === 'handed-off') return { state: 'checking', check: facts.check };
  if (what === 'up') return land?.state === 'failed' ? null : land;
  // A closed card's land, and one that landed, stay as they are.
  if (item.lane === 'done' || land?.state === 'landed') return land;
  if (what === 'stopped') return afterStop(land, records, facts);
  if (what === 'left' && land?.state === 'fixing' && land.from !== 'land') return null;
  if (what === 'stalled' && land?.state === 'failed') return land;
  const next = asRecordsSay(item, land, records, facts);
  return next?.state === land?.state && !facts.refused ? land : next;
}

// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// A stop of a build that is only being checked fails no land. Any other fails it, so no pass lands it again, but a stop
// of what the build had coming leaves a land no builder was fixing.
/** @param {any} land @param {any[]} records @param {Facts} facts */
function afterStop(land, records, { run, by }) {
  if (onlyChecked(land, records)) return null;
  const check = land?.check && { check: land.check };
  if (run === 'land') return { state: 'failed', ...landStopped(by), ...check };
  if (!land || land.state === 'failed' || (run === 'wait' && land.state !== 'fixing')) return land;
  return { state: 'failed', ...landStopped(by, 'its run was stopped'), ...check };
}

// A build that runs, or that the board is to resume, is fixing the land it has, unless it was stopped. A closed one's
// land is unpushed, waits to land again, or is checked again; and one with none of those has no land.
/** @param {any} item @param {any} land @param {any[]} records @param {Facts} facts */
function asRecordsSay(item, land, records, { reason, refused, unpushed }) {
  const build = goingBuild(records);
  if (build?.stopped) return afterStop(land, records, { run: 'build', by: build.stopped.by });
  const check = land?.check && { check: land.check };
  if (build) return land && { state: 'fixing', from: build.rerun?.from ?? 'land', reason, ...(build.rerun?.from === 'check' ? check : {}) };
  if (unpushed) return { state: 'unpushed', base: unpushed.base, error: unpushed.error ?? 'its merge stopped before the push' };
  if (waitsToLand(item, records)) return { state: 'verified', ...(refused ? { refused } : {}) };
  return check ? { state: 'checking', ...check } : null;
}
