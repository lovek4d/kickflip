// [A turn never ends on a task left owing nobody](../docs/adr/2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md)
// A Todo task the orchestrator wrote on last and left with no next step for anyone. No wait lists it and nothing wakes
// the session for it: the Stop hook (hooks-plugin/hooks/watcher-stop.mjs) holds the turn that left it, and brief lists
// each one for a fresh session.
import { OWES_IMPLEMENT } from './domain.mjs';
import { HUB } from './hub-lines.mjs';

// When the orchestrator wrote on a card last, or null when the newest to write there was someone else: lines the card's
// stored thread lines, replies the times it replied to the card's events. The board's and hub's lines are nobody's
// writing, nor is a status line the board wrote as a command ran or one naming another card, which a command on that
// card leaves here.
export function wroteLast(lines, replies) {
  const written = lines.filter((m) => m.actor && !['board', 'hub'].includes(m.actor.role) && m.kind !== HUB && !m.card)
    .map((m) => ({ at: String(m.ts), role: m.actor.role }));
  const newest = [...written, ...replies.map((at) => ({ at, role: 'orchestrator' }))].sort((a, b) => a.at.localeCompare(b.at)).pop();
  return newest?.role === 'orchestrator' ? newest.at : null;
}

// Whether built Todo card it owes nobody anything: no wait on the orchestrator, nothing asked of the owner (action: a
// Start or Done, a question, a script, a reply), no question being written (questioned), no block, and no agent running
// or due.
const owesNobody = (it, questioned) => it.lane === 'todo' && OWES_IMPLEMENT.includes(it.storedPhase || 'new') && !it.unsorted && !it.stalled && !it.waits.length
  && !it.action && !questioned && !it.blocked && !it.briefs.length && !it.plannerQueued && !it.agents.some((a) => a.started && !a.done);
// When the orchestrator last wrote on built card it, left owing nobody, else null. at is wroteLast's.
export const leftIdleAt = (it, { at, questioned }) => (owesNobody(it, questioned) ? at : null);

// When the session's turn that is ending began, from data/watcher.json: the wake that started it, which a watcher
// relaunched within the turn carries as last_wake, else the first watcher's start; null with no watcher yet.
const turnBegan = (watcher) => watcher && (watcher.woke_at ?? watcher.last_wake ?? watcher.since);
// The built board's cards left idle in the turn that is ending. → [{key, ref}]
export function leftThisTurn(items, watcher) {
  const began = turnBegan(watcher);
  return began ? items.filter((i) => i.leftIdle && i.leftIdle >= began).map(({ key, ref }) => ({ key, ref })) : [];
}
