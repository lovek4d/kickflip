// [A Start the orchestrator hasn't seen holds its task staged](../docs/adr/2026-12-30-2122-a-start-the-orchestrator-hasnt-seen-holds-its-task-staged.md)
// item.start_unread is the time of an owner's Start the orchestrator hasn't been handed (go-ahead.mjs letStart). Until it
// has been, the orchestrator's own move of the task out of staging is refused.
import { actorNow } from './actor.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { appendCommand, leftTodo, loadToChange, parseKey } from './cards.mjs';
import { fail } from './checks.mjs';
import { editItem } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { STAGING_STEP } from './staging-next.mjs';
import { talkOver } from './todo-phase.mjs';

// The orchestrator was handed the Start of the task at key, by something that told it as of since: a Start after that
// stays unread. A task that has left its item file is passed, never brought back from the archive.
async function readStart(site, key, since) {
  const { file, id } = parseKey(key);
  const source = (await itemSources(site)).find((s) => s.slug === file);
  const unread = source && (await readJSON(source.file, null))?.items.find((it) => it.id === id)?.start_unread;
  if (!unread || (since !== undefined && since < unread)) return;
  await editItem(site, key, (item) => { if (item.start_unread === unread) delete item.start_unread; });
}

// The waits just printed to the orchestrator: each staging wait hands it the Start that opened it.
export async function readStagingWaits(site, waits) {
  for (const { kind, key, since } of waits) if (kind === 'staging') await readStart(site, key, String(since));
}

// The owner's events just printed to the orchestrator: a Start's words hand it that Start.
export async function readStartWords(site, events) {
  for (const { kind, data } of events) if (kind === 'item-message' && data?.intent === 'build' && String(data.key).includes('/')) await readStart(site, data.key);
}

// Refuses the orchestrator's move of the task at key out of staging while its Start is unread. The refusal hands it the
// Start and the staging step, so a rerun goes through, as with an edited ask (cards.mjs refuseUnreadEdit).
export async function refuseUnreadStart(site, key) {
  if (actorNow().role !== 'orchestrator') return;
  const { item } = await loadToChange(site, key);
  const at = item.start_unread;
  if (!at || leftTodo(item) || !STAGED_PHASES.includes(item.phase)) return;
  await readStart(site, key);
  fail(`task ${key} got the owner's Start at ${at}, after you last read its waits, so it stays as it is. ${STAGING_STEP.next}\nThat Start is read now: run this again if you still mean to move it.`);
}

// A question published on a staged or ready card leaves the owner something to decide, so the card is discussing again.
// Its line says the Start came off.
export async function askAgain(site, key) {
  if (!(await loadToChange(site, key).catch(() => null))) return;
  const moved = await editItem(site, key, (item) => {
    if (!STAGED_PHASES.includes(item.phase) || leftTodo(item)) return false;
    talkOver(item);
    return true;
  });
  if (moved) await appendCommand(site, key, { command: 'discussing' });
}
