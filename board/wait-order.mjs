// The order the orchestrator works its waits in.
// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md

import { rankOf } from './page-enums.mjs';
import { byRank } from '../shared/turns.mjs';

// The kinds of wait on words someone wrote on a card: a reply, a Slack message, an answer.
export const WRITTEN = new Set(['reply', 'slack', 'answer']);
// A wait on someone's words carries from: 'board' for what the owner wrote on the board, 'outside' for a message from
// outside it, whoever wrote it, and 'agent' for a task an agent, a session, a schedule or another board asked for.
// The groups of the waits with neither a message nor a bump: what an agent asked for, then each lane's waits down Todo,
// In Progress and In Review.
const waitGroup = (w) => w.from === 'agent' ? 0 : { todo: 1, progress: 2, review: 3 }[w.lane] ?? 1;
const bySince = (a, b) => a.since.localeCompare(b.since);

// The cards idle on the orchestrator in a built board, one entry per wait, in the order to work them: the owner's words
// on the board, then the messages from outside it, with the ones no task holds (outside, from domain.mjs eventWaits),
// each group by the tasks' ranks (public/ui-order.js rankOf), then the oldest; what the host's line owes (pastLimit,
// turn-line.mjs lineWaits); and the other waits, by rank, each by waitGroup, oldest first within each group.
// bumpedAt is the card's bump, null on an unbumped one.
// → [{key, ref, title, kind, since, picked, next, how?, bumpedAt}], how the parts of next that other waits share
/** @param {{items: any[]}} built @param {{pastLimit?: any[], outside?: any[]}} [more] @returns {any[]} */
export function orchestratorWaits(built, { pastLimit = [], outside = [] } = {}) {
  const all = [...outside.map((w) => ({ ...w, rank: 0 })), ...built.items.flatMap((i) => (i.waits || [])
    .map((w) => ({ key: i.key, ref: i.ref, title: i.title, ...w, lane: i.lane, bumpedAt: i.bumpedAt || null, rank: rankOf(i) })))];
  const messages = (from) => all.filter((w) => w.from === from).sort(bySince);
  const rest = all.filter((w) => w.from !== 'board' && w.from !== 'outside');
  rest.sort((a, b) => waitGroup(a) - waitGroup(b) || bySince(a, b));
  const ranked = (list) => byRank(list, (w) => w.rank);
  return [...ranked(messages('board')), ...ranked(messages('outside')), ...pastLimit, ...ranked(rest)]
    .map(({ lane, from, rank, ...w }) => w);
}

// docs/adr/2026-11-15-0930-the-board-header-counts-what-waits-on-the-orchestrator.md
// The waits of the stored list (data/orchestrator-waits.json) as the Orchestrator sheet counts and lists them, in its
// order, without the hidden ones (run-looks.mjs) and the wake bookkeeping that moves while a wait stays. orchestrator is
// its state (with-hub.mjs orchestratorState): paused at the usage limit, none of them reads late, so each is grey.
/** @param {{waits?: any[]} | null} stored @param {{orchestrator?: string}} built */
export const shownWaits = (stored, { orchestrator }) => (stored?.waits || []).filter((w) => !w.hidden)
  .map(({ picked, next, how, bumped, reminded, ...shown }) => (orchestrator === 'paused' ? { ...shown, tone: 'grey' } : shown));
