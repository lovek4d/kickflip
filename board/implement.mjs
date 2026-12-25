// [With Auto start off, only the owner's tap starts a task](../docs/adr/2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md)
// `item implement <key>`: the orchestrator stages a task it judges ready, as the owner's Start tap does, while the owner
// has Auto start on. It leaves the owner's open questions for them, and a Start they cancelled (go-ahead.mjs).
import { appendRecord, appendStatus, cardName, loadToChange } from './cards.mjs';
import { hadImplement, hasOpenQuestion, stageImplement } from './questions.mjs';
import { clearStall } from './runs.mjs';
import { stopAgents } from './headless.mjs';
import { allowed } from './autonomous.mjs';
import { BoardError } from './checks.mjs';

export async function implementItem(site, key) {
  const { item } = await loadToChange(site, key);
  const name = await cardName(site, key);
  const had = hadImplement(item);
  if (had) throw new BoardError(`${name} is already ${had}, so it owes no Start`);
  if (!(await allowed(site, 'start'))) throw new BoardError(`Auto start is off on this board, so only the owner's tap starts ${name}, whatever they wrote: thread ${key} --text "<what it does, and to tap Start>" --implement marks Start as its next step`);
  if (await hasOpenQuestion(site, key)) throw new BoardError(`${name} has an open question of the owner's, which staging would skip: leave it to them`);
  if (item.start_cancelled) throw new BoardError(`The owner cancelled Start on ${name}, so only their own Start stages it again`);
  await clearStall(site, key);
  // Before the staging, so "Marked as staged" stays the newest line.
  await appendStatus(site, key, 'implement-switch', {});
  stopAgents(site, await stageImplement(site, key, {}, 'switch'));
  await appendRecord(site, key, { call: 'implement-override', result: 'staged', reason: 'Auto start is on', inputs: { switch: 'start' } }, { once: false });
  return { lines: [] };
}
