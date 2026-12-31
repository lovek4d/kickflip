// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The board server's event stream (GET /api/stream) and its two signals, which carry no data of the board's: `change`, on
// which a page asks for what changed on the board
// (docs/adr/2026-10-29-1639-the-board-reloads-on-a-change-signal.md), and `grew`, on which it asks only for what the logs
// it holds gained, drawing no board. Both share one timer: the first after a quiet spell goes at once, and what follows
// within gap ms of a send goes together at its end. With nothing to say no timer runs.
// It is written straight to the socket: a compressed event stream waits in the compressor. Only the hub holds it, over
// localhost, and hears a dead board by its socket closing, so it sends no ping; the hub pings the pages' (hub/stream.mjs).

// left() is called once the last stream closes. → {stream(req, res), signal(name), close()}
/** @param {{gap: number, now: () => Date, left: () => void}} options */
export function pageSignals({ gap, now, left }) {
  const streams = new Set();
  /** @type {Set<'change' | 'grew'>} */
  const due = new Set();
  let timer = null;
  let sent = -Infinity;

  function send() {
    timer = null;
    sent = performance.now();
    const data = JSON.stringify({ at: now().toISOString() });
    const text = [...due].map((name) => `event: ${name}\ndata: ${data}\n\n`).join('');
    due.clear();
    for (const res of streams) res.write(text);
  }
  function signal(name) {
    if (!streams.size) return;
    due.add(name);
    if (timer) return;
    const wait = sent + gap - performance.now();
    if (wait <= 0) send(); else timer = setTimeout(send, wait);
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    due.clear();
  }
  function stream(req, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    streams.add(res);
    req.on('close', () => {
      streams.delete(res);
      if (!streams.size) { stop(); left(); }
    });
  }
  return { stream, signal, close: stop };
}
