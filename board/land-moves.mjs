// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// The moves the board's steps make on a stored card's land, each read, checked and written under the item file's lock
// (land-state.mjs holds the table and writes the state).
import { isDeepStrictEqual } from 'node:util';
import { byLatestRun } from './agent-kinds.mjs';
import { cardName, loadToChange, parseKey } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { editJSON, itemSources, readJSON } from './files.mjs';
import { pidAlive } from './headless.mjs';
import { runningLand } from './land-marker.mjs';
import { isBuild, onlyChecked, waitsToLand } from './land-records.mjs';
import { dropLand, endTimes, endTry, endWait, moveLand, readLand, startTry, startWait, WAITING } from './land-state.mjs';
import { resumeOf } from './resumed-rows.mjs';
import { builderFiles, landingLine, readRecord } from './runs.mjs';
import { landStopped } from './stop-words.mjs';
import { unpushedOf } from './unpushed.mjs';

// change, which moves or drops the land of the item it is given, on the card at key. A change that leaves the land as it
// is writes nothing.
async function changeLand(site, key, change) {
  const { source, item } = await loadToChange(site, key);
  const tried = structuredClone(item);
  change(tried);
  if (isDeepStrictEqual(tried.land, item.land)) return;
  const { id } = parseKey(key);
  await editJSON(source.file, (itemFile) => change(itemFile.items.find((it) => it.id === id)));
}

// The card's land goes to state `to` with fields. A card in Done has no land to move.
export const landTo = (site, key, to, fields) => changeLand(site, key, (item) => { if (item.lane !== 'done') moveLand(item, to, fields); });

// Why the card no longer has this process's land, as the line land-cancelled takes it: closed (in Done), sent back
// (its build has no land any more) or stopped (its land is in another state, or another process's). → null while it has it
export async function landLost(site, key) {
  const { item } = await readItem(site, key);
  const land = readLand(item);
  if (item.lane === 'done') return 'closed';
  if (!land) return 'sent back';
  return land.state === 'landing' && land.run.pid === process.pid ? null : 'stopped';
}

// [One test gate decides whether a build may move on](../docs/adr/2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md)
// Why the card no longer wants the push of its build that starts now, in landLost's words, read each time it is asked. A
// push holds no landing land, so it goes by the land that waited as it started; a rebase or CI fix run's push has none,
// and is lost only once its card closes.
/** @param {string} site @param {string} key @returns {Promise<() => Promise<string | null>>} */
export async function pushLost(site, key) {
  const read = async () => (await readItem(site, key)).item;
  const began = await read();
  const waited = WAITING.includes(readLand(began)?.state);
  return async () => {
    const item = await read();
    if (item.lane === 'done') return began.lane === 'done' ? null : 'closed';
    if (!waited) return null;
    const land = readLand(item);
    if (!land) return 'sent back';
    return WAITING.includes(land.state) ? null : 'stopped';
  };
}

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
// What the test gate (test-gate.mjs) tells of one land's waits and test runs, and landInTurn of its commit, and over what
// finish.mjs says it ended as (LAND_ENDS), kept on the card's land. A card closed or handed back under its land has no
// landing land to keep them.
// [A land and its retests are resume points of the build's run](../docs/adr/2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md):
// each test run after the land's first writes its line, a resume point with the stored try's why and the tasks whose
// lands are among gained, the base branch's new commits.
export function landTries(site, key) {
  const kept = (change) => changeLand(site, key, (item) => { if (readLand(item)?.state === 'landing') change(item); });
  let retest = false;
  return {
    start: async ({ moved, gained }) => {
      let tried = null;
      await kept((item) => { startTry(item, moved); tried = item.land.tries.at(-1); });
      if (retest && tried) {
        const { why, base } = tried;
        const resume = { from: 'retest', notes_from: null, why, ...(base ? { base } : {}), landed: await landedIn(site, gained) };
        await landingLine(site, key, resumeOf(resume).why, resume);
      }
      retest = true;
    },
    end: (result) => kept((item) => endTry(item, result)),
    waits: () => kept(startWait),
    ready: () => kept(endWait),
    landed: (commit) => kept((item) => { item.land.sha = commit; endTimes(item, 'landed'); }),
    over: (end) => kept((item) => endTimes(item, end)),
  };
}

// The test run of the check of the card's build, asked for at asked, starts now, kept on the card as a step of its own: it is no
// land's. → what ends it, taking passed or failed
export async function startHandBackTests(site, key, asked) {
  const { source } = await loadToChange(site, key);
  const at = new Date().toISOString();
  const change = (edit) => editJSON(source.file, (itemFile) => edit(itemFile.items.find((it) => it.id === parseKey(key).id)));
  await change((item) => { (item.hand_back_tests ??= []).push({ asked, at }); });
  return (result) => change((item) => { Object.assign(item.hand_back_tests.find((run) => run.at === at), { ended: new Date().toISOString(), result }); });
}
// The keys of the board's tasks that landed one of commits, a land that hasn't closed its task yet included.
async function landedIn(site, commits) {
  const files = await Promise.all((await itemSources(site)).map(async ({ slug, file }) => ({ slug, items: (await readJSON(file, null))?.items ?? [] })));
  return files.flatMap(({ slug, items }) => items.filter((it) => commits.includes(it.land?.sha)).map((it) => `${slug}/${it.id}`));
}

// The card's build starts over, or hands back with calls to verify: it has no land until it is verified.
export const endLand = (site, key) => changeLand(site, key, dropLand);

// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The card's build was handed off at commit: the land pass starts its check next.
export const startCheck = (site, key, commit) => changeLand(site, key, (item) => {
  if (readLand(item)?.state === 'landed') dropLand(item);
  moveLand(item, 'checking', { check: { at: new Date().toISOString(), commit } });
});

// The running check of the card's hand-off made at at, which another run of the card may replace while it tests: holds,
// whether the card still waits on it; testing, the commit it now stands for; stands, whether it still waits on it and
// that is commit; pass, which leaves the build to the orchestrator's check when it does, answering whether it did.
/** @param {string} site @param {string} key @param {{at: string}} handOff */
export function buildCheck(site, key, { at }) {
  const holds = (item, commit = item.land?.check?.commit) => readLand(item)?.state === 'checking' && item.land.check.at === at && item.land.check.commit === commit;
  const read = async () => (await readItem(site, key)).item;
  return {
    holds: async () => holds(await read()),
    testing: (commit) => changeLand(site, key, (item) => { if (holds(item)) item.land.check.commit = commit; }),
    stands: async (commit) => holds(await read(), commit),
    pass: async (commit) => {
      let passed = false;
      await changeLand(site, key, (item) => {
        passed = holds(item, commit);
        if (passed) dropLand(item);
      });
      return passed;
    },
  };
}

// A builder is up on the card again: a land that had failed is over.
export const endFailedLand = (site, key) => changeLand(site, key, (item) => { if (readLand(item)?.state === 'failed') dropLand(item); });

// The card's land once no land of it runs, as its run records leave it: a build whose run was stopped failed, or has none
// when it was only being checked (onlyChecked), one that
// runs or waits on the board to resume it is fixing what the land hit (reason), one that closed with its land's commit
// on the base branch but not on origin is unpushed, a verified one that closed is verified, to land again, one whose
// check hasn't passed is checked again, and any other has no land. A build still at work with no land has none yet. A land another process runs, a landed one and a card in
// Done stay as they are, and so does a land already in that state. file and record settle it as though the record
// at file already read so, ahead of the write (build-resume.mjs markRerun). refused is what a verified land was refused
// for when the board can't resume its builder with it, kept on the land for the lander session the pass starts
// (landable.mjs).
/** @param {string} site @param {string} key @param {string} [reason] @param {{file?: string, record?: any, refused?: string}} [as] */
export async function settleLand(site, key, reason = 'its merge stopped before it finished', { file, record, refused } = {}) {
  const running = runningLand(await cardName(site, key));
  if (running && running.pid !== process.pid) return;
  const { source, item: stored } = await loadToChange(site, key);
  const records = (await Promise.all((await builderFiles(source.dir, stored.id)).map((f) => (f === file ? record : readRecord(f))))).filter(Boolean);
  const build = records.find((r) => r.started && isBuild(r) && (!r.done || r.rerun));
  const tree = records.filter((r) => r.worktree?.path).sort(byLatestRun).at(-1)?.worktree;
  const unpushed = !build && tree && (stored.land || waitsToLand(stored, records)) ? await unpushedOf(site, key, tree) : null;
  await changeLand(site, key, (item) => {
    const land = readLand(item);
    if (item.lane === 'done' || land?.state === 'landed') return;
    const checkStopped = Boolean(build?.stopped) && onlyChecked(land, records);
    const to = checkStopped ? null : build ? land && (build.stopped ? 'failed' : 'fixing') : unpushed ? 'unpushed' : waitsToLand(item, records) ? 'verified' : land?.check ? 'checking' : null;
    const check = land?.check && { check: land.check };
    if (to === land?.state && !refused) return;
    if (to === 'verified' && refused) moveLand(item, to, { refused });
    else if (to === 'failed') moveLand(item, to, landStopped(build.stopped.by, 'its run was stopped'));
    else if (to === 'fixing') moveLand(item, to, { from: build.rerun?.from ?? 'land', reason, ...(build.rerun?.from === 'check' ? check : {}) });
    else if (to === 'checking') moveLand(item, to, check);
    else if (to === 'unpushed') moveLand(item, to, { base: unpushed.base, error: unpushed.error ?? 'its merge stopped before the push' });
    else if (to) moveLand(item, to);
    else if (!build || checkStopped) dropLand(item);
  });
}

// The card's land, settled first when it reads landing and the process that ran it is gone. → the land, or null for none
export async function settledLand(site, key) {
  const land = readLand((await readItem(site, key)).item);
  if (land?.state !== 'landing' || pidAlive(land.run.pid)) return land;
  await settleLand(site, key);
  return readLand((await readItem(site, key)).item);
}

// The builder fixing the card's land closed its record without finishing. What a failed land resumed it for (from land)
// leaves a verified build, which waits to land again: the land's own tests judge the fix. New work the orchestrator
// resumed it for is unfinished, so the build has no land until it is verified again.
export const leaveFix = async (site, key, { from }) => (from === 'land' ? settleLand(site, key) : endLand(site, key));
