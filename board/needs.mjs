// What waits on the owner as the hub reads it: the Needs you lines' one-line summary, the count of Action needed and the
// GET /_claude/needs body (with-hub.mjs withHub adds the first two to a built board).
import { needsAction } from './domain.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The hub's one-line summary of the Needs you lines, such as "2 questions · 1 draft waiting on Ready".
export function needsSummary(needs) {
  const questions = needs.reduce((n, line) => n + (line.questions?.open || 0), 0);
  const drafts = needs.filter((line) => line.ready).length;
  const reviews = needs.filter((line) => line.review).length;
  const actions = needs.filter((line) => line.action).length;
  return [questions && plural(questions, 'question'), actions && `${plural(actions, 'action')} needed`, drafts && `${plural(drafts, 'draft')} waiting on Ready`,
    reviews && `${plural(reviews, 'review')} waiting`].filter(Boolean).join(' · ');
}

// [One Action needed count, and a lane's mark is its lane's colour](../docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md)
// The board's Action needed count, which the pane's chip, the board menu's Filters row, the sidebar's chip and the Home
// Screen badge all show: the open tasks the filter's Action needed box matches (ui-enums.js needsAction) and
// the held PR reviews. An open question never counts.
export function actionNeeded(items, reviews) {
  return items.filter((it) => !it.isNew && it.lane !== 'done' && needsAction(it)).length + reviews.cards.filter((c) => c.state === 'needs').length;
}

// The GET /_claude/needs body for a built board (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md).
// lanes counts each lane as its header does, so a task still in the New strip is in none. building is
// any agent's open record, whatever it runs, but for a build that has paused; thinking is any task, New ask or other board's question that reads thinking…;
// waking is whether one reads waking up, and waiting whether a running orchestrator has yet to take one up (with-hub.mjs
// wakingSince, waitingSince). orchestrator is its state, as the board's own menu reads it (with-hub.mjs orchestratorState),
// and limitResets when the usage limit that pauses it resets.
export function needsAnswer(b) {
  const count = (lane) => b.items.filter((i) => !i.isNew && i.lane === lane).length;
  const first = (times) => times.filter(Boolean).map(String).sort()[0] ?? null;
  const open = b.items.flatMap((i) => i.agents || []).filter((a) => !a.done && !a.pause?.paused);
  const thinking = [...b.items.filter((i) => i.working).map((i) => i.workingSince), ...b.boardAsks.filter((a) => a.state === 'working').map((a) => a.since)];
  return {
    items: b.needs.map(({ kind, text, url }) => ({ kind, text, url })), actionNeeded: b.actionNeeded, summary: b.needsSummary,
    lanes: { review: count('review'), progress: count('progress'), todo: count('todo') },
    building: open.length > 0, buildingSince: first(open.map((a) => a.started)),
    thinking: thinking.length > 0, thinkingSince: first(thinking),
    waking: Boolean(b.wakingSince), wakingSince: b.wakingSince ?? null,
    waiting: Boolean(b.waitingSince), waitingSince: b.waitingSince ?? null,
    orchestrator: b.orchestrator, limitResets: b.limitResets ?? null,
  };
}
