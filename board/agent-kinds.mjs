// The board's kinds of agent: which are planners and which implementers, which run beside a card's work, the Todo phase
// and status word of each planner, and the kinds the orchestrator briefs. A leaf: domain.mjs and the modules that
// launch or read agents import it.

export { ASK_REQUESTS } from './requests.mjs';

// Two kinds of agent: planners, the grill and prototype agents, which write no output code, and implementers, every
// other kind. A planner works toward a build, so it never starts a card or puts it in In Progress, and its lines are
// the owner's blue (docs/adr/2026-11-03-0202-a-card-moves-to-in-progress-only-once-building-starts.md,
// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md).
// A visual agent is a planner too, drawing one page for the thread beside whatever else runs on the card: it is no
// card's work, so the card's status and its arrival for a grill pass it by
// (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md).
export const VISUAL = 'visual';
// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// A reader is a planner too: from the orchestrator's brief it answers a question or finds the faults in a plan or a
// diff, and writes one markdown report. It moves nothing.
export const READER = 'reader';
// The two kinds a reader replaced, which the board launches no more: the records and thread lines written then keep
// them, a run still open when its board updated among them.
export const RESEARCH = 'research';
export const REVIEWER = 'reviewer';
export const PAST_READERS = [RESEARCH, REVIEWER];
// The kind the board places, launches and waits on a run of kind as.
export const kindNow = (kind) => (PAST_READERS.includes(kind) ? READER : kind);
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// A skill's run is a planner too: the owner's /name has it run that Claude Code skill on the card and answer in the
// thread, beside whatever else runs there, reading and never editing. Its brief is the owner's own words, so the
// orchestrator writes none (BRIEF_KINDS leaves it out).
export const SKILL = 'skill';
// The runs beside a card's work rather than as it, one of each kind at a time per card: not the card's status line, no
// hold on its grill, its build, its land or its rebase. A visual agent or skill always is one (and each past reviewer was);
// a grill, prototype or reader is one as it was launched (runsBeside), which its record keeps as beside: true
// ([A planner past Todo runs beside the build](../docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md)).
const BESIDE = new Set([VISUAL, REVIEWER, SKILL]);
export const beside = (agent) => BESIDE.has(agent.kind) || Boolean(agent.beside);
// Whether a run of kind goes beside the work on a card (inPhaseOf's): any past Todo, and a reader wherever the card isn't
// in Reading, Todo's phase.
export const runsBeside = (kind, card) => beside({ kind }) || card.lane !== 'todo' || (kind === READER && !inPhaseOf(READER, card));
// Its agent name, from its written brief ({at}).
export const besideAgent = (kind, brief) => `${kind}-${Date.parse(brief.at)}`;

// data/queued-planners.json keys a waiting agent by its card and kind, so a reader and a grill on one card both wait.
export const queuedPlannerKey = (card, kind) => `${card}#${kind}`;
export const queuedPlannerCard = (queuedKey) => queuedKey.split('#')[0];
// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A helper is an agent another agent on the card asked for (board.mjs agent launch), with a task, under its own name:
// an implementer, which takes a slot only when it writes (in its own worktree off the card's branch).
export const HELPER = 'helper';
// The thread line kind of a reader's report (thread-posts.mjs postReport).
export const REPORT = 'report';
// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
// The thread line kind of an agent's written answer (thread-posts.mjs postAnswer), and the agents that post one: a skill,
// and a past kind's run still open when its board updated.
export const ANSWER = 'agent-answer';
export const ANSWERS = [SKILL, ...PAST_READERS];
const PLANNERS = new Set(['grill', 'prototype', READER, VISUAL, SKILL, ...PAST_READERS]);
// The Todo phase each planner works its card in, which a grill's or prototype's brief moves the card to.
export const PLANNER_PHASE = { grill: 'grilling', prototype: 'prototyping', [READER]: 'reading' };
// The planner whose Todo phase phase is, or undefined for any other phase.
export const plannerOfPhase = (phase) => Object.keys(PLANNER_PHASE).find((kind) => PLANNER_PHASE[kind] === phase);
// Whether a card is in the Todo phase that a planner of kind works in: lane the lane it shows in, storedLane the one its
// storedPhase is a phase of. In Progress has a reading step too, which a started card the owner blocked keeps while it
// shows in Todo, so the phase never decides alone.
/** @param {string} kind @param {{lane?: string | null, storedLane?: string | null, storedPhase?: string | null}} card */
export const inPhaseOf = (kind, { lane, storedLane, storedPhase }) => lane === 'todo' && (storedLane ?? 'todo') === 'todo' && storedPhase === PLANNER_PHASE[kindNow(kind)];
// [A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
// A lander runs under its own agent name, its record agents/<id>@lander.json beside the build it lands, so the build's
// record keeps its session, calls and hand-back through the land. Main and the lander are both the card's own build:
// the news, the pause reply and the finish that closes the card are theirs.
export const LANDER_AGENT = 'lander';
export const ownsBuild = (agent) => agent === 'main' || agent === LANDER_AGENT;
export const plans = (agent) => PLANNERS.has(agent.kind);
export const builds = (agent) => !plans(agent);
// docs/adr/2026-11-24-0200-a-read-only-helper-never-moves-a-card.md
// Whether a build agent's record places its card: not a read-only helper, as pullOf's running counts it.
export const movesCard = (agent) => builds(agent) && !(agent.kind === HELPER && !agent.writes);
// [The build that closed last is the card's newest](../docs/adr/2026-12-17-2320-the-build-that-closed-last-is-the-cards-newest.md)
// Sorts a card's run records oldest first: an open one last, else the one that closed last, since a resumed run keeps
// the start it had and one that started after it may have closed long before. Equal closes go by their start.
export const byLatestRun = (a, b) => Number(!a.done) - Number(!b.done)
  || String(a.done || '').localeCompare(String(b.done || '')) || String(a.started).localeCompare(String(b.started));
// A planner's word, never a builder phase: its card reads it before the planner's first line and leads each line with
// it (docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md). A running visual agent's card
// reads generating visual.
const PLANNER_WORD = { ...PLANNER_PHASE, [VISUAL]: 'generating visual' };
export const plannerWord = (kind) => PLANNER_WORD[kindNow(kind)];
// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The kinds of agent the board launches only from the orchestrator's brief, and a card's status word while the
// orchestrator owes that brief (a reader's, only for a card in Reading).
export const BRIEF_KINDS = ['grill', 'prototype', VISUAL, READER];
export const BRIEF_WORD = { grill: 'preheating', prototype: 'planning prototype', [READER]: 'planning read', [VISUAL]: 'planning visual' };
