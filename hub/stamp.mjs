// The hub's stamp, which orders its answers to a page: /_hub/sidebar.json and the stream's `sidebar`, /_hub/api/hub and
// /_hub/api/settings. Each carries one, taken before it reads any state, and a page draws none lower than what it shows
// ([The hub page shows the newest answer by the hub's stamp](../docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)).
import os from 'node:os';
import path from 'node:path';
import { editJSON } from '../board/files.mjs';

// How far past a stamp the file is saved, so a run of answers saves once.
const AHEAD_MS = 60_000;
const file = () => path.join(os.homedir(), '.claude', 'kickflip', 'stamp.json');
const edit = (change) => editJSON(file(), change, { told: false, audited: false });

let last = 0;
// The file holds at least this, so every stamp up to it may be given.
let saved = 0;
// The last run saved a number at or above every stamp it gave, so this one's start above it.
let started = null;
const start = () => edit((value) => { last = value.stamp ?? 0; }).catch((e) => { started = null; throw e; });

// → the clock's milliseconds, or one more than the last stamp when that is higher, so it rises across a restart and a
// clock set back. The file holds a number this high before it is returned.
export async function nextStamp(now = Date.now()) {
  await (started ||= start());
  const stamp = (last = Math.max(last + 1, now));
  if (stamp > saved) {
    const ahead = stamp + AHEAD_MS;
    await edit((value) => { value.stamp = Math.max(value.stamp ?? 0, ahead); });
    saved = Math.max(saved, ahead);
  }
  return stamp;
}
