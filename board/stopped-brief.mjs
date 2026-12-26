// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// What a stopped planner was asked, back with the orchestrator: owed again on the card with no brief, so the board
// launches nothing from the one it ran on, until the orchestrator briefs it again (questions.mjs writeBrief) or answers
// it in the thread.
import { kindNow, PLANNER_PHASE } from './agent-kinds.mjs';
import { actorNow } from './actor.mjs';
import { saveDraft } from '../shared/drafts.mjs';
import { editItem, editOwner } from './edit-item.mjs';
import { cardQuestions, discuss } from './questions.mjs';
import { asksOf, requestsOf, withAsks } from './todo-phase.mjs';

// entry is the briefs entry on the stopped run's record. A request of its kind owed on the card already takes this one's
// asks in before its own, and is no stopped one. A Done card is owed nothing, nor is one whose Visual requests the run
// was drawing for: they wait on the orchestrator again by themselves (visual-requests.mjs visualWait).
/** @param {string} site @param {string} key @param {import('./stored.d.ts').ItemBrief} entry */
export async function giveBack(site, key, entry) {
  const kind = kindNow(entry.kind);
  await editItem(site, key, (item) => {
    if (item.lane === 'done' || item.visual_requests?.some((r) => r.readers?.includes(entry.brief?.at))) return;
    const briefs = item.briefs ?? [];
    const owed = briefs.find((b) => b.kind === kind && !b.brief);
    const requests = [...requestsOf(entry), ...requestsOf(owed)];
    const back = { kind, at: owed?.at ?? new Date().toISOString(), ...withAsks(kind, [...asksOf(entry), ...asksOf(owed)]), ...(requests.length ? { requests } : {}),...(entry.tap || owed?.tap ? { tap: true } : {}), ...(owed ? {} : { stopped: true }) };
    item.briefs = [...briefs.filter((b) => b !== owed), back];
  });
}

// [The owner's stop withdraws the requests its run held](../docs/adr/2026-12-26-1910-the-owners-stop-withdraws-the-requests-its-run-held.md)
// The question each request on entry was tapped on stores its event as withdrawn, so it asks nothing more
// (question-state.mjs) and one made since still waits. A question that reads open again has the request's pick and note
// back as its draft, unless the owner has one there. Files attached to it since stay with them.
/** @param {string} site @param {string} key @param {import('./stored.d.ts').ItemBrief} entry */
async function withdrawRequests(site, key, entry) {
  const held = requestsOf(entry).filter((r) => r.question);
  if (!held.length) return;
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
    if (note || choice) await saveDraft(site, { id: `q:${id}`, text: note, files: [], ...(choice ? { choice } : {}), times: { text: now, choice: now } }, { unlessTyped: true });
  }
}

// [The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
// The owner stopped the planner that ran on entry, so nobody owes what it was asked: its requests on questions are
// withdrawn, its Visual requests go, unless a newer reader has them, and a card in its phase, as whose work it ran, is
// discussing again. A request of its kind made since stays owed.
/** @param {string} site @param {string} key @param {import('./stored.d.ts').RunRecord} record */
export async function dropAsked(site, key, { brief: entry, beside }) {
  const kind = kindNow(entry.kind);
  const at = entry.brief?.at;
  await withdrawRequests(site, key, entry);
  const phase = await editItem(site, key, (item) => {
    if (item.visual_requests) {
      item.visual_requests = item.visual_requests.filter((r) => !at || r.readers?.at(-1) !== at);
      if (!item.visual_requests.length) delete item.visual_requests;
    }
    return !beside && !item.briefs?.some((b) => b.kind === kind) && item.phase === PLANNER_PHASE[kind] ? item.phase : null;
  });
  if (phase) await discuss(site, key, phase);
}

const givenBack = (b) => b.stopped && !b.brief;
// The words of the owner's requests on entry, each quoted.
const quoted = (entry) => asksOf(entry).map((a) => a.text ?? a.note).filter(Boolean).map((words) => `"${words}"`).join(' and ');
// The orchestrator's message on the card answers what its stop gave back: it is owed no more, and a card in that
// planner's phase is discussing again. A line in an agent's name answers nothing. → a line for each request it ended,
// saying how to have it again
/** @param {string} site @param {string} key @returns {Promise<string[]>} */
export async function answerGivenBack(site, key) {
  if (actorNow().role !== 'orchestrator') return [];
  const { answered, phase } = await editItem(site, key, (item) => {
    const answered = (item.briefs ?? []).filter(givenBack);
    if (answered.length) item.briefs = item.briefs.filter((b) => !givenBack(b));
    if (item.briefs && !item.briefs.length) delete item.briefs;
    return { answered, phase: item.phase };
  });
  if (answered.some(({ kind }) => PLANNER_PHASE[kind] === phase)) await discuss(site, key, phase);
  return answered.map((b) => {
    const words = quoted(b);
    return `this line ended ${b.tap ? "the owner's" : 'the'} ${b.kind} request you stopped${words ? `, ${words}` : ''}: if it is still wanted, brief it again with item_brief ${key} --kind ${b.kind} --file <draft.md>; a line with --keep leaves such a request owed`;
  });
}
