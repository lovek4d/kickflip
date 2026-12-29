import { timeWords, timedUntil } from './hub-lines.mjs';

// The owner's taps that only write a card's item file, or the board's archived tags, with their line and no event, so no
// session wakes (domain.mjs tapPlan): each kind's words for one that changes nothing, from the card's ref, the tap's body
// and refOfKey, the current ref of another task by its key.
export const ROW_TAPS = {
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag's pick or × (card-tag {key, tag, on}), a Done card's too.
  'card-tag': (ref, { tag, on }) => `${ref} ${on ? 'already carries' : 'doesn’t carry'} the tag ${String(tag || '')}, so nothing changed.`,
  // [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md):
  // an extra reviewer's pick or × in the open card's Reviewers row (card-reviewer {key, reviewer: id, name, on}).
  'card-reviewer': (ref, { on }) => `${ref} ${on ? 'already has' : 'doesn’t have'} that reviewer, so nothing changed.`,
  // [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md):
  // a bell (card-bell {key, on}).
  'card-bell': (ref, { on }) => `${ref} ${on ? 'already has its bell or is done' : 'has no bell or reminder'}, so nothing changed.`,
  // [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md):
  // Force run (card-force {key, on}).
  'card-force': (ref, { on }) => `${ref} ${on ? 'is already on Force run or is done' : 'isn’t on Force run'}, so nothing changed.`,
  // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: a link's pick or × in the open
  // card's Related to row (card-relate {key, other, on}), with a line in both threads.
  'card-relate': (ref, { other, on }, refOfKey) => `${ref} ${on ? 'is already related to' : 'isn’t related to'} ${refOfKey(String(other || ''))}, so nothing changed.`,
  // docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md: an Archive or Restore on the tag banner
  // (tag-archive {key, tag, on}, on archiving), written to the board's data/tags.json.
  'tag-archive': (ref, { tag, on }) => `The tag ${String(tag || '')} is already ${on ? 'archived' : 'restored'}, so nothing changed.`,
};
// A stored blocked_until as its card reads it, or null for none.
export const conditionWords = (value) => (timedUntil(value) ? timeWords(value) : value || null);
// Whether the owner's tap leaves the stored condition as it is: one put on that it has already, or a clear with none to
// take off or that names another, set since the page drew it.
export const conditionStands = (stored, words, on) => (on ? stored === words : !stored || (words !== '' && words !== conditionWords(stored)));
// ROW_TAPS' words for a condition's card-block {until, on}, condition being the one the card has: a clear that names
// another leaves it.
export const conditionTap = (ref, { until, on }, condition) => (on ? `${ref} is already blocked until ${String(until).trim()}, so nothing changed.`
  : condition ? `${ref} is blocked until ${condition} now, so nothing changed.` : `${ref} has no condition to clear, so nothing changed.`);
