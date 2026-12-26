// [A failed send retries by itself, and an X takes it back](../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
// The questions whose answers the owner takes back (sends.mjs), asked again as they were.
import { editOwner } from './edit-item.mjs';
import { readOwner } from './cards.mjs';

const RESOLVED = ['resolved', 'resolved_as', 'filed', 'resolved_at', 'resolved_by'];
const idsOf = (answers) => answers.map((e) => String(e.data.id));

// Whether the board moved a task on from one of answers, a submitted set's events: a gate's answer decides what it does next.
export async function answersActedOn(site, answers) {
  const ids = idsOf(answers);
  return ((await readOwner(site, { items: [] })).items || []).some((q) => ids.includes(q.id) && q.prototype_gate);
}

// Takes off stored question q what resolving it wrote.
export const reopenFields = (q) => { for (const field of RESOLVED) delete q[field]; };
export const reopenQuestions = (site, ids) => editOwner(site, (owner) => {
  for (const q of owner.items || []) if (ids.includes(q.id)) reopenFields(q);
});
export const reopenAnswered = (site, answers) => reopenQuestions(site, idsOf(answers));
