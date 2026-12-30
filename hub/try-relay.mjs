// What the relay on a build's try port (try.mjs openPort) sends its app, and how it takes the port.
import { adapter } from '../shared/tailnet.mjs';
import { withoutOwnerCookie } from '../shared/owner-sign-in.mjs';

// How long a relay waits for its try port while another process holds it: the hub a restart replaces closes its relays
// as it stops.
const PORT_HELD_MS = 15_000;
// What the tailnet's proxy adds to say who a request is from (../shared/tailnet.mjs); the try relay drops them before the app.
export const IDENTITY_HEADERS = [...adapter.identityHeaders, 'x-forwarded-for'];
// A request's headers as the app gets them: without the identity headers, and without the owner's sign-in cookie.
// Its Host, and its Origin where it has one, are the loopback address the relay dials, not the tailnet name the owner typed:
// the app's own host check refuses any name but its own. X-Forwarded-Host keeps the name the owner typed, which also
// marks the request as relayed: a hub behind the relay reads it as a device, so its loopback-only routes refuse it.
export function appHeaders(req, port) {
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !IDENTITY_HEADERS.includes(name) && name !== 'cookie'));
  const cookie = withoutOwnerCookie(req.headers.cookie);
  return { ...headers, host: `127.0.0.1:${port}`, 'x-forwarded-host': req.headers.host || '', ...(headers.origin && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }) };
}
// Listens server on 127.0.0.1:port, trying again for up to PORT_HELD_MS while another process holds the port, which it
// logs once.
export async function listenOn(server, port, log) {
  const until = Date.now() + PORT_HELD_MS;
  for (let held = false; ; held = true) {
    try {
      return await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      }));
    } catch (e) {
      if (e.code !== 'EADDRINUSE' || Date.now() >= until) throw e;
      if (!held) log(`try port ${port}: another process holds 127.0.0.1:${port}; waiting for it`);
      await new Promise((resolve) => setTimeout(resolve, 250)); // poll: try-relay-wait
    }
  }
}
