// An owner's tap on a New strip ask, before the board records it.
import { askCardOf, readAskLinks, cardName } from './cards.mjs';
import { inIntake, refuseMoved, withdrawRefused } from './asks.mjs';
import { discussesFirst } from './ask-start.mjs';
import { BoardError } from './checks.mjs';
import { editItem } from './edit-item.mjs';
import { readEvents } from './files.mjs';
import { letStart } from './go-ahead.mjs';

// [A new ask has a Start while it waits](../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md): a Start
// tapped on a New ask that has since been sorted is the task's own, so body takes the task's key. Its version '' is one
// the task never had, so it is done already once the task has had its Start (first-wins.mjs). → why it starts nothing, or null
async function lateStart(site, body) {
  const id = String(body.key).slice('ask:'.length);
  const card = await askCardOf(site, id);
  if (card) {
    if (!inIntake(card.item)) Object.assign(body, { key: card.key, version: '' });
    return null;
  }
  const into = (await readAskLinks(site))[id];
  if (into) return `Not started: it was added to ${await cardName(site, into)}, which has its own Start.`;
  try { await refuseMoved(site, id); } catch (e) {
    if (e instanceof BoardError) return `Not started: ${e.message}`;
    throw e;
  }
  return null;
}

// Stores the owner's Start on the New card of ask key (ask:<event id>), which item triage then stages. An ask from Slack
// discusses first, so its card takes none; nor does one with no card.
export async function startAsk(site, key) {
  const id = key.slice('ask:'.length);
  const card = await askCardOf(site, id);
  if (!card || discussesFirst((await readEvents(site)).find((e) => e.id === id))) return;
  await editItem(site, card.key, (item) => letStart(item, 'tap'));
}

// → why the tap is refused, or null. A Delete is refused once its task's build has started
// (docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md).
export async function askTapRefused(site, kind, body) {
  if (kind === 'ask-withdrawn') return withdrawRefused(site, String(body.id || ''));
  if (kind === 'item-message' && body.intent === 'build' && String(body.key).startsWith('ask:')) return lateStart(site, body);
  return null;
}
