// The relay on a build's try port (try.mjs openPort): whom it lets in, what it sends its app, and how it takes the port.
import http from 'node:http';
import { adapter } from '../shared/tailnet.mjs';
import { withoutOwnerCookie } from '../shared/owner-sign-in.mjs';
import { pipeUpgrade, refuse, refuseUpgrade, refusalLine } from './front-door.mjs';

// How long a relay waits for its try port while another process holds it: the hub a restart replaces closes its relays
// as it stops.
const PORT_HELD_MS = 15_000;
// What the tailnet's proxy adds to say who a request is from (../shared/tailnet.mjs); the try relay drops them before the app.
const IDENTITY_HEADERS =[...adapter.identityHeaders, 'x-forwarded-for'];
// A request's headers as the app gets them: without the identity headers, and without the owner's sign-in cookie.
// Its Host, and its Origin where it has one, are the loopback address the relay dials, not the tailnet name the owner typed:
// the app's own host check refuses any name but its own. X-Forwarded-Host keeps the name the owner typed, which also
// marks the request as relayed: a hub behind the relay reads it as a device, so its loopback-only routes refuse it.
export function appHeaders(req, port) {
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !IDENTITY_HEADERS.includes(name) && name !== 'cookie'));
  const cookie = withoutOwnerCookie(req.headers.cookie);
  return { ...headers, host: `127.0.0.1:${port}`, 'x-forwarded-host': req.headers.host || '', ...(headers.origin && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }) };
}
// The relay server of run, whose app listens on run.port behind the try port run.https, not yet listening. Its open
// sockets are kept in run.sockets. gate, signedIn and hubAddress are try.mjs createTryManager's.
export function createRelay(run, { gate, signedIn, hubAddress, log }) {
  const sockets = run.sockets = new Set();
  const track = (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  };
  // tailscale serve proxies the port as HTTP: the relay reads each request's login and lets only the owner in
  // (docs/adr/2026-11-18-0700-the-hub-has-no-sharing-only-the-owners-tailnet-identity-gets-in.md). The app gets it by appHeaders
  // (docs/adr/2026-11-06-1531-try-ports-stay-served-across-a-hub-restart-and-the-relay-hides-who-asked.md).
  // Every request then needs the signed-in device's cookie, which the app never gets: it is the card's code
  // (docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md).
  const relay = http.createServer(async (req, res) => {
    const verdict = await gate(req);
    if (verdict !== 'owner') { log(refusalLine(req, verdict, run.https)); refuse(req, res, verdict); return; }
    if (!signedIn(req)) { refuse(req, res, 'signed-out', { hub: await hubAddress() }); return; }
    const headers = appHeaders(req, run.port);
    const up = http.request({ host: '127.0.0.1', port: run.port, method: req.method, path: req.url, headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
      answer.on('close', () => { if (!answer.complete) res.destroy(); });
    });
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    up.on('error', () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
    req.pipe(up);
  });
  relay.on('connection', track);
  relay.on('upgrade', async (req, socket, head) => {
    const verdict = await gate(req);
    if (verdict !== 'owner') { log(refusalLine(req, verdict, run.https)); refuseUpgrade(socket, verdict); return; }
    if (!signedIn(req)) { refuseUpgrade(socket, 'signed-out'); return; }
    const cookie = withoutOwnerCookie(req.headers.cookie);
    track(pipeUpgrade({ req, socket, head, port: run.port, path: req.url, replace: [...IDENTITY_HEADERS, 'cookie', 'host', 'origin', 'x-forwarded-host'], extra: [`Host: 127.0.0.1:${run.port}`, `X-Forwarded-Host: ${req.headers.host || ''}`, ...(req.headers.origin ? [`Origin: http://127.0.0.1:${run.port}`] : []), ...(cookie ? [`Cookie: ${cookie}`] : [])] }));
  });
  return relay;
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
