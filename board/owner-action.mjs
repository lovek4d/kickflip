// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
// What the owner acts on next on a built card (domain.mjs buildBoard), and what its Next line names for it.
import { OUTSIDE } from './ask-from.mjs';
import { CONVERSATION } from './lane-of.mjs';
import { mergeOwed, mergeWords, stepsOwed } from './merge-wait.mjs';
import { OWNER_WORDS } from './next-words.mjs';
import { ACTION_KIND } from './page-enums.mjs';
import { PICK_URL } from './prototype-rounds.mjs';

// The Todo phases that wait on a Start: triage's waits on that first, and a card with a planner on it (heldBy).
export const OWES_IMPLEMENT = ['new', ...CONVERSATION];

// [A pull request with no reviewer asks the owner for one](../docs/adr/2026-12-31-0244-a-pull-request-with-no-reviewer-asks-the-owner-for-one.md)
// Whether GitHub wants an open, ready PR of the card reviewed and nobody was asked: no reviewer is on it, on a board
// that takes them. A blocked card owes no nudge.
const reviewerOwed = (it) => Boolean(it.extraReviewers) && it.lane !== 'done' && !it.blocked && !it.reviewers.length
  && it.prs.some((p) => p.state === 'OPEN' && !p.isDraft && p.reviewDecision === 'REVIEW_REQUIRED');

// What the owner acts on next, or null: {kind, url, label}, url relative to the site root. kind is pick (a prototype
// question), questions, ready (a draft's review, then Ready on GitHub), reviewer (Add reviewer, reviewerOwed), close (the
// owner's Done, closeOf), steps (manual steps on an approved PR, which the session never merges on its own) or merge (the
// open card's Merge, while the board's auto-merge is off, and always on a verified branch held for it or once its last
// reviewer was removed), or, ahead of all
// of them, stalled (a card the orchestrator stalled, cleared by a message in its thread), then script (an offered script
// waiting on the owner's Run or Decline in its thread). respond, a recommended reply waiting on the owner's answer at its
// source, comes after every other owner action and before questions, so the card's own taps stay first. A blocked card
// has actions like any other (docs/adr/2026-11-05-0500-held-only-stops-the-automatic-pull.md).
export function actionOf(it, questionById, autoMerge) {
  const thread = `#selectedCard=${encodeURIComponent(it.key)}`;
  // An offered script waits on the owner even on a Done card: a script posted after the merge still needs its Run or Decline.
  if (it.lane === 'done') return it.scriptWaiting ? { kind: ACTION_KIND.script, url: thread, label: OWNER_WORDS.script } : respondOf(it);
  if (it.stalled) return { kind: ACTION_KIND.stalled, url: thread, label: `stalled: ${it.stalled}` };
  if (it.scriptWaiting) return { kind: ACTION_KIND.script, url: thread, label: OWNER_WORDS.script };
  // [A stranger's new issue waits for your tap](../docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md)
  if (it.outsiderWait) {
    return { kind: ACTION_KIND.implement, url: thread, label: `${OWNER_WORDS.start} · opened by ${it.outsiderWait.by}, from outside the repo` };
  }
  const merge = mergeOwed(it, autoMerge) ? { kind: ACTION_KIND.merge, url: thread, label: OWNER_WORDS.merge } : null;
  if (it.ownerWait === 'implement' && it.lane === 'todo' && !it.heldBy && OWES_IMPLEMENT.includes(it.storedPhase || 'new')) return { kind: ACTION_KIND.implement, url: thread, label: OWNER_WORDS.start };
  // docs/adr/2026-11-12-0800-reply-close-marks-a-card-waiting-to-be-closed.md
  // docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md: the owner's Done waits until the card's questions settle.
  if ((it.ownerWait === 'close' || it.doneWait) && !asking(it)) return closeOf(it);
  // docs/adr/2026-11-16-1000-a-blocked-card-owes-the-owner-nothing.md: past Start and Done, a blocked card has no
  // review or steps nudge; its merge only reaches placeOwnerWait, which turns it into the disabled Merge button.
  if (it.blocked) return merge ?? respondOf(it) ?? openItemsOf(it, questionById);
  if (it.waitsOn === 'ready') return it.readying ? null : { kind: ACTION_KIND.ready, url: it.pr.url, label: `Review draft PR #${it.pr.number}` };
  if (reviewerOwed(it)) return { kind: ACTION_KIND.reviewer, url: thread, label: OWNER_WORDS.reviewer };
  // A Merge beside the steps once the PRs could merge: its tap's refusal for the steps offers Merge anyway.
  if (stepsOwed(it)) return { kind: ACTION_KIND.steps, url: thread, label: OWNER_WORDS.steps, ...(merge && { merge: true }) };
  return merge ?? respondOf(it) ?? openItemsOf(it, questionById);
}

// The card's oldest recommended reply as its action, linking the message it answers, with its id for the Dismiss.
export const respondLabel = (r) => `Reply to ${OUTSIDE[r.source].name} message`;
function respondOf(it) {
  const [r] = it.recommends;
  return r ? { kind: ACTION_KIND.respond, url: r.url, label: respondLabel(r), id: r.id } : null;
}

// docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md
// The card's open questions or prototype pick as its action, or null: the last of its actions, so one the card owes
// besides is never hidden by them.
function openItemsOf(it, questionById) {
  if (!asking(it)) return null;
  const q = questionById.get(it.questions.first);
  const kind = PICK_URL.test(q?.url || '') ? ACTION_KIND.pick : ACTION_KIND.questions;
  return { kind, url: `questions.html#${it.questions.first}`, label: it.questions.words };
}

// docs/adr/2026-12-05-0249-the-footer-reads-action-needed-and-next-names-whats-yours.md
// docs/adr/2026-12-07-1200-a-cards-next-reads-the-order-of-its-action.md
// What a card's Next line names in place of its Next while its action is one of these: each thing of the owner's, in
// the order actionOf picks them, a script, their Done (an owner step in its own words), Add reviewer, the manual steps or
// the Merge, then open questions or a pick. Null for any other action, whose card keeps its Next.
const NAMED_ACTIONS = new Set([ACTION_KIND.pick, ACTION_KIND.questions, ACTION_KIND.script, ACTION_KIND.reviewer, ACTION_KIND.steps, ACTION_KIND.merge, ACTION_KIND.close, ACTION_KIND.respond]);
export function ownerNextOf(it, autoMerge) {
  if (!NAMED_ACTIONS.has(it.action?.kind)) return null;
  const open = it.lane !== 'done';
  return [
    it.scriptWaiting && OWNER_WORDS.script,
    open && !asking(it) && (it.ownerWait === 'close' || it.doneWait) && (it.doneWait?.step || OWNER_WORDS.done),
    reviewerOwed(it) && OWNER_WORDS.reviewer,
    open && !it.blocked && stepsOwed(it) && OWNER_WORDS.steps,
    open && mergeOwed(it, autoMerge) && !(stepsOwed(it) && !it.blocked) && mergeWords(it, autoMerge),
    ...it.recommends.map(respondLabel),
    asking(it) && it.questions.words,
  ].filter(Boolean).join(', ') || null;
}

// docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md: the owner's Done as an action, for the orchestrator's
// close mark or the Done the card waits on from its state (doneWait): its owner step's words as the label, with step,
// and its code check, when it has them.
export function closeOf(it) {
  const { step, check } = it.doneWait || {};
  return { kind: ACTION_KIND.close, url: `#selectedCard=${encodeURIComponent(it.key)}`, label: step || OWNER_WORDS.done, ...(step ? { step } : {}), ...(check ? { check } : {}) };
}

export const asking = (it) => Boolean(it.questions && it.questions.state !== 'resolved' && it.questions.open > 0);
