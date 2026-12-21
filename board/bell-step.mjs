import { LANES, itemRefs, needsAction, pushTag, refsIn } from './domain.mjs';

// docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md
// The owner's bell as a task's reminder (remind_when, cards.mjs bellItem).
export const EVERY_STAGE = 'every-stage';
// [The owner's Done ends a bell with no push](../docs/adr/2026-12-09-2115-the-owners-done-ends-a-bell-with-no-push.md)
// The belled tasks' pushes at a check, for the board's items, actions (ownerActions) and seen, each one's stage at
// the last check ({<key>: {lane, action, questions}}). A new bell is recorded. At most one push a task a
// check, the one asking most of the owner: Done ("landed" with a commit, else "is done", last; none, its key in
// quiet, when the owner's own Done closed it); a new question; a new or changed Action needed, never a question
// already asked, as when a script ends and an old one is left (ui-enums.js needsAction); a lane move. Done and a move are unseen. A done task leaves seen. A body shows the tasks its title names by their current refs.
// → {pushes: [{key, title, body, url, last?, unseen?}], quiet: [key], seen}
export function bellStep(items, actions, seen) {
  const pushes = [];
  const quiet = [];
  const next = {};
  const refs = itemRefs(items);
  for (const it of items.filter((i) => i.remindWhen === EVERY_STAGE)) {
    const card = `#selectedCard=${encodeURIComponent(it.key)}`;
    const title = refsIn(it.title, refs, it.file);
    if (it.lane === 'done') {
      if (it.ownerClosed) quiet.push(it.key);
      else pushes.push({ key: it.key, title: `${it.ref} ${it.commit ? 'landed' : 'is done'}`, body: title, url: card, last: true, unseen: true });
      continue;
    }
    const action = actions.find((a) => a.tag === pushTag(it.key));
    const was = seen[it.key];
    // An Action needed carries no questions, so the ones already seen are kept through it.
    const questions = needsAction({ action }) ? was?.questions ?? [] : (action?.questions || []).map((q) => q.id);
    next[it.key] = { lane: it.lane, action: action?.kind ?? null, questions };
    if (!was) continue;
    const asked = (action?.questions || []).filter((q) => !was.questions.includes(q.id)).at(-1);
    const push = asked ? { title: `${it.ref} asked a question`, body: asked.question, url: action.url }
      : needsAction({ action }) && action.kind !== was.action ? { title: `${it.ref}: Action needed`, body: `${action.title.slice(`${it.ref}: `.length)} · ${title}`, url: action.url }
        : it.lane !== was.lane ? { title: `${it.ref} moved to ${LANES[it.lane]}`, body: title, url: card, unseen: true } : null;
    if (push) pushes.push({ key: it.key, ...push });
  }
  return { pushes, quiet, seen: next };
}
