// The board's kinds of agent: which are planners and which implementers, which run beside a card's work, the Todo phase
// and status word of each planner, and the kinds the orchestrator briefs. A leaf: domain.mjs and the modules that
// launch or read agents import it.

import { REQUESTS } from './requests.mjs';

// Two kinds of agent: planners, the grill and prototype agents, which write no output code, and implementers, every
// other kind. A planner works toward a build, so it never starts a card or puts it in In Progress, and its lines are
// the owner's blue (docs/adr/2026-11-03-0202-a-card-moves-to-in-progress-only-once-building-starts.md,
// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md).
// A visual agent is a planner too, drawing one page for the thread beside whatever else runs on the card: it is no
// card's work, so the card's status and its arrival for a grill pass it by
// (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md).
export const VISUAL = 'visual';
// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md
// A reviewer is a planner too: the owner's Review has it attack the card's diff, or its plan before there is one, and
// post its findings in the thread, beside whatever else runs on the card, moving nothing.
export const REVIEWER = 'reviewer';
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// A skill's run is a planner too: the owner's /name has it run that Claude Code skill on the card and answer in the
// thread, beside whatever else runs there, reading and never editing. Its brief is the owner's own words, so the
// orchestrator writes none (BRIEF_KINDS leaves it out).
export const SKILL = 'skill';
// The runs beside a card's work rather than as it, one of each kind at a time per card: not the card's status line, no
// hold on its grill, its build, its land or its rebase. A visual agent, reviewer or skill always is one; a grill, prototype or
// research run is one when it was launched past Todo, which its record keeps as beside: true
// ([A planner past Todo runs beside the build](../docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md)).
const BESIDE = new Set([VISUAL, REVIEWER, SKILL]);
export const beside = (agent) => BESIDE.has(agent.kind) || Boolean(agent.beside);
// Whether a run of kind goes beside the work on a card in lane.
export const runsBeside = (kind, lane) => beside({ kind }) || lane !== 'todo';
// Its agent name, from its written brief ({at}).
export const besideAgent = (kind, brief) => `${kind}-${Date.parse(brief.at)}`;

// data/queued-planners.json keys a waiting agent by its card and kind, so a reviewer and a grill on one card both wait.
export const queuedPlannerKey = (card, kind) => `${card}#${kind}`;
export const queuedPlannerCard = (queuedKey) => queuedKey.split('#')[0];
// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A helper is an agent another agent on the card asked for (board.mjs agent launch), with a task, under its own name:
// an implementer, which takes a slot only when it writes (in its own worktree off the card's branch).
export const HELPER = 'helper';
// docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md: a research planner reads and measures on a
// Todo card and reports, building nothing.
export const RESEARCH = 'research';
// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
// The thread line kind of an agent's written answer (thread-posts.mjs postAnswer), and the agents that post one.
export const ANSWER = 'agent-answer';
export const ANSWERS = [RESEARCH, REVIEWER, SKILL];
const PLANNERS = new Set(['grill', 'prototype', RESEARCH, VISUAL, REVIEWER, SKILL]);
// The Todo phase each planner works its card in, which its brief moves the card to.
export const PLANNER_PHASE = { grill: 'grilling', prototype: 'prototyping', [RESEARCH]: 'researching' };
// The planner whose phase phase is, or undefined for any other phase.
export const plannerOfPhase = (phase) => Object.keys(PLANNER_PHASE).find((kind) => PLANNER_PHASE[kind] === phase);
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
export const PLANNER_WORD = { ...PLANNER_PHASE, [VISUAL]: 'generating visual' };
// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The kinds of agent the board launches only from the orchestrator's brief, and a card's status word while the
// orchestrator owes that brief (a reviewer's has none).
export const BRIEF_KINDS = ['grill', 'prototype', RESEARCH, VISUAL, REVIEWER];
export const BRIEF_WORD = { grill: 'preheating', prototype: 'planning prototype', [RESEARCH]: 'planning research', [VISUAL]: 'planning visual' };
// The brief kinds an ask's request names, one for each of the page's requests (ui-requests.js REQUESTS).
export const ASK_REQUESTS = REQUESTS.map((r) => r.brief);
