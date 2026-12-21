import { hasPR, storedPRs } from '../shared/card-prs.mjs';

// Whether an earlier build of the card reached the base, or was pushed for its merge.
export const hasLanded = (item) => Boolean(item.landed_sha || item.pushed || storedPRs(item).some((p) => p.merged_at));
// A card whose work landed takes a new branch for each time it reopens: reworks numbers it (worktree.mjs boardBranch).
export const countRework = (item) => { if (hasLanded(item)) item.reworks = (item.reworks ?? 1) + 1; };
// A card's move from lane `from` to `to`: Done ends the rework's words, and the owner's or orchestrator's reopen counts it.
export const markRework = (item, from, to) => {
  if (to === 'done') delete item.rework_run;
  else if (from === 'done' && to === 'review') countRework(item);
};

// The lane before owner waits are placed: In Progress while Claude acts next, In Review while the reviewers do, or
// while a pushed branch waits on the owner's merge (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
// domain.mjs buildBoard places a card that only the owner can move on (docs/adr/2026-10-29-1639-the-lane-follows-who-acts-next.md).
// A reopened card has left Done whatever its PR's state. An open PR is In Review, a draft too whatever its CI, apart
// from red CI on a PR the board marks ready itself, which goes back to Claude: one out of draft, or a draft while the
// board skips the draft (docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md). A card the board's rebase run works on
// (rebasing) stays in its open PR's lane while the run builds and once it hands back
// (docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md). running and checking are the
// card's runs that can change its code, and busy is any run or hand-back: one that can't (an install run, a lander)
// leaves a card with an open PR or a held branch In Review, and puts any other in In Progress
// (docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md). A card stored In Review on PRs
// GitHub hasn't read yet (pr null), as its PR's opening leaves it, stays there until the poll reads them
// ([A PR GitHub hasn't read yet keeps its card In Review](../docs/adr/2026-12-15-1437-a-pr-github-hasnt-read-yet-keeps-its-card-in-review.md)).
export function laneOf(item, pr, running, checking, pushed, reopened, skipDraft, rebasing, busy) {
  if (!reopened && (item.lane === 'done' || pr?.state === 'MERGED' || pr?.state === 'CLOSED')) return 'done';
  if ((running || checking) && !rebasing) return 'progress';
  if (pushed) return 'review';
  if (pr?.state === 'OPEN') return pr.checks?.state === 'fail' && (!pr.isDraft || skipDraft) ? 'progress' : 'review';
  if (!pr && !reopened && item.lane === 'review' && hasPR(item)) return 'review';
  return pr || busy ? 'progress' : 'todo';
}

// The phase a card stored past Todo takes when it comes back: the one it left Todo in (todo_phase, cards.mjs placeIn).
// A card that left before that was kept reads ready when it was readied, else discussing, where the owner's Implement
// is asked for.
/** @param {{todo_phase?: string, ready_at?: string}} item */
export const backInTodo = (item) => item.todo_phase ?? (item.ready_at ? 'ready' : 'discussing');
