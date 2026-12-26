// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// The land of a card's build, from the check of its hand-off, stored on its item file entry as item.land {state, since, …}
// (stored.d.ts Land). This module is the one that writes it; land-moves.mjs makes the moves the board's steps ask for.
// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md):
// a land with a check is a build's that hasn't passed its check yet: being checked, fixed after it, or failed.

/** @typedef {{key: string, stall: string}} Ways the card's key, and the words of the orchestrator's stall, a wait's way out when no fix comes */

// Each state: mover, who acts next; card, the words on the card, a checking, verified or landing one's before its newest
// step (landing-line.mjs verifyStep); tone, how the card draws them: live (a run has it or is
// due), or danger, a fault; next, the Next of the orchestrator's waits line; commands, the board commands that act on
// it; to, the states it may move to. card and next take the stored land, and next the Ways too.
/** @type {Record<string, {mover: string, tone: string, card: (land: any) => string, next: (land: any, ways: Ways) => string, commands: string[], to: string[]}>} */
export const LAND_STATES = {
  checking: {
    mover: 'the board',
    tone: 'live',
    card: () => 'Verifying · quick check',
    next: () => 'The board checks the handed-off build, and resumes its builder if a test fails',
    commands: ['lander', 'builder resume'],
    to: ['checking', 'verified', 'fixing', 'failed', 'landed'],
  },
  verified: {
    mover: 'the board',
    tone: 'live',
    card: () => 'Verifying · waiting to test',
    next: () => 'The board lands the verified build once nothing blocks or pauses it',
    commands: ['lander', 'land', 'builder resume'],
    to: ['checking', 'landing', 'verified', 'fixing', 'failed', 'unpushed', 'landed'],
  },
  landing: {
    mover: 'the land',
    tone: 'live',
    card: (land) => `Verifying · ${retestWords(land) ?? 'full tests'}`,
    next: () => 'The verified build is landing',
    commands: ['land stop'],
    to: ['checking', 'landing', 'verified', 'fixing', 'failed', 'unpushed', 'landed'],
  },
  fixing: {
    mover: 'the builder',
    tone: 'live',
    card: ({ check }) => (check ? 'Builder fixing what its quick check found' : 'Builder fixing what stopped its merge'),
    next: ({ from, reason, check }, { key }) => `${from === 'orchestrator' ? 'Its builder takes your builder resume' : `Its builder fixes what its ${check ? 'check' : 'land'} hit`}: ${reason}. If its builder stopped, builder resume ${key} --text "<what to carry on with>" starts it again, and board.mjs lander ${key} ${check ? 'checks' : 'lands'} the build as it is`,
    commands: ['lander', 'builder resume', 'agent stop'],
    to: ['checking', 'landing', 'verified', 'failed', 'unpushed', 'landed'],
  },
  failed: {
    mover: 'the orchestrator',
    tone: 'danger',
    card: ({ reason, check }) => `${check ? 'Quick check failed' : 'Not merged'}: ${reason}`,
    next: ({ reason, check }, { key, stall }) => `Its ${check ? 'check' : 'land'} failed: ${reason}. Read its log, then file the fix with item add ${key.split('/')[0]} --title "<the fix>" --notes "<what its log says>" --parent ${key} --blocks ${key} --phase discussing --text "<first message>" (it blocks this task until the fix lands), board.mjs lander ${key} to ${check ? 'check' : 'land'} it again, builder resume ${key} --text "<what to fix>" to send it back to its builder, or ${stall}`,
    commands: ['lander', 'builder resume', 'item stall'],
    to: ['checking', 'landing', 'verified', 'fixing', 'failed', 'unpushed', 'landed'],
  },
  unpushed: {
    mover: 'the board',
    tone: 'danger',
    card: ({ base, error }) => `${base} didn't reach origin: ${error}`,
    next: ({ base, error }) => `${base} didn't reach origin: ${error}. Its next land pushes and finishes it without testing again`,
    commands: ['lander', 'land', 'builder resume'],
    to: ['checking', 'landing', 'verified', 'fixing', 'failed'],
  },
  landed: {
    mover: 'nobody',
    tone: 'live',
    card: ({ sha }) => (sha ? 'Merged' : 'Nothing to merge'),
    next: ({ sha }) => (sha ? 'Its build landed' : "Its build had nothing to land; it waits for the owner's Done"),
    commands: [],
    to: ['landing', 'landed'],
  },
};
// The states a card with no land may take: a land whose card was closed or handed back under it still ends in one.
const FROM_NONE = ['checking', 'verified', 'landing', 'failed', 'unpushed', 'landed'];

// The states of a build that waits for the land pass to land it, with no land of it going.
export const WAITING = ['verified', 'failed', 'unpushed'];
// The states the land pass has a step for: a build that waits to land, and one being checked, whose check it starts.
export const STEPS = ['checking', ...WAITING];

// The card's land, or null when it has none. A state this table lacks reads as failed, with that as its reason.
/** @param {{land?: import('./stored.d.ts').Land}} item @returns {import('./stored.d.ts').Land | null} */
export function readLand({ land }) {
  if (!land) return null;
  return Object.hasOwn(LAND_STATES, land.state) ? land : { state: 'failed', since: land.since, reason: `its land state "${land.state}" isn't one this kickflip knows` };
}

// The card's land while it is unfinished: any but a landed one, or null.
/** @param {{land?: import('./stored.d.ts').Land}} item */
export function openLand(item) {
  const land = readLand(item);
  return land?.state === 'landed' ? null : land;
}

// Whether item's build is on its way to land, with nobody to act on it: being checked, waiting for its land or landing.
// One whose land was refused, or that waits for the owner's Merge, is not.
/** @param {any} item */
export function headingToLand(item) {
  const land = readLand(item);
  return ['checking', 'landing'].includes(land?.state ?? '') || (land?.state === 'verified' && !land.refused && !item.merge_ready);
}

// Moves item's land to state `to` with its fields, in place of the fields it had but its test tries and times, which go
// with the land until a landed card lands anew. Each move to landing starts new times, and any move ends the times that
// run, as stopped when their land didn't say how it ended. A move the table lacks throws: some step of the board's is
// wrong.
/** @param {any} item @param {string} to @param {Record<string, any>} [fields] */
export function moveLand(item, to, fields = {}) {
  const from = readLand(item)?.state;
  if (!(from ? LAND_STATES[from].to : FROM_NONE).includes(to)) throw new Error(`the land of ${item.id} can't move from ${from ?? 'none'} to ${to}`);
  endTimes(item, 'stopped');
  if (from === 'landed' && to === 'landing') dropLand(item);
  const { tries, times } = item.land ?? {};
  const since = new Date().toISOString();
  const kept = to === 'landing' ? [...times ?? [], { asked: since }] : times;
  item.land = { state: to, since, ...fields, ...(tries ? { tries } : {}), ...(kept ? { times: kept } : {}) };
}

// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
// How a land ended, by its times' end (stored.d.ts LandTimes), in the figures' words.
/** @type {Record<string, string>} */
export const LAND_ENDS = {
  landed: 'landed',
  held: 'waiting for your Merge',
  nothing: 'nothing to land',
  'tests-failed': 'failed its tests',
  conflicts: 'conflicted',
  'base-fails': "stopped by the base branch's own failing tests",
  unpushed: "didn't reach origin",
  'handed-back': 'handed back for a late call',
  refused: 'refused',
  crashed: 'crashed',
  stopped: 'stopped',
};

// item's land waits for a test turn and a host that isn't busy, or that wait is over.
/** @param {any} item */
export function startWait(item) { (item.land.times.at(-1).waits ??= []).push({ from: new Date().toISOString() }); }
/** @param {any} item */
export function endWait(item) { item.land.times.at(-1).waits.at(-1).to = new Date().toISOString(); }

// The times of item's land that still run, if any, end now, as end says.
/** @param {any} item @param {string} end one of LAND_ENDS */
export function endTimes(item, end) {
  const times = item.land?.times?.at(-1);
  if (times && !times.ended) Object.assign(times, { ended: new Date().toISOString(), end });
}

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
// Why a land's test run ran, by its try's why (stored.d.ts LandTry), in the card's words.
/** @type {Record<string, (tried: {base?: string}) => string>} */
const TRY_WORDS = {
  first: () => 'its first run',
  'base-moved': ({ base }) => `${base} moved`,
  'tests-failed': () => 'after failing tests',
  stopped: () => 'after a stopped run',
  'build-changed': () => 'the build changed',
};
/** @param {{why?: string, base?: string}} tried */
export const tryWords = (tried) => TRY_WORDS[tried.why](tried);

// A test run of item's land starts, a new try: moved is the base branch when it moved since the land's last clean pass,
// else null.
/** @param {any} item @param {string | null} moved */
export function startTry(item, moved) {
  const last = item.land.tries?.at(-1);
  const why = !last ? 'first' : !last.result ? 'stopped' : last.result === 'failed' ? 'tests-failed' : moved ? 'base-moved' : 'build-changed';
  item.land.tries = [...item.land.tries ?? [], { at: new Date().toISOString(), why, ...(why === 'base-moved' ? { base: moved } : {}) }];
}

// The test run of item's land ended: result is passed or failed. A try with none was stopped, or still runs.
/** @param {any} item @param {'passed' | 'failed'} result */
export function endTry(item, result) { Object.assign(item.land.tries.at(-1), { ended: new Date().toISOString(), result }); }

// The card's words while a landing land tests again, or null on its first try and while it tests nothing.
/** @param {import('./stored.d.ts').Land | null} land */
export function retestWords(land) {
  const last = land?.tries?.at(-1);
  if (land?.state !== 'landing' || !last || last.result || land.tries.length === 1) return null;
  return `full tests (try ${land.tries.length}), ${tryWords(last)}`;
}

// The card has no land any more: its build isn't verified, its work went to review, the card closed another way, or a
// landed card lands anew. The land's times and tries stay on the card for good, in past_lands.
/** @param {any} item */
export function dropLand(item) {
  endTimes(item, 'stopped');
  const { times, tries } = item.land ?? {};
  if (times) (item.past_lands ??= []).push({ times, ...(tries ? { tries } : {}) });
  delete item.land;
}

// The land a card's own write leaves (cards.mjs changeItem, with the flags it was given): landed with its commit, landed
// with nothing to land, waiting for the owner's Merge, or none once its work goes to review or it closes another way.
export function landAsWritten(item, { done, landed, nothingLanded, mergeReady, pr, pushed }) {
  if (typeof landed === 'string') moveLand(item, 'landed', { sha: landed });
  else if (nothingLanded) moveLand(item, 'landed');
  else if (mergeReady !== undefined) moveLand(item, 'verified');
  else if (pr !== undefined || pushed !== undefined || (done && readLand(item)?.state !== 'landed')) dropLand(item);
}
