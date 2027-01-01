// What waits on the owner as the hub reads it: the Needs you lines' one-line summary, the count of Action needed and the
// GET /_claude/needs body (with-hub.mjs withHub adds the first two to a built board).
import { needsAction } from './domain.mjs';
import { runSteps } from './run-steps.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The hub's one-line summary of the Needs you lines, such as "2 questions · 1 draft waiting on Ready".
export function needsSummary(needs) {
  const questions = needs.reduce((n, line) => n + (line.questions?.open || 0), 0);
  const drafts = needs.filter((line) => line.ready).length;
  const actions = needs.filter((line) => line.action).length;
  return [questions && plural(questions, 'question'), actions && `${plural(actions, 'action')} needed`, drafts && `${plural(drafts, 'draft')} waiting on Ready`].filter(Boolean).join(' · ');
}

// [One Action needed count, and a lane's mark is its lane's colour](../docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md)
// The board's Action needed count, which the pane's chip, the board menu's Filters row, the sidebar's chip and the Home
// Screen badge all show: the open tasks the filter's Action needed box matches (ui-enums.js needsAction), each once.
export const actionNeeded = (items) => items.filter((it) => !it.isNew && it.lane !== 'done' && needsAction(it)).length;

// The GET /_claude/needs body for a built board (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md).
// lanes counts each lane as its header does, so a task still in the New strip is in none. building is
// whether any agent's run is working or verifying (run-steps.mjs), a finished build's until it merges or goes to the owner,
// and never a paused or briefed one; thinking is any task, New ask or other board's question that reads thinking…;
// waking is whether one reads waking up, and waiting whether a running orchestrator has yet to take one up (with-hub.mjs
// wakingSince, waitingSince). Each comes with its count: the agents running, what reads thinking…, and what nobody has
// taken up. orchestrator is its state, as the board's own menu reads it (with-hub.mjs orchestratorState), and limitResets when the usage limit that pauses it resets. heldBy is 'busy' or 'paused' while the busy host or a pause
// keeps something here from running (with-hub.mjs withHub), else null.
export function needsAnswer(b) {
  const count = (lane) => b.items.filter((i) => !i.isNew && i.lane === lane).length;
  const first = (times) => times.filter(Boolean).map(String).sort()[0] ?? null;
  const going = b.items.flatMap(runSteps).filter((run) => run.state !== 'paused');
  const thinking = [...b.items.filter((i) => i.working).map((i) => i.workingSince), ...b.boardAsks.filter((a) => a.state === 'working').map((a) => a.since)];
  return {
    items: b.needs.map(({ kind, text, url }) => ({ kind, text, url })), actionNeeded: b.actionNeeded, summary: b.needsSummary,
    lanes: { review: count('review'), progress: count('progress'), todo: count('todo') },
    building: going.length > 0, buildingCount: going.length, buildingSince: first(going.map((run) => run.started)),
    thinking: thinking.length > 0, thinkingCount: thinking.length, thinkingSince: first(thinking),
    waking: Boolean(b.wakingSince), wakingCount: b.wakingCount ?? 0, wakingSince: b.wakingSince ?? null,
    waiting: Boolean(b.waitingSince), waitingCount: b.waitingCount ?? 0, waitingSince: b.waitingSince ?? null,
    orchestrator: b.orchestrator, limitResets: b.limitResets ?? null, heldBy: b.heldBy ?? null,
  };
}
