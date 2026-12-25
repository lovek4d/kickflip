// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// A change a stopping board, or the hub in front of it, turns away before it does any of it: 503 with RESTARTING, so
// whoever sent it can send it again. The body isn't JSON, which the page's outbox reads as the board being out of reach
// (starter/public/claude.js send).
export const RESTARTING = 'x-kickflip-restarting';
export const RESTARTING_WORDS = 'The board is restarting. Nothing was done: run it again in a few seconds.';

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
export function refuseRestarting(req, res) {
  res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', [RESTARTING]: '1' });
  res.end(RESTARTING_WORDS);
  // Drained, not closed: closing mid-body fails the sender before it reads this answer.
  req.resume();
}

// Whether a request changes something, by its method.
/** @param {{method?: string}} req */
export const changes = ({ method }) => method !== 'GET' && method !== 'HEAD';
