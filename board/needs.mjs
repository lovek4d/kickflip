// What waits on the owner as the hub reads it: the prompts' Needs you lines, the lines' one-line summary, the count of
// Action needed and the GET /_claude/needs body (domain.mjs withHub adds the first three to a built board).
import { needsAction } from './domain.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The board session's pending prompts lead Needs you, since each holds the session until the owner answers it there
// (../hub/prompts.mjs shown; docs/adr/2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md).
export function promptLines(prompts = []) {
  return prompts.map((p) => {
    const text = p.questions?.length ? `Question: ${p.questions.map((q) => q.question).join(' · ')}` : `${p.tool}: ${p.detail || p.action}`;
    return { kind: 'Prompt', title: text, text, url: '', prompt: p };
  });
}

// The hub's one-line summary of the Needs you lines, such as "1 prompt · 2 questions · 1 draft waiting on Ready".
export function needsSummary(needs) {
  const prompts = needs.filter((line) => line.prompt).length;
  const questions = needs.reduce((n, line) => n + (line.questions?.open || 0), 0);
  const drafts = needs.filter((line) => line.ready).length;
  const reviews = needs.filter((line) => line.review).length;
  const actions = needs.filter((line) => line.action).length;
  return [prompts && plural(prompts, 'prompt'), questions && plural(questions, 'question'), actions && `${plural(actions, 'action')} needed`, drafts && `${plural(drafts, 'draft')} waiting on Ready`,
    reviews && `${plural(reviews, 'review')} held`].filter(Boolean).join(' · ');
}

// [One Action needed count, and a lane's mark is its lane's colour](../docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md)
// The board's Action needed count, which the pane's chip, the board menu's Show row, the sidebar's chip and the Home
// Screen badge all show: the open tasks the filter's Action needed box matches (ui-enums.js needsAction), the board
// session's pending prompts and the held PR reviews. An open question never counts.
export function actionNeeded(items, reviews, prompts) {
  return items.filter((it) => !it.isNew && it.lane !== 'done' && needsAction(it)).length + reviews.cards.filter((c) => c.state === 'needs').length + prompts.length;
}

// The GET /_claude/needs body for a built board (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md).
// lanes counts each lane as its header does, so a task still in the New strip is in none.
export function needsAnswer(b) {
  const count = (lane) => b.items.filter((i) => !i.isNew && i.lane === lane).length;
  const first = (times) => times.filter(Boolean).map(String).sort()[0] ?? null;
  const open = b.items.flatMap((i) => i.agents || []).filter((a) => !a.done);
  return {
    items: b.needs.map(({ kind, text, url }) => ({ kind, text, url })), actionNeeded: b.actionNeeded, working: b.working, workingSince: first((b.workingOn || []).map((w) => w.since)), summary: b.needsSummary,
    lanes: { review: count('review'), progress: count('progress'), todo: count('todo') },
    building: open.length > 0, buildingSince: first(open.map((a) => a.started)),
  };
}
