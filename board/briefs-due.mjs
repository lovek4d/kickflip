// The agents due to launch from their written briefs, read from built items.
import { BRIEF_KINDS, SKILL, beside, kindNow, runsBeside } from './agent-kinds.mjs';
import { TRIAGING } from './ask-from.mjs';

// The Todo phases where the card is staged or ready to build: no planner or visual starts there, as its planner buttons disable.
export const STAGED_PHASES = ['staging', 'ready'];
const UNBRIEFED = [TRIAGING, ...STAGED_PHASES];

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// One agent per open card and kind with a written brief: one that runs beside the card's work (agent-kinds.mjs
// runsBeside: a visual, any planner past Todo, and a reader outside Reading) while no other of its kind runs there, so a
// card's visuals, and its readers, run one after another; a planner that is the card's work, on a Todo card, while nothing but agents
// beside it runs there. The owner's skill is due in any phase, as it plans nothing. → [{key, kind}]
export function briefsDue(items) {
  const out = [];
  for (const it of items.filter((i) => i.kind === 'work' && i.lane !== 'done')) {
    const running = (it.agents || []).filter((a) => a.started && !a.done);
    const kinds = it.lane === 'todo' && UNBRIEFED.includes(it.storedPhase) ? [SKILL] : [...BRIEF_KINDS, SKILL];
    for (const kind of kinds) {
      if (!(it.briefs || []).some((b) => b.kind === kind && b.brief)) continue;
      const busy = running.some((a) => kindNow(a.kind) === kind || (!runsBeside(kind, it) && !beside(a)));
      if (!busy) out.push({ key: it.key, kind });
    }
  }
  return out;
}
