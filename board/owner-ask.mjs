// [An ask for the owner's Start or Done ends at the task's next move](../docs/adr/2026-12-23-1830-an-ask-for-the-owners-start-or-done-ends-at-the-tasks-next-move.md)
// The orchestrator's ask for the owner's Start or Done is the task's waits_on_owner mark (questions.mjs markWaiting). It
// ends at the next thing anyone says or does on the task: a thread line endsAsk names (cards.mjs appendThreadLine), a
// reply to an event, a brief, an agent's start, or a move to another phase or lane (todo-phase.mjs moveTodo, cards.mjs setPhase).
import { AsyncLocalStorage } from 'node:async_hooks';
import { ANSWER, REPORT, VISUAL } from './agent-kinds.mjs';
import { fail } from './checks.mjs';
import { BUILDER_ASK } from './domain.mjs';
import { HUB } from './hub-lines.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';

// What storing the ask and the owner's Merge write, the hold on a build with them (done-ask.mjs).
export { askOwner, tapOn } from './done-ask.mjs';

// The kinds of line an agent speaks in. A line with no kind and no command is a message, somebody's words unless a bot
// wrote it; every other line is the board's own, which says nothing about the plan.
const SPOKEN = [ANSWER, REPORT, VISUAL, PROTOTYPE_LINE, BUILDER_ASK.ask, BUILDER_ASK.answer];
/** @param {import('./stored.d.ts').ThreadLine} line */
export const endsAsk = (line) => (line.kind ? SPOKEN.includes(line.kind) || (line.kind === HUB && line.line === 'questions-added') : !line.command && !line.bot);

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: the words and the flag
// agree. The orchestrator's reply or thread line asking the owner to tap Start is refused without --implement, and
// one asking them to tap Done without --close: the flag marks the card, so the board owes the tap and pushes it.
const TAP_WORDS = /\btap\s+(start|implement|done)\b/i;
// filing: the words are item add's first line, which marks nothing: the tap is offered once the task is filed.
export function refuseUnflaggedTap(words, { implement, close }, filing = false) {
  const asked = TAP_WORDS.exec(String(words ?? ''))?.[1];
  if (!asked) return;
  const flag = asked.toLowerCase() === 'done' ? 'close' : 'implement';
  if (filing) fail(`the text asks the owner to tap ${asked}, which a first line can't: reword it, and offer it once investigated with thread <key> --${flag}`);
  if (!(flag === 'implement' ? implement : close)) fail(`the text asks the owner to tap ${asked}: pass --${flag}, which marks the task so its card owes that tap, or reword it`);
}

// The asks a command ended, each {key, on}, gathered while fn runs (commands.mjs runCommand says them).
/** @type {AsyncLocalStorage<{key: string, on: string}[]>} */
const gathering = new AsyncLocalStorage();
export const gatherEnded = (ended, fn) => gathering.run(ended, fn);
export const askEnded = (key, on) => { gathering.getStore()?.push({ key, on }); };
export const endedWords = (name, on) => `that ended your ask for the owner's ${on === 'close' ? 'Done' : 'Start'} on ${name}: if it still stands, ask again with thread --implement (Start) or --close (Done)`;
