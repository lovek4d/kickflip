import { LANES, itemRefs, needsAction, pushTag, refsIn } from './domain.mjs';
import { fillRefs } from '../shared/refs.mjs';

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
// The newest message on a task: the later of the last of heard, the thread's messages that count as unread, and the
// last reply to one of events. → {at, text}, or null
export function newestMessage(heard, events) {
  const replies = events.filter((e) => e.reply?.at).map(({ reply }) => ({ at: reply.at, text: reply.md ?? '' }));
  return [...heard.map((m) => ({ at: m.ts, text: fillRefs(m.text, m.refs) })), ...replies].sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1) ?? null;
}

// The belled tasks' pushes at a check, for the board's items, actions (ownerActions) and seen, each one's stage at
// the last check ({<key>: {lane, action, questions, message}}). A new bell is recorded. At most one push a task a
// check, the one asking most of the owner: stage done ("landed" with a commit, else "is done"; none, its key in quiet,
// when the owner's own Done closed it); question, a new one; action, a new or changed Action needed, never a question
// already asked, as when a script ends and an old one is left (ui-enums.js needsAction); message, a new one, whole;
// lane, a move. A question and an action always push; the rest are unseen. A done task leaves seen. A body shows the
// tasks it names by their current refs. → {pushes: [{key, stage, title, body, url, unseen?}], quiet: [key], seen}
export function bellStep(items, actions, seen) {
  const pushes = [];
  const quiet = [];
  const next = {};
  const refs = itemRefs(items);
  for (const it of items.filter((i) => i.bell)) {
    const card = `#selectedCard=${encodeURIComponent(it.key)}`;
    const title = refsIn(it.title, refs, it.file);
    if (it.lane === 'done') {
      if (it.ownerClosed) quiet.push(it.key);
      else pushes.push({ key: it.key, stage: 'done', title: `${it.ref} ${it.commit ? 'landed' : 'is done'}`, body: title, url: card, unseen: true });
      continue;
    }
    const action = actions.find((a) => a.tag === pushTag(it.key));
    const message = it.newMessage;
    const was = seen[it.key];
    // An Action needed carries no questions, so the ones already seen are kept through it.
    const questions = needsAction({ action }) ? was?.questions ?? [] : (action?.questions || []).map((q) => q.id);
    const stage = { lane: it.lane, action: action?.kind ?? null, questions, message: message?.at ?? '' };
    next[it.key] = stage;
    if (!was) continue;
    const asked = (action?.questions || []).filter((q) => !was.questions.includes(q.id)).at(-1);
    const push = asked ? { stage: 'question', title: `${it.ref} asked a question`, body: asked.question, url: action.url }
      : needsAction({ action }) && action.kind !== was.action ? { stage: 'action', title: `${it.ref}: Action needed`, body: `${action.title.slice(`${it.ref}: `.length)} · ${title}`, url: action.url }
        : stage.message > was.message ? { stage: 'message', title: `${it.ref} has a new message`, body: refsIn(message.text, refs, it.file) || title, url: card, unseen: true }
          : it.lane !== was.lane ? { stage: 'lane', title: `${it.ref} moved to ${LANES[it.lane]}`, body: title, url: card, unseen: true } : null;
    if (push) pushes.push({ key: it.key, ...push });
  }
  return { pushes, quiet, seen: next };
}
