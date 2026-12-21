// [A filed task waits in Backlog until the owner writes on it](../docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md)
// The owner's first message or answer on a task moves it from Backlog to Discussing as its event is recorded.
import path from 'node:path';
import { appendEvents, editJSON, itemSources, readJSON } from './files.mjs';
import { talk } from './lane-of.mjs';
import { ownerWrote } from './owner-words.mjs';

const isOwnersWord = (e) => ['item-message', 'owner-answer'].includes(e.kind) && ownerWrote(e);

// When the owner first wrote on each task among events, as a lookup: (item file slug, item) → that event's ts, or
// undefined. A message on an ask's own thread is on the task the ask became or was folded into; the ask itself is no
// message on it.
export async function ownerTalk(site, events) {
  const topics = new Map(((await readJSON(path.join(site, 'data', 'owner.json'), {})).items || []).map((q) => [q.id, q.topic]));
  const { links = {} } = await readJSON(path.join(site, 'data', 'ask-links.json'), {});
  const first = new Map();
  for (const e of events.filter(isOwnersWord)) {
    const topic = e.kind === 'owner-answer' ? topics.get(e.data?.id) : `item:${e.data?.key}`;
    const key = String(topic ?? '').replace(/^item:/, '');
    const on = (key.startsWith('ask:') && links[key.slice(4)]) || key;
    if (!first.has(on) || e.ts < first.get(on)) first.set(on, e.ts);
  }
  return (slug, item) => first.get(`${slug}/${item.id}`) ?? (item.from_ask ? first.get(`ask:${item.from_ask}`) : undefined);
}

// Appends events to the board's log (files.mjs appendEvents) and marks each task the owner wrote on in them. → their ids
export async function recordEvents(site, list, at = new Date()) {
  const ids = await appendEvents(site, list, at);
  const events = list.map(([kind, data]) => ({ kind, data, ts: at.toISOString() }));
  if (!events.some(isOwnersWord)) return ids;
  const talkedAt = await ownerTalk(site, events);
  for (const { slug, file } of await itemSources(site)) {
    const due = (item) => !item.talked_at && talkedAt(slug, item);
    if (!(await readJSON(file, {})).items?.some(due)) continue;
    await editJSON(file, (itemFile) => { for (const item of itemFile.items.filter(due)) talk(item, talkedAt(slug, item)); });
  }
  return ids;
}
