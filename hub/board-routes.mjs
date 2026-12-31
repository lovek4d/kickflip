// A board's close, reopen, delete and rename (hub.mjs serves them):
//   /_hub/close-board/<route> GET what a close would stop (close-board.mjs boardClosure)
//   /_hub/close-board POST {route, name}, /_hub/reopen-board and /_hub/delete-board POST {route} (close-board.mjs)
//   /_hub/rename-board/<route>?name= GET what a rename to name would be and what stops it now (rename-board.mjs renameCheck)
//   /_hub/rename-board POST {route, to, title?} (rename-board.mjs renameBoard)
import { boardClosure, closeBoard, deleteClosedBoard, reopenBoard } from './close-board.mjs';
import { renameBoard, renameCheck } from './rename-board.mjs';

const refused = (error) => [409, { error }];

// closing: how many answers each closing route still owes, by route; reconciliation stops a site's server only once they
// are flushed. busyRoutes: the routes a rename or an exit holds. rename: renameBoard's ways to stop and start the board,
// whose ways to stop it a delete takes too. changed() redraws the sidebar.
// → handle(req, res, url, sendJSON): answers one of the routes above and returns true, else false.
export function boardRoutes({ readJSONBody, closing, busyRoutes, sessionCheck, rename, changed, log }) {
  // [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
  // The taps still running, by their route and body: the same tap again shares the running one's answer.
  /** @type {Map<string, Promise<[number, any]>>} */
  const running = new Map();
  const once = (tap, work) => {
    if (!running.has(tap)) {
      running.set(tap, work().then((answer) => /** @type {[number, any]} */ ([200, answer]), (e) => /** @type {[number, any]} */ ([e.status || 400, { error: e.message }]))
        .finally(() => { running.delete(tap); changed(); }));
    }
    return running.get(tap);
  };

  // Holds the route as closing until work has ended and res is flushed, or its connection is gone.
  function holdClosing(route, res, work) {
    closing.set(route, (closing.get(route) ?? 0) + 1);
    const sent = new Promise((resolve) => { res.once('finish', resolve); res.once('close', resolve); });
    Promise.all([work, sent]).then(() => {
      if (closing.get(route) > 1) closing.set(route, closing.get(route) - 1);
      else closing.delete(route);
    });
  }
  // hub.log names what a close or a delete left, so what the page said can be found again.
  const logLeft = (words, { kept }) => { for (const { at, why } of kept) log(`${words}: left ${at}: ${why}`); };
  const close = async (input) => {
    await sessionCheck.running;
    const result = await closeBoard(input.route, input.name);
    logLeft(`close /${input.route}`, result);
    return result;
  };
  async function deleted(route) {
    const result = await deleteClosedBoard(route, { whileTriesStopped: rename.whileTriesStopped, whileStopped: rename.whileStopped });
    logLeft(`delete /${route}`, result);
    return result;
  }
  async function reopened(route) {
    const result = await reopenBoard(route);
    if (result.saved) log(`reopen /${route}: saved what the close kept on ${result.saved}`);
    return result;
  }

  async function renamed(input) {
    const { route, to, title } = input;
    busyRoutes.add(route);
    try {
      await sessionCheck.running;
      const result = await renameBoard(route, to, { title, ...rename });
      log(`renamed /${route} to /${result.route}: ${result.title}`);
      for (const line of result.left || []) log(`renamed /${route}: left ${line}`);
      return result;
    } catch (e) {
      log(`rename /${route} failed: ${e.message}`);
      throw e;
    } finally { busyRoutes.delete(route); }
  }

  const TAPS = {
    '/_hub/close-board': (input, tap, res) => {
      if (closing.has(input.route) && !running.has(tap)) return refused('That board is already closing.');
      const work = once(tap, () => close(input));
      holdClosing(input.route, res, work);
      return work;
    },
    '/_hub/reopen-board': (input, tap) => once(tap, () => reopened(input.route)),
    '/_hub/delete-board': (input, tap) => once(tap, () => deleted(input.route)),
    '/_hub/rename-board': (input, tap) => (busyRoutes.has(input.route) && !running.has(tap)
      ? refused('That board is already being renamed, or its orchestrator is exiting.')
      : once(tap, () => renamed(input))),
  };
  const ASKS = {
    'close-board': (route) => boardClosure(route),
    'rename-board': (route, url) => renameCheck(route, url.searchParams.get('name') ?? undefined),
  };

  return async (req, res, url, sendJSON) => {
    const ask = /^\/_hub\/(close-board|rename-board)\/([a-z0-9-]+)$/.exec(url.pathname);
    const tapped = Object.hasOwn(TAPS, url.pathname) ? TAPS[url.pathname] : null;
    if (!(req.method === 'GET' ? ask : req.method === 'POST' && tapped)) return false;
    try {
      if (ask) sendJSON(200, await ASKS[ask[1]](ask[2], url));
      else {
        const input = await readJSONBody(req);
        const [status, body] = await tapped(input, JSON.stringify([url.pathname, input]), res);
        sendJSON(status, body);
      }
    } catch (e) { sendJSON(e.status || 400, { error: e.message }); }
    return true;
  };
}
