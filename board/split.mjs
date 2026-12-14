// item split: a whole split filed in one call, checked whole first.
import { addItem, loadItem, parseKey, refuseUnborn, setItem, shownCard, stagesSplits } from './cards.mjs';
import { askItem } from './ask-item.mjs';
import { closeQuestions, refuseCardNotes, DRAFT_HINT } from './questions.mjs';
import { fail } from './checks.mjs';
import { fillRefs, refLink, refsFault } from '../shared/refs.mjs';

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: item split files a whole split in one call, each
// slice as item add would (staged while the Parent's split stages, else an ask through New), with --chain each blocked
// by the one before, then closes the Parent into them, as a split close (setItem's splitInto). into: [{title, notesFrom}].
// [A split refuses before it files anything](../docs/adr/2026-12-14-0145-a-split-refuses-before-it-files-anything.md).
// refs, the --ref values, are one set the slices' notes place between them
// (docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md); each slice's notes get its
// placeholders written as links. → {keys}
export async function splitItem(site, parent, { into, chain = false, refs = [] }, options) {
  if (!into?.length) fail('item split needs at least one --into "<title>|<notes file>"');
  const slug = parseKey(parent).file;
  await loadItem(site, parent);
  const slices = [];
  for (const { title, notesFrom } of into) {
    if (!title?.trim()) fail('each --into slice needs a title before its bar');
    const notes = await refuseCardNotes(site, notesFrom, '--into', () => DRAFT_HINT);
    if (!notes.trim()) fail(`--into ${notesFrom} is empty`);
    slices.push({ title: title.trim(), notes });
  }
  const fault = refsFault(slices.map((s) => s.notes), refs);
  if (fault) fail(fault);
  // What the close at the end would refuse.
  if ((await shownCard(site, parent)).finished) fail(`${parent} is already Done, so it has nothing left to split`);
  await closeQuestions(site, parent, 'item split', false);
  const staged = await stagesSplits(site, parent);
  // → the slice's key; with dry, every refusal of its filing and nothing written.
  const file = async ({ title, notes: draft }, { deps = undefined, dry = false }) => {
    const notes = fillRefs(draft, refs, refLink);
    if (!staged) return (await askItem(site, slug, { text: `${title}\n\n${notes.trim()}`, parent, split: true, deps, dry }, options)).key;
    // A name for a key no card has yet would name a sibling by the time its slice is filed; askItem refuses it itself.
    if (dry) await refuseUnborn(site, `${title}\n${notes}`);
    return (await addItem(site, slug, { title, notes, parent, split: true, phase: 'staging', deps, intake: true, filed: true, dry }, options)).key;
  };
  for (const slice of slices) await file(slice, { dry: true });
  const keys = [];
  for (const slice of slices) keys.push(await file(slice, { deps: chain && keys.length ? parseKey(keys.at(-1)).id : undefined }));
  await setItem(site, parent, { done: true, finishAsk: true, splitInto: keys.join(',') }, options);
  return { keys };
}
