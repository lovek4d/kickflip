// [Only the orchestrator's own words pick a wait up](../docs/adr/2026-12-23-2100-only-the-orchestrators-own-words-pick-a-wait-up.md)
// Which of a card's thread lines are the orchestrator's, for what only its words do, such as picking a wait up and
// answering the owner. A line is read by the actor it stores, or as a page draws it, by actedBy; one older than the
// field reads as the orchestrator's.
import { HUB } from './hub-lines.mjs';
import { BUILDER_ASK, MOVE } from './thread-words.mjs';

const byOrchestrator = (m) => (m.actor?.role ?? m.actedBy ?? 'orchestrator') === 'orchestrator';
// Whether line m is in the orchestrator's voice and by it: agents and the board write as claude too.
export const orchestratorLine = (m) => m.who === 'claude' && byOrchestrator(m);
// Whether line m is its writer's own: not a status line a command wrote, nor one naming another task.
export const ownLine = (m) => m.kind !== HUB && !m.card;
// Whether stored line m is the orchestrator writing on its card, which picks up the waits that opened before it.
export const picksUp = (m) => !m.actor || (byOrchestrator(m) && ownLine(m));
// docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md
// Whether thread line m is the orchestrator's word to the owner: its status lines (moves, staged, readied, pulled)
// included, since an action that answers the owner always leaves one. A command line (Related to, Marked as …) is the
// board's own and answers nobody.
export const answersOwner = (m) => m.who === 'claude' && !m.command && !['status', 'agent', 'calls', BUILDER_ASK.ask].includes(m.kind) && byOrchestrator(m);
// The newest time of the orchestrator's lines that end the working of the owner's taps before them and of an ask's reply,
// among drawn thread entries msgs, else ''. Its answer to a builder and its visual request answer none.
export const claudeAtOf = (msgs) => [...msgs.filter((m) => answersOwner(m) && !['command', MOVE, BUILDER_ASK.answer, 'visual-request'].includes(m.kind)).map((m) => m.ts),
  ...msgs.filter((m) => m.kind === 'ask').map((m) => m.reply?.at)].filter(Boolean).map(String).sort().pop() || '';
