// [Every close goes through one place, which stores why](../docs/adr/2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md)
// The one way into Done, closeCard, and the wait of a task whose work ended without landing, waitForDone.
import { allowed } from './autonomous.mjs';
import { appendRecord, appendStatus, cardName, setItem } from './cards.mjs';
import { fail } from './checks.mjs';
import { causeOf } from './close-cause.mjs';
import { readItem } from './done-archive.mjs';
import { openRuns } from './runs.mjs';

// Closes the task at key for the cause by (close-cause.mjs CLOSES), with what the close brings, cards.mjs changeItem's
// fields: its text or closing line, landed, merged, splitInto. A close on the switch refuses what the switch may not
// close, and leaves a line and a record, whose reason is the closing text unless given. → setItem's result
/** @param {string} site @param {string} key @param {string} by @param {Record<string, any>} [details] @param {any} [options] */
export async function closeCard(site, key, by, { reason, ...details } = {}, options) {
  const { onSwitch } = causeOf(by);
  if (onSwitch) {
    const { on, refusal } = await switchCloses(site, key);
    if (!on) fail(`The Close switch is off on this board, so Done is the owner's: reply ${key} --text "<answer>" --close (or thread ${key} --close) waits for it`);
    if (refusal) fail(refusal);
  }
  const result = await setItem(site, key, { ...details, close: by }, options);
  if (onSwitch) {
    await appendStatus(site, key, 'switch-closed');
    await appendRecord(site, key, { call: 'close-on-switch', result: 'closed', reason: reason ?? details.text, inputs: { switch: 'close' } }, { once: false });
  }
  return result;
}

// Whether Auto close is on, and why it may not close the task at key all the same: it is Done, or closing it is the
// owner's word or would end work in flight. → {on, refusal: the words, or null}
/** @param {string} site @param {string} key @returns {Promise<{on: boolean, refusal: string | null}>} */
export async function switchCloses(site, key) {
  const on = await allowed(site, 'close');
  return { on, refusal: on ? await closeRefusal(site, key) : null };
}

async function closeRefusal(site, key) {
  const { item } = await readItem(site, key);
  const name = await cardName(site, key);
  if (item.lane === 'done') return `${name} is already Done`;
  if (item.reopened_at) return `${name} was reopened; it closes on the owner's Done`;
  if (item.owner_step) return `${name} waits on the owner's step "${item.owner_step}"; it closes on the owner's Done`;
  if (item.release) return `${name} waits on its release ${item.release.tag}, so it closes once that publishes`;
  if ((await openRuns(site, key)).length) return `${name} can't close while an agent still runs on it: stop it with agent stop, or wait for it to finish`;
  return null;
}

// The task at key, whose work ended with nothing of it landed, waits In Review for the owner's Done, saying why in its
// thread: line is a status line's kind and inputs (hub-lines.mjs). → setItem's result
/** @param {string} site @param {string} key @param {[string, any?]} line */
export async function waitForDone(site, key, line) {
  const result = await setItem(site, key, { nothingLanded: true, clearNext: true });
  await appendStatus(site, key, ...line);
  return result;
}
