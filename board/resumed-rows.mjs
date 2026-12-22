// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// How domain.mjs threadOf splits a run's lines into rows at its resumes.
import { PAUSE_CLEARS } from './domain.mjs';
import { tryWords } from './land-state.mjs';

// [A land and its retests are resume points of the build's run](../docs/adr/2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md)
// A retest's why: its try's (land-state.mjs startTry), then the tasks that moved the base branch, by key.
/** @param {import('./stored.d.ts').Resume} resume */
const retestWhy = ({ why, base, landed }) => `testing again, ${tryWords({ why, base })}${landed?.length ? ` (${landed.join(', ')} landed)` : ''}`;

/** A resume (build-resume.mjs, a lander's start on the build's run, or a land's start or retest) as its row reads it:
 * why, by its stored from, and notesFrom, its notes' length then (null for a lander or a land, which keeps no notes).
 * @param {import('./stored.d.ts').Resume} resume */
export function resumeOf(resume) {
  const { from, notes_from: notesFrom } = resume;
  const cleared = PAUSE_CLEARS[/** @type {keyof typeof PAUSE_CLEARS} */ (from)];
  const why = from === 'retest' ? retestWhy(resume)
    : { land: 'land failed', orchestrator: 'sent back', pr: 'PR rework', lander: 'to land', landing: 'landing' }[from] || cleared?.[1];
  return { why, notesFrom };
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
