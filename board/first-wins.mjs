// [What you change goes straight into the device's copy](../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
import { HAD_IMPLEMENT } from './domain.mjs';

// Whether the owner's tap of kind, one whose rule is first wins (public/ui-requests.js TAPS), with its event's data body,
// was already made in this round of card, the built one: the first stands, so this one is done and changes nothing. A
// task back in Todo takes a new Start, and a tap refused for another reason isn't one.
/** @param {any} card @param {string} kind @param {any} body */
export function alreadyMade(card, kind, body) {
  const todo = card.lane === 'todo';
  const started = todo && ['staging', 'ready'].includes(card.storedPhase);
  if (kind === 'card-cancel') return todo && !started;
  if (kind === 'card-merge') return card.merging || (card.lane === 'done' && card.phase === 'merged');
  if (kind !== 'item-message' || card.kind !== 'work' || card.lane === 'done' || !HAD_IMPLEMENT[todo ? card.storedPhase : card.lane]) return false;
  // One with words, drawn from where the task is now, is a message to what it started.
  const bare = !String(body.text || '').trim() && !body.files?.length;
  return (bare && started) || (body.version !== undefined && String(body.version) !== card.version);
}
