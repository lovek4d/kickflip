// A card's thread on the board view: taking it from the board's sync or loading it, rendering it, and its reply box
// (docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md). Needs app-core.js, app-outbox.js and
// ui-patch.js.
BoardView.part((B) => {
  const { $, store, state, links } = B;
  const { BoardUI, BoardAttach } = /** @type {any} */ (globalThis);
  const { esc, setHTML, threadMessages, dropZone, sendButton, requestRow, requestOf, requestShown, requestBy, REQUEST_BUTTON, typedText, boxSkill, doneButton, doneTone, tapBusy, waitOn, stopAsk, tapOf, tapKind, BUTTON } = BoardUI;

  const thread = (key) => `<div class="thread" data-thread="${esc(key)}"><div class="muted small">Loading thread…</div></div>`;

  // docs/adr/2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md,
  // docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
  // docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md
  // docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
  // Every card's reply box sends with Reply (intent: 'reply'), the second button of its pair beside it on ⌥↵: a Todo
  // card's Start (intent: 'build'), its build action, while the card owes it, a quiet Cancel once it is staged or ready,
  // blocked or not (it takes the card back to discussing); an In
  // Progress card's Block, quiet, which opens the Block sheet, or Unblock, orange while the owner's block is on, quiet on a condition; an In Review
  // card's Done (ui-threads.js doneButton), in its tone; a Done card's Reopen, quiet. A card with no second button (one
  // not yet read from the board) has Reply alone. A pair wraps onto its own line under the row. Reply is orange while
  // a message clears the card's Action needed, as on a card the orchestrator stalled
  // (docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md).
  const replyTone = (item) => (BoardUI.resolvedByOf(item?.action) === BUTTON.reply ? 'resolves' : undefined);
  const laneSends = (item) => (item?.lane === 'todo' ? (BoardUI.startedOn(item) ? 'todo-started' : 'todo')
    : item?.lane === 'review' ? ['review', doneTone(item)].filter(Boolean).join(' ')
    : item?.lane === 'progress' ? (item.ownerBlock ? 'progress-blocked' : item.condition ? 'progress-until' : 'progress')
    : item?.lane === 'done' ? 'done' : 'one');
  const sendsOf = (item) => [laneSends(item), BoardUI.resolvedByOf(item?.action) === BUTTON.implement && 'implement-resolves', replyTone(item) && 'reply-resolves', item?.sending && `sending-${item.sending.join("-")}`].filter(Boolean).join(' ');
  const pair = (kind, html) => `<span class="send-actions" data-sends="${kind}">${html}</span>`;
  // docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md: each button here sends the box's text with its tap.
  const sends = (kind, item) => {
    const reply = sendButton('Reply', 0, ' data-intent="reply"', replyTone(item));
    // A second button is disabled (ui.js SENDING) while its tap, or one that moves the task, is on its way.
    const busy = (act) => (tapBusy(item, act) ? BoardUI.SENDING : '');
    const card = (label, act, cls = '') => sendButton(label, 1, `${cls ? ` class="${cls}"` : ''} data-confirm="${act}" data-key="${esc(item.key)}"${busy(act)}`);
    const second = kind.startsWith('todo-') ? card('Cancel', 'cancel')
      : kind.startsWith('todo') ? sendButton('Start', 1, ` class="build${kind.includes('implement-resolves') ? ' resolves' : ''}" data-intent="build"${busy('build')}`)
      : kind.startsWith('review') ? doneButton(item)
      : kind.startsWith('progress-blocked') ? card('Unblock', 'resume', 'unblock')
      : kind.startsWith('progress-until') ? card('Unblock', 'resume')
      : kind.startsWith('progress') ? card('Block', 'hold')
      : kind.startsWith('done') ? card('Reopen', 'reopen') : '';
    return second ? pair(kind, `${second}${reply}`) : `<span data-sends="${kind}">${reply}</span>`;
  };
  // The board, not the thread, decides the send buttons, so they follow each board load even when the thread is unchanged.
  function syncSends(el, key) {
    const at = el.querySelector('form [data-sends]');
    if (!at) return;
    const item = BoardUI.tapped(state.board?.items.filter((i) => i.key === key) || [], outbox())[0];
    const kind = sendsOf(item);
    if (at.dataset.sends !== kind) { at.insertAdjacentHTML('afterend', sends(kind, item)); at.remove(); }
    // The row is built once and a card moves lanes without a rebuild, so its words follow the card's lane here: hidden
    // outside New and Todo (threads.css), disabled while Start or its own request sends (ui.js SENDING).
    el.dataset.requestWords = requestShown(item) ? 'shown' : 'hidden';
    for (const b of el.querySelectorAll('.request-row button')) {
      b.disabled = tapBusy(item, requestOf(b));
    }
  }

  // Each open card's ui-threads.js threadMessages view. Opening a card marks it seen (app-core.js markSeen) before its
  // thread draws, so its unread messages start from its read mark from before it opened (B.seenBefore). A board left
  // and opened again in this page keeps them, so its open threads show what they showed.
  const kept = B.place?.threads;
  const moreTaps = new Map(kept?.moreTaps);
  const firstDrawn = new Map(kept?.firstDrawn);
  const topEdge = new Map(kept?.topEdge);
  B.keep(() => ({ threads: { moreTaps: [...moreTaps], firstDrawn: [...firstDrawn], topEdge: [...topEdge] } }));
  const seenAt = (key) => (B.seenBefore.has(key) ? B.seenBefore.get(key) : B.seen[key] || null);
  const newestTs = (msgs) => msgs.reduce((top, m) => [String(m.ts), m.reply?.at ? String(m.reply.at) : ''].reduce((a, b) => (b > a ? b : a), top), '');
  const viewOf = (key) => ({ seenAt: seenAt(key), more: moreTaps.get(key) || 0, upto: firstDrawn.get(key) || null, from: topEdge.get(key) || null });
  // Card key closed (app-cards.js cardClosed): its thread draws anew when it next opens.
  function forgetThread(key) {
    for (const byKey of [B.seenBefore, moreTaps, firstDrawn, topEdge]) byKey.delete(key);
    watching.get(key)?.observer.disconnect();
    watching.delete(key);
  }
  const showMore = (key) => {
    moreTaps.set(key, (moreTaps.get(key) || 0) + 1);
    B.holdBelow($(`[data-thread="${CSS.escape(key)}"]`), () => B.repaintThread(key));
  };
  B.on(B.root, 'click', (ev) => {
    const key = ev.target.closest('[data-thread-more]')?.closest('[data-thread]')?.dataset.thread;
    if (key != null) showMore(key);
  });

  // The outbox's entries (app-outbox.js), which this file draws, sends and takes back.
  const { outbox, setOutbox, sendBox, queuedFor, startsAsk, isOnAsk, partOf, settingOf, waits, nextOf, eventOf, bodyOf, heldUrl, takeBack, clock, sendLapsed } = B.outbox;
  const { stateOf, outboxSends } = BoardUI;
  // An entry's box as the drawing helpers read it (BoardUI.sentFiles), drawn from the box's files as they are now.
  const uploadsOf = (m) => ({ box: sendBox(m), list: BoardAttach.list(sendBox(m), B.site.root) });
  const typed = (m) => typedText({ skill: m.fields?.skill, text: m.text });
  // A card's sends draw in its thread, the New task box's in the New strip, which the board's first land draws when a
  // task is sent before it.
  const repaint = (key) => (key ? B.repaintThread(key) : state.board && B.renderNew(state.board));
  // The New strip's rows for the keyless taps of the outbox the board d doesn't hold yet (ui-cards.js newEntry); once
  // it holds an ask, matched by its sendId, the board's own row takes its place. A New task on its first try
  // has its Delete (withdraw), and after it its X. A Delete has no row: it marks its ask's (deletingIn). One sent with a
  // request reads its words (status), as the card it becomes reads them.
  function unsentAsks(d) {
    const have = new Set(d.items.map((it) => it.ask?.sendId).filter(Boolean));
    return queuedFor(undefined).filter((m) => !have.has(m.sendId) && m.kind !== 'ask-withdrawn' && !startsAsk(m))
      .map((m) => ({ id: m.sendId, sent: m.ts, text: m.said ?? typed(m), files: m.files, unsent: stateOf(m), task: m.kind === 'ask',
        ...(m.kind === 'ask' && m.fields?.request ? { status: requestBy('brief', m.fields.request)?.words } : {}),
        ...(m.kind === 'ask' && !m.tries && !m.back && !m.refused ?{ withdraw: true, quick: Boolean(m.fields?.quick) } : {}), ...(m.uploads ? { uploads: uploadsOf(m) } : {}) }));
  }
  // → where a New strip row's Start the board doesn't have yet is (app-sends.js stateOf), or null: the ask's own, else on a Ticket
  // created row the task's, a bare Start from anywhere on the page.
  function startingOf(e) {
    const m = outbox().find((o) => startsAsk(o) && o.fields.key === `ask:${e.id}`)
      || (e.made ? queuedFor(e.key).find((o) => o.intent === 'build' && !o.text && !o.files.length) : null);
    return m ? stateOf(m) : null;
  }
  // docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
  // The asks whose Delete the board has, by ask id: each reads deleting… until the board d no longer lists it as new,
  // so its trash never comes back in between. → the New strip's ask id → {sendId?, state} of its Delete, where it is
  // while the outbox holds it, or null.
  const withdrawn = new Set();
  const withdrawalOf = (id) => outbox().find((o) => o.kind === 'ask-withdrawn' && o.fields.id === id);
  function deletingIn(d) {
    const listed = new Set(d.items.filter((it) => it.isNew).map((it) => it.ask.eventId));
    for (const id of withdrawn) if (!listed.has(id)) withdrawn.delete(id);
    return (id) => {
      const m = withdrawalOf(id);
      return m ? stateOf(m) : withdrawn.has(id) ? { state: 'sending' } : null;
    };
  }
  // The files of each send in the outbox whose box is empty here go back in it (attach.js restore), as a reload or
  // another tab left them: as the view mounts, so its line draws them with the board out of reach too, and before a resend.
  function boxesBack() {
    for (const m of outbox()) if (m.uploads && !BoardAttach.list(sendBox(m), B.site.root).length) BoardAttach.restore(sendBox(m), m.uploads, B.site.root);
  }
  boxesBack();
  // A New task's box changing, an upload's progress, its end or an X on a failed file, repaints its row and keeps the
  // box for a reload. One refused for a file that can never go up sends again once that file is off it.
  B.atUnmount(BoardAttach.onChange((id) => {
    const m = outbox().find((o) => o.uploads && sendBox(o) === id);
    if (!m) return;
    const uploads = BoardAttach.saved(id, B.site.root);
    if (JSON.stringify(uploads) !== JSON.stringify(m.uploads)) setOutbox(outbox().map((o) => (o.sendId === m.sendId ? { ...o, uploads } : o)));
    if (m.refused && !BoardAttach.list(id, B.site.root).some((f) => f.final)) outgoing.mend(m.sendId);
    repaint(m.key);
  }));
  // The words of the line tap m writes (ui-requests.js TAPS), a task it names by its ref, or null for one with none.
  function lineWords(m) {
    const { line, sending, of } = tapOf(m);
    if (!line) return null;
    const named = of?.key ? of.ref || state.board?.items.find((i) => i.key === of.key)?.ref || of.key : of;
    return [sending ?? BoardUI.LINES[line].words, named].filter(Boolean).join(' ');
  }
  // What a tap draws until the board's own line takes its place: with text or files the owner's message with the tap in
  // its footer (status), else the tap's status line (words). waits: whether a session picks the board's line up, so it
  // reads waiting… once the board has it. A Merge's line is the board's on a held card; on a card with a PR its own
  // words stand until a thread load after the answer.
  function drawnAs(m) {
    const { footer, waits } = tapOf(m);
    if (m.text || m.files.length || m.uploads || m.fields?.skill) return { status: footer, waits: !m.fields?.skill };
    return { words: lineWords(m), waits };
  }
  // [A tap's message names the tap it came with](../../docs/adr/2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)
  // Tap m without its text and files once its card's thread holds them as the message saidWith it, timed no earlier than
  // that message, so its line stays below; else m as it is.
  const unsaid = (m) => {
    const said = (state.threadCache.get(m.key) || []).find((x) => !x.request && x.saidWith === m.sendId);
    return said ? { ...m, text: '', files: [], ts: said.ts > m.ts ? said.ts : m.ts } : m;
  };
  // landed: the board has it and the thread hasn't loaded its own line yet. One being taken back draws whole, as the
  // board's lines of it don't draw meanwhile (renderThread).
  const unsent = (tap, landed = false) => {
    const m = tap.back ? tap : unsaid(tap);
    const { words, status, waits } = drawnAs(m);
    const where = landed ? { sendId: m.sendId, state: waits ? 'waiting' : null } : stateOf(m);
    return words ? { ts: m.ts, who: 'love', kind: 'command', request: true, mark: words, text: words, ...where }
      : { ts: m.ts, who: 'love', kind: 'item-message', text: typed(m), files: m.files, ...(m.uploads ? { uploads: uploadsOf(m) } : {}), ...(status ? { status } : {}), ...where };
  };
  // [A send waiting behind a failed one reads retrying](../../docs/adr/2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
  // The line the board writes under the message of a tap with words (tap-plan.mjs): a text box tap's own
  // (board/tap-say.mjs), and a Start's on a Todo card.
  const actionOf = (m) => (tapOf(m).box || (m.intent === 'build' && state.board?.items.find((i) => i.key === m.key)?.lane === 'todo') ? lineWords(m) : null);
  // Tap m's lines in its thread: one, or its message and its action's line as a pair while the board has neither.
  function linesOf(m, landed = false) {
    const said = unsent(m, landed);
    const words = said.kind === 'item-message' && actionOf(m);
    if (!words) return [said];
    const half = (pair) => (landed ? {} : { pair, undo: BoardUI.sendWords(m) });
    const where = landed ? { sendId: m.sendId } : stateOf(m);
    return [{ ...said, ...half('message') }, { ts: said.ts, who: 'love', kind: 'command', request: true, mark: words, text: words, ...where, ...half('line') }];
  }
  // The taps the board has recorded whose thread hasn't loaded since, by sendId: {m, at}, at the thread load count when
  // the board answered. The board's line carries the tap's sendId, so a thread holding it takes the tap's place at once,
  // whichever load it came from; a tap whose line has no sendId waits for a load started after the answer.
  // An answer from the questions sheet lands here too, as {m, line, at}, line its answer line reading waiting….
  const landed = new Map();
  const landedFor = (key, have) => [...landed.values()].filter((l) => l.m.key === key && !have.has(l.m.sendId)).flatMap((l) => l.line || linesOf(l.m, true));
  // docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
  // The questions sheet's answer outbox (app-questions-sheet.js): each answer set to a card's questions is that card's one
  // answer line, in the board's words, its answers' files as tiles from each answer's box, until the board's own line,
  // carrying its sendId, takes its place.
  const answersFor = (key) => store.get(BoardUI.ANSWER_OUTBOX, []).filter((m) => m.key === key);
  // A question's request in that outbox reads as the card's own request line, its words (BoardUI.requestWords) the
  // board's from the tap, so the board's line takes its place with nothing changing.
  const requestLine = (m, landed) => unsent({ ...m, kind: m.request.kind, files: [], fields: {} }, landed);
  const answerUploads = (m) => Object.keys(m.uploads).map((id) => ({ box: BoardUI.answerBox(m.sendId, id), list: BoardAttach.list(BoardUI.answerBox(m.sendId, id), B.site.root) }));
  const answerLine = (m, landed = false) => m.request ? requestLine(m, landed) : ({ ts: m.ts, who: 'love', via: 'questions', kind: 'owner-answer', text: m.text, files: m.answers.flatMap((a) => a.files || []), ...(m.uploads ? { uploads: answerUploads(m) } : {}), status: 'answers submitted', ...(landed ? { sendId: m.sendId, state: 'waiting' } : stateOf(m)) });
  // After answer m changed in the outbox, its card's thread draws it; sent, the thread loads with the board's line,
  // the answer reading waiting… until then. gone, it left by its X (leftBoard).
  function answerChanged(m, { sent = false, gone = false, why = null }) {
    if (gone) leftBoard(m, why);
    if (!m.key) return;
    // A send of the thread's may have waited for it.
    outgoing.flush(m.key);
    if (sent && !(state.threadCache.get(m.key) || []).some((x) => x.sendId === m.sendId)) landed.set(m.sendId, { m, line: answerLine(m, true), at: seq });
    B.repaintThread(m.key);
    if (sent) loadThread(m.key, { force: true });
  }
  // Why each send stays whose X came too late, by sendId, which the board's own line of it reads.
  const stays = new Map();
  // The board's lines of key's thread, as the page draws them: without those of a send being taken back, whose own line
  // says so.
  function boardLines(key, msgs) {
    const leaving = new Set([...queuedFor(key), ...answersFor(key)].filter((m) => m.back).map((m) => m.sendId));
    return msgs.filter((m) => !leaving.has(m.sendId) && !leaving.has(m.saidWith)).map((m) => (stays.has(m.sendId) ? { ...m, stays: stays.get(m.sendId) } : m));
  }

  function renderThread(key, held) {
    const msgs = boardLines(key, held);
    const el = $(`[data-thread="${CSS.escape(key)}"]`);
    if (!el) return;
    syncSends(el, key);
    if (!firstDrawn.has(key) && msgs.length) firstDrawn.set(key, newestTs(msgs));
    // The window's top edge is fixed when the card first draws, so a hidden message never pulls an older one in.
    if (!topEdge.has(key) && msgs.length) topEdge.set(key, BoardUI.threadFrom(msgs, viewOf(key)) || '');
    const view = viewOf(key);
    // The landed taps and then the outbox's follow everything the board has, in the order they were sent.
    const have = new Set(msgs.map((m) => m.sendId).filter(Boolean));
    const lines = [...msgs, ...landedFor(key, have), ...[...answersFor(key).map((m) => answerLine(m)), ...queuedFor(key).flatMap((m) => linesOf(m)), ...solo.filter((m) => m.key === key && !tapOf(m).solo.on).map((m) => unsent(m))].filter((m) => !have.has(m.sendId)).sort((a, b) => a.ts.localeCompare(b.ts))];
    // The lanes of the cards its rings name are in it, so one of them moving repaints the thread and no other card does.
    const ctx = links(key);
    markTaps(key, el);
    const asOf = openedAt.get(key) ?? null;
    const sig = JSON.stringify([lines, view, BoardUI.ringLanes(JSON.parse(el.dataset.rings || '[]'), ctx), asOf]);
    // A thread as it was drawn before its card closed has no watcher, which closing dropped.
    if (el.dataset.sig === sig) { if (!watching.has(key)) watchUnread(key, el); return; }
    // The reply form is built once per card, so a refresh never drops what is being typed.
    if (!el.querySelector('.msgs')) {
      // Its draft lives on the board server (drafts.js), under the box's composer id.
      const draft = B.drafts.text('item:' + key);
      // The row: the request words, with the attach at their right, and the send buttons
      // (docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md).
      el.innerHTML = `<div class="msgs"></div><form data-reply="${esc(key)}" data-composer="item:${esc(key)}">${dropZone(`<textarea rows="2" maxlength="${BoardDraftBox.CAP}" placeholder="${esc(PLACEHOLDER)}">${esc(draft)}</textarea>`)}
        <div class="pending-files" data-files></div>
        <div class="row">${requestRow(key)}${sends('one')}</div></form>`;
      BoardAttach.paint('item:' + key, B.site.root);
    }
    syncSends(el, key);
    const html = (asOf ? `<p class="muted small">${BoardUI.asOf(asOf)}</p>` : '') + threadMessages(lines, ctx, { ...view, named: true });
    const rings = BoardUI.ringKeys(html);
    el.dataset.rings = JSON.stringify(rings);
    el.dataset.sig = JSON.stringify([lines, view, BoardUI.ringLanes(rings, ctx), asOf]);
    B.steady(() => setHTML(el.querySelector('.msgs'), html));
    markTaps(key, el);
    B.flashChanged?.(el);
    B.signQuotes?.(key, el);
    watchUnread(key, el);
  }

  // An open thread's unread lines (ui-threads.js threadMessages data-unread) read as read once each has shown fully on
  // screen, the page visible and the owner not away, and the card's mark moves up to the newest line whose older
  // unread lines have all shown (BoardUI.readMark). A line taller than the room it is read in (app-core.js screen: the
  // board's column on a desktop) shows once it fills it, short at most by the 1% of its height visibility is told in.
  const watching = new Map();
  const FULL = Array.from({ length: 101 }, (_, i) => i / 100);
  function fills(e) {
    if (e.intersectionRatio >= 0.99) return true;
    if (!e.rootBounds) return false;
    const { top, bottom } = B.screen();
    return e.intersectionRect.height >= Math.min(bottom - top, e.rootBounds.height) - e.boundingClientRect.height / 100 - 1;
  }
  function watchUnread(key, el) {
    const lines = [...el.querySelectorAll('[data-unread]')];
    let w = watching.get(key);
    if (!w) {
      w = { shown: new Set(), inView: new Set(), observer: null };
      w.observer = new IntersectionObserver((entries) => {
        for (const e of entries) (fills(e) ? w.inView.add(e.target.dataset.unread) : w.inView.delete(e.target.dataset.unread));
        settle(key);
      }, { threshold: FULL });
      watching.set(key, w);
    }
    w.observer.disconnect();
    w.inView.clear();
    for (const l of lines) w.observer.observe(l);
    settle(key);
  }
  function settle(key) {
    const w = watching.get(key);
    const el = $(`[data-thread="${CSS.escape(key)}"]`);
    if (!w || !el) return;
    const eyes = { visible: document.visibilityState === 'visible', away: Boolean(B.away?.()) };
    w.shown = BoardUI.shownNow(w.shown, w.inView, eyes);
    const before = B.seen[key];
    const stamps = BoardUI.unreadStamps(state.threadCache.get(key) || [], before || '');
    B.markRead([[key, BoardUI.readMark(stamps, w.shown)]]);
    if (B.seen[key] !== before) B.render();
  }
  B.on(document, 'visibilitychange', () => { for (const key of watching.keys()) settle(key); });
  B.tick(() => { for (const key of watching.keys()) settle(key); });

  // docs/adr/2026-11-05-0430-the-eye-and-fire-send-their-request-at-once.md
  // The composer's Visual asks for a visual, its Grill for a grill and its Prototype for prototypes: a tap sends the
  // request at once, with whatever is typed. Nothing typed sends the bare request
  // ([Any agent delivers a page, and Visual asks the orchestrator to show it](../../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)).
  const PLACEHOLDER = 'Reply in this thread…';
  // The board's skills and their descriptions (GET /api/skills), which the skill menu lists (skill-menu.js), and their
  // names alone, one of which /name at the start of a box runs (ui.js boxSkill).
  // Out of reach, they are the last answer this device had (shell.js).
  B.describedSkills = () => BoardUI.pageCopy.answer(B.site.url('api/skills'), document.documentElement.dataset.shape);
  B.skills = async () => (await B.describedSkills()).skills;

  // docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: every card's thread rides the board's sync, so the page
  // holds them all (state.threadCache, saved with the board's copy) and opening a card loads nothing. A board patch's
  // threads go in through takeThreads; a whole board carries none, so the sync brings them (threadsFill). loadThread loads one
  // thread: a card the cache doesn't hold (a Done page loaded later, a first load still filling), a thread a patch
  // couldn't line up, and a forced reload after a send.
  // A load while one for the same thread runs shares it, so a card the page inserts open isn't fetched twice; force
  // starts a new one. from is a load already started (app.html BoardBoot). A response older than the one shown is
  // dropped. A failed load keeps the previous render.
  // docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md: after is the board load
  // fetched beside it, which settles once its board has landed; the thread draws then, so a line and the card change it
  // tells of (Created ticket and the header's ticket badge) show in one update.
  const inflight = new Map();
  const shown = new Map();
  // By key, the shown number of the last thread a board patch brought (takeThreads).
  const patched = new Map();
  let seq = 0;
  function loadThread(key, { force = false, from = null, after = null } = {}) {
    if (!force && inflight.has(key)) return inflight.get(key);
    const n = ++seq;
    const p = (from || fetch(B.site.url('api/thread?key=' + encodeURIComponent(key)), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`thread ${r.status}`)))))
      .then((msgs) => (after ? after.then(() => msgs) : msgs))
      .then((msgs) => {
        if ((shown.get(key) || 0) > n) return;
        hold(key, msgs, n);
        renderThread(key, msgs);
        B.checkShown();
        // Its card's footer reads where the owner's messages in it are (ui-snapshot.js outgoing).
        BoardUI.outboxChanged();
        B.saveCopyLater?.();
        B.keepOpened(key, msgs);
      })
      .catch(() => { if (!state.threadCache.has(key)) return drawOpened(key); })
      .finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
    inflight.set(key, p);
    return p;
  }

  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  // By key, when the thread drawn of a task off the board was read, where that is the copy kept as it was last opened. A
  // task with none has one line in its place, and either loads as the board comes back.
  const openedAt = new Map();
  async function drawOpened(key) {
    const copy = await B.openedCopy(key);
    if (!B.alive() || state.threadCache.has(key)) return;
    openedAt.set(key, copy?.at ?? null);
    if (copy) {
      state.threadCache.set(key, copy.msgs);
      renderThread(key, copy.msgs);
      return;
    }
    const el = $(`[data-thread="${CSS.escape(key)}"]`);
    if (el && state.link !== 'online') el.innerHTML = `<div class="muted small">${BoardUI.onceOnline('This thread')}</div>`;
  }

  // key's thread into the cache as its nth answer, with the taps it shows out of the landed ones and the outbox.
  function hold(key, msgs, n) {
    shown.set(key, n);
    const have = new Set(msgs.map((m) => m.sendId).filter(Boolean));
    for (const [sendId, l] of landed) if (l.m.key === key && (have.has(sendId) || l.at < n)) landed.delete(sendId);
    state.threadCache.set(key, msgs);
    openedAt.delete(key);
    B.refreshPage(key);
    heldSends(have);
  }

  // A board patch's threads (ui-patch.js threadPatch) into the cache, before the board they came with draws them; a
  // thread the cache can't line up with its lines loads whole.
  function takeThreads(threads) {
    const { set, stale } = BoardUI.threadPatch(state.threadCache, threads);
    for (const [key, msgs] of set) {
      const n = ++seq;
      patched.set(key, n);
      hold(key, msgs, n);
    }
    for (const key of stale) loadThread(key, { force: true });
  }

  // docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a retrying send
  // whose sendId a thread turns out to hold (have) reached the board after all (app-sends.js held).
  // A questions sheet's answer set the same; a New task's, by its ask (heldAsks).
  function heldSends(have) {
    outgoing.held(have);
    soloTaps.held(have);
    B.answerSends.held(have);
  }
  // The same for a retrying New task the board d lists by its ask's sendId.
  const heldAsks = (d) => heldSends(new Set(d.items.map((it) => it.ask?.sendId).filter(Boolean)));

  // Called as a sync answer is asked for (app-snapshot.js fillBoard): → a function that takes the answer's threads into
  // the cache, leaving each one a patch or a load has brought since.
  function threadsFill() {
    const n = ++seq;
    return (threads) => {
      for (const [key, msgs] of Object.entries(threads)) {
        if ((shown.get(key) || 0) > n) continue;
        hold(key, msgs, n);
        if (state.openItems.has(key)) renderThread(key, msgs);
      }
      B.checkShown();
      BoardUI.outboxChanged();
    };
  }

  // [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
  // Each card's sends go in order (app-sends.js outboxSends): each leaves the outbox once the board has it, and the
  // thread loads with it in place while the next one goes. Its card draws as a tap leaves it from the start
  // (ui-snapshot.js tapped), the box's send buttons with it. The New task box's asks (no key) go the same way; the board their answer lands holds
  // each one's own New strip row.
  // patchedAt: by sendId, the last thread patch of its card when a send's try went.
  const patchedAt = new Map();
  // The sendIds of the taps the board dropped, as what each sets was changed since, so their lines go.
  const dropped = new Set();
  const wiring = {
    clock, laneOf: (m) => m.key, heldUrl, alive: B.alive, unreachable: () => B.linkDown(), sent, gone, refused,
    // An answer may have waited for it.
    changed: (m) => { repaint(m.key); B.answerSends.flush('answers'); },
    async post(m, signal) {
      patchedAt.set(m.sendId, patched.get(m.key));
      const send = () => B.send(eventOf(m), bodyOf(m), null, { signal, keepalive: Boolean(m.atOnce && !m.tries), made: m.ts, setting: settingOf(m) });
      const out = await (m.key ? B.sentHere(m.key, send) : send());
      if (out?.already) dropped.add(m.sendId);
    },
    takeBack: (m, signal) => takeBack(m, { kind: eventOf(m), ...bodyOf(m) }, signal),
  };
  const outgoing = outboxSends({ ...wiring, entries: outbox, save: setOutbox, next: nextOf, waits, ready: (m) => (m.uploads ? filesUp(m) : null) });
  // [A change sent again runs once and never undoes a newer one](../../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
  // The taps on their way that this page alone holds, so a reload never sends one again (ui-requests.js TAPS' solo).
  let solo = [];
  // By sendId, what hears whether each one went.
  const waiting = new Map();
  const ended = (m, ok) => { waiting.get(m.sendId)?.(ok); waiting.delete(m.sendId); };
  // A Build or Kill, which goes to the hub (board/build-taps.mjs). A Kill the hub did nothing with, its build over or
  // replaced, writes no line, so the page's goes too.
  async function postBuild(m, signal) {
    const kill = m.kind === 'kill';
    const r = await fetch(B.site.url(kill ? 'api/try/kill' : 'api/try'), { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-kickflip-send': m.sendId }, body: JSON.stringify({ key: m.key, ...(kill && { build: m.fields.build }) }) })
      .catch((e) => { throw Object.assign(e, { unreachable: true }); });
    const out = await r.json().catch(() => null);
    if (!r.ok || !out) throw Object.assign(new Error(out?.error || `answered ${r.status}`), { status: r.status, reason: out?.error });
    if (out.status === 'gone') dropped.add(m.sendId);
  }
  const soloTaps = outboxSends({ ...wiring, entries: () => solo, save: (list) => { solo = list; BoardUI.outboxChanged(); }, next: (key, fresh) => solo.filter((m) => m.key === key && fresh(m)),
    post: (m, signal) => (tapOf(m).solo.part === 'build' ? postBuild : wiring.post)(m, signal),
    // A Kill that did nothing ends as one that never went, so its button is free again.
    sent(m) { const went = m.kind !== 'kill' || !dropped.has(m.sendId); sent(m); ended(m, went); },
    gone(m, why) { gone(m, why); ended(m, false); },
    // A tap with a line keeps it, reading why; any other goes, its button free again.
    refused(m, why) {
      if (tapOf(m).solo.on) {
        solo = solo.filter((o) => o.sendId !== m.sendId);
        B.toast(`Not sent: ${why}`);
        loadThread(m.key, { force: true });
      } else refused(m, why);
      ended(m, false);
    } });
  // → a promise of whether the tap went, which it may do long after
  function soloTap(key, kind, fields = {}) {
    const { part } = tapOf({ kind: tapKind(kind) }).solo;
    for (const o of solo) if (o.key === key && tapOf(o).solo.part === part && o.fields.id === fields.id) soloTaps.dismiss(o.sendId);
    const m = { sendId: newSendId(), key, kind, text: '', files: [], fields, ts: new Date().toISOString() };
    const went = new Promise((resolve) => { waiting.set(m.sendId, resolve); });
    solo = [...solo, m];
    soloTaps.flush(key);
    repaint(key);
    return went;
  }
  // Draws key's taps with no line on their buttons in its thread, el: each pulses, red once a try failed, when a tap on it tries now.
  function markTaps(key, el) {
    for (const b of el.querySelectorAll('button[data-send]')) {
      b.classList.remove('trying');
      b.classList.remove('retrying');
      for (const name of ['data-send', 'data-try', 'aria-label', 'title']) b.removeAttribute(name);
    }
    for (const m of solo) {
      const { on } = tapOf(m).solo;
      const b = on && m.key === key && !m.back && el.querySelector(`button[${on}${m.fields.id ? `="${CSS.escape(m.fields.id)}"` : ''}]`);
      if (!b) continue;
      const mark = { ...stateOf(m), words: BoardUI.sendWords(m) };
      for (const name of BoardUI.markClass(mark).split(' ')) b.classList.add(name);
      for (const [name, value] of Object.entries(BoardUI.markAttrs(mark))) b.setAttribute(name, value);
    }
  }
  // m with its files, once every one is up and its box is empty.
  async function filesUp(m) {
    const box = sendBox(m);
    await BoardUI.filesUp([box], B.site.root, m.tries);
    const files = BoardAttach.files(box, B.site.root);
    setOutbox(outbox().map((o) => { if (o.sendId !== m.sendId) return o; const { uploads, ...rest } = o; return { ...rest, files }; }));
    BoardAttach.clear(box, B.site.root);
    repaint(m.key);
    const { uploads, ...rest } = m;
    return { ...rest, files };
  }
  function sent(m) {
    const was = patchedAt.get(m.sendId);
    patchedAt.delete(m.sendId);
    if (m.kind === 'ask-withdrawn') withdrawn.add(m.fields.id);
    if (m.draft) BoardUI.formDrafts.empty(m.draft);
    if (!m.key) return;
    // The send's answer, a board built after the board recorded the tap, patched in its thread with the board's own
    // line in it unless the thread couldn't line up; until then the tap shows as landed.
    if (!dropped.delete(m.sendId) && patched.get(m.key) === was && !tapOf(m).solo?.on) landed.set(m.sendId, { m, at: seq });
    if (tapOf(m).line) B.syncSends(m.key);
    loadThread(m.key, { force: true });
  }
  // What the board won't take reads why on its own line, and in a toast when that isn't on screen.
  function refused(m, why) { if (!B.outbox.shown(m)) B.toast(`Not sent: ${why}`); }
  // m left by its X. A message's words and files go back in its card's box, and a New task's in the New task box, opened
  // (new-task.js reopenAsk), its Delete and Start going with it.
  function gone(m, why) {
    if (!why && m.kind === 'ask') {
      setOutbox(outbox().filter((o) => !isOnAsk(o, m)));
      B.reopenAsk(m);
    } else if (!why && m.key) boxBack(m.refused ? unsaid(m) : m);
    leftBoard(m, why);
  }
  // m left an outbox by its X: its lines leave its thread, or, with why, stay and say so, as the board had already acted
  // on it.
  function leftBoard(m, why) {
    if (why) {
      stays.set(m.sendId, why);
      if (!m.key || !B.outbox.shown(m)) B.toast(`Already ${why}, stays`);
    }
    if (!m.key) return;
    if (!why && state.threadCache.has(m.key)) state.threadCache.set(m.key, state.threadCache.get(m.key).filter((x) => m.refused || (x.sendId !== m.sendId && x.saidWith !== m.sendId)));
    loadThread(m.key, { force: true });
  }
  // A dropped message's text goes back in its card's box, before whatever is typed there, and its files with it.
  function boxBack(m) {
    if (!typed(m) && !m.files.length && !m.uploads) return;
    const id = 'item:' + m.key;
    const ta = $(`form[data-reply="${CSS.escape(m.key)}"] textarea`);
    B.drafts.put(id, [typed(m), ta?.value ?? B.drafts.text(id)].filter(Boolean).join('\n\n'));
    const attach = BoardAttach;
    if (m.uploads) attach.move(sendBox(m), id, B.site.root);
    else if (m.files.length) attach.restore(id, m.files, B.site.root);
  }
  const newSendId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  // A tap goes into the outbox and shows at once, and its button is free for the next. attached names a composer whose
  // files the tap takes into its own box, to send once they are all up.
  // A tap keeps the version of the card it was drawn on (domain.mjs version), which the board checks the card against.
  // said: a keyless tap's words in the New strip. until: when a timed Block ends. heldUntil: when a tap the owner can
  // still take back goes by itself (app-outbox.js sendLapsed), should the page never send it. The card's refused taps of
  // the same part, whose reason this one answers, go; one with words of the owner's stays till its X. → the tap's sendId
  /** @param {string | undefined} key @param {{kind?: string, text?: string, files?: any[], intent?: string | null, fields?: any, attached?: string, said?: string, until?: string, heldUntil?: number, draft?: any}} [tap] */
  function enqueue(key, { kind, text = '', files = [], intent, fields, attached, said, until, heldUntil, draft } = {}) {
    const version = key && state.board?.items.find((i) => i.key === key)?.version;
    const m = { sendId: newSendId(), key, ...(kind ? { kind: tapKind(kind) } : {}), text, files, ...(intent ? { intent } : {}), ...(fields ? { fields } : {}), ...(said ? { said } : {}), ...(until ? { until } : {}), ...(version ? { version } : {}), ...(heldUntil ? { heldUntil } : {}), ...(draft ? { draft } : {}), ts: BoardUI.madeNow() };
    if (attached) {
      BoardAttach.move(attached, sendBox(m), B.site.root);
      m.uploads = BoardAttach.saved(sendBox(m), B.site.root);
    }
    const part = key ? partOf(m) : null;
    const answered = (o) => part !== null && o.refused && o.key === key && partOf(o) === part && !typed(o) && !o.files.length && !o.uploads;
    B.drawTap(key, () => setOutbox([...outbox().filter((o) => !answered(o)), m]));
    if (!heldUntil) sendQueued(key);
    return m.sendId;
  }
  // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
  // The owner's tap on what goes on or off, a bump, a bell, a tag or a reviewer: one still on its way is taken back, as
  // the board may have it already, and any other sends tap, the other way.
  function flip(key, tap) {
    const last = queuedFor(key).findLast((m) => !m.refused && partOf(m) === partOf(tap));
    if (last && !last.back) B.drawTap(key, () => outgoing.dismiss(last.sendId)); else enqueue(key, tap);
  }
  // Sends before it draws: a page being left is ended soon after its pagehide starts.
  function sendQueued(key) {
    outgoing.flush(key);
    repaint(key);
  }
  // Whatever a reload left in the outbox goes out again, once the board first lands (app.js land).
  function resendOutbox() {
    boxesBack();
    outgoing.resume();
    for (const key of new Set(outbox().map((m) => m.key))) repaint(key);
    sendLapsed();
  }
  // The board coming back in reach (app-header.js setLink) sends everything that retries, the questions sheet's answers and
  // the drafts too.
  const linkChanged = () => {
    if (state.link !== 'online') return;
    clock.all();
    BoardUI.draftSends.again();
    for (const key of openedAt.keys()) if (state.openItems.has(key)) loadThread(key, { force: true });
  };

  // The red word on an open card (ui-cards.js) scrolls to the send it is about instead of folding the card; on a closed
  // card the tap opens it, and its thread draws the message.
  B.on(B.root, 'click', (ev) => {
    const card = ev.target.closest('[data-not-sent]')?.closest('details.item[open]');
    if (!card) return;
    ev.preventDefault();
    const send = card.querySelector('[data-thread] :is([data-try], [data-unsend])');
    if (send) B.scrollInto(send, { block: 'center' });
  });

  // A tap on a retrying send's red mark, in a thread, the New strip or on its card, tries it at once, and its X takes it
  // back; on a card's title it leaves the card open or shut.
  const tryMark = (ev) => {
    const mark = ev.target.closest?.('[data-try], [data-unsend]');
    return mark?.closest('details.item, [data-thread], #newStrip') ? mark : null;
  };
  B.on(B.root, 'keydown', (ev) => {
    const mark = (ev.key === 'Enter' || ev.key === ' ') && tryMark(ev);
    if (!mark || mark.matches('button')) return;
    ev.preventDefault();
    mark.click();
  });
  const outboxOf = (sendId) => (solo.some((m) => m.sendId === sendId) ? soloTaps : outbox().some((m) => m.sendId === sendId) ? outgoing : B.answerSends);
  // A tap on the red mark of the send sendId, in whichever outbox: one that waits behind a failed send tries that one.
  function trySend(sendId) {
    const at = [...outbox(), ...store.get(BoardUI.ANSWER_OUTBOX, [])].find((m) => m.sendId === sendId)?.behind ?? sendId;
    outboxOf(at).tryNow(at);
  }
  B.on(B.root, 'click', (ev) => {
    const b = tryMark(ev);
    if (!b) return;
    ev.preventDefault();
    const sendId = b.dataset.try || b.dataset.unsend;
    if (b.dataset.try) trySend(sendId); else B.drawTap(outbox().find((m) => m.sendId === sendId)?.key, () => outboxOf(sendId).dismiss(sendId));
  });

  // Sends the composer's draft through the outbox, as a request when flag names one, as a skill's run when its words
  // start with /name (ui.js boxSkill, whose check alone holds the button), else as a message with the button's intent.
  async function post(f, flag, button) {
    const ta = f.querySelector('textarea');
    const skill = flag ? null : await boxSkill(button, ta.value, B.skills, B.toast);
    if (skill === undefined || !B.alive()) return;
    const id = f.dataset.composer;
    // Leaving the box would draw it another device's words before these are read.
    const release = B.drafts.keepShown(id);
    try {
      ta.blur();
      const text = skill ? skill.text : ta.value.trim();
      const attached = hasFiles(id);
      // An empty box still sends Start, the card's build action: the board server stages the card for the
      // orchestrator's review (docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md).
      const intent = flag || skill ? null : button.dataset.intent || null;
      if (!flag && !skill && !text && !attached && intent !== 'build') return;
      const key = f.dataset.reply;
      const asked = await B.askFirst(B.cardOf(key), { start: intent === 'build', flag, skill: skill?.skill });
      if (!asked) return;
      const fields = { ...(skill && { skill: skill.skill }), ...asked };
      await B.drafts.send(id, ta, () => $(`form[data-reply="${CSS.escape(key)}"] textarea`),
        async () => enqueue(key, { ...(flag ? { kind: requestBy('flag', flag).event } : skill ? { kind: 'skill-run' } : {}), ...(Object.keys(fields).length && { fields }), text,...(attached ? { attached: id } : {}), ...(intent ? { intent } : {}) }));
    } finally { release(); }
  }
  // docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
  // A card tap from the thread box, a Block, Unblock, Done, Reopen or Cancel: what the box holds goes with it in one
  // outbox entry, and the box empties as Reply's does; an empty box sends the tap alone. The row above the thread has no
  // box, so its taps pass none. spent: the tap's own fields hold the box's text (a condition, app-cards.js), so the box
  // empties and only its files go along.
  const hasFiles = (id) => BoardAttach.list(id, B.site.root).length > 0;
  async function tapFromBox(key, tap, { spent = false } = {}) {
    const f = $(`form[data-reply="${CSS.escape(key)}"]`);
    const ta = f?.querySelector('textarea');
    const id = f?.dataset.composer;
    const text = ta?.value.trim() ?? '';
    const attached = hasFiles(id);
    if (!text && !attached) { enqueue(key, tap); return; }
    await B.drafts.send(id, ta, () => $(`form[data-reply="${CSS.escape(key)}"] textarea`),
      async () => enqueue(key, { ...tap, text: spent ? '' : text, ...(attached ? { attached: id } : {}) }));
  }
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest(`form[data-reply] ${REQUEST_BUTTON}`);
    if (b) post(b.closest('form'), requestOf(b), b);
  });
  B.on(B.root, 'submit', (ev) => {
    const f = ev.target.closest('form[data-reply]');
    if (!f) return;
    ev.preventDefault();
    // Block, Unblock, Done or Reopen on ⌥↵ (app-asks.js) does what its tap does (app-cards.js confirmTap).
    if (ev.submitter?.dataset.confirm) { B.confirmTap(ev.submitter); return; }
    post(f, null, ev.submitter);
  });
  // docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
  // A script offer's Run is held (dialogs.js hold,docs/adr/2026-12-02-0436-one-press-and-hold-module.md): it sends only after
  // the hold, its bar filling meanwhile; letting go sooner sends nothing and toasts "Hold to run". A click assistive tech
  // makes asks a confirm instead. Run names the script's id and the sha of the text the page drew; Decline confirms
  // first. Each shows its line in the thread while it sends (soloTap), its button disabled meanwhile, and the board
  // takes its sendId once, so a retry never runs a script twice.
  const scriptTap = (button, kind, fields) => {
    const key = button.closest('[data-thread]')?.dataset.thread;
    if (key) waitOn(button, soloTap(key, kind, fields), { quiet: true });
  };
  const runOf = (b) => scriptTap(b, 'script-run', { id: b.dataset.scriptRun, sha: b.dataset.sha });
  B.own(BoardDialogs.hold(B.root, {
    selector: '[data-thread] button[data-script-run]', words: 'Hold to run', toast: B.toast, fire: runOf,
    ask: async () => await B.confirm('Run this script on the host? It can’t be undone.') && B.alive(),
  }));
  B.on(B.root, 'click', async (ev) => {
    const decline = ev.target.closest('[data-thread] button[data-script-decline]');
    if (decline && await B.confirm('Decline this script? Nothing runs.') && B.alive()) scriptTap(decline, 'script-decline', { id: decline.dataset.scriptDecline });
  });

  // [The owner's confirmed tap sends a recommended reply](../../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)
  // A recommended reply's send confirms first, naming where it goes, whose message it answers and its words, which
  // can't be edited. skip turns the reply down, with no confirm.
  // stop on tests past their time limit, which keep it until they end, or on a running agent's row, confirms first.
  // Each goes on its own button (soloTap); one on its way takes no tap but the try now (tryMark).
  const ASKS = {
    'recommend-send': ({ to, by, words }) => [`Send to ${to}\nIn reply to ${by ? `${by}’s message` : 'the message'}, as you:\n\n${words}`, { ok: 'Send' }],
    'tests-stop': () => ['Stop these tests? The merge or hand-back they are for fails, and the builder picks it up.', { ok: 'Stop' }],
    'agent-stop': ({ what, name }) => [stopAsk(what, name), { ok: 'Stop', danger: true }],
  };
  for (const [kind, on] of Object.keys(BoardUI.TAPS).map((k) => [k, tapOf({ kind: k }).solo?.on])) if (on) B.on(B.root, 'click', async (ev) => {
    const b = ev.target.closest(`[data-thread] button[${on}]`);
    if (!b || b.hasAttribute('data-send')) return;
    const key = b.closest('[data-thread]').dataset.thread;
    const id = b.getAttribute(on);
    if (!ASKS[kind] || (await B.confirm(...ASKS[kind](b.dataset)) && B.alive())) soloTap(key, kind, id ? { id } : {});
  });

  Object.assign(B, {
    thread, showMore, renderThread, loadThread,forgetThread, takeThreads, threadsFill, resendOutbox, linkChanged, trySend, enqueue, flip, sendQueued, tapFromBox, soloTap, unsentAsks, heldAsks, deletingIn, startingOf, sendBox, answerChanged,
    soloSends: () => solo,
    repaintThread: (key) => { if (state.threadCache.has(key)) renderThread(key, state.threadCache.get(key)); },
    syncSends: (key) => { const el = $(`[data-thread="${CSS.escape(key)}"]`); if (el) syncSends(el, key); },
  });
});
