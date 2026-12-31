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
// A reopened card has left Done whatever its PR's state. A card whose every PR closed without merging waits in In Review
// for the owner's Done. An open PR is In Review, a draft too whatever its CI, apart
// from red CI that goes back to Claude: on a PR out of draft, or on a draft the board fixes (fixesReds), as any is while the
// board skips the draft (docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md, ci-fix.mjs fixesDraft). A card the board's rebase run works on
// (rebasing, rebasingOf) stays in its open PR's lane while the run builds and once it hands back
// (docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md). running and checking are the
// card's runs that can change its code, and busy is any run or hand-back: one that can't (an install run, a lander)
// leaves a card with an open PR or a held branch In Review, and puts any other in In Progress
// (docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md). A card stored In Review on PRs
// GitHub hasn't read yet (pr null), as its PR's opening leaves it, stays there until the poll reads them
// ([A PR GitHub hasn't read yet keeps its card In Review](../docs/adr/2026-12-15-1437-a-pr-github-hasnt-read-yet-keeps-its-card-in-review.md)).
export function laneOf(item, pr, running, checking, pushed, reopened, fixesReds, rebasing, busy) {
  if (!reopened && (item.lane === 'done' || pr?.state === 'MERGED')) return 'done';
  if ((running || checking) && !rebasing) return 'progress';
  if (pushed || (!reopened && pr?.state === 'CLOSED')) return 'review';
  if (pr?.state === 'OPEN') return pr.checks?.state === 'fail' && (!pr.isDraft || fixesReds) ? 'progress' : 'review';
  if (!pr && !reopened && item.lane === 'review' && hasPR(item)) return 'review';
  return pr || busy ? 'progress' : 'todo';
}

// Whether the card's rebase run holds it in its open PR's lane (laneOf): while it has rebase_run, but not while its main
// build's record is marked to resume, so the card reads In Progress, where builder resume moves it, until the builder is up
// ([A rebase run's mark never holds a waiting resume](../docs/adr/2026-12-30-2250-a-rebase-runs-mark-never-holds-a-waiting-resume.md)).
/** @param {{rebase_run?: unknown}} item @param {{state?: string} | null | undefined} pr @param {{name: string, rerun?: unknown}[]} agents */
export const rebasingOf = (item, pr, agents) => Boolean(item.rebase_run) && pr?.state === 'OPEN' && !agents.some((a) => a.name === 'main' && a.rerun);

// [A filed task waits in Backlog until the owner writes on it](../docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md)
// The two Todo phases of a sorted card that is not yet staged, and the one it reads: discussing once the owner wrote on
// it, a grill or prototype was asked for on it (todo-phase.mjs talkOver) or its Linear ticket was put in Todo (talked_at),
// which only that ticket's move back to Backlog, or the owner taking that request back, undoes (untalk), else backlog.
export const CONVERSATION = ['backlog', 'discussing'];
/** @param {{talked_at?: string}} item */
export const conversation = (item) => (item.talked_at ? 'discussing' : 'backlog');
// Moves item from its other conversation phase to the one it reads, in every field that holds a phase: its own, the
// one it returns to Todo in, and the one its triage was made in, so that doesn't lapse. The two are one conversation, so
// the ask for the owner's tap stays (owner-ask.mjs). → whether any moved
/** @param {any} item */
export function settleConversation(item) {
  const to = conversation(item);
  const held = [[item, 'phase'], [item, 'todo_phase'], [item.triaged, 'phase']]
    .filter(([holder, field]) => holder && holder[field] !== to && CONVERSATION.includes(holder[field]));
  for (const [holder, field] of held) holder[field] = to;
  return held.length > 0;
}
// Records that the card has been talked about since `at`.
/** @param {any} item @param {string} [at] */
export function talk(item, at = new Date().toISOString()) {
  item.talked_at ??= at;
  settleConversation(item);
}

// [A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md)
// Puts the card back in Backlog, as if never talked about, until the owner writes on it again.
/** @param {any} item */
export function untalk(item) {
  delete item.talked_at;
  settleConversation(item);
}
// Which of a ticket's two places before work starts the card stands for: backlog in Backlog, todo in every Todo phase
// after it, else null, for a card not sorted yet or past Todo.
/** @param {{lane?: string, phase?: string}} item @returns {'backlog' | 'todo' | null} */
export function ticketPlace(item) {
  if (item.lane !== 'todo' || !item.phase || item.phase === 'triaging') return null;
  return item.phase === 'backlog' ? 'backlog' : 'todo';
}

// The phase a card stored past Todo takes when it comes back: the one it left Todo in (todo_phase, cards.mjs placeIn).
// A card that left before that was kept reads ready when it was readied, else its conversation phase, where the owner's
// Start is asked for.
/** @param {{todo_phase?: string, ready_at?: string, talked_at?: string}} item */
export const backInTodo = (item) => item.todo_phase ?? (item.ready_at ? 'ready' : conversation(item));
