// The owner's Build, Rebuild and Kill (POST /api/try and /api/try/kill), which the hub does (hub/try.mjs) and the board
// writes on the task. The send id goes on to the hub, so one whose answer was lost runs once there too (page-changes.mjs).
import { appendCommand } from './cards.mjs';
import { takenBack } from './sends.mjs';
import { callHub } from '../shared/hub-call.mjs';

/**
 * @param {string} site @param {string} route
 * @param {{kill: boolean, body: any, sendId: string | null, hold: (id: string | null) => Promise<() => void>}} tap
 * @returns {Promise<[number, any]>} the answer's status and body
 */
export async function buildTap(site, route, { kill, body, sendId, hold }) {
  if (Object.keys(body ?? {}).join() !== 'key' || typeof body.key !== 'string' || (kill && body.key === 'main')) return [400, { error: 'Send only the task key.' }];
  const release = await hold(sendId);
  try {
    const withdrawn = await takenBack(site, sendId);
    if (withdrawn) return [409, { error: withdrawn }];
    const answer = await callHub(`/_hub/${kill ? 'kill' : 'build'}`, {
      post: { route, key: body.key, tap: !kill || undefined }, headers: sendId ? { 'x-kickflip-send': sendId } : {}, timeout: 10_000,
    });
    // A Build or Kill the hub took leaves the owner's line on its card.
    if (answer.ok && body.key !== 'main') await appendCommand(site, body.key, { who: 'love', command: kill ? 'killed' : 'served', sendId: sendId ?? undefined });
    return [answer.status, answer.body];
  } catch (e) { return [502, { error: `Could not ${kill ? 'kill' : 'start'} the build: ${e.message}` }]; } finally { release(); }
}
