import { routeRecord } from '../hub/routes.mjs';
import { prKeyOf } from '../shared/card-prs.mjs';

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

export function reviewersOf(itemFile, board = []) {
  return [...new Map([...board, ...(itemFile.reviewers || [])].map((r) => [r.name, r])).values()];
}
