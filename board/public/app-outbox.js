// The outbox's entries: where they are kept, which go next, and the held ones. app-threads.js draws and sends them.
// Load it after app-core.js and before app-threads.js.
globalThis.BoardView.part((B) => {
  const { store, state } = B;
  const BoardUI = globalThis.BoardUI;

  // docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md,
  // docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
  // The outbox: the taps of a card's reply box that the board hasn't recorded yet, in send order, kept in this browser
  // under the board's own keys, so a reload keeps them. Each is {sendId, key, kind?, text, files, intent?, fields?, ts,
  // failed?, heldUntil?, atOnce?}: kind is its event (item-message when absent), fields the rest of its event's data (a
  // Block's hold and for). The board records a sendId once (server.mjs), so a resend never doubles a tap.
  // docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md: every tap the board records goes through it,
  // whatever the link. While the board is out of reach a tap reads waiting for the host and nothing sends; once it is
  // back (linkChanged) the outbox sends on its own. A tap tied to a card, its bump included, draws in its thread; one
  // tied to none, a New strip ask's Delete or edit, or a review's Post it or Skip, has no key and draws in the New strip
  // in its said words, its event's data in fields.
  // docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md: the New task box's sends go
  // through it too, kind ask with no key, and queue apart from every card's; the New strip draws them (unsentAsks).
  // docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md: a New task with files is
  // atomic, and so is a thread reply's (docs/adr/2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md).
  // Its files move, uploads still running, into its own box (sendBox, attach.js move), and uploads is that box
  // kept for a reload (attach.js saved); the send goes once every file is up, with them as its files, and an upload
  // that fails leaves it not sent. A reply's line draws the box's tiles meanwhile, as the New strip's row does.
  const outbox = () => store.get('outbox', []);
  const setOutbox = (list) => { store.set('outbox', list); BoardUI.outboxChanged(); };
  const sendBox = (m) => `send:${m.sendId}`;
  // key's taps on their way to the board, a held one not yet among them.
  const queuedFor = (key) => outbox().filter((m) => m.key === key && !m.heldUntil);
  // The Start on a New strip ask (app-asks.js) is the one item-message tied to no card. It names the ask in its
  // fields.key, and one whose ask is still in the outbox, not sent, waits for that ask's Retry.
  const startsAsk = (m) => !m.key && m.kind === 'item-message';
  const askSends = (m) => `ask:${m.sendId}`;
  const awaitsAsk = (m) => startsAsk(m) && outbox().some((o) => m.fields.key === askSends(o));
  // What key sends next: its first tap that can go, with those after it while all are atOnce.
  function nextOf(key) {
    const queue = queuedFor(key).filter((m) => !m.failed && !awaitsAsk(m));
    const alone = queue.findIndex((m) => !m.atOnce);
    return queue.slice(0, alone < 0 ? queue.length : Math.max(alone, 1));
  }

  // [A removed chip turns red with an undo, and is sent as it goes](../../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
  // A held tap (heldUntil, in ms) is one the owner can still take back (app-chip-undo.js): nothing draws or sends it.
  // sendHeld lets those of ids go, in the thread from now; atOnce, as the owner leaves, sends them side by side in
  // requests that outlive the page. Each goes before the board draws the change, as a page being left is soon ended.
  function sendHeld(ids, { atOnce = false } = {}) {
    const goes = (m) => Boolean(m.heldUntil) && ids.includes(m.sendId);
    const keys = new Set(outbox().filter(goes).map((m) => m.key));
    if (!keys.size) return;
    const ts = new Date().toISOString();
    store.set('outbox', outbox().map((m) => {
      if (!goes(m)) return m;
      const { heldUntil, ...tap } = m;
      return { ...tap, ts, ...(atOnce ? { atOnce } : {}) };
    }));
    for (const key of keys) B.sendQueued(key);
    BoardUI.outboxChanged();
  }
  const dropHeld = (ids) => setOutbox(outbox().filter((m) => !(m.heldUntil && ids.includes(m.sendId))));
  const holdOn = (sendId, heldUntil) => setOutbox(outbox().map((m) => (m.sendId === sendId && m.heldUntil ? { ...m, heldUntil } : m)));
  // Lets go every held tap past its time, whose page is gone: one that is still open keeps its own ahead of the clock.
  // Any other is looked at again as its time comes.
  function sendLapsed() {
    const now = Date.now();
    const held = outbox().filter((m) => m.heldUntil);
    sendHeld(held.filter((m) => m.heldUntil <= now).map((m) => m.sendId));
    const later = held.filter((m) => m.heldUntil > now).map((m) => m.heldUntil);
    if (later.length) B.later(Math.min(...later) - now, sendLapsed);
  }

  const eventOf = (m) => m.kind || 'item-message';
  const bodyOf = (m) => ({ ...(m.key ? { key: m.key } : {}), ...(m.text || !m.kind || m.kind === 'ask' ? { text: m.text } : {}), ...(m.files.length ? { files: m.files } : {}), ...(m.intent ? { intent: m.intent } : {}), ...m.fields, ...(m.version ? { version: m.version } : {}), sendId: m.sendId });
  // Where an unsent tap is: not sent, waiting for the host while the board is offline (its load failed), else sending…,
  // a reconnect's included: it lasts under a second and the tap goes out the moment it is over.
  const pendingOf = (m) => (m.failed ? 'failed' : state.link === 'offline' ? 'held' : 'sending');

  B.outbox = { outbox, setOutbox, sendBox, queuedFor, startsAsk, askSends, nextOf, eventOf, bodyOf, pendingOf, sendLapsed };
  Object.assign(B, { sendHeld, dropHeld, holdOn });
});
