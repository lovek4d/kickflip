// The owner's Build, Rebuild and Kill (POST /api/try and /api/try/kill), which the hub does (hub/try.mjs) and the board
// writes on the task. The send id goes on to the hub, so one whose answer was lost runs once there too (page-changes.mjs).
import { appendCommand } from './cards.mjs';
import { takenBack } from './sends.mjs';

/**
 * @param {string} site @param {string} route
 * @param {{kill: boolean, body: any, sendId: string | null, hold: (id: string | null) => Promise<() => void>, port?: string | number}} tap
 * @returns {Promise<[number, any]>} the answer's status and body
 */
export async function buildTap(site, route, { kill, body, sendId, hold, port = process.env.KICKFLIP_HUB_PORT || 4500 }) {
  if (Object.keys(body ?? {}).join() !== 'key' || typeof body.key !== 'string' || (kill && body.key === 'main')) return [400, { error: 'Send only the task key.' }];
  const release = await hold(sendId);
  try {
    const withdrawn = await takenBack(site, sendId);
    if (withdrawn) return [409, { error: withdrawn }];
    const response = await fetch(`http://127.0.0.1:${port}/_hub/${kill ? 'kill' : 'build'}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(sendId ? { 'x-kickflip-send': sendId } : {}) },
      body: JSON.stringify({ route, key: body.key, tap: !kill || undefined }), signal: AbortSignal.timeout(10_000),
    });
    const out = await response.json();
    // A Build or Kill the hub took leaves the owner's line on its card.
    if (response.ok && body.key !== 'main') await appendCommand(site, body.key, { who: 'love', command: kill ? 'killed' : 'served', sendId: sendId ?? undefined });
    return [response.status, out];
  } catch (e) { return [502, { error: `Could not ${kill ? 'kill' : 'start'} the build: ${e.message}` }]; } finally { release(); }
}
