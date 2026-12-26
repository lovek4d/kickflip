// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// The board's kinds of agent, a row each, and what is read off the rows. A leaf: domain.mjs and the modules that launch
// or read agents import it. What a kind's launch takes, its brief and its folder, is headless.mjs LAUNCHES, keyed by the
// same kinds.

export { ASK_REQUESTS } from './requests.mjs';

// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The thread line kind of a page an agent placed (thread-posts.mjs addVisual), and the past kind of agent that drew one.
export const VISUAL = 'visual';
// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// A reader answers a question or finds the faults in a plan or a diff, from the orchestrator's brief, and gives one
// report, markdown or a page as its brief says. It moves nothing.
export const READER = 'reader';
// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A helper is an agent another agent on the card asked for (board.mjs agent launch), with a task, under its own name:
// an implementer, which takes a slot only when it writes (in its own worktree off the card's branch).
export const HELPER = 'helper';
// The label a rebase run's record carries.
export const REBASE_LABEL = 'Rebase';

/**
 * @typedef {object} AgentKind
 * @property {string} name what the board calls it in a line
 * @property {string} title what its launch calls it, which its own lines and denials are signed with; a helper's adds its
 *   name, and one running the owner's skill is called the /name they typed
 * @property {string} log the first word of its log's file name
 * @property {string} role whose board tools it gets (mcp-tools.mjs ROLES)
 * @property {boolean | 'if asked'} writes whether it changes code: 'if asked', as its record says
 * @property {true} [plans] it is a planner, and else an implementer. A planner works toward a build and writes no output
 *   code, so it never starts a card or puts it in In Progress, and its lines are the owner's blue
 *   (docs/adr/2026-11-03-0202-a-card-moves-to-in-progress-only-once-building-starts.md,
 *   docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md)
 * @property {string} [phase] the Todo phase it works its card in, which its brief moves the card to
 * @property {true} [beside] it always runs beside its card's work rather than as it (beside, below)
 * @property {string} [owed] the board launches it only from the orchestrator's brief, and this is the card's status word
 *   while that is owed, a reader's only for a card in Reading
 *   (docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md)
 */
/** @type {Record<string, AgentKind>} */
export const AGENT_KINDS = {
  builder: { name: 'builder', title: 'Builder', log: 'builder', role: 'builder', writes: true },
  [HELPER]: { name: 'helper', title: 'Helper', log: 'helper', role: 'builder', writes: 'if asked' },
  lander: { name: 'lander', title: 'Lander', log: 'lander', role: 'builder', writes: true },
  rebase: { name: 'rebase run', title: 'Rebase run', log: 'rebase', role: 'builder', writes: true },
  grill: { name: 'grill', title: 'Grill planner', log: 'planner', role: 'planner', writes: false, plans: true, phase: 'grilling', owed: 'briefing grill' },
  prototype: { name: 'prototype', title: 'Prototype planner', log: 'planner', role: 'planner', writes: false, plans: true, phase: 'prototyping', owed: 'briefing prototype' },
  [READER]: { name: 'reader', title: 'Reader', log: 'reader', role: 'reading', writes: false, plans: true, phase: 'reading', owed: 'briefing reader' },
};

// The kinds a reader replaced, which the board launches no more: the records and thread lines written then keep them, a
// run still open when its board updated among them. Each past reviewer, skill and visual agent ran beside its card's work.
export const RESEARCH = 'research';
export const REVIEWER = 'reviewer';
export const SKILL = 'skill';
export const PAST_READERS = [RESEARCH, REVIEWER, SKILL];
/** @type {Record<string, AgentKind>} */
const PAST_ROWS = {
  [RESEARCH]: { ...AGENT_KINDS[READER], name: RESEARCH },
  [REVIEWER]: { ...AGENT_KINDS[READER], name: REVIEWER, beside: true },
  [SKILL]: { ...AGENT_KINDS[READER], name: SKILL, beside: true },
  [VISUAL]: { ...AGENT_KINDS[READER], name: 'visual agent', title: 'Visual planner', log: 'visual', role: 'visual', beside: true },
};
// The first word of every agent log there may be (shared/run-log.mjs AGENT_LOG): each row's, then those no row writes
// now, a past reviewer's, skill's and intake triage run's.
export const LOG_WORDS = [...new Set([...Object.values({ ...AGENT_KINDS, ...PAST_ROWS }).map((row) => row.log), REVIEWER, SKILL, 'intake'])];
// The kind the board places, launches and waits on a run of kind as.
export const kindNow = (kind) => (PAST_READERS.includes(kind) || kind === VISUAL ? READER : kind);
// The briefs entry a run launches again from, as a run of the kind it is now: a past visual agent's is a page's reader.
export const entryNow = (entry) => ({ ...entry, kind: kindNow(entry.kind), ...(entry.kind === VISUAL && entry.brief ? { brief: { ...entry.brief, report: 'page' } } : {}) });

// [A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
// A lander runs under its own agent name, its record agents/<id>@lander.json beside the build it lands, so the build's
// record keeps its session, calls and hand-back through the land. Main and the lander are both the card's own build:
// the news, the pause reply and the finish that closes the card are theirs.
export const LANDER_AGENT = 'lander';
export const ownsBuild = (agent) => agent === 'main' || agent === LANDER_AGENT;

// The row of the run whose record says {kind, label}, under its agent name. A build's record holds its provider's kind,
// so what has no row of its own is a builder.
/** @param {{kind?: string | null, label?: string | null}} run @param {string} [agent] */
export function kindOf({ kind, label }, agent) {
  const now = kindNow(kind);
  return Object.hasOwn(AGENT_KINDS, now ?? '') ? now : agent === LANDER_AGENT ? 'lander' : label === REBASE_LABEL ? 'rebase' : 'builder';
}
/** @param {{kind?: string | null, label?: string | null}} run @param {string} [agent] @returns {AgentKind} */
export const rowOf = (run, agent) => PAST_ROWS[run.kind ?? ''] ?? AGENT_KINDS[kindOf(run, agent)];

export const plans = (agent) => Boolean(rowOf(agent).plans);
export const builds = (agent) => !plans(agent);
// Whether it is the card's own build, a builder, lander or rebase run, and no helper of one.
export const buildsCard = (agent) => builds(agent) && agent.kind !== HELPER;
// docs/adr/2026-11-24-0200-a-read-only-helper-never-moves-a-card.md
// Whether a build agent's record places its card: not a read-only helper, as pullOf's running counts it.
export const movesCard = (agent) => { const { writes } = rowOf(agent); return writes === 'if asked' ? Boolean(agent.writes) : writes; };

// The runs beside a card's work rather than as it, one of each kind at a time per card: not the card's status line, no
// hold on its grill, its build, its land or its rebase. A row says which kinds always are one; a grill, prototype or
// reader is one as it was launched (runsBeside), which its record keeps as beside: true
// ([A planner past Todo runs beside the build](../docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md)).
export const beside = (agent) => Boolean(rowOf(agent).beside || agent.beside);
// Whether a run of kind goes beside the work on a card (inPhaseOf's): any past Todo, a reader wherever the card isn't in
// Reading, Todo's phase, and one running the owner's skill always.
export const runsBeside = (kind, card, skill = false) => skill || beside({ kind }) || card.lane !== 'todo' || (kind === READER && !inPhaseOf(READER, card));
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// The owner's /name is a reader whose briefs entry names the skill. Those take turns among themselves, apart from the
// readers the orchestrator briefs, so one of each may run at once. Whether run, a briefs entry or a card's agent
// ({kind, skill?}), is one of kind, and of the owner's skills or not.
export const inQueue = (run, kind, skill = false) => kindNow(run.kind) === kind && Boolean(run.skill) === skill;
// Its agent name, from its written brief ({at}).
export const besideAgent = (kind, brief) => `${kind}-${Date.parse(brief.at)}`;

// data/queued-planners.json keys a waiting agent by its card and kind, the owner's skill apart from a reader, so each of
// them on one card waits.
export const queuedPlannerKey = (card, kind, skill = false) => `${card}#${skill ? 'skill' : kind}`;
export const queuedPlannerCard = (queuedKey) => queuedKey.split('#')[0];
// The thread line kind of a reader's report (thread-posts.mjs postReport).
export const REPORT = 'report';
// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
// The thread line kind of a written answer (thread-posts.mjs postAnswer), which only a run of PAST_READERS still open when
// its board updated posts.
export const ANSWER = 'agent-answer';

// What each kind whose row has field says there, by kind.
const said = (field) => Object.fromEntries(Object.entries(AGENT_KINDS).filter(([, row]) => row[field]).map(([kind, row]) => [kind, row[field]]));
export const PLANNER_PHASE = said('phase');
// The planner whose Todo phase phase is, or undefined for any other phase.
export const plannerOfPhase = (phase) => Object.keys(PLANNER_PHASE).find((kind) => PLANNER_PHASE[kind] === phase);
// Whether a card is in the Todo phase that a planner of kind works in: lane the lane it shows in, storedLane the one its
// storedPhase is a phase of. In Progress has a reading step too, which a started card the owner blocked keeps while it
// shows in Todo, so the phase never decides alone.
/** @param {string} kind @param {{lane?: string | null, storedLane?: string | null, storedPhase?: string | null}} card */
export const inPhaseOf = (kind, { lane, storedLane, storedPhase }) => lane === 'todo' && (storedLane ?? 'todo') === 'todo' && storedPhase === PLANNER_PHASE[kindNow(kind)];
// A planner's word, never a builder phase: its card reads it before the planner's first line and leads each line with it
// (docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md).
export const plannerWord = (kind) => rowOf({ kind }).phase;
// The kinds the orchestrator briefs, and the card's word while each brief is owed.
export const BRIEF_WORD = said('owed');
export const BRIEF_KINDS = Object.keys(BRIEF_WORD);
// [A task's live status says what each agent is doing in one phrase](../docs/adr/2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md)
// The word a run leads its status lines and its live status with: its planner's word, or "running /name" for one running
// the owner's skill. The words of an owed brief of kind, and of a run that has said nothing yet, end in an ellipsis.
export const runWord = ({ kind, skill }) => (skill ? `running /${skill}` : plannerWord(kind));
export const briefingWords = (kind) => `${BRIEF_WORD[kind]}…`;
export const liveWords = (run) => `${runWord(run)}…`;

// [The build that closed last is the card's newest](../docs/adr/2026-12-17-2320-the-build-that-closed-last-is-the-cards-newest.md)
// Sorts a card's run records oldest first: an open one last, else the one that closed last, since a resumed run keeps
// the start it had and one that started after it may have closed long before. Equal closes go by their start.
export const byLatestRun = (a, b) => Number(!a.done) - Number(!b.done)
  || String(a.done || '').localeCompare(String(b.done || '')) || String(a.started).localeCompare(String(b.started));
