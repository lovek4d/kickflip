// A task's owner step, the thing only the owner can do once its code lands, and the code check that can close it:
// [Finished work waits for the owner only when nobody else can check it](../docs/adr/2026-12-21-2127-finished-work-waits-for-the-owner-only-when-nobody-else-can-check-it.md),
// docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md
import { checkText, parseCheck } from '../shared/owner-check.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { appendStatus, loadItem, setItem } from './cards.mjs';
import { fail } from './checks.mjs';
import { editItem } from './edit-item.mjs';
import { BRIEF_LINE_LIMIT, lineFault } from './hub-lines.mjs';

const WAITS = 'After it lands it waits for you: ';

// Refuses a task going ready whose step its thread line couldn't hold whole.
export function checkStepLine(step) {
  const long = lineFault(step.trim(), BRIEF_LINE_LIMIT - WAITS.length);
  if (long) fail(`--owner-step ${long}: the thread line naming it as the task goes ready holds ${BRIEF_LINE_LIMIT}; rewrite it to fit`);
}

// --check's text → its stored form, or refuses it (shared/owner-check.mjs parseCheck).
export function checkSpec(value) {
  try { return checkText(parseCheck(value)); } catch (e) { return fail(e.message); }
}

// The hub's poll found the owner step's check passing, so the card closes as the owner's Done closes it, its line naming
// what the check found. check is the check the poll ran; a card whose step or check changed since is left alone.
// → the item set result, or null.
export async function passOwnerCheck(site, key, check, found) {
  const { item } = await loadItem(site, key);
  if (!item.owner_step || item.owner_check?.check !== check) return null;
  return setItem(site, key, { done: true, force: true, ownerDone: true, closing: ['check-passed', { found }] });
}

// The hub's poll couldn't run the owner step's check several times in a row: the card reads it broken, the poll stops
// running it, a thread line says so and owner-check-broken {key, check, error} wakes the session to fix it with item set
// --check. whole is the whole error, which the line folds. The owner's Done still closes the card. → true when it marked
// the check, false when the card moved on.
/** @param {string} site @param {string} key @param {string} check @param {string} error @param {string} [whole] */
export async function breakOwnerCheck(site, key, check, error, whole) {
  const marked = await editItem(site, key, (item) => {
    if (!item.owner_step || item.owner_check?.check !== check) return false;
    item.owner_check.broken = error;
    return true;
  });
  if (!marked) return false;
  await appendStatus(site, key, 'check-broken', { error, whole });
  await appendEvent({ dir: site }, 'owner-check-broken', { key, check, error });
  return true;
}
