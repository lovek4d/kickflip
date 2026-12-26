// [!kf start and !kf done on a Linear issue are the owner's taps](../docs/adr/2026-12-25-1521-kf-start-and-kf-done-on-a-linear-issue-are-the-owners-taps.md)
// The owner's Start or Done from a comment on a task's Linear issue, from the board's side: the tap a comment makes, why
// one is refused, and the command a task waiting on the owner offers.
import { kfCommand } from '../hub/codeword.mjs';
import { ownersComment } from '../tickets/linear.mjs';
import { OWNER, asActor } from './actor.mjs';
import { allowed } from './autonomous.mjs';
import { loadToChange, shownCard } from './cards.mjs';
import { BoardError, fail } from './checks.mjs';
import { HAD_IMPLEMENT, itemRefs } from './domain.mjs';
import { tapPlanSaying } from './tap-say.mjs';

// The kind the hub posts to a board server's /_claude/events for a command it heard, {key, comment, at}: the task, and
// the comment's id and time. It is no event, and says nothing of who wrote the comment or what it says.
export const LINEAR_COMMAND = 'linear-command';

// The tap the comment asked for makes, read from Linear (tickets/linear.mjs ownersComment) rather than taken from the
// request, so no process on this host starts or closes a task by saying the owner wrote one: the comment is the owner's
// own on the task's issue, and a command. → {command, kind, body}
/** @param {string} site @param {{key?: string, comment?: string, at?: string}} asked */
async function commandTap(site, { key, comment: id, at }) {
  const { item } = await loadToChange(site, String(key || ''));
  if (!item.ticket || Number.isNaN(Date.parse(at))) fail('a Linear command needs a task with a ticket, and its comment’s time');
  const comment = await ownersComment(item.ticket, { id, at });
  const said = comment && kfCommand(comment.body);
  if (!said) fail(`no command of the owner's on ${item.ticket} in that comment`);
  const { command, message } = said;
  const body = { key, text: message, sendId: `linear:${id}`, linear: { link: comment.url, issue: comment.issue, comment: comment.root, command } };
  return command === 'done' ? { command, kind: 'card-done', body } : { command, kind: 'item-message', body: { ...body, intent: 'build' } };
}

// Whether card has a question the owner owes an answer; a builder's ask deferred to them holds no Start or Done.
const asking = ({ questions }) => Boolean(questions && questions.state !== 'resolved' && questions.open > 0 && !questions.fromAsks);
// Why command does nothing to card, the built card, or null when its button would act.
function refusalOf(card, command) {
  const had = command === 'start' ? HAD_IMPLEMENT[card.lane === 'todo' ? card.storedPhase : card.lane] : card.lane === 'done' && HAD_IMPLEMENT.done;
  if (had) return `${card.ref} is already ${had}, so nothing changed.`;
  if (card.scriptWaiting) return `${card.ref} has a script waiting for your Run or Decline on the board, so nothing changed.`;
  if (!asking(card)) return null;
  const one = card.questions.open === 1;
  return `${card.ref} has ${one ? 'an open question' : `${card.questions.open} open questions`}, so nothing changed. Answer ${one ? 'it' : 'them'}, then send the command again.`;
}

// Runs the command the hub heard, asked {key, comment, at}, as the owner's tap on its button, once per comment. board is
// the server's: holdSend (send-hold.mjs), recordedSend, sharedBoard and applyTap. → {} once it is done, or was already,
// or {refused: why}, which the hub answers on the issue
/** @param {string} site @param {{key?: string, comment?: string, at?: string}} asked @param {{holdSend: Function, recordedSend: Function, sharedBoard: Function, applyTap: Function}} board */
export async function runLinearCommand(site, asked, { holdSend, recordedSend, sharedBoard, applyTap }) {
  const { command, kind, body } = await commandTap(site, asked);
  const release = await holdSend(body.sendId);
  try {
    if (await recordedSend(body.sendId, body.key)) return {};
    const { items } = await sharedBoard();
    const card = items.find((i) => i.key === body.key);
    const refused = refusalOf(card, command);
    if (refused) return { refused };
    const plan = tapPlanSaying(card, kind, body, itemRefs(items));
    if (!Array.isArray(plan)) return { refused: plan.refuse.words };
    try { await asActor(OWNER, () => applyTap(plan, kind, body, body.sendId, card.ref)); } catch (e) {
      if (e instanceof BoardError && /** @type {any} */ (e).status !== 500) return { refused: e.message };
      throw e;
    }
    return {};
  } finally { release(); }
}

// By what the orchestrator asked of the owner (the task's waits_on_owner mark): the command that gives it, the switch
// that lets the orchestrator do without it, and the line that offers it.
const OFFERS = {
  implement: { command: 'start', action: 'start', line: 'Reply `!kf start <message>` to start this task' },
  close: { command: 'done', action: 'close', line: 'Reply `!kf done <message>` to finish this task' },
};
// The command the task at key waits for: none while its Auto switch is on, or while the command would be refused.
// → {line, at: when the task was marked as waiting}, or null
export async function commandOffer(site, key) {
  const mark = (await loadToChange(site, key)).item.waits_on_owner;
  if (!mark) return null;
  const { command, action, line } = OFFERS[mark.on];
  if (await allowed(site, action)) return null;
  const card = await shownCard(site, key);
  return card.action?.kind === mark.on && !refusalOf(card, command) ? { line, at: mark.at } : null;
}
