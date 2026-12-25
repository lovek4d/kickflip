// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md
// reply <eventId> --implement or --close marks the task its event is on, as thread does, once the reply is written.
import { readItem } from './done-archive.mjs';
import { markWaiting, refuseCloseWhileAsking, refuseImplementOwed } from './questions.mjs';
import { cardOfEvent } from './topic.mjs';

// → the task event id is on and the mark (implement | close) its flags ask for; fails, before anything is written, for
// an event on no task or a mark the task refuses, as thread's.
export async function markOfReply(site, id, f) {
  const key = await cardOfEvent(site, id);
  if (!key?.includes('/')) return null;
  const on = f.implement ? 'implement' : 'close';
  if (on === 'close') await refuseCloseWhileAsking(site, key);
  else refuseImplementOwed(key, (await readItem(site, key)).item);
  return { key, on };
}

export const markAfterReply = (site, { key, on }) => markWaiting(site, key, on);
