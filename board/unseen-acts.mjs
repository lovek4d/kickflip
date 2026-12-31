// [One check stops the orchestrator acting over what the owner did unseen](../docs/adr/2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md)
// item.owner_acts [{did, at}]: what the owner did on a task, oldest first, that the orchestrator hasn't been handed. did
// is the kind of the event the act was recorded as, at being its ts (talked.mjs recordEvents), or, for a tap that
// records none, one of refuse-unseen.mjs TAPS, written with the tap. What tells the orchestrator of an act takes it off
// here; one still there refuses its next command on the task (refuse-unseen.mjs).
import { actorNow } from './actor.mjs';
import { TAP_KINDS } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { eventCards } from './messages.mjs';

/** @typedef {{did: string, at: string}} OwnerAct */

// Whether event e is something done on a task that the orchestrator must hear of: words there, a teammate's from outside
// too, an answer, or a tap. A New ask is none, since nothing can have been decided about it before. The one kind the
// orchestrator sends itself is a bump (owner-marks.mjs bumpCard).
export const isOwnerAct = ({ kind }) => (TAP_KINDS.has(kind) || ['ask-edited', 'owner-answer'].includes(kind)) && actorNow().role !== 'orchestrator';

/** @param {{owner_acts?: OwnerAct[]}} item @param {string} did @param {string} [at] */
export function noteAct(item, did, at = new Date().toISOString()) {
  item.owner_acts ??= [];
  // The answers of one Send share their time, and are handed over together.
  if (!item.owner_acts.some((act) => act.did === did && act.at === at)) item.owner_acts.push({ did, at });
}

// The orchestrator was handed the acts on card key that seen picks. A card with none is left alone, as is a key that is no
// open card's.
/** @param {string} site @param {Map<string, any>} items eventCards' @param {string | undefined} key @param {(act: OwnerAct) => boolean} seen */
async function handOn(site, items, key, seen) {
  if (!items.get(key)?.owner_acts?.some(seen)) return;
  await editItem(site, /** @type {string} */ (key), (item) => {
    const left = (item.owner_acts ?? []).filter((act) => !seen(act));
    if (left.length) item.owner_acts = left; else delete item.owner_acts;
  });
}
export const handActs = async (site, key, seen) => handOn(site, (await eventCards(site)).items, key, seen);

// The events were told to the orchestrator, or taken back by the owner. A Start's words tell of the Start too.
export async function handEvents(site, events) {
  if (!events.length) return;
  const { items, cardOf } = await eventCards(site);
  for (const e of events) await handOn(site, items, cardOf(e), ({ did, at }) => (did === e.kind && at === e.ts) || (did === 'start' && e.data?.intent === 'build'));
}

// The waits were printed to the orchestrator: each staging wait tells of the Start that opened it, never of a later one.
export async function handStagingWaits(site, waits) {
  const staging = waits.filter((w) => w.kind === 'staging');
  if (!staging.length) return;
  const { items } = await eventCards(site);
  for (const { key, since } of staging) await handOn(site, items, key, ({ did, at }) => did === 'start' && at <= String(since));
}
