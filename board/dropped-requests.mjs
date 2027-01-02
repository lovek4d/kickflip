// [A request ends on its question wherever its brief is dropped](../docs/adr/2026-12-26-2255-a-request-ends-on-its-question-wherever-its-brief-is-dropped.md)
// A brief dropped with no agent left to answer it ends the owner's requests it held on their questions, here alone.
import { saveDraft } from '../shared/drafts.mjs';
import { editOwner } from './edit-item.mjs';
import { cardQuestions } from './questions.mjs';
import { whenWritten } from './requests.mjs';
import { requestsOf } from './todo-phase.mjs';

// The question each request was tapped on stores its event as withdrawn, so it asks nothing more (question-state.mjs)
// and one made since still waits. A question that reads open again has the request's pick and note back as its draft,
// unless the owner has one there, or emptied its note or pick since the request. Files attached to it since stay with
// them.
/** @param {string} site @param {string} key @param {import('./stored.d.ts').BriefRequest[]} held */
async function openAgain(site, key, held) {
  const { asked } = await cardQuestions(site, key);
  // One from before events were stored names the question alone, and takes what that waits on.
  const withdrawn = held.map(({ question, event }) => ({ question, event: event ?? asked.find((q) => q.id === question)?.request?.id }))
    .filter((r) => r.event);
  await editOwner(site, (owner) => {
    for (const q of owner.items) {
      const events = withdrawn.filter((r) => r.question === q.id).map((r) => r.event);
      if (events.length) q.withdrawn = [...(q.withdrawn ?? []), ...events];
    }
  });
  const open = new Set((await cardQuestions(site, key)).asked.filter((q) => q.state === 'open').map((q) => q.id));
  for (const { id, request } of asked.filter((q) => q.state === 'requested' && open.has(q.id))) {
    const { note, choice } = request;
    const now = new Date().toISOString();
    if (note || choice) await saveDraft(site, { id: `q:${id}`, text: note, files: [], ...(choice ? { choice } : {}), times: { text: now, choice: now } }, { unlessTypedSince: whenWritten(request) });
  }
}

// What each way a brief is dropped does with the questions its requests were tapped on: the owner's stop, the
// orchestrator's stop of an agent whose brief it owes nobody again, its message after a stop, its move of the task back
// to discussing or backlog, its split or replacement of the task, and another task that meets them
// (covered-requests.mjs).
const ENDINGS = {
  'owner-stop': openAgain,
  'orchestrator-stop': openAgain,
  'orchestrator-message': openAgain,
  'phase-set': openAgain,
  'offered-done': openAgain,
  covered: openAgain,
};

// entries are the briefs entries dropped from card key, or from the record of the run that held them, and how is the way.
/** @param {string} site @param {string} key @param {any[]} entries @param {keyof typeof ENDINGS} how */
export async function endDropped(site, key, entries, how) {
  const held = entries.flatMap(requestsOf).filter((r) => r.question);
  if (held.length) await ENDINGS[how](site, key, held);
}
