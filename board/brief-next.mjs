// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The Next of a brief owed on a card, the orchestrator's to write.
import { READER } from './agent-kinds.mjs';
import { READER_JOB } from './reader-waits.mjs';

const COVERS = { grill: 'questions', prototype: 'design', [READER]: 'report' };
const EACH_PROTOTYPE = '; name each prototype to draw on its own, and each owner request the task owes (a Prototype tap) as one of its own; each is one design to show, unless the brief names a real choice in how it looks or behaves, which gets a round of several options, each the whole design with only that part differing';
const MORE = { prototype: EACH_PROTOTYPE,[READER]: READER_JOB };

// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
// The choice a brief of kind makes while the task has earlier runs of it to resume, each {run, says}
// (resumable-runs.mjs), as the brief's wait and item brief's refusal say it.
/** @param {string} kind @param {{run: string, says: string}[]} runs */
export const runChoice = (kind, runs) => `Take --resume <run> when the new work follows from what that run did, as a change to its page does, and it carries on knowing all it read; take --fresh for a different thing, for new ideas, and always for a second opinion or a check of that ${kind}'s own work. To resume: ${runs.map(({ run, says }) => `${run}, ${says}`).join('; ')}`;

// owed: the entry of item.briefs with no brief yet; stopped, one an agent stop gave back (stopped-brief.mjs giveBack);
// earlier, the runs it can resume.
/** @param {string} key @param {import('./stored.d.ts').ItemBrief} owed */
export function briefNext(key, { kind, stopped, earlier }) {
  const brief = `item_brief ${key} --kind ${kind} --file <draft.md>${earlier ? ' with --resume <run> or --fresh' : ''}`;
  const choice = earlier ? `. ${runChoice(kind, earlier)}` : '';
  if (stopped) return `You stopped its ${kind} agent, so what it was asked is yours again: brief it again with ${brief}, saying what to do differently, or answer it in the thread${choice}`;
  return `Write the ${kind} brief: ${brief}, with what the discussion settled, what is still open, what the ${COVERS[kind]} should cover and the files that matter${MORE[kind] ?? ''}${choice}`;
}
