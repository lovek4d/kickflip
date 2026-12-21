// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// The land of a card's verified build, stored on its item file entry as item.land {state, since, …} (stored.d.ts Land).
// This module is the one that writes it; land-moves.mjs makes the moves the board's steps ask for.

// Each state: mover, who acts next; card, the words on the card; next, the Next of the orchestrator's waits line;
// commands, the board commands that act on it; to, the states it may move to. card and next take the stored land.
/** @type {Record<string, {mover: string, card: (land: any) => string, next: (land: any) => string, commands: string[], to: string[]}>} */
export const LAND_STATES = {
  verified: {
    mover: 'the board',
    card: () => 'Verified, waiting to land',
    next: () => 'The board lands the verified build once nothing holds it',
    commands: ['lander', 'land', 'builder resume'],
    to: ['landing', 'fixing', 'failed', 'landed'],
  },
  landing: {
    mover: 'the land',
    card: (land) => retestWords(land) ?? 'Landing',
    next: () => 'The verified build is landing',
    commands: ['land stop'],
    to: ['landing', 'verified', 'fixing', 'failed', 'unpushed', 'landed'],
  },
  fixing: {
    mover: 'the builder',
    card: () => 'Builder fixing its land',
    next: ({ reason }) => `Its builder fixes what its land hit: ${reason}`,
    commands: ['builder resume', 'builder stop'],
    to: ['landing', 'verified', 'failed', 'landed'],
  },
  failed: {
    mover: 'the orchestrator',
    card: () => 'Land failed',
    next: ({ reason }) => `Its land failed: ${reason}`,
    commands: ['lander', 'builder resume', 'item stall'],
    to: ['landing', 'verified', 'fixing', 'failed', 'landed'],
  },
  unpushed: {
    mover: 'the board',
    card: ({ base, error }) => `${base} didn't reach origin: ${error}`,
    next: ({ base, error }) => `${base} didn't reach origin: ${error}. Its next land pushes and finishes it without testing again`,
    commands: ['lander', 'land'],
    to: ['landing', 'verified', 'fixing', 'failed'],
  },
  landed: {
    mover: 'nobody',
    card: ({ sha }) => (sha ? 'Landed' : 'Nothing to land'),
    next: ({ sha }) => (sha ? 'Its build landed' : "Its build had nothing to land; it waits for the owner's Done"),
    commands: [],
    to: ['landing', 'landed'],
  },
};
// The states a card with no land may take: a land whose card was closed or handed back under it still ends in one.
const FROM_NONE = ['verified', 'landing', 'failed', 'landed'];

// The states of a verified build that waits for the land pass, with no run of it going.
export const WAITING = ['verified', 'failed', 'unpushed'];

// The card's land, or null when it has none. A state this table lacks reads as failed, with that as its reason.
/** @param {{land?: import('./stored.d.ts').Land}} item @returns {import('./stored.d.ts').Land | null} */
export function readLand({ land }) {
  if (!land) return null;
  return Object.hasOwn(LAND_STATES, land.state) ? land : { state: 'failed', since: land.since, reason: `its land state "${land.state}" isn't one this kickflip knows` };
}

// Moves item's land to state `to` with its fields, in place of the fields it had but its test tries, which go with the
// land until a landed card lands anew. A move the table lacks throws: some step of the board's is wrong.
/** @param {any} item @param {string} to @param {Record<string, any>} [fields] */
export function moveLand(item, to, fields = {}) {
  const from = readLand(item)?.state;
  if (!(from ? LAND_STATES[from].to : FROM_NONE).includes(to)) throw new Error(`the land of ${item.id} can't move from ${from ?? 'none'} to ${to}`);
  const tries = from === 'landed' && to === 'landing' ? undefined : item.land?.tries;
  item.land = { state: to, since: new Date().toISOString(), ...fields, ...(tries ? { tries } : {}) };
}

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
// Why a land's test run ran, by its try's why (stored.d.ts LandTry), in the card's words.
/** @type {Record<string, (tried: import('./stored.d.ts').LandTry) => string>} */
const TRY_WORDS = {
  first: () => 'its first run',
  'base-moved': ({ base }) => `${base} moved`,
  'tests-failed': () => 'after failing tests',
  stopped: () => 'after a stopped run',
  'build-changed': () => 'the build changed',
};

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
export function endTry(item, result) { item.land.tries.at(-1).result = result; }

// The card's words while a landing land tests again, or null on its first try and while it tests nothing.
/** @param {import('./stored.d.ts').Land | null} land */
export function retestWords(land) {
  const last = land?.tries?.at(-1);
  if (land?.state !== 'landing' || !last || last.result || land.tries.length === 1) return null;
  return `Landing: testing (try ${land.tries.length}), ${TRY_WORDS[last.why](last)}`;
}

// The card has no land any more: its build isn't verified, its work went to review, or the card closed another way.
export function dropLand(item) { delete item.land; }

// The land a card's own write leaves (cards.mjs changeItem, with the flags it was given): landed with its commit, landed
// with nothing to land, waiting for the owner's Merge, or none once its work goes to review or it closes another way.
export function landAsWritten(item, { done, landed, nothingLanded, mergeReady, pr, pushed }) {
  if (typeof landed === 'string') moveLand(item, 'landed', { sha: landed });
  else if (nothingLanded) moveLand(item, 'landed');
  else if (mergeReady !== undefined) moveLand(item, 'verified');
  else if (pr !== undefined || pushed !== undefined || (done && readLand(item)?.state !== 'landed')) dropLand(item);
}
