// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// ~/.claude/kickflip/slack-queue.json {sends: [{id, at, what, channel, thread_ts?, text} | {id, at, what, react:
// {channel, ts, name}}]}: the Slack sends each posted once by the hub's next Slack call: the router's answers, intake's
// received reaction, and an orchestrator's slack answer, slack say and slack link (whose link: {site, pr, reviewer}
// names the PR link it records once posted) and slack post (whose post: {site, key} names the task whose line it
// records once posted). A send leaves the queue once posted or given up (slack-out.mjs).
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { editJSON, readJSON } from '../board/files.mjs';

const queueFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'slack-queue.json');

// Queues one send; what names it in the hub's log. → its id
export async function queueSlack(send) {
  const id = `q-${crypto.randomUUID()}`;
  await editJSON(queueFile(), (all) => { all.sends = [...(all.sends || []), { id, at: new Date().toISOString(), ...send }]; });
  return id;
}
export const queuedSlack = async () => (await readJSON(queueFile(), {})).sends || [];
// Drops a send from the queue.
export const dropQueued = (id) => editJSON(queueFile(), (all) => { all.sends = (all.sends || []).filter((s) => s.id !== id); });
