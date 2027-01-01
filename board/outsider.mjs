// [A stranger's new issue waits for your tap](../docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md)
// A task filed from an outsider's issue carries outsider_wait {by, url} and wakes no one until the owner hands it over.
import { appendEvent } from '../hub/boards.mjs';
import { editItem } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { ownerWrote } from './owner-words.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// The owner's taps on a card that hand it to the orchestrator: their words, and what asks an agent onto it.
const HANDS_OVER = new Set(['item-message', 'card-ready', 'grill-more', 'prototype-request', 'visual-request', 'skill-run']);
export const handsOver = (kind, data) => HANDS_OVER.has(kind) && ownerWrote({ kind, data });

// The item key names in its item file, or undefined where none is stored: an archived one is Done, so waits on nothing.
// A file that can't be read throws, so nothing is sent on a guess.
const storedItem = (site, key) => sureRead('nothing was recorded', async () => {
  const [slug, id] = key.split('/');
  const source = (await itemSources(site)).find((s) => s.slug === slug);
  return source && (await readJSON(source.file, null))?.items?.find((item) => item.id === id);
});

// Clears open task key's wait and gives the orchestrator the issue-pulled event its pull left out. → whether it waited
export async function handOver(site, key) {
  const held = await storedItem(site, key);
  if (!held?.outsider_wait || held.lane === 'done') return false;
  const task = await editItem(site, key, (item) => {
    const wait = item.outsider_wait;
    delete item.outsider_wait;
    return wait && { ticket: item.ticket, title: item.title, url: wait.url };
  });
  if (!task) return false;
  await appendEvent({ dir: site }, 'issue-pulled', { key, ...task });
  return true;
}
