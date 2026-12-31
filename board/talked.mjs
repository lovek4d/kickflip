// [A filed task waits in Backlog until the owner writes on it](../docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md)
// The owner's first message or answer on a task moves it from Backlog to Discussing as its event is recorded, and all
// they do there is kept on it until the orchestrator is handed it (unseen-acts.mjs).
import path from 'node:path';
import { appendEvents, editJSON, itemSources, readJSON } from './files.mjs';
import { talk } from './lane-of.mjs';
import { ownerWrote } from './owner-words.mjs';
import { isOwnerAct, noteAct } from './unseen-acts.mjs';

const isOwnersWord = (e) => ['item-message', 'owner-answer'].includes(e.kind) && ownerWrote(e);

// Which of events are on a task, as a lookup: (item file slug, item) → them, in the order given. One on an ask's own
// thread, or the ask's edit, is on the task the ask became or was folded into; the ask itself is on none.
async function onTask(site, events) {
  const topics = new Map(((await readJSON(path.join(site, 'data', 'owner.json'), {})).items || []).map((q) => [q.id, q.topic]));
  const { links = {} } = await readJSON(path.join(site, 'data', 'ask-links.json'), {});
  const on = Map.groupBy(events, (e) => {
    const topic = e.kind === 'owner-answer' ? topics.get(e.data?.id) : e.kind === 'ask-edited' ? `ask:${e.data?.id}` : e.data?.key;
    const key = String(topic ?? '').replace(/^item:/, '');
    return (key.startsWith('ask:') && links[key.slice(4)]) || key;
  });
  return (slug, item) => [...on.get(`${slug}/${item.id}`) ?? [], ...(item.from_ask && on.get(`ask:${item.from_ask}`)) || []];
}

// When the owner first wrote on each task among events, as a lookup: (item file slug, item) → that event's ts, or
// undefined.
export async function ownerTalk(site, events) {
  const said = await onTask(site, events.filter(isOwnersWord));
  return (slug, item) => said(slug, item).map((e) => e.ts).sort()[0];
}

// Appends events to the board's log (files.mjs appendEvents) and marks each task the owner wrote on, or did anything on,
// in them. → their ids
export async function recordEvents(site, list, at = new Date()) {
  const ids = await appendEvents(site, list, at);
  const events = list.map(([kind, data]) => ({ kind, data, ts: at.toISOString() }));
  if (!events.some((e) => isOwnersWord(e) || isOwnerAct(e))) return ids;
  const talkedAt = await ownerTalk(site, events);
  const done = await onTask(site, events.filter(isOwnerAct));
  for (const { slug, file } of await itemSources(site)) {
    const due = (item) => (!item.talked_at && talkedAt(slug, item)) || done(slug, item).length;
    if (!(await readJSON(file, {})).items?.some(due)) continue;
    await editJSON(file, (itemFile) => {
      for (const item of itemFile.items) {
        if (!item.talked_at && talkedAt(slug, item)) talk(item, talkedAt(slug, item));
        for (const e of done(slug, item)) noteAct(item, e.kind, e.ts);
      }
    });
  }
  return ids;
}
