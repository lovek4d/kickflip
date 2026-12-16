// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// How domain.mjs threadOf splits a run's lines into rows at its resumes.
import { PAUSE_CLEARS } from './domain.mjs';

/** A resume (build-resume.mjs, or a lander's start on the build's run) as its row reads it: why, by its stored from,
 * and notesFrom, its notes' length then (null for a lander).
 * @param {{from: string, notes_from: number | null}} resume */
export function resumeOf({ from, notes_from: notesFrom }) {
  const cleared = PAUSE_CLEARS[/** @type {keyof typeof PAUSE_CLEARS} */ (from)];
  const why = { land: 'land failed', orchestrator: 'sent back', pr: 'PR rework', lander: 'to land' }[from] || cleared?.[1];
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
