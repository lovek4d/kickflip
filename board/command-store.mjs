// [A board command loads the store only when it reads the cards](../docs/adr/2026-12-09-2316-a-board-command-loads-the-store-only-when-it-reads-the-cards.md):
// store.mjs's modules, runs.mjs and worktree.mjs are one import cycle. runCommand (commands.mjs) loads it before each
// command but a noStore one, and the commands' records read it from here.
/** @type {typeof import('./store.mjs')} */ export let store;
/** @type {typeof import('./runs.mjs')} */ export let runs;
/** @type {typeof import('./worktree.mjs')} */ export let worktrees;
export async function loadStore() {
  [store, runs, worktrees] = await Promise.all([import('./store.mjs'), import('./runs.mjs'), import('./worktree.mjs')]);
}

// What the records' said lines name a card by, and the acts and writes of a command on the one card its key names.
export const card = (site, key) => store.cardName(site, key);
export const onCard = (site, [key]) => [key];
