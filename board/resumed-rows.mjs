// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// How thread.mjs threadOf gives a card's lines their runs, says which runs still go, and splits a run's lines into rows
// at its resumes.
import { builds, plans, REVIEWER } from './agent-kinds.mjs';
import { agentName } from './agent-names.mjs';
import { newestBuild } from './land-records.mjs';
import { tryWords } from './land-state.mjs';
import { LANDER, PAUSE_CLEARS } from './thread-words.mjs';

// The agent a status line belongs to, and its run: the line's own run id (the started time of the agent record it was
// written under) names it. A line with no run id, from before lines carried one, falls to the agents of its kind of work
// (planners for a planner line, implementers for the rest) that had started by its time and not finished before it, the
// newest started. → {agent: its name, run: its started time}, or {} for a line no agent covers.
export function agentOfLine(agentList, m) {
  const own = m.run ? agentList.find((a) => a.started === m.run) : agentList.filter((a) => plans(a) === Boolean(m.planner) && ranAt(a, m.ts)).pop();
  return own ? { agent: agentName(own), run: sectionOf(agentList, own) } : {};
}
// Whether agent a had started by ts and not finished before it.
const ranAt = (a, ts) => a.started && String(a.started) <= String(ts) && (!a.done || String(ts) <= String(a.done));
// The reviewer run a findings line belongs to: the newest reviewer started by its time and not ended before it, or {}.
export function reviewerRun(agentList, m) {
  const own = agentList.filter((a) => a.kind === REVIEWER && ranAt(a, m.ts)).pop();
  return own ? { agent: agentName(own), run: sectionOf(agentList, own) } : {};
}
// The run whose section an agent's lines belong to: its own started time, except a lander, whose lines join the build it
// lands, the newest build before it (docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md).
export function sectionOf(agentList, a) {
  if (a.label !== LANDER) return a.started;
  return agentList.filter((x) => builds(x) && x.label !== LANDER && x.started && String(x.started) < String(a.started)).pop()?.started ?? a.started;
}

// [The board says whether a run's row is still running](../docs/adr/2026-12-22-0700-the-board-says-whether-a-runs-row-is-still-running.md)
// Marks each line of a run running or not: a run goes while a record of it is open, and the run of the card's newest
// build while the card's land is under way (land-records.mjs landUnderWay).
/** @param {any[]} msgs @param {any[]} agentList @param {boolean} landUnderWay */
export function markRunning(msgs, agentList, landUnderWay) {
  const build = landUnderWay && newestBuild(agentList);
  const going = new Set([...agentList.filter((a) => a.started && !a.done), ...(build ? [build] : [])].map((a) => sectionOf(agentList, a)));
  for (const m of msgs) if (m.run) m.running = going.has(m.run);
  return msgs;
}

// [A land and its retests are resume points of the build's run](../docs/adr/2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md)
// A retest's why: its try's (land-state.mjs startTry), then the tasks that moved the base branch, by key.
/** @param {import('./stored.d.ts').Resume} resume */
const retestWhy = ({ why, base, landed }) => `testing again, ${tryWords({ why, base })}${landed?.length ? ` (${landed.join(', ')} landed)` : ''}`;

/** A resume (build-resume.mjs, a lander's start on the build's run, or a land's start or retest) as its row reads it:
 * why, by its stored from, notesFrom, its notes' length then (null for a lander or a land, which keeps no notes), and
 * toldFrom, how much it had been told by then (none on a resume from before the board kept that).
 * @param {import('./stored.d.ts').Resume} resume */
export function resumeOf(resume) {
  const { from, notes_from: notesFrom, told_from: toldFrom } = resume;
  const cleared = PAUSE_CLEARS[/** @type {keyof typeof PAUSE_CLEARS} */ (from)];
  const why = from === 'retest' ? retestWhy(resume)
    : { land: 'land failed', check: 'check failed', orchestrator: 'sent back', pr: 'PR rework', lander: 'to land', landing: 'landing' }[from] || cleared?.[1];
  return { why, notesFrom, ...(toldFrom === undefined ? {} : { toldFrom }) };
}

/** A run's lines from a resume point (a line with resume) open a section, the resume's time, when any other entry or a
 * reply came between the run's previous line and it; else they stay in its section. Its calls and summary are its own.
 * @param {any[]} msgs
 * @param {string[]} replies */
export function sectionRuns(msgs, replies) {
  const last = new Map();
  const section = new Map();
  msgs.forEach((m, i) => {
    if (!m.run) return;
    const prev = last.get(m.run);
    if (m.resume && prev !== undefined && (msgs.slice(prev + 1, i).some((x) => x.run !== m.run) || replies.some((t) => t > String(msgs[prev].ts) && t < String(m.ts)))) section.set(m.run, m.ts);
    last.set(m.run, i);
    if (section.has(m.run)) m.section = section.get(m.run);
  });
  return msgs;
}
