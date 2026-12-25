// item split: a whole split filed in one call, checked whole first.
import { addItem, cardName, leftTodo, loadItem, openKeys, parseKey, refuseUnborn, setItem, shownCard, splitPlan } from './cards.mjs';
import { closeQuestions, refuseCardNotes, DRAFT_HINT } from './questions.mjs';
import { allowed } from './autonomous.mjs';
import { moveWaiters } from './blockers.mjs';
import { editItem } from './edit-item.mjs';
import { closeRefusal, saySwitchClosed } from './switch-close.mjs';
import { moveTodo } from './todo-phase.mjs';
import { fail } from './checks.mjs';
import { fillRefs, refLink, refsFault } from '../shared/refs.mjs';

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: item split files a whole split in one call, each
// slice as item add would, with --chain each blocked by the one before, and moves the tasks waiting on the Parent onto
// them. into: [{title, notesFrom}].
// [A split only splits, and each switch does its own half](../docs/adr/2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md):
// Auto start on, the slices are staged, else each offers Start; Auto close on, the Parent closes into them (setItem's
// splitInto), else it stays open and offers Done.
// [A split refuses before it files anything](../docs/adr/2026-12-14-0145-a-split-refuses-before-it-files-anything.md).
// refs, the --ref values, are one set the slices' notes place between them
// (docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md); each slice's notes get its
// placeholders written as links. → {keys, names: the slices' names, "#a, #b", closed: whether the Parent closed}
export async function splitItem(site, parent, { into, chain = false, refs = [] }, options) {
  if (!into?.length) fail('item split needs at least one --into "<title>|<notes file>"');
  const slug = parseKey(parent).file;
  const { item: whole } = await loadItem(site, parent);
  const open = await openKeys(site);
  if (whole.split_into?.some((key) => open.has(key))) {
    const names = await Promise.all(whole.split_into.map((key) => cardName(site, key)));
    fail(`${parent} is already split into ${names.join(', ')}; file another part with item add --parent ${parent} --split`);
  }
  const slices = [];
  for (const { title, notesFrom } of into) {
    if (!title?.trim()) fail('each --into slice needs a title before its bar');
    const notes = await refuseCardNotes(site, notesFrom, '--into', () => DRAFT_HINT);
    if (!notes.trim()) fail(`--into ${notesFrom} is empty`);
    slices.push({ title: title.trim(), notes });
  }
  const fault = refsFault(slices.map((s) => s.notes), refs);
  if (fault) fail(fault);
  // What the Parent's close, or its offer of Done, would refuse.
  if ((await shownCard(site, parent)).finished) fail(`${parent} is already Done, so it has nothing left to split`);
  await closeQuestions(site, parent, 'item split', false);
  const staged = await allowed(site, 'start');
  // → the slice's key; with dry, every refusal of its filing and nothing written.
  const file = async ({ title, notes: draft }, { deps = undefined, dry = false }) => {
    const notes = fillRefs(draft, refs, refLink);
    // A name for a key no card has yet would name a sibling by the time its slice is filed.
    if (dry) await refuseUnborn(site, `${title}\n${notes}`);
    return (await addItem(site, slug, { title, notes, parent, split: true, phase: staged ? 'staging' : 'discussing', implement: !staged, deps, intake: true, filed: true, dry }, options)).key;
  };
  for (const slice of slices) await file(slice, { dry: true });
  const keys = [];
  for (const slice of slices) keys.push(await file(slice, { deps: chain && keys.length ? parseKey(keys.at(-1)).id : undefined }));
  const plan = await splitPlan(site, parent, keys.join(','));
  const closed = await allowed(site, 'close') && !await closeRefusal(site, parent);
  if (closed) {
    await setItem(site, parent, { done: true, splitInto: keys.join(',') }, options);
    await saySwitchClosed(site, parent, `Split into ${plan.words}`);
  } else {
    await offerDone(site, parent, keys);
    await moveWaiters(site, parent, plan);
  }
  return { keys, names: plan.words, closed };
}

// The Parent, split into keys and still open, waits on the owner's Done. One in Todo leaves staging or ready, so nothing
// builds what its slices build.
async function offerDone(site, parent, keys) {
  await editItem(site, parent, (item) => {
    item.split_into = keys;
    if (leftTodo(item)) item.waits_on_owner = { on: 'close', at: new Date().toISOString() };
    else moveTodo(item, 'discussing', { dropAsked: true, waitsOn: 'close' });
  });
}
