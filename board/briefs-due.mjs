// The agents due to launch from their written briefs, or from a record whose launch was never made, read from built items.
import { BRIEF_KINDS, HELPER, SKILL, beside, kindNow, plans, runsBeside } from './agent-kinds.mjs';
import { TRIAGING } from './ask-from.mjs';

// The Todo phases where the card is staged or ready to build: no planner or visual starts there, and the owner's tap for one takes the card out (questions.mjs planAgain).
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

// [An agent a failed read kept from launching stays due](../docs/adr/2026-12-23-0157-an-agent-a-failed-read-kept-from-launching-stays-due.md)
// Whether record is a planner's, with the brief it launches from, or a helper's that the board opened and never launched:
// a launch puts a session on it, and the agent's own start takes its dispatched mark off. One the orchestrator stopped
// isn't launched.
/** @param {import('./stored.d.ts').RunRecord} record */
export const neverLaunched = (record) => Boolean(record.started) && !record.done && !record.stopped && record.dispatched === 'hub' && !record.session && (plans(record) ? Boolean(record.brief) : record.kind === HELPER);
// The agents of open cards whose launch was never made. → [{key, name, planner, from: when each started}]
export const unlaunched = (items) => items.filter((i) => i.kind === 'work' && i.lane !== 'done')
  .flatMap((i) => (i.agents || []).filter((a) => a.unlaunched).map((a) => ({ key: i.key, name: a.name, planner: plans(a), from: a.started })));
