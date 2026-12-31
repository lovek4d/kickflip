// How a command and a board server call the hub on this host: its address, what its answer means, and what a restart
// under way means.
// [One module calls the hub](../docs/adr/2026-12-31-0416-one-module-calls-the-hub.md)
import { RESTARTING } from './restarting.mjs';
import { pauseOrStop } from '../board/stop-scope.mjs';

// The port the hub listens on, which it gives each site it starts as KICKFLIP_HUB_PORT.
export const hubPort = (env = process.env) => Number(env.KICKFLIP_HUB_PORT || 4500);

/** @param {string} path @param {number} [port] */
export const hubAddress = (path, port = hubPort()) => `http://127.0.0.1:${port}${path}`;

// How many tries, a second apart, a change a restarting hub turned away is given before its refusal is the answer, as a
// page's change is (../board/public/ui.js throughRestart). KICKFLIP_HUB_AGAIN_MS sets the pause, as a test does with 0
// (../docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
const AGAIN_LIMIT = 45;
const againMs = () => Number(process.env.KICKFLIP_HUB_AGAIN_MS ?? 1000);

/** @param {Response} r */
async function answerOf(r) {
  const text = await r.text();
  try { return { ok: r.ok, status: r.status, body: JSON.parse(text) }; } catch {
    // An answer that isn't JSON is a failure carrying its words, one with a 2xx status passed on as a bad gateway.
    return { ok: false, status: r.ok ? 502 : r.status, body: { error: text || `the hub answered ${r.status}` } };
  }
}

/**
 * One call of the hub: a POST of post as JSON, else a GET. A change a restarting hub turns away did nothing
 * (./restarting.mjs), so it is sent again once the hub answers. A board server that is stopping passes the refusal on
 * instead: its stop waits for the call, and the hub's waits for its stop (../board/stop-scope.mjs). It rejects only when
 * no answer comes: nothing listens, or timeout, each try's own, passes.
 * @param {string} path
 * @param {{port?: number, post?: object, headers?: Record<string, string>, timeout?: number, fetch?: typeof globalThis.fetch}} [options]
 * @returns {Promise<{ok: boolean, status: number, body: any}>} body is the answer's JSON, or {error} for any other
 */
export async function callHub(path, { port = hubPort(), post, headers, timeout, fetch = globalThis.fetch } = {}) {
  const send = () => fetch(hubAddress(path, port), {
    ...(post ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(post) } : {}),
    ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
  });
  let r = await send();
  for (let tries = 0; tries < AGAIN_LIMIT && r.status === 503 && r.headers.has(RESTARTING); r = await send()) {
    do {
      if (await pauseOrStop(againMs())) return answerOf(r);
      tries++;
    } while (tries < AGAIN_LIMIT && !(await hubStatus({ port, fetch, timeout })));
  }
  return answerOf(r);
}

// The hub's status, or null when no hub answers on port. With no timeout a slow hub is waited for
// ([kickflip waits for a slow hub](../docs/adr/2026-11-13-2230-kickflip-waits-for-a-slow-hub.md)).
/** @param {{port?: number, timeout?: number, fetch?: typeof globalThis.fetch}} [options] @returns {Promise<any>} */
export async function hubStatus({ port, timeout, fetch } = {}) {
  try {
    const { ok, body } = await callHub('/_hub/status.json', { port, timeout, fetch });
    return ok && Array.isArray(body?.sites) ? body : null;
  } catch { return null; }
}
