// [With Auto start off, only the owner's tap starts a task](../docs/adr/2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md)
// `item implement <key>`: the orchestrator stages a task it judges ready, as the owner's Start tap does, while the owner
// has Auto start on.
import { appendRecord, appendStatus, cardName, loadItem, readAskLinks, readOwner } from './cards.mjs';
import { hadImplement, hasOpenQuestion, stageImplement } from './questions.mjs';
import { ownerMessages } from './owner-words.mjs';
import { clearStall } from './runs.mjs';
import { readEvents } from './files.mjs';
import { stopAgents } from './headless.mjs';
import { allowed } from './autonomous.mjs';
import { BoardError } from './checks.mjs';

// Whether the owner's newest Cancel of the card's Start still stands: they have written nothing on the card since, be it
// a thread message, the ask it came from or folded in, or an answer to one of its questions.
async function cancelStands(site, key, item) {
  const cancelled = (await readEvents(site)).filter((e) => e.kind === 'card-cancel' && e.data?.key === key).map((e) => String(e.ts)).sort().pop();
  if (!cancelled) return false;
  const moved = Object.entries(await readAskLinks(site)).filter(([, to]) => to === key).map(([id]) => id);
  const asks = new Set([item.from_ask, ...moved].filter(Boolean));
  const keys = new Set([key, ...[...asks].map((id) => `ask:${id}`)]);
  const owner = await readOwner(site, { items: [] });
  const asked = new Set((owner.items || []).filter((q) => q.topic === `item:${key}`).map((q) => q.id));
  const onCard = (e) => (e.kind === 'owner-answer' ? asked.has(e.data?.id) : e.kind === 'ask' ? asks.has(e.id) : keys.has(e.data?.key));
  return !(await ownerMessages(site)).some(({ event, ts }) => onCard(event) && ts > cancelled);
}

export async function implementItem(site, key) {
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  const had = hadImplement(item);
  if (had) throw new BoardError(`${name} is already ${had}, so it owes no Start`);
  if (!(await allowed(site, 'start'))) throw new BoardError(`Auto start is off on this board, so only the owner's tap starts ${name}, whatever they wrote: thread ${key} --text "<what it does, and to tap Start>" --implement marks Start as its next step`);
  if (await hasOpenQuestion(site, key)) throw new BoardError(`${name} has an open question of the owner's, which staging would skip: leave it to them`);
  if (await cancelStands(site, key, item)) throw new BoardError(`The owner cancelled Start on ${name} and has written nothing on it since: leave it to them`);
  await clearStall(site, key);
  // Before the staging, so "Marked as staged" stays the newest line.
  await appendStatus(site, key, 'implement-switch', {});
  stopAgents(await stageImplement(site, key, {}));
  await appendRecord(site, key, { call: 'implement-override', result: 'staged', reason: 'Auto start is on', inputs: { switch: 'start' } }, { once: false });
  return { lines: [] };
}
