// The outbox's entries: where they are kept, which go next, and the held ones. app-threads.js draws and sends them.
// Load it after app-core.js and before app-threads.js.
globalThis.BoardView.part((B) => {
  const { store, state } = B;
  const BoardUI = globalThis.BoardUI;

  // docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md,
  // docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
  // The outbox: the taps of a card's reply box that the board hasn't recorded yet, in send order, kept in this browser
  // under the board's own keys, so a reload keeps them. Each is {sendId, key, kind?, text, files, intent?, fields?, ts,
  // heldUntil?, atOnce?, until?}, with what its tries leave on it (app-sends.js): kind is its event (item-message when
  // absent), fields the rest of its event's data (a Block's hold and for), until when a timed Block ends, for the page to
  // draw. The board records a sendId once (server.mjs), so a
  // resend never doubles a tap.
  // docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md: every tap the board records goes through it,
  // whatever the link. A tap tied to a card, its bump included, draws in its thread; one
  // tied to none, a New strip ask's Delete or edit, or a review's Post it or Skip, has no key and draws in the New strip
  // in its said words, its event's data in fields.
  // docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md: the New task box's sends go
  // through it too, kind ask with no key, and queue apart from every card's; the New strip draws them (unsentAsks).
  // docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md: a New task with files is
  // atomic, and so is a thread reply's (docs/adr/2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md).
  // Its files move, uploads still running, into its own box (sendBox, attach.js move), and uploads is that box
  // kept for a reload (attach.js saved); the send goes once every file is up, with them as its files, and an upload
  // that fails goes again with the send's next try. A reply's line draws the box's tiles meanwhile, as the New strip's row does.
  const outbox = () => store.get('outbox', []);
  const answers = () => store.get(BoardUI.ANSWER_OUTBOX, []);
  // The sends of both outboxes, the thread's and the questions sheet's answers, in the order written.
  const written = (lists) => lists.flat().sort((a, b) => a.ts.localeCompare(b.ts));
  // Keeps list as the outbox stored under name, and marks both over the two (marked).
  function keep(name, list) {
    const lists = { outbox: outbox(), [BoardUI.ANSWER_OUTBOX]: answers(), [name]: list };
    const behind = marked(written(Object.values(lists)));
    for (const [n, l] of Object.entries(lists)) store.set(n, l.map(({ behind: _, ...m }) => (behind.has(m.sendId) ? { ...m, behind: behind.get(m.sendId) } : m)));
  }
  const save = (list) => keep('outbox', list);
  const setOutbox = (list) => { save(list); BoardUI.outboxChanged(); };
  const sendBox = (m) => `send:${m.sendId}`;
  // key's taps on their way to the board, a held one not yet among them.
  const queuedFor = (key) => outbox().filter((m) => m.key === key && !m.heldUntil);
  // The Start on a New strip ask (app-asks.js) is the one item-message tied to no card. It names the ask in its
  // fields.key, as a Delete does by its id, and one whose ask is still in the outbox waits for that ask's send.
  const startsAsk = (m) => !m.key && m.kind === 'item-message';
  const askSends = (m) => `ask:${m.sendId}`;
  const isOnAsk = (m, ask) => ask.kind === 'ask' && ((m.kind === 'ask-withdrawn' && m.fields.id === ask.sendId) || (startsAsk(m) && m.fields.key === askSends(ask)));
  // What of its card a tap changes: two taps of the same part apply in order, as a bump and its undoing do. Any tap that
  // moves the card, or holds or clears it, changes its state, and a message changes none. A tag is one whatever its case.
  const PARTS = { 'card-bump': () => 'bump', 'card-unbump': () => 'bump', 'card-bell': () => 'bell', 'card-force': () => 'force','card-tag': (f) => `tag ${f.tag.toLowerCase()}`, 'tag-archive': (f) => `archive ${f.tag.toLowerCase()}`,
    'card-reviewer': (f) => `reviewer ${f.reviewer}`, 'card-relate': (f) => `relate ${f.other}`, 'card-block': (f) => (f.until === undefined ? `blocker ${f.dep}` : 'state') };
  const partOf = (m) => (m.intent === 'build' ? 'state' : !m.kind?.startsWith('card-') && m.kind !== 'tag-archive' ? null : PARTS[m.kind]?.(m.fields) ?? 'state');
  // [An old tap on a task never undoes a newer one](../../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
  // The name of what m sets, which the board keeps the time of its last change under (task-parts.mjs), or undefined for a
  // send that sets nothing, as a message. An archived tag is the board's, whichever task it was tapped on.
  function settingOf(m) {
    const part = m.key ? partOf(m) : null;
    return part === null ? undefined : m.kind === 'tag-archive' ? part : `${m.key} ${part}`;
  }
  // [A task's sends go in the order written](../../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
  // The sends before m in all, in the order written, that m goes only after: its ask, and each on its task that the board
  // has neither taken nor refused. One being taken back holds only a tap that needs it: of the same part, or, for a
  // message, a tap of the card's state, which a Start would read too late. Only what needs it holds a tap let go as the
  // owner leaves (atOnce), since nothing would send it later.
  function ahead(m, all) {
    const part = partOf(m);
    const needs = (o) => part !== null && (partOf(o) === part || (part === 'state' && partOf(o) === null));
    const before = all.slice(0, all.findIndex((o) => o.sendId === m.sendId)).filter((o) => !o.refused && !o.heldUntil);
    return before.filter((o) => isOnAsk(m, o) || (Boolean(m.key) && o.key === m.key && ((!o.back && !m.atOnce) || needs(o))));
  }
  const waits = (m) => ahead(m, written([outbox(), answers()])).length > 0;
  // [A send waiting behind a failed one reads retrying](../../docs/adr/2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
  // By sendId, each entry of all that waits for one that has failed a try, directly or through others that wait: the
  // sendId of the failed one, which it reads as (app-sends.js stateOf) and a tap on it tries (app-threads.js trySend).
  function marked(all) {
    const stuck = new Map(), behind = new Map();
    for (const m of all) {
      const own = !m.tries && !m.back && !m.refused && !m.heldUntil;
      const at = m.tries ? m.sendId : own ? ahead(m, all).map((o) => stuck.get(o.sendId)).find(Boolean) : undefined;
      if (at) stuck.set(m.sendId, at);
      if (at && !m.tries) behind.set(m.sendId, at);
    }
    return behind;
  }
  // What key sends next of its fresh taps (app-sends.js): the first, with those after it while all are atOnce.
  function nextOf(key, fresh) {
    const queue = queuedFor(key).filter(fresh);
    const alone = queue.findIndex((m) => !m.atOnce);
    return queue.slice(0, alone < 0 ? queue.length : Math.max(alone, 1));
  }

  // [A removed chip turns red with an undo, and is sent as it goes](../../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
  // A held tap (heldUntil, in ms) is one the owner can still take back (app-chip-undo.js): nothing draws or sends it.
  // sendHeld lets those of ids go, in the thread from now; atOnce, as the owner leaves, sends them side by side in
  // requests that outlive the page. Each goes before the board draws the change, as a page being left is soon ended. One
  // whose page was gone as its time came was made then, however much later this one lets it go.
  function sendHeld(ids, { atOnce = false } = {}) {
    const goes = (m) => Boolean(m.heldUntil) && ids.includes(m.sendId);
    const keys = new Set(outbox().filter(goes).map((m) => m.key));
    if (!keys.size) return;
    const now = Date.now(), ts = BoardUI.madeNow();
    save(outbox().map((m) => {
      if (!goes(m)) return m;
      const { heldUntil, ...tap } = m;
      return { ...tap, ts: heldUntil < now ? new Date(Math.max(heldUntil, Date.parse(m.ts))).toISOString() : ts,...(atOnce ? { atOnce } : {}) };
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
  // The board's check of whether it holds entry m, and one try at taking m back, for any outbox's entry: tap names what
  // it did, for one whose line alone the board kept.
  const heldUrl = (m) => B.site.url(`api/sent?id=${encodeURIComponent(m.sendId)}${m.key ? `&key=${encodeURIComponent(m.key)}` : ''}`);
  const takeBack = (m, tap, signal) => B.send('take-back', { send: m.sendId, ...(m.key ? { key: m.key } : {}), ...(tap ? { tap } : {}) }, null, { signal, made: m.backAt, setting: settingOf(m) });

  // Whether a send's line, its card's flag while the card is closed (ui-progress-bar.js outgoingWord), or the mark of
  // the folded lane its card is in (app-lanes.js laneMark), is on screen. What a shut fold holds keeps its box, so it
  // takes checkVisibility to say nothing shows it.
  const inView = (el) => {
    const at = el.getBoundingClientRect();
    return el.checkVisibility() && at.width > 0 && at.height > 0 && at.bottom > 0 && at.right > 0 && at.top < globalThis.innerHeight && at.left < globalThis.innerWidth;
  };
  const shown = (m) => !document.hidden && [...B.$$(`[data-send="${CSS.escape(m.sendId)}"], [data-try="${CSS.escape(m.sendId)}"], [data-lane-sends~="${CSS.escape(m.sendId)}"]${m.key ? `, details.item[data-key="${CSS.escape(m.key)}"] [data-not-sent]` : ''}`)].some(inView);
  // The clock every outbox of this board retries on.
  const clock = BoardUI.retryClock({ later: B.later, online: () => state.link === 'online', shown });
  B.on(document, 'visibilitychange', () => { if (document.hidden) clock.hide(); else clock.look(); });

  // [A read mark goes by the shared retries](../../docs/adr/2026-12-31-1113-a-read-mark-goes-by-the-shared-retries-and-one-rule-says-what-is-unread.md)
  // The read marks the board hasn't taken (app-core.js markRead): none, or one entry {sendId, ts, marks: {card key:
  // time}} holding the newest of each task, kept in this browser as the outbox is. Quiet: it draws nowhere, holds no
  // other send and waits for none.
  const unsentMarks = () => store.get('readMarks', []);
  const saveMarks = (list) => store.set('readMarks', list);
  // The marks of the try that is out, or the last one.
  let posted = {};
  const markSends = BoardUI.outboxSends({
    clock, quiet: true, entries: unsentMarks, save: saveMarks, next: (lane, fresh) => unsentMarks().filter(fresh), laneOf: () => 'read', alive: B.alive,
    async post({ marks }, signal) {
      posted = marks;
      const r = await fetch(B.site.url('api/read'), { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ marks }) });
      if (!r.ok) throw new Error(`answered ${r.status}`);
    },
    // The marks that joined the entry while its try was out go next.
    sent: (m) => sendRead(Object.fromEntries(Object.entries(m.marks).filter(([key, at]) => posted[key] !== at))),
    // Nothing draws it. It has no X, and its failures carry no refusal and say nothing of the link, so no other callback
    // of an outbox's is ever called.
    changed: () => {},
  });
  // Sends marks, {card key: time}, each only ever newer than the last one of its task.
  function sendRead(marks) {
    if (!Object.keys(marks).length) return;
    const [held] = unsentMarks();
    saveMarks([{ sendId: 'read', ts: new Date().toISOString(), ...held, marks: { ...held?.marks, ...marks } }]);
    markSends.flush('read');
  }
  // What an earlier page read and never sent reads as read here too.
  Object.assign(B.seen, unsentMarks()[0]?.marks);

  B.outbox = { outbox, setOutbox, keep, sendBox, queuedFor, startsAsk, isOnAsk, partOf, settingOf, waits, nextOf, eventOf, bodyOf, heldUrl, takeBack, shown, clock, sendLapsed, sendRead };
  Object.assign(B, { sendHeld, dropHeld, holdOn, resendReads: markSends.resume });
});
