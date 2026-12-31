// The owner's marks on a task: its bell, its bump and its Force run. Each is set by their tap, or by the orchestrator's
// command where it has one, and read by the commands that act on the task.
import { appendCommand, cardName, shownCard } from './cards.mjs';
import { fail } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { readEvents } from './files.mjs';
import { forceStands } from './forced.mjs';
import { moveQueuedLand } from './land-queue.mjs';
import { rankOf } from './page-enums.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { storedPRs } from '../shared/card-prs.mjs';
import { gateFor, readUsageGate } from '../shared/usage-gate.mjs';

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
// The owner's bell on card key (card-bell {key, on}): on sets its item's bell; off, the lit bell's tap, takes off the bell,
// its summary and any reminder. Each is the owner's line. A Done task takes no bell.
// → {on}, or null when nothing changed.
/** @param {any} site @param {string} key @param {boolean} on @param {{sendId?: string}} [opts] */
export async function bellItem(site, key, on, { sendId } = {}) {
  if (on && (await shownCard(site, key)).lane === 'done') return null;
  const changed = await editItem(site, key, (item) => {
    if (on ? item.bell || item.lane === 'done' : !item.bell && !item.remind_when) return false;
    if (on) item.bell = true; else for (const field of ['bell', 'bell_summary', 'remind_when']) delete item[field];
    return true;
  });
  if (!changed) return null;
  await appendCommand(site, key, { who: 'love', command: on ? 'belled' : 'unbelled', sendId });
  return { on };
}

// Whether the card's bump stands, which its heavy work queues with (turn-line.mjs): its latest
// card-bump has no card-unbump after it and was made after the card last closed, Done or merged, as the board reads a
// bump (domain.mjs workItem).
export async function isBumped(site, key) {
  const { item } = await readItem(site, key);
  const events = await readEvents(site);
  const latest = (kind) => events.filter((e) => e.kind === kind && e.data?.key === key).map((e) => String(e.ts)).sort().pop() || '';
  const bump = latest('card-bump');
  if (!bump || latest('card-unbump') > bump) return false;
  const closedAt = [item.closed_at, ...storedPRs(item).map((p) => p.merged_at)].filter(Boolean).map(String).sort().pop() || '';
  return bump > closedAt;
}
// The orchestrator's bump of a card, the event the owner's Bump sends.
export async function bumpCard(site, key) {
  if ((await shownCard(site, key)).lane === 'done') fail(`${await cardName(site, key)} is done; there is nothing to bump`);
  await appendEvent({ dir: site }, 'card-bump', { key });
}

// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
// Force run on card key, put on or taken off, with its line and its heavy work moved in the host's line. who is love for
// the owner's tap (card-force {key, on}), which only a signed-in device sends (sign-in-paths.mjs ownerKind), and claude
// for the orchestrator's command.
// → {on}, or null when nothing changed.
/** @param {any} site @param {string} key @param {boolean} on @param {{who?: 'love' | 'claude', sendId?: string}} [opts] */
export async function forceItem(site, key, on, { who = 'love', sendId } = {}) {
  if (on && (await shownCard(site, key)).lane === 'done') return null;
  const changed = await editItem(site, key, (item) => {
    if (on === Boolean(forceStands(item)) || (on && item.lane === 'done')) return false;
    if (on) item.force_run = new Date().toISOString(); else delete item.force_run;
    return true;
  });
  if (!changed) return null;
  await moveToRank(site, key);
  await appendCommand(site, key, { who, command: on ? 'forced' : 'unforced', sendId });
  return { on };
}
// Whether Force run stands on card key.
export const isForced = async (site, key) => Boolean(forceStands((await readItem(site, key)).item));
// The card's rank now (public/ui-order.js rankOf), which its heavy work waits in the host's line with.
export const rankOn = async (site, key) => rankOf({ forcedAt: await isForced(site, key), bumpedAt: await isBumped(site, key) });
// Moves the card's waiting lands and heavy work to its rank as it stands, once a mark on it changed.
// → how many of a land's asks it moved
export const moveToRank = async (site, key) => moveQueuedLand(site, key, await rankOn(site, key));
// The usage gate as it stands for card key now (usage-gate.mjs gateFor); with no card, as it is.
export const gateOn = async (site, key) => gateFor(readUsageGate(), Boolean(site && key) && await isForced(site, key));
