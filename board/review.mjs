import { routeRecord } from '../hub/routes.mjs';
import { prKeyOf } from '../shared/card-prs.mjs';

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
// The reviewers of a card's PRs: picked, the board's picks, then the card's extras, the people of list (the hub's) its
// extra_reviewers name that the board doesn't pick. → {reviewers, extras}, extras null with no list, on a board that
// opens no PRs (snapshot.mjs)
export function reviewersOn(item, picked = [], list = null) {
  if (!list) return { reviewers: picked, extras: null };
  const extras = list.filter((r) => item.extra_reviewers?.includes(r.id) && !picked.some((p) => p.id === r.id));
  return { reviewers: [...picked, ...extras], extras };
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
