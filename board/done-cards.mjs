// The Done cards the board keeps, what of each it sends, and which move to the archive.
import { parseDep } from './deps.mjs';

// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// The board keeps its newest DONE_KEPT Done cards, and GET /api/done pages the archive in as many at a time.
export const DONE_KEPT = 100;
// The fields of a Done card the page draws: the Done lane's card and its open detail (ui-cards.js workLines,
// app-cards.js) with its landed commit, unread counts (othersAt), the Notes, Questions and Prototypes buttons,
// ui-snapshot.js updateSign, and the pane glance's Landed rows (app-pane.js), which read commit and sortAt.
// No page file reads `agents`, and the rest are set on a Done card only to be sent.
export const DONE_FIELDS = ['key', 'kind', 'id', 'ref', 'title', 'lane', 'phase', 'file', 'fold','ticket', 'ticketSource', 'pr', 'prs', 'commit',
  'review', 'reviewers', 'extraReviewers', 'risk', 'tags', 'archivedTags', 'sortAt', 'laneSince', 'threadCount', 'othersAt', 'hasNotes', 'questions', 'prototypes', 'next', 'ownerNext', 'ask', 'action', 'builder', 'working', 'waitsOn',
  'reachedPhase', 'grilling', 'refusal', 'install', 'parent', 'children', 'related', 'blocks', 'blockers', 'blockedBy', 'condition', 'ready', 'finishable', 'reopened', 'unbuilt', 'manualSteps', 'branch', 'worktree'];
export const slimDone = (it) => Object.fromEntries(DONE_FIELDS.filter((f) => f in it).map((f) => [f, it[f]]));

// The built board's Done cards that move to the archive (cards.mjs archiveCards): past the newest `keep` by when they
// closed, finished in their item file, and none that the board still links: one an unfinished card names as a dep,
// parent, child or related card, one with a question not yet resolved, and one whose ticket's move is still owed, since
// the hub's retry walks only the tasks on the board.
export function archivedOf(built, keep = DONE_KEPT) {
  const linked = new Set(built.items.filter((i) => i.lane !== 'done').flatMap((i) => [
    ...(i.deps || []).map((d) => parseDep(d, i.file)).filter((d) => d?.kind === 'card').map((d) => d.key), i.parent?.key, ...(i.children || []).map((c) => c.key), ...(i.related || []).map((r) => r.key)]));
  return built.items.filter((i) => i.lane === 'done' && i.kind === 'work').sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')))
    .slice(keep).filter((i) => i.storedLane === 'done' && !i.reopened && !i.ticketOwed && !linked.has(i.key) && (!i.questions || i.questions.state === 'resolved'));
}
