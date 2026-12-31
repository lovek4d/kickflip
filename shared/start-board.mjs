// docs/adr/2026-11-13-2210-the-board-server-starts-in-process-and-tests-await-settled.md
// The board server in this process, listening on a port the OS picks, closed after test t; options go to
// board/server.mjs startServer, every request a signed-in device's unless they pass signedIn,
// and a change signal goes out with no quiet window (changeQuiet 0) or gap (signalGap 0) unless they pass their own
// (docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md). base is its address. Import
// shared/scratch-home.mjs first, as the server reads HOME. It has a module of its own, apart from shared/test-helpers.mjs,
// so only the tests that start a server reach the server and its page (board/affected.mjs,
// docs/adr/2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md).
export async function startBoard(t, options) {
  const { startServer } = await import('../board/server.mjs');
  const board = await startServer({ signedIn: () => true, changeQuiet: 0, signalGap: 0, ...options });
  t.after(() => board.close());
  return { ...board, base: `http://127.0.0.1:${board.server.address().port}` };
}
