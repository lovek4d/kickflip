// Whether a server on a try port answers, for the try manager (try.mjs).
import http from 'node:http';

// → whether GET / on 127.0.0.1:port starts a response within ms. A connection that is only accepted is no answer, and a
// refused one answers false at once (docs/adr/2026-12-22-1139-a-serve-waits-out-its-window-for-the-first-response.md).
export const probe = (port, ms = 1000) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/', agent: false, timeout: ms }, (res) => { res.destroy(); resolve(true); });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve(false));
});
