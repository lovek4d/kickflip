// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The Next of a brief owed on a card, the orchestrator's to write.
import { READER } from './agent-kinds.mjs';
import { orCovered } from './planner-requests.mjs';
import { READER_JOB } from './reader-waits.mjs';

const COVERS = { grill: 'questions', prototype: 'design', [READER]: 'report' };
const EACH_PROTOTYPE = '; name each prototype to draw on its own, and each owner request the task owes (a Prototype tap) as one of its own; each is one design, so ask for several only when the owner asked for variants or a comparison, or it is a plain A or B, and for a tap on a question say which of its options to draw';
const MORE = { prototype: EACH_PROTOTYPE,[READER]: READER_JOB };

// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
// The choice a brief of kind makes while the task has earlier runs of it to resume, each {run, says}
// (resumable-runs.mjs), as the brief's wait and item brief's refusal say it.
/** @param {string} kind @param {{run: string, says: string}[]} runs */
export const runChoice = (kind, runs) => `Take --resume <run> when the new work follows from what that run did, as a change to its page does, and it carries on knowing all it read; take --fresh for a different thing, for new ideas, and always for a second opinion or a check of that ${kind}'s own work. To resume: ${runs.map(({ run, says }) => `${run}, ${says}`).join('; ')}`;

// owed: the entry of item.briefs with no brief yet; stopped, one an agent stop gave back (stopped-brief.mjs giveBack);
// earlier, the runs it can resume. → the wait's {next, how?}, how the part every brief of the kind shares
// (../bin/standing-words.mjs)
/** @param {string} key @param {import('./stored.d.ts').ItemBrief} owed @returns {{next: string, how?: string[]}} */
export function briefStep(key, { kind, stopped, earlier, tap }) {
  const brief = `item_brief ${key} --kind ${kind} --file <draft.md>${earlier ? ' with --resume <run> or --fresh' : ''}`;
  const choice = `${earlier ? `. ${runChoice(kind, earlier)}` : ''}${tap && kind !== READER ? orCovered(key) : ''}`;
  if (stopped) return { next: `You stopped its ${kind} agent, so what it was asked is yours again: brief it again with ${brief}, saying what to do differently, or answer it in the thread${choice}` };
  const how = `, with what the discussion settled, what is still open, what the ${COVERS[kind]} should cover and the files that matter${MORE[kind] ?? ''}`;
  return { next: `Write the ${kind} brief: ${brief}${how}${choice}`, how: [how] };
}
