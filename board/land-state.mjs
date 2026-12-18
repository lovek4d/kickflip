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
    card: () => 'Landing',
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

// Moves item's land to state `to` with its fields, in place of the fields it had. A move the table lacks throws: some
// step of the board's is wrong.
/** @param {any} item @param {string} to @param {Record<string, any>} [fields] */
export function moveLand(item, to, fields = {}) {
  const from = readLand(item)?.state;
  if (!(from ? LAND_STATES[from].to : FROM_NONE).includes(to)) throw new Error(`the land of ${item.id} can't move from ${from ?? 'none'} to ${to}`);
  item.land = { state: to, since: new Date().toISOString(), ...fields };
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
