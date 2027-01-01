// [One check stops the orchestrator acting over what the owner did unseen](../docs/adr/2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md)
// The check commands.mjs runNamed makes before any of the orchestrator's commands runs: what was done unseen
// (unseen-acts.mjs) on a task the command may change refuses it once.
import { eventSaid } from '../bin/event-lines.mjs';
import { actorNow } from './actor.mjs';
import { cardName } from './cards.mjs';
import { fail } from './checks.mjs';
import { readEvents } from './files.mjs';
import { eventCards, handOver } from './messages.mjs';
import { STAGING_STEP } from './staging-next.mjs';
import { topicAfter } from './topic.mjs';
import { handActs } from './unseen-acts.mjs';

// The taps that record no event, by the word their act is stored as, each as the refusal says it.
const TAPS = {
  start: `tapped Start. ${STAGING_STEP.next}`,
  forced: 'turned Force run on',
  unforced: 'turned Force run off',
  blockers: 'changed what blocks it',
};

// Refuses command, run with args and flags f, while a task it names holds an act the orchestrator hasn't been handed. The
// refusal says each act, an event's words whole, and hands it over, so a rerun goes through; words among them are read
// and take their task up, as item thread's are. The tasks are the ones its arguments name (command-record.mjs task) and
// its acts, writes and names give. Only the orchestrator's own commands are refused, and none that only reads or links.
// A question leaves a Start as it is, so an unseen one alone refuses none
// ([Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)).
/** @param {string} site @param {import('./command-record.mjs').Command} command @param {string[]} args @param {any} f */
export async function refuseUnseen(site, { args: params = [], read, passes, keepsStart, acts, writes, names }, args, f) {
  if (actorNow().role !== 'orchestrator' || read || passes?.(f)) return;
  const named = params.flatMap((p, i) => (p.task && args[i] !== undefined ? [args[i]] : []));
  for (const give of [acts, writes, names]) named.push(...(give ? await give(site, args, f) : []));
  if (!named.length) return;
  const { items, cardOf } = await eventCards(site);
  const events = await readEvents(site);
  // A name with no "/" is an event's id, or ask:<event id>.
  const keys = [...new Set(named.map((name) => cardOf(events.find((e) => e.id === name) ?? { data: { key: name } })))];
  const unseen = keys.flatMap((key) => (items.get(key)?.owner_acts ?? []).map((act) => ({ key, act })));
  if (unseen.every(({ act }) => act.did === 'start' && keepsStart?.(f))) return;
  const began = new Date().toISOString();
  const labels = new Map();
  for (const { key } of unseen) labels.set(key, await cardName(site, key));
  const said = [];
  const told = [];
  for (const { key, act } of unseen) {
    const mine = events.filter((e) => e.kind === act.did && e.ts === act.at && cardOf(e) === key);
    for (const e of mine) said.push(...await eventSaid(site, e));
    if (!mine.length) said.push(`${labels.get(key)}, ${act.at}: the owner ${TAPS[act.did]}`);
    told.push(...mine.map((e) => e.id));
  }
  await handOver(site, told);
  for (const key of labels.keys()) {
    await handActs(site, key, ({ did, at }) => unseen.some((u) => u.key === key && u.act.did === did && u.act.at === at));
    await topicAfter(site, 'item thread', [key], {}, [], began);
  }
  fail(`${[...labels.values()].join(', ')} has news you hadn't seen, so nothing was changed:\n${said.join('\n')}\nYou have it now: run this again if you still mean to, or change it for what's new.`);
}
