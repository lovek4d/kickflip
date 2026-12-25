// The hub's proxy: a request passed to its site's server, and the answer passed back.
// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// A request that changes something waits here while its board restarts, and goes to the new server, so a tap or a
// command is late and not lost. It is sent a second time only when the first reached no server or was turned away before
// anything was done (shared/restarting.mjs). One the hub can't hold, as it stops itself or its time is up, is turned
// away the same way, and its sender sends it again.
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { RESTARTING, RESTARTING_WORDS, changes, refuseRestarting } from '../shared/restarting.mjs';
import { isBoardSite } from './boards.mjs';

// The longest a change waits: under the 60 seconds Claude gives a tool call, and for the page's own sends, which give up
// after 15 (board/public/ui.js SEND_LIMIT_MS) and go again by themselves once turned away, under that.
const HOLD = 45_000;
const HOLD_SEND = 12_000;
const LOOK = 100;
// A body up to this size is kept, to be sent a second time; a larger one, an upload's, is streamed.
const KEPT_BODY = 1024 * 1024;

/** @param {import('node:http').IncomingMessage} req @returns {Promise<Buffer>} */
export async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// The answer an MCP caller reads as its tool's: each call in body is refused in words, since an HTTP error can read as
// the whole server being gone.
/** @param {any} res @param {Buffer | null} body */
export function refuseMcp(res, body) {
  const asked = JSON.parse(String(body));
  const answers = [asked].flat().filter((m) => m?.id !== undefined).map(({ id, method }) => ({
    jsonrpc: '2.0', id,
    ...(method === 'tools/call' ? { result: { isError: true, content: [{ type: 'text', text: RESTARTING_WORDS }] } } : { error: { code: -32000, message: RESTARTING_WORDS } }),
  }));
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(Array.isArray(asked) ? answers : answers[0]));
}

function refuseHeld(req, res, rest, body) {
  if (body && /^\/mcp\//.test(rest)) {
    try { refuseMcp(res, body); return; } catch { /* not JSON: refused as any other */ }
  }
  refuseRestarting(req, res);
}

// up(route) → the site to send to now, null while its board restarts, and undefined when the hub itself is stopping;
// down(res, route, site) answers for a site that doesn't.
/**
 * @param {{up: (route: string) => Promise<any>, down: (res: any, route: string, site: any) => void, hold?: number, holdSend?: number}} hub
 */
export function forwarder({ up: siteUp, down, hold = HOLD, holdSend = HOLD_SEND }) {
  // vary: the same URL is also the app shell's (hub.mjs serve).
  /** @param {any} req @param {any} res @param {{route: string, site: any, rest: string, headers: any, vary: boolean}} to */
  return async function forward(req, res, { route, site, rest, headers, vary }) {
    const prefix = `/${route}`;
    const holds = isBoardSite(site) && changes(req);
    const body = holds && Number(req.headers['content-length']) <= KEPT_BODY ? await bodyOf(req) : null;
    const until = performance.now() + (rest.startsWith('/_claude/events') ? holdSend : hold);
    /** @type {import('node:http').ClientRequest | null} */
    let sent = null;
    // A page that leaves a long-lived response, such as a board's /api/stream, would otherwise keep the site's end open.
    res.on('close', () => { if (!res.writableFinished) sent?.destroy(); });

    // Sends the request to the site at port. → whether to hold it and send it again.
    const send = (port) => /** @type {Promise<boolean>} */ (new Promise((resolve) => {
      sent = http.request({ host: '127.0.0.1', port, method: req.method, path: rest, headers }, (r) => {
        if (body && r.headers[RESTARTING]) { r.resume(); resolve(true); return; }
        // A board page tells the board's own failure from the hub's being down by this (board/public/ui.js downOf).
        const h = { ...r.headers, 'x-kickflip-hub': '1' };
        if (vary) h.vary = [h.vary, 'sec-fetch-dest'].filter(Boolean).join(', ');
        if (typeof h.location === 'string' && h.location.startsWith('/') && !h.location.startsWith('//') && !h.location.startsWith(prefix + '/') && h.location !== prefix) h.location = prefix + h.location;
        res.writeHead(r.statusCode, h);
        r.pipe(res);
        // pipe() never ends res when the site dies mid-response, so a board's /api/stream would hang open on the page.
        r.on('close', () => { if (!r.complete) res.destroy(); });
        resolve(false);
      });
      sent.on('error', async (/** @type {any} */ e) => {
        if (res.headersSent || res.destroyed) { res.destroy(); resolve(false); return; }
        // Nothing listened, so nothing was done.
        if (body && e.code === 'ECONNREFUSED' && !(await siteUp(route))) { resolve(true); return; }
        down(res, route, site);
        resolve(false);
      });
      if (body) sent.end(body); else req.pipe(sent);
    }));

    if (!holds) { await send(site.port); return; }
    for (;;) {
      const now = await siteUp(route);
      if (res.destroyed) return;
      if (now && !(await send(now.port))) return;
      if (now === undefined || performance.now() >= until) { refuseHeld(req, res, rest, body); return; }
      await sleep(LOOK);
    }
  };
}
