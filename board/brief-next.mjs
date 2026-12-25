// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The Next of a brief owed on a card, the orchestrator's to write.
import { READER } from './agent-kinds.mjs';
import { READER_JOB } from './reader-waits.mjs';

const COVERS = { grill: 'questions', prototype: 'design', [READER]: 'report', visual: 'page' };
const EACH_PROTOTYPE = '; name each prototype to draw on its own, and each owner request the task owes (a Prototype tap) as one of its own; each is one design to show, unless the brief names a real choice in how it looks or behaves, which gets a round of several options, each the whole design with only that part differing';
const MORE = { prototype: EACH_PROTOTYPE,[READER]: READER_JOB };

// owed: the entry of item.briefs with no brief yet; stopped, one an agent stop gave back (stopped-brief.mjs giveBack).
/** @param {string} key @param {import('./stored.d.ts').ItemBrief} owed */
export function briefNext(key, { kind, stopped }) {
  const brief = `item_brief ${key} --kind ${kind} --file <draft.md>`;
  if (stopped) return `You stopped its ${kind} agent, so what it was asked is yours again: brief it again with ${brief}, saying what to do differently, or answer it in the thread`;
  return `Write the ${kind} brief: ${brief}, with what the discussion settled, what is still open, what the ${COVERS[kind]} should cover and the files that matter${MORE[kind] ?? ''}`;
}
