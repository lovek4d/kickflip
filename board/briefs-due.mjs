// The agents due to launch from their written briefs, read from built items.
import { BRIEF_KINDS, beside, runsBeside } from './agent-kinds.mjs';
import { TRIAGING } from './ask-from.mjs';

// The Todo phases where the card is staged or ready to build: no planner or visual starts there, as its planner buttons disable.
export const STAGED_PHASES = ['staging', 'ready'];
const UNBRIEFED = [TRIAGING, ...STAGED_PHASES];

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// One agent per open card and kind with a written brief: one that runs beside the card's work (agent-kinds.mjs
// runsBeside: a visual or reviewer, and any planner past Todo) while no other of its kind runs there, so a card's visuals,
// and its reviews, run one after another; a planner that is the card's work, on a Todo card, while nothing but agents
// beside it runs there. → [{key, kind}]
export function briefsDue(items) {
  const out = [];
  for (const it of items.filter((i) => i.kind === 'work' && i.lane !== 'done' && !(i.lane === 'todo' && UNBRIEFED.includes(i.storedPhase)))) {
    const running = (it.agents || []).filter((a) => a.started && !a.done);
    for (const kind of BRIEF_KINDS) {
      if (!(it.briefs || []).some((b) => b.kind === kind && b.brief)) continue;
      const busy = running.some((a) => a.kind === kind || (!runsBeside(kind, it.lane) && !beside(a)));
      if (!busy) out.push({ key: it.key, kind });
    }
  }
  return out;
}
