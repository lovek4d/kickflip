// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The Next of a brief owed on a card, the orchestrator's to write.
import { READER } from './agent-kinds.mjs';
import { READER_JOB } from './reader-waits.mjs';

const COVERS = { grill: 'questions', prototype: 'takes', [READER]: 'report', visual: 'page' };
const PROTOTYPE_ROUNDS = '; name each prototype to draw as its own round, and each owner request the task owes (a Prototype tap) as a round of its own; each round is one version to show, unless the brief names a real choice in how it looks or behaves, which gets several, each the whole design with only that part differing';
const MORE = { prototype: PROTOTYPE_ROUNDS, [READER]: READER_JOB };

// owed: the entry of item.briefs with no brief yet; stopped, one an agent stop gave back (stopped-brief.mjs giveBack).
/** @param {string} key @param {import('./stored.d.ts').ItemBrief} owed */
export function briefNext(key, { kind, stopped }) {
  const brief = `item_brief ${key} --kind ${kind} --file <draft.md>`;
  if (stopped) return `You stopped its ${kind} agent, so what it was asked is yours again: brief it again with ${brief}, saying what to do differently, or answer it in the thread`;
  return `Write the ${kind} brief: ${brief}, with what the discussion settled, what is still open, what the ${COVERS[kind]} should cover and the files that matter${MORE[kind] ?? ''}`;
}
