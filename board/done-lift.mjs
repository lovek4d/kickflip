// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)
// The hold's lift on a board (done-ask.mjs holds the mark).
import { loadToChange } from './cards.mjs';
import { doneAsked, liftDoneAsk } from './done-ask.mjs';
import { editItem } from './edit-item.mjs';
import { unverifiedCalls } from './land-records.mjs';
import { clearOwnerWait } from './questions.mjs';

// Ends the ask for Done on the task at key, saying so, and the hold it left.
export async function liftAsk(site, key) {
  await clearOwnerWait(site, key);
  await editItem(site, key, liftDoneAsk);
}

// Whether builder verified has anything to do with record: calls to verify; a build handed back with none, marked as
// builder done with none finishes; or a held build, which it lands, verified already or not.
export async function toVerify(site, key, record) {
  if (!record) return false;
  return Boolean(unverifiedCalls(record).length || (record.done && record.handed_back && !record.calls?.length)
    || (site && doneAsked((await loadToChange(site, key)).item)));
}
