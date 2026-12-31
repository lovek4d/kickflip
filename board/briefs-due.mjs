// The agents due to launch from their written briefs, or from a record whose launch was never made, read from built items.
import { BRIEF_KINDS, HELPER, READER, beside, builds, inQueue, kindNow, plans, runsBeside } from './agent-kinds.mjs';
import { TRIAGING } from './ask-from.mjs';

// The Todo phases where the card is staged or ready to build: no planner starts there, and the owner's tap for one takes the card out (questions.mjs planAgain).
export const STAGED_PHASES = ['staging', 'ready'];
const UNBRIEFED = [TRIAGING, ...STAGED_PHASES];

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// One agent per open card and kind with a written brief: one that runs beside the card's work (agent-kinds.mjs
// runsBeside: any planner past Todo, and a reader on a card not filed for it) while no other of its kind runs there, so a
// card's readers run one after another; a planner that is the card's work, on a Todo card, while nothing but agents
// beside it runs there. A reader running the owner's skill is due in any phase, as it plans nothing, and waits only for
// another skill (agent-kinds.mjs inQueue). → [{key, kind, skill}]
export function briefsDue(items) {
  const out = [];
  for (const it of items.filter((i) => i.kind === 'work' && i.lane !== 'done')) {
    const running = (it.agents || []).filter((a) => a.started && !a.done);
    const planned = it.lane === 'todo' && UNBRIEFED.includes(it.storedPhase) ? [] : BRIEF_KINDS.map((kind) => ({ kind, skill: false }));
    for (const { kind, skill } of [...planned, { kind: READER, skill: true }]) {
      if (!(it.briefs || []).some((b) => inQueue(b, kind, skill) && b.brief)) continue;
      const busy = running.some((a) => inQueue(a, kind, skill) || (!runsBeside(kind, it, skill) && !beside(a)));
      if (!busy) out.push({ key: it.key, kind, ...(skill ? { skill } : {}) });
    }
  }
  return out;
}

// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
// The runs of built card it that something stopped and that are to resume: each planner whose record keeps a pause, once
// no block of the owner's holds the card. One that was the card's own work waits while the card is staged or past Todo,
// where no planner is.
export const stoppedRuns = (it) => (it.kind !== 'work' || it.lane === 'done' || it.ownerBlock ? []
  : (it.agents || []).filter((a) => plans(a) && a.pause && (beside(a) || (it.lane === 'todo' && !STAGED_PHASES.includes(it.storedPhase)))));
// Those due at now: past the time their pause runs until, with no run in their place going, and one of a queue at a time.
// → [{key, name, from: when each stopped}]
export const resumesDue = (items, now) => items.flatMap((it) => {
  const taken = (it.agents || []).filter((a) => a.started && !a.done && !a.pause);
  const inTheWay = (a, b) => inQueue(b, kindNow(a.kind), Boolean(a.skill)) || (!beside(a) && !beside(b));
  return stoppedRuns(it).filter((a) => {
    const due = !(a.pause.until && Date.parse(a.pause.until) > now) && !taken.some((b) => inTheWay(a, b));
    if (due) taken.push(a);
    return due;
  }).map((a) => ({ key: it.key, name: a.name, from: a.pause.paused }));
});

// [An agent a failed read kept from launching stays due](../docs/adr/2026-12-23-0157-an-agent-a-failed-read-kept-from-launching-stays-due.md)
// Whether record is a planner's, with the brief it launches from, or a helper's that the board opened and never launched:
// a launch puts a session on it, and the agent's own start takes its dispatched mark off. One the orchestrator stopped
// isn't launched, and a stopped one resumes (resumesDue).
/** @param {import('./stored.d.ts').RunRecord} record */
export const neverLaunched = (record) => Boolean(record.started) && !record.done && !record.stopped && !record.pause && record.dispatched === 'hub' && !record.session && (plans(record) ? Boolean(record.brief) : record.kind === HELPER);
// The agents of open cards whose launch was never made. → [{key, name, builds, from: when each started}]
export const unlaunched = (items) => items.filter((i) => i.kind === 'work' && i.lane !== 'done')
  .flatMap((i) => (i.agents || []).filter((a) => a.unlaunched).map((a) => ({ key: i.key, name: a.name, builds: builds(a), from: a.started })));
