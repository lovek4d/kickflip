// The orchestrator's lane moves as board commands (commands.mjs COMMANDS): item reopen, item review and builder resume.
// [Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)
import { fillRefs } from '../shared/refs.mjs';
import { refsWith } from './command-flags.mjs';

const moves = () => import('./lane-moves.mjs');
const said = async (site, key, words) => ({ lines: [`${await (await import('./cards.mjs')).cardName(site, key)}: ${words}`] });
// --text with its refs' placeholders written out, since a move line and a builder's news hold plain words.
const wordsOf = (f) => {
  const refs = refsWith(f, [f.text]);
  return f.text === undefined ? undefined : fillRefs(f.text, refs);
};

export const LANE_COMMANDS = {
  'item reopen': [['file/id'], ['text', '...ref'], async (site, [key], f, options) => {
    await (await moves()).reopenItem(site, key, wordsOf(f), options);
    return said(site, key, 'reopened, In Review');
  }],
  'item review': [['file/id'], ['text', '...ref'], async (site, [key], f) => {
    await (await moves()).sendToReview(site, key, wordsOf(f));
    return said(site, key, "sent to In Review, waiting for the owner's Done");
  }],
  'builder resume': [['file/id'], ['text', 'quote', '...ref'], async (site, [key], f, options) => {
    const { running, restarted } = await (await import('./resume.mjs')).builderResume(site, key, wordsOf(f), f.quote, options);
    if (restarted) return said(site, key, 'reopened, the board starts a new builder on a new branch');
    return said(site, key, running ? 'passed to its running builder, which reads it at its next command' : 'the board resumes its builder in its own session');
  }],
};
