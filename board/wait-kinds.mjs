// [One table says which waits and events wake the orchestrator](../docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md)
// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
// Every kind of wait on the orchestrator, one row each, which wait-step.mjs times a wait by and wait-owed.mjs reads for
// whose it is now.
// step: what the orchestrator owes, in the words the Waits sheet draws (public/ui-waits.js).
// wakes: 'at once', the wait wakes the session as it opens, or 'if it lasts', it opens quietly and joins the reminder.
// request: the owner did it, so until the orchestrator answers it is reminded of each minute (wait-owed.mjs): 'words',
// what they wrote, which inbox read hands over, or 'tap', an answer, a Start, or a planner or visual they asked for.
// holds: who else can have the wait, beside a pause of the task's own build: 'block', any block on its task; 'restart',
// the board, about to start the task's build again; 'planner', a planner or reader running on the task.
// alone: it goes only on a card nothing else waits on.
// once: it wakes the session as it opens and never reminds, since leaving it be is an answer.
/** @type {Record<string, {step: string, wakes: 'at once' | 'if it lasts', request?: 'words' | 'tap', holds?: ('block' | 'restart' | 'planner')[], alone?: true, once?: true}>} */
export const WAIT_KINDS = {
  intake: { step: 'sort the new task', wakes: 'at once', request: 'words' },
  reply: { step: "act on the owner's reply", wakes: 'at once', request: 'words' },
  slack: { step: 'reply in Slack', wakes: 'at once', request: 'words' },
  answer: { step: "act on the owner's answer", wakes: 'at once', request: 'tap' },
  ask: { step: 'answer the ask', wakes: 'at once' },
  staging: { step: 'look over the staged task', wakes: 'at once', request: 'tap' },
  investigate: { step: 'investigate the task', wakes: 'if it lasts', holds: ['planner'] },
  unplanned: { step: 'brief its planner or move its phase', wakes: 'at once', holds: ['block'], alone: true },
  brief: { step: 'write the planner brief', wakes: 'at once', request: 'tap' },
  grill: { step: 'start the grill', wakes: 'at once', request: 'tap' },
  prototype: { step: 'draw the prototype', wakes: 'at once', request: 'tap' },
  unasked: { step: "post the planner's question", wakes: 'at once' },
  visual: { step: 'show what the owner asked to see', wakes: 'at once', request: 'tap' },
  run: { step: "answer the agent's output", wakes: 'at once' },
  script: { step: 'read the script result', wakes: 'at once' },
  stopped: { step: 'ask the owner what comes next', wakes: 'at once', request: 'tap' },
  refused: { step: 'sort out the refused build', wakes: 'at once', holds: ['block'] },
  'build-failed': { step: 'fix the failed build', wakes: 'at once' },
  resuming: { step: "fix what stopped its builder's start", wakes: 'at once', holds: ['block'] },
  'block-check': { step: 'check what blocks the task', wakes: 'at once' },
  unblocked: { step: 'check the task still applies', wakes: 'at once', holds: ['block'] },
  unowned: { step: 'set what happens next', wakes: 'at once', holds: ['block', 'restart'] },
  stale: { step: 'find out why it stalled', wakes: 'at once', holds: ['restart'] },
  calls: { step: "verify the builder's calls", wakes: 'at once', holds: ['block', 'restart'] },
  checking: { step: 'land the checked build', wakes: 'at once', holds: ['block', 'restart'] },
  'land-fix': { step: "restart its land's fix", wakes: 'at once', holds: ['block'] },
  look: { step: 'look at the long run', wakes: 'at once', once: true },
  launch: { step: "start what the board hasn't", wakes: 'at once' },
  'pr-comment': { step: 'answer the PR comment', wakes: 'at once' },
  'pr-state': { step: "see to the task's PR", wakes: 'at once', holds: ['block'] },
  'passed-over': { step: 'find out why the pull skips it', wakes: 'at once' },
  summary: { step: "write the bell's summary", wakes: 'at once' },
  tests: { step: 'look into the slow tests', wakes: 'at once' },
  turn: { step: "look at the host's line", wakes: 'at once', once: true },
  triage: { step: 'run the overnight triage', wakes: 'at once' },
  main: { step: 'fix the failing main', wakes: 'at once' },
  'slack-question': { step: 'answer the Slack message', wakes: 'at once' },
};

// The row of a wait's kind. One with no row is a bug where the wait is made.
export function waitKind(kind) {
  if (!Object.hasOwn(WAIT_KINDS, kind)) throw new Error(`no row in WAIT_KINDS (board/wait-kinds.mjs) for a ${kind} wait`);
  return WAIT_KINDS[kind];
}
