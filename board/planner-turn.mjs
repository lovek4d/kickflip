// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
// The planner a Todo task in conversation is with, whose work the task then is: read from its briefs, its agents' records
// and its questions. While it is with one, the owner isn't offered its Start.
import { BRIEF_KINDS, beside, kindNow, plans, runsBeside } from './agent-kinds.mjs';
import { CONVERSATION } from './lane-of.mjs';

const own = (agent) => plans(agent) && !beside(agent) && !agent.skill && Boolean(agent.started);
// Whether question view q waits on the owner, asked by the task's own planner, which runs on the task's main record.
const plannersOpen = (q) => ['open', 'requested'].includes(q.state) && q.asked_by?.role === 'planner' && q.asked_by.run?.agent === 'main';

// The kind of planner built card it is with, or null: one whose brief is owed or waits to launch, one that runs or is to
// resume, or the one whose question is open. questions are the card's, as question-state.mjs ownerQuestion views.
/** @param {{lane?: string | null, storedPhase?: string | null, briefs?: any[], agents?: any[]}} it @param {any[]} questions */
export function plannerOn(it, questions) {
  if (it.lane !== 'todo' || !CONVERSATION.includes(it.storedPhase ?? '')) return null;
  const brief = it.briefs?.find((b) => BRIEF_KINDS.includes(b.kind) && !runsBeside(b.kind, it, Boolean(b.skill)));
  if (brief) return brief.kind;
  const planners = (it.agents ?? []).filter(own);
  const run = planners.find((a) => !a.done || a.pause) ?? (questions.some(plannersOpen) ? planners.at(-1) ?? { kind: 'grill' } : null);
  return run && kindNow(run.kind);
}
