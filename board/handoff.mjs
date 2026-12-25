// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
import path from 'node:path';
import { askFile, askNotNew, askText, fileAsk, moveAsk, noteOf, targetBoard } from './asks.mjs';
import { unansweredOn } from './messages.mjs';
import { keptAsked } from './ask-from.mjs';
import { appendStatus, askCardOf, cardName, loadToChange } from './cards.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { editItem } from './edit-item.mjs';
import { boardConfig, readEvents } from './files.mjs';
import { needSite } from './checks.mjs';
import { taskRef } from './task-ref.mjs';
import { refUrl } from '../shared/refs.mjs';
import { handedSlackThreads, handSlackThread, isSlackAsk, slackThreadId } from './slack-handed.mjs';

// Hands ref, a card's key or an ask's event id, to the board at route. A New ask, or a card still New from one, moves as
// moveAsk does. Any other card is filed there as an ask, its title and a link to its notes here, with `from {route,
// title, key, ref}` and note, and filed into its task there at once; here its thread gets a grey Handed to line linking
// that task, and it stays open as a pointer. A card a Slack request became carries the request instead of its title, with
// its sender, link and thread, which the other board alone follows from then on
// ([A handed Slack task takes its thread with it](../docs/adr/2026-12-22-1215-a-handed-slack-task-takes-its-thread-with-it.md)).
/** @param {string} site @param {string} ref @param {{to?: string, note?: string}} [options] */
export async function handoff(site, ref, { to, note } = {}) {
  needSite(site);
  if (!String(ref).includes('/')) return moveAsk(site, ref, to, { note, command: 'handoff' });
  const target = targetBoard(site, to, 'handoff');
  const { item } = await loadToChange(site, ref);
  const events = await readEvents(site);
  if (item.from_ask && (await askNotNew(site, item.from_ask, events))?.items?.includes(ref)) return moveAsk(site, item.from_ask, to, { note, command: 'handoff' });
  // Refused here, before anything is sent, when the other board has nowhere to file the task.
  await askFile(target.dir);
  const route = path.basename(site);
  const notes = item.plan ? `\n\nNotes: /${route}/notes.html?item=${encodeURIComponent(ref)}` : '';
  const from = { route, title: (await boardConfig(site)).title, key: ref, ref: await cardName(site, ref) };
  // The Slack request the card was filed from, while its thread is still this board's.
  const filed = events.find((e) => e.id === item.from_ask && isSlackAsk(e));
  const slack = filed && !(await handedSlackThreads(site))[slackThreadId(filed.data.routed.slack)] ? filed : null;
  const asked = slack
    ? { text: `${askText(slack, events)}${notes}`, ...keptAsked(slack, route) }
    : { text: `${item.title}${notes}`, asked: { by: 'orchestrator', route } };
  const id = await appendEvent(target, 'ask', { ...asked, from, ...noteOf(note) });
  // A running board files the ask as it takes the event; one that is down, here.
  await fileAsk(target.dir, id);
  const made = await askCardOf(target.dir, id);
  if (slack) await passThread(site, ref, slack, { route: to, dir: target.dir });
  const task = taskRef(target.dir, made.key, await cardName(target.dir, made.key));
  await appendStatus(site, ref, 'handed-to', { task });
  return { file: path.join(target.dir, 'data', 'events.jsonl'), lines: [`handed to ${refUrl(task)}`] };
}

// Hands the thread of card key's Slack request slack to the board to. Its messages there nobody has answered are marked
// as owing nothing here (the card's no_reply), since the answer is the other board's to give.
async function passThread(site, key, slack, to) {
  const id = slackThreadId(slack.data.routed.slack);
  const copied = (await readEvents(site)).filter((e) => e.kind === 'item-message' && e.data?.key === key && e.data.slack?.thread && slackThreadId(e.data.slack.thread) === id)
    .map((e) => ({ id: e.id, ts: String(e.data.sendId).split(':')[2] }));
  const open = new Set((await unansweredOn(site, key, (await loadToChange(site, key)).item)).map((m) => m.id));
  await handSlackThread(site, slack, to, { messages: [slack.data.routed.slack.ts, ...copied.map((m) => m.ts)], owed: copied.filter((m) => open.has(m.id)).map((m) => m.ts) });
  const owing = [slack.id, ...copied.map((m) => m.id)].filter((e) => open.has(e));
  if (!owing.length) return;
  await editItem(site, key, (item) => { item.no_reply = { ...item.no_reply, ...Object.fromEntries(owing.map((e) => [e, new Date().toISOString()])) }; });
}
