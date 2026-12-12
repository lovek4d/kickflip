// [The Autonomous switches are one permissions seam](../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md):
// every command that acts on the board's own judgment, with no tap of the owner's, asks allowed() first. Each action is
// an Autonomous switch (shared/hub-settings.mjs AUTONOMOUS), the board's override, else Hub settings' default
// (settings.mjs settingsOf).
import { AUTONOMOUS } from '../shared/hub-settings.mjs';
import { readBoardSettings } from './settings.mjs';

/** @param {string} site @param {string} action, an AUTONOMOUS key → whether the owner lets the board do it on its own */
export async function allowed(site, action) {
  const key = AUTONOMOUS[action];
  if (!key) throw new Error(`no Autonomous action "${action}"`);
  return (await readBoardSettings(site))[key] === true;
}
