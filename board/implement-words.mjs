// `item implement <key> [--quote <event id>]`: the orchestrator stages a task as the owner's Implement tap does, on
// their message on it plainly asking for a build (--quote,
// docs/adr/2026-12-12-0219-the-owners-build-words-stage-a-task.md), or with no --quote, while the owner has Auto implement
// on, any task it judges ready
// (docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md).
import { HAD_IMPLEMENT, markedState } from './domain.mjs';
import { appendRecord, appendStatus, cardName, loadItem, readAskLinks, readOwner } from './cards.mjs';
import { hasOpenQuestion, stageImplement } from './questions.mjs';
import { ownerMessage, ownerMessages } from './owner-words.mjs';
import { clearStall } from './runs.mjs';
import { readEvents } from './files.mjs';
import { stopAgents } from './headless.mjs';
import { allowed } from './autonomous.mjs';
import { BoardError } from './checks.mjs';

// When the owner's newest Cancel of the card's Implement was, or '' for none.
const lastCancel = async (site, key) => (await readEvents(site)).filter((e) => e.kind === 'card-cancel' && e.data?.key === key).map((e) => String(e.ts)).sort().pop() ?? '';

// → whether one of the owner's messages (owner-words.mjs) is on the card: a thread message, the ask it came from or
// folded in, or an answer to one of its questions. A Cancel takes back the Implement, so only what they wrote after
// their newest one counts.
async function onCard(site, key, item) {
  const moved = Object.entries(await readAskLinks(site)).filter(([, to]) => to === key).map(([id]) => id);
  const asks = new Set([item.from_ask, ...moved].filter(Boolean));
  const keys = new Set([key, ...[...asks].map((id) => `ask:${id}`)]);
  const owner = await readOwner(site, { items: [] });
  const asked = new Set((owner.items || []).filter((q) => q.topic === `item:${key}`).map((q) => q.id));
  const cancelled = await lastCancel(site, key);
  const on = (e) => (e.kind === 'owner-answer' ? asked.has(e.data?.id) : e.kind === 'ask' ? asks.has(e.id) : keys.has(e.data?.key));
  return ({ event, ts }) => on(event) && ts > cancelled;
}

// The words' path: the thread line carrying the owner's words, and what the record keeps.
async function onWords(site, key, item, name, id) {
  const message = await ownerMessage(site, id, '--quote');
  if (!(await onCard(site, key, item))(message)) throw new BoardError(`--quote ${id} must name a message the owner wrote on ${name}, after any Cancel of its Implement; their words elsewhere don't count`);
  if (!message.text) throw new BoardError(`--quote ${id}: that message has no words asking for a build`);
  return { line: 'implement-words', words: message.text, reason: "the owner's words on the task ask for a build", inputs: { message: message.event.id, words: message.text } };
}

// The switch's path, on the orchestrator's own judgment. It leaves the owner's open questions for them, and their Cancel
// standing until they write on the task again.
async function onSwitch(site, key, item, name) {
  if (!(await allowed(site, 'implement'))) throw new BoardError(`Auto implement is off on this board, so ${name} needs the owner's words: item implement ${key} --quote <their message's event id>`);
  if (await hasOpenQuestion(site, key)) throw new BoardError(`${name} has an open question of the owner's, which staging would skip: leave it to them`);
  if (await lastCancel(site, key) && !(await ownerMessages(site)).some(await onCard(site, key, item))) {
    throw new BoardError(`The owner cancelled Implement on ${name} and has written nothing on it since: leave it to them`);
  }
  return { line: 'implement-switch', reason: 'Auto implement is on', inputs: { switch: 'implement' } };
}

export async function implementItem(site, key, quote) {
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  const { phase, lane } = markedState(item);
  const had = HAD_IMPLEMENT[lane === 'todo' ? phase : lane];
  if (had) throw new BoardError(`${name} is already ${had}, so it owes no Implement`);
  const { line, words, reason, inputs } = quote === undefined ? await onSwitch(site, key, item, name) : await onWords(site, key, item, name, quote);
  await clearStall(site, key);
  // Before the staging, so "Marked as staged" stays the newest line.
  await appendStatus(site, key, line, words ? { words } : {});
  stopAgents(await stageImplement(site, key, words ? { text: words } : {}));
  await appendRecord(site, key, { call: 'implement-override', result: 'staged', reason, inputs }, { once: false });
  return { lines: [], by: words ? "on the owner's words" : 'by Auto implement' };
}
