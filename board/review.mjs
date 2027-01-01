import { routeRecord } from '../hub/routes.mjs';
import { hasPR, prKeyOf } from '../shared/card-prs.mjs';

// [A board's default reviewers join a task once, and can come off](../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
// A card's own reviewers are its item's extra_reviewers [id], people of the hub's list. The board's picks join them once,
// at its first handover (fillReviewers), which reviewers_filled_at marks. A card with a PR and no mark, handed over
// before cards kept their own, counts the picks beside them until it is filled.
export const owesFill = (item) => !item.reviewers_filled_at && hasPR(item);

// The reviewers of a card's PRs, in the order of list (the hub's), picked being the board's picks. → {reviewers, extras,
// lastReviewerOff}: extras is the same people, or null with no list, on a board that opens no PRs (snapshot.mjs), and
// lastReviewerOff whether its merge is the owner's alone, as its last reviewer was taken off or its ids name nobody now.
export function reviewersOn(item, picked = [], list = null) {
  const off = Boolean(item.reviewers_removed_at);
  if (!list) return { reviewers: picked, extras: null, lastReviewerOff: off };
  const own = item.extra_reviewers || [];
  const reviewers = list.filter((r) => own.includes(r.id) || (owesFill(item) && picked.some((p) => p.id === r.id)));
  return { reviewers, extras: reviewers, lastReviewerOff: off || (own.length > 0 && !reviewers.length) };
}

// Makes ids item's reviewers. Taking off the last one sets reviewers_removed_at, which keeps its merge for the owner's
// Merge until someone is added. Anyone added ends the Merge tap that covers the rest of a stack (stack.mjs).
export function keepReviewers(item, ids) {
  if (item.stack && ids.some((id) => !item.extra_reviewers?.includes(id))) delete item.stack.tap;
  if (ids.length) {
    item.extra_reviewers = ids;
    delete item.reviewers_removed_at;
  } else if (item.extra_reviewers) {
    delete item.extra_reviewers;
    item.reviewers_removed_at = new Date().toISOString();
  }
}

// Joins picks, the ids a board picks, to item's reviewers and marks it filled.
export function fillReviewers(item, picks) {
  keepReviewers(item, [...new Set([...(item.extra_reviewers || []), ...picks])]);
  item.reviewers_filled_at = new Date().toISOString();
}

// Each reviewer's first posted link among a card's PRs, from data/pr-slack.json (board/slack-store.mjs) and the card's
// [{repo, number}]. → {<reviewer>: {ts, channel}}
export function prLinks(record = {}, prs = []) {
  const links = {};
  for (const p of prs) {
    for (const [name, link] of Object.entries(routeRecord(record, prKeyOf(p))?.links || {})) {
      if (link.ts && !(Number(links[name]?.ts) <= Number(link.ts))) links[name] = { ts: link.ts, channel: link.channel };
    }
  }
  return links;
}

export const reviewTime = (ts) => {
  const ms = ts ? Number(ts) * 1000 : NaN;
  return Number.isFinite(ms) && !Number.isNaN(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
};
