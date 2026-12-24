// [One table says which waits and events wake the orchestrator](../docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md)
// Every kind of wait on the orchestrator, one row each, which wait-step.mjs times a wait by.
// step: what the orchestrator owes, in the words the Waits sheet draws (public/ui-waits.js).
// wakes: 'at once', the wait wakes the session as it opens, or 'if it lasts', it opens quietly and joins the 15-minute
// reminder.
// request: it holds an owner's request, so while nobody has read it its reminder comes every minute
// ([An unread request re-wakes the orchestrator in 1 minute, and Stop names it](../docs/adr/2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md)).
// alone: it goes only on a card nothing else waits on.
// once: it wakes the session as it opens and never reminds, since leaving it be is an answer.
/** @type {Record<string, {step: string, wakes: 'at once' | 'if it lasts', request?: true, alone?: true, once?: true}>} */
export const WAIT_KINDS = {
  intake: { step: 'sort the new task', wakes: 'at once', request: true },
  reply: { step: "act on the owner's reply", wakes: 'at once', request: true },
  slack: { step: 'reply in Slack', wakes: 'at once', request: true },
  answer: { step: "act on the owner's answer", wakes: 'at once' },
  ask: { step: 'answer the ask', wakes: 'at once' },
  staging: { step: 'look over the staged task', wakes: 'at once' },
  investigate: { step: 'investigate the task', wakes: 'if it lasts' },
  unplanned: { step: 'brief its planner or move its phase', wakes: 'at once', alone: true },
  brief: { step: 'write the planner brief', wakes: 'at once' },
  grill: { step: 'start the grill', wakes: 'at once' },
  prototype: { step: 'draw the prototype', wakes: 'at once' },
  unasked: { step: "post the planner's question", wakes: 'at once' },
  visual: { step: "place the visual's page", wakes: 'at once' },
  run: { step: "answer the agent's output", wakes: 'at once' },
  script: { step: 'read the script result', wakes: 'at once' },
  refused: { step: 'sort out the refused build', wakes: 'at once' },
  'build-failed': { step: 'fix the failed build', wakes: 'at once' },
  resuming: { step: 'find out why the resume never started', wakes: 'at once' },
  unblocked: { step: 'act on the ended block', wakes: 'at once' },
  unowned: { step: 'set what happens next', wakes: 'at once' },
  stale: { step: 'find out why it stalled', wakes: 'at once' },
  calls: { step: "verify the builder's calls", wakes: 'at once' },
  checking: { step: 'land the checked build', wakes: 'at once' },
  'land-fix': { step: "restart its land's fix", wakes: 'at once' },
  launch: { step: "start what the board hasn't", wakes: 'at once' },
  'pr-comment': { step: 'answer the PR comment', wakes: 'at once' },
  'passed-over': { step: 'find out why the pull skips it', wakes: 'at once' },
  summary: { step: "write the bell's summary", wakes: 'at once' },
  tests: { step: 'look into the slow tests', wakes: 'at once' },
  turn: { step: "look at the host's line", wakes: 'at once', once: true },
  triage: { step: 'run the overnight triage', wakes: 'at once' },
  'pr-review': { step: 'review the pull request', wakes: 'at once' },
  'review-failed': { step: "sort out the held review's failed answer", wakes: 'at once' },
  'slack-question': { step: 'answer the Slack message', wakes: 'at once' },
};

// The row of a wait's kind. One with no row is a bug where the wait is made.
export function waitKind(kind) {
  if (!Object.hasOwn(WAIT_KINDS, kind)) throw new Error(`no row in WAIT_KINDS (board/wait-kinds.mjs) for a ${kind} wait`);
  return WAIT_KINDS[kind];
}
