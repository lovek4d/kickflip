// A card's thread on the board view: taking it from the board's sync or loading it, rendering it, and its reply box
// (docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md). Needs app-core.js and ui-patch.js.
BoardView.part((B) => {
  const { $, store, state, links } = B;
  const { esc, setHTML, threadMessages, dropZone, sendButton, refWords, requestRow, requestOf, requestShown, requestBy, REQUEST_BUTTON, typedText, boxSkill, fetchJSON, doneButton, doneTone, untilUnblocks, waitOn, BUTTON } = BoardUI;

  const thread = (key) => `<div class="thread" data-thread="${esc(key)}"><div class="muted small">Loading thread…</div></div>`;

  // docs/adr/2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md,
  // docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
  // docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md
  // docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
  // Every card's reply box sends with Reply (intent: 'reply'), the second button of its pair beside it on ⌥↵: a Todo
  // card's Start (intent: 'build'), its build action, while the card owes it, a quiet Cancel once it is staged or ready (it takes the card back to discussing); an In
  // Progress card's Block, quiet, which opens the Block sheet, or Unblock, orange while the owner's block is on, quiet on a condition; an In Review
  // card's Done (ui-threads.js doneButton), in its tone; a Done card's Reopen, quiet. A card with no second button (one
  // not yet read from the board) has Reply alone. A pair wraps onto its own line under the row. Reply is orange while
  // a message clears the card's Action needed, as on a card the orchestrator stalled
  // (docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md).
  const replyTone = (item) => (BoardUI.resolvedByOf(item?.action) === BUTTON.reply ? 'resolves' : undefined);
  const laneSends = (item) => (item?.lane === 'todo' ? (item.ready ? 'todo-ready' : item.staging ? 'todo-staged' : 'todo')
    : item?.lane === 'review' ? ['review', doneTone(item)].filter(Boolean).join(' ')
    : item?.lane === 'progress' ? (item.ownerBlock ? 'progress-blocked' : untilUnblocks(item) ? 'progress-until' : 'progress')
    : item?.lane === 'done' ? 'done' : 'one');
  const sendsOf = (item) => [laneSends(item), BoardUI.resolvedByOf(item?.action) === BUTTON.implement && 'implement-resolves', replyTone(item) && 'reply-resolves', item?.sending && `sending-${item.sending.join("-")}`].filter(Boolean).join(' ');
  const pair = (kind, html) => `<span class="send-actions" data-sends="${kind}">${html}</span>`;
  // docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md: each button here sends the box's text with its tap.
  const sends = (kind, item) => {
    const reply = sendButton('Reply', 0, ' data-intent="reply"', replyTone(item));
    // A second button whose tap is sending is disabled (ui.js SENDING) until the board answers (ui-snapshot.js tapped).
    const busy = (act) => (item?.sending?.includes(act) ? BoardUI.SENDING : '');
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
      b.disabled = Boolean(item?.sending?.includes('build') || item?.sending?.includes(requestOf(b)));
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
  B.on(B.root, 'toggle', (ev) => {
    const el = ev.target;
    if (!el.matches?.('details.item') || el.open) return;
    B.seenBefore.delete(el.dataset.key);
    moreTaps.delete(el.dataset.key);
    firstDrawn.delete(el.dataset.key);
    topEdge.delete(el.dataset.key);
  }, true);
  B.on(B.root, 'click', (ev) => {
    const key = ev.target.closest('[data-thread-more]')?.closest('[data-thread]')?.dataset.thread;
    if (key == null) return;
    moreTaps.set(key, (moreTaps.get(key) || 0) + 1);
    B.holdBelow($(`[data-thread="${CSS.escape(key)}"]`), () => B.repaintThread(key));
  });
  // A fold in a thread, a run of status lines or a long output, opens and closes downward, whether tapped or keyed: its
  // summary, the toggle that closes it, stays where it was tapped.
  B.on(B.root, 'click', (ev) => {
    const fold = ev.target.closest('[data-thread] .msgs summary')?.parentElement;
    if (!fold || ev.target.closest('a')) return;
    ev.preventDefault();
    const summary = fold.querySelector(':scope > summary');
    B.holdTitle(summary);
    fold.open = !fold.open;
  });

  // docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md,
  // docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
  // The outbox: the taps of a card's reply box that the board hasn't recorded yet, in send order, kept in this browser
  // under the board's own keys, so a reload keeps them. Each is {sendId, key, kind?, text, files, intent?, fields?, ts,
  // failed?}: kind is its event (item-message when absent), fields the rest of its event's data (a Block's hold and for).
  // The board records a sendId once (server.mjs), so a resend never doubles a tap.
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
  const sendBox = (m) => `send:${m.sendId}`;
  // An entry's box as the drawing helpers read it (BoardUI.sentFiles), drawn from the box's files as they are now.
  const uploadsOf = (m) => ({ box: sendBox(m), list: BoardAttach.list(sendBox(m), B.site.root) });
  const queuedFor = (key) => outbox().filter((m) => m.key === key);
  // The Start on a New strip ask (app-asks.js) is the one item-message tied to no card. It names the ask in its
  // fields.key, and one whose ask is still in the outbox, not sent, waits for that ask's Retry.
  const startsAsk = (m) => !m.key && m.kind === 'item-message';
  const askSends = (m) => `ask:${m.sendId}`;
  const awaitsAsk = (m) => startsAsk(m) && outbox().some((o) => m.fields.key === askSends(o));
  const unfailed = (key) => queuedFor(key).find((m) => !m.failed && !awaitsAsk(m));
  const setOutbox = (list) => { store.set('outbox', list); BoardUI.outboxChanged(); };
  const eventOf = (m) => m.kind || 'item-message';
  const typed = (m) => typedText({ skill: m.fields?.skill, text: m.text });
  const bodyOf = (m) => ({ ...(m.key ? { key: m.key } : {}), ...(m.text || !m.kind || m.kind === 'ask' ? { text: m.text } : {}), ...(m.files.length ? { files: m.files } : {}), ...(m.intent ? { intent: m.intent } : {}), ...m.fields, ...(m.version ? { version: m.version } : {}), sendId: m.sendId });
  // A card's sends draw in its thread, the New task box's in the New strip, which the board's first land draws when a
  // task is sent before it.
  const repaint = (key) => (key ? B.repaintThread(key) : state.board && B.renderNew(state.board));
  // Where an unsent tap is: not sent, waiting for the host while the board is offline (its load failed), else sending…,
  // a reconnect's included: it lasts under a second and the tap goes out the moment it is over.
  const pendingOf = (m) => (m.failed ? 'failed' : state.link === 'offline' ? 'held' : 'sending');
  // The New strip's rows for the keyless taps of the outbox the board d doesn't hold yet (ui-cards.js newEntry); once
  // it holds an ask, matched by its sendId, the board's own row takes its place. A New task whose send hasn't failed
  // has its Delete (withdraw). A Delete has no row: it marks its ask's (deletingIn). One sent with a request reads its
  // words (status), as the card it becomes reads them.
  function unsentAsks(d) {
    const have = new Set(d.items.map((it) => it.ask?.sendId).filter(Boolean));
    return queuedFor(undefined).filter((m) => !have.has(m.sendId) && m.kind !== 'ask-withdrawn' && !startsAsk(m))
      .map((m) => ({ id: m.sendId, sent: m.ts, text: m.said ?? typed(m), files: m.files, unsent: { sendId: m.sendId, state: pendingOf(m) }, task: m.kind === 'ask',
        ...(m.kind === 'ask' && m.fields?.request ? { status: requestBy('brief', m.fields.request)?.words } : {}),
        ...(m.kind === 'ask' && !m.failed ? { withdraw: true, quick: Boolean(m.fields?.quick) } : {}), ...(m.uploads ? { uploads: uploadsOf(m) } : {}) }));
  }
  // → a New strip row's Start the board doesn't have yet, {sendId, state}, or null: the ask's own, else on a Ticket
  // created row the task's, a bare Start from anywhere on the page.
  function startingOf(e) {
    const m = outbox().find((o) => startsAsk(o) && o.fields.key === `ask:${e.id}`)
      || (e.made ? queuedFor(e.key).find((o) => o.intent === 'build' && !o.text && !o.files.length) : null);
    return m ? { sendId: m.sendId, state: pendingOf(m) } : null;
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
      return m ? { sendId: m.sendId, state: pendingOf(m) } : withdrawn.has(id) ? { state: 'sending' } : null;
    };
  }
  // A New task's box changing, an upload's progress, its end or an X on a failed file, repaints its row and keeps the
  // box for a reload.
  B.atUnmount(BoardAttach.onChange((id) => {
    const m = outbox().find((o) => o.uploads && sendBox(o) === id);
    if (!m) return;
    const uploads = BoardAttach.saved(id, B.site.root);
    if (JSON.stringify(uploads) !== JSON.stringify(m.uploads)) setOutbox(outbox().map((o) => (o.sendId === m.sendId ? { ...o, uploads } : o)));
    repaint(m.key);
  }));
  // The line a tap draws until the board's own takes its place, in the board's words (domain.mjs COMMANDS, ACTION_LABELS,
  // INTENT_LABELS): with text or files the owner's message with the tap in its footer, else the tap's status line. waits:
  // whether a session picks the board's line up, so it reads waiting… once the board has it; the board applies a Block,
  // Unblock, Done, Reopen, Bump, Unbump, tag, reviewer or link pick or ×, bell and bare Start itself. A Merge's line is the board's on a held card; on a
  // card with a PR its own words stand until a thread load after the answer.
  const requested = (m) => requestBy('event', m.kind)?.words;
  const CARD_TAPS = { 'card-hold': (m) => (m.fields.hold ? 'Blocked' : 'Unblocked'), 'card-done': () => 'Marked done', 'card-reopen': () => 'Reopened', 'card-cancel': () => 'Cancelled Start', 'card-merge': (m) => (m.fields?.anyway ? 'Merge anyway requested' : 'Merge requested'),
    'card-bump': () => 'Bumped to top of lane', 'card-unbump': () => 'Unbumped', 'tag-archive': (m) => `${m.fields.on ? 'Archived' : 'Restored'} the tag ${m.fields.tag}`, 'card-tag': (m) => `${m.fields.on ? 'Tagged' : 'Untagged'} ${m.fields.tag}`,
    'card-reviewer': (m) => `${m.fields.on ? 'Added' : 'Removed'} reviewer ${m.fields.name}`,
    'card-bell': (m) => (m.fields.on ? 'Bell on' : 'Bell off'),
    'card-relate': (m) => `${m.fields.on ? 'Related to' : 'Unrelated from'} ${state.board?.items.find((i) => i.key === m.fields.other)?.ref || m.fields.other}`,
    'card-block': (m) => (m.fields.until !== undefined ? (m.fields.on ? `Blocked until ${m.fields.until.trim()}` : 'Cleared blocked until')
      : `${m.fields.on ? 'Blocked by' : 'Removed blocker'} ${m.fields.ref || state.board?.items.find((i) => i.key === m.fields.dep)?.ref || m.fields.dep}`) };
  function tapOf(m) {
    if (m.text || m.files.length || m.uploads || m.fields?.skill) return { status: requested(m) || (m.intent === 'build' ? 'Start' : null), waits: !m.fields?.skill };
    return { words: requested(m) || CARD_TAPS[m.kind]?.(m) || 'Marked as staged', waits: Boolean(requested(m)) };
  }
  // [A tap's message names the tap it came with](../../docs/adr/2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)
  // Tap m without its text and files once its card's thread holds them as the message saidWith it, timed no earlier than
  // that message, so its line stays below; else m as it is.
  const unsaid = (m) => {
    const said = (state.threadCache.get(m.key) || []).find((x) => x.saidWith === m.sendId);
    return said ? { ...m, text: '', files: [], ts: said.ts > m.ts ? said.ts : m.ts } : m;
  };
  // landed: the board has it and the thread hasn't loaded its own line yet.
  const unsent = (tap, landed = false) => {
    const m = unsaid(tap);
    const { words, status, waits } = tapOf(m);
    const state = landed ? (waits ? 'waiting' : null) : pendingOf(m);
    return words ? { ts: m.ts, who: 'love', kind: 'command', request: true, mark: words, text: words, sendId: m.sendId, state }
      : { ts: m.ts, who: 'love', kind: 'item-message', text: typed(m), files: m.files, ...(m.uploads ? { uploads: uploadsOf(m) } : {}), ...(status ? { status } : {}), sendId: m.sendId, state };
  };
  // The taps the board has recorded whose thread hasn't loaded since, by sendId: {m, at}, at the thread load count when
  // the board answered. The board's line carries the tap's sendId, so a thread holding it takes the tap's place at once,
  // whichever load it came from; a tap whose line has no sendId waits for a load started after the answer.
  // An answer from the questions sheet lands here too, as {m, line, at}, line its answer line reading waiting….
  const landed = new Map();
  const landedFor = (key, have) => [...landed.values()].filter((l) => l.m.key === key && !have.has(l.m.sendId)).map((l) => l.line || unsent(l.m, true));
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md
  // A card tap that goes around the outbox, a script's Run or Decline or a Build or Kill, which never send again on a
  // reload: postTap(key, words, request) draws its line in its card's thread, in the board's words (domain.mjs
  // COMMANDS), sending… while request is out. Answered, the line stands as landed until the thread loads the board's
  // own; refused, it goes, and the tap's toast says why. → request
  const posting = new Map();
  const postingFor = (key) => [...posting.values()].filter((p) => p.key === key).map((p) => p.line);
  function postTap(key, words, request) {
    const sendId = `post-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const line = { ts: new Date().toISOString(), who: 'love', kind: 'command', request: true, mark: words, text: words, sendId, state: 'sending' };
    posting.set(sendId, { key, line });
    B.repaintThread(key);
    const settle = (sent) => {
      posting.delete(sendId);
      if (!B.alive()) return;
      if (sent) landed.set(sendId, { m: { key, sendId }, line: { ...line, state: null }, at: seq });
      B.repaintThread(key);
      if (sent) loadThread(key, { force: true });
    };
    request.then(() => settle(true), () => settle(false));
    return request;
  }
  // docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
  // The questions sheet's answer outbox (app-questions-sheet.js): each answer set to a card's questions is that card's one
  // answer line, in the board's words, its answers' files as tiles from each answer's box, until the board's own line,
  // carrying its sendId, takes its place.
  const answersFor = (key) => store.get(BoardUI.ANSWER_OUTBOX, []).filter((m) => m.key === key);
  // A question's request in that outbox reads as the card's own request line, its words (BoardUI.requestWords) the
  // board's from the tap, so the board's line takes its place with nothing changing.
  const requestLine = (m, state) => unsent({ ...m, kind: m.request.kind, files: [], fields: {} }, state === 'waiting');
  const answerUploads = (m) => Object.keys(m.uploads).map((id) => ({ box: BoardUI.answerBox(m.sendId, id), list: BoardAttach.list(BoardUI.answerBox(m.sendId, id), B.site.root) }));
  const answerLine = (m, state = pendingOf(m)) => m.request ? requestLine(m, state) : ({ ts: m.ts, who: 'love', via: 'questions', kind: 'owner-answer', text: m.text, files: m.answers.flatMap((a) => a.files || []), ...(m.uploads ? { uploads: answerUploads(m) } : {}), status: 'answers submitted', sendId: m.sendId, state });
  // After answer m changed in the outbox, its card's thread draws it; sent, the thread loads with the board's line,
  // the answer reading waiting… until then.
  function answerChanged(m, sent) {
    if (!m.key) return;
    if (sent && !(state.threadCache.get(m.key) || []).some((x) => x.sendId === m.sendId)) landed.set(m.sendId, { m, line: answerLine(m, 'waiting'), at: seq });
    B.repaintThread(m.key);
    if (sent) loadThread(m.key, { force: true });
  }

  function renderThread(key, msgs) {
    const el = $(`[data-thread="${CSS.escape(key)}"]`);
    if (!el) return;
    syncSends(el, key);
    if (!firstDrawn.has(key) && msgs.length) firstDrawn.set(key, newestTs(msgs));
    // The window's top edge is fixed when the card first draws, so a hidden message never pulls an older one in.
    if (!topEdge.has(key) && msgs.length) topEdge.set(key, BoardUI.threadFrom(msgs, viewOf(key)) || '');
    const view = viewOf(key);
    // The landed taps and then the outbox's follow everything the board has, in the order they were sent.
    const have = new Set(msgs.map((m) => m.sendId).filter(Boolean));
    const lines = [...msgs, ...landedFor(key, have), ...[...answersFor(key).map((m) => answerLine(m)), ...queuedFor(key).map((m) => unsent(m)), ...postingFor(key)].filter((m) => !have.has(m.sendId)).sort((a, b) => a.ts.localeCompare(b.ts))];
    // The lanes of the cards its rings name are in it, so one of them moving repaints the thread and no other card does.
    const ctx = links(key);
    const sig = JSON.stringify([lines, view, BoardUI.ringLanes(JSON.parse(el.dataset.rings || '[]'), ctx)]);
    if (el.dataset.sig === sig) return;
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
    const html = threadMessages(lines, ctx, { ...view, named: true });
    const rings = BoardUI.ringKeys(html);
    el.dataset.rings = JSON.stringify(rings);
    el.dataset.sig = JSON.stringify([lines, view, BoardUI.ringLanes(rings, ctx)]);
    B.steady(() => setHTML(el.querySelector('.msgs'), html));
    B.flashChanged?.(el);
    watchUnread(key, el);
  }

  // An open thread's unread lines (ui-threads.js threadMessages data-unread) read as read once each has shown fully on
  // screen, the page visible and the owner not away, and the card's mark moves up to the newest line whose older
  // unread lines have all shown (BoardUI.readMark). A line taller than the screen shows once it fills it.
  const watching = new Map();
  const FULL = Array.from({ length: 101 }, (_, i) => i / 100);
  const fills = (e) => e.intersectionRatio >= 0.99 || (e.rootBounds && e.intersectionRect.height >= e.rootBounds.height - 1);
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
  B.on(B.root, 'toggle', (ev) => {
    const el = ev.target;
    if (!el.matches?.('details.item') || el.open) return;
    watching.get(el.dataset.key)?.observer.disconnect();
    watching.delete(el.dataset.key);
  }, true);

  // docs/adr/2026-11-05-0430-the-eye-and-fire-send-their-request-at-once.md
  // The composer's Visual asks for a visual, its Grill for a grill and its Prototype for prototypes: a tap sends the
  // request at once, with whatever is typed. Nothing typed sends the bare request
  // ([Any agent delivers a page, and Visual asks the orchestrator to show it](../../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)).
  const PLACEHOLDER = 'Reply in this thread…';
  // The board's skills and their descriptions (GET /api/skills), which the skill menu lists (skill-menu.js), and their
  // names alone, one of which /name at the start of a box runs (ui.js boxSkill).
  B.describedSkills = async () => {
    const { ok, body } = await fetchJSON(B.site.url('api/skills'), { limit: 0 });
    if (!ok) throw new Error(body?.error);
    return body;
  };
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
        B.saveCopySoon?.();
      })
      .catch(() => {})
      .finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
    inflight.set(key, p);
    return p;
  }

  // key's thread into the cache as its nth answer, with the taps it shows out of the landed ones and the outbox.
  function hold(key, msgs, n) {
    shown.set(key, n);
    const have = new Set(msgs.map((m) => m.sendId).filter(Boolean));
    for (const [sendId, l] of landed) if (l.m.key === key && (have.has(sendId) || l.at < n)) landed.delete(sendId);
    state.threadCache.set(key, msgs);
    B.refreshPage(key);
    heldSends(key, have);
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

  // docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a failed send
  // whose sendId key's thread turns out to hold (have) reached the board after all, its answer lost or late, or its
  // check run before the board wrote it: it leaves the outbox, the card's not sent with it, and the sends behind it go.
  // A questions sheet's answer set the same (app-questions-sheet.js held); a New task's, by its ask (heldAsks).
  function heldSends(key, have) {
    const held = new Set(queuedFor(key).filter((o) => o.failed && have.has(o.sendId)).map((o) => o.sendId));
    if (held.size) {
      setOutbox(outbox().filter((o) => !held.has(o.sendId)));
      flush(key);
    }
    B.answersHeld(have);
  }
  // The same for a failed New task the board d lists by its ask's sendId.
  function heldAsks(d) {
    const have = new Set(d.items.map((it) => it.ask?.sendId).filter(Boolean));
    heldSends(undefined, have);
  }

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
    };
  }

  // Sends key's outbox in order, one at a time, while the board is in reach: each leaves the outbox once the board has
  // it, and the thread loads with it in place while the next one goes. A send with no answer at all marks the board out
  // of reach (linkDown) and waits, with the ones behind it, for it to come back. One the board answers with an error,
  // or that has no answer in 15 s and the board holds nothing under its sendId (ui.js sendWithin), stays as not sent
  // until Retry, X or a thread that shows it after all (heldSends), while the ones behind it go on in the order they were
  // written, and toasts only if the owner tapped it on this page; a tap
  // refused for a card that moved leaves with a toast instead. A card tap's button waits while the tap is in the outbox (ui-snapshot.js tapped), and its card changes lane
  // only with the board's answer; a card tap's change of lane or hold changes the box's send buttons. The New task box's
  // asks (no key) go the same way; the board their answer lands holds each one's own New strip row.
  // ownerTapped: the sendIds of sends the owner tapped or retried on this page, the only ones whose failure toasts; a
  // resend after a page load or when the link comes back fails quietly, its row reading Not sent.
  const ownerTapped = new Set();
  const flushing = new Set();
  // A dropped message's text goes back in its card's box, before whatever is typed there, and its files with it; what the
  // thread holds already stays there.
  function boxBack(dropped) {
    const m = unsaid(dropped);
    const id = 'item:' + m.key;
    const ta = $(`form[data-reply="${CSS.escape(m.key)}"] textarea`);
    B.drafts.put(id, [typed(m), ta?.value ?? B.drafts.text(id)].filter(Boolean).join('\n\n'));
    const attach = BoardAttach;
    if (m.uploads) attach.move(sendBox(m), id, B.site.root);
    else if (m.files.length) attach.restore(id, m.files, B.site.root);
  }
  async function flush(key) {
    if (flushing.has(key)) return;
    flushing.add(key);
    try {
      for (let m = unfailed(key); m && state.link === 'online' && B.alive(); m = unfailed(key)) {
        if (m.uploads) {
          const up = await BoardAttach.settled(sendBox(m), B.site.root);
          if (!B.alive()) return;
          if (!up) {
            setOutbox(outbox().map((o) => (o.sendId === m.sendId ? { ...o, failed: true } : o)));
            repaint(key);
            continue;
          }
          const { uploads, ...rest } = m;
          m = { ...rest, files: BoardAttach.files(sendBox(m), B.site.root) };
          setOutbox(outbox().map((o) => (o.sendId === m.sendId ? m : o)));
          BoardAttach.clear(sendBox(m), B.site.root);
          repaint(key);
        }
        const was = patched.get(key);
        const held = BoardUI.heldAt(B.site.url(`api/sent?id=${encodeURIComponent(m.sendId)}${m.key ? `&key=${encodeURIComponent(m.key)}` : ''}`));
        const send = () => BoardUI.sendWithin((signal) => B.send(eventOf(m), bodyOf(m), null, { signal }), held);
        try { await (key ? B.sentHere(key, send) : send()); }
        catch (e) {
          if (!B.alive()) return;
          if (e?.unreachable) { B.linkDown(); repaint(key); break; }
          // A tap the board refused (409), because its card moved since it was drawn or as a Merge's answer, is the board's
          // word on it and is never sent again: it leaves the outbox, and the toast says why.
          if (e?.status === 409) {
            setOutbox(outbox().filter((o) => o.sendId !== m.sendId));
            boxBack(m);
            repaint(key);
            B.failed(e);
            continue;
          }
          setOutbox(outbox().map((o) => (o.sendId === m.sendId ? { ...o, failed: true } : o)));
          repaint(key);
          if (ownerTapped.has(m.sendId)) B.failed(e);
          continue;
        }
        if (m.kind === 'ask-withdrawn') withdrawn.add(m.fields.id);
        setOutbox(outbox().filter((o) => o.sendId !== m.sendId));
        if (!key) { repaint(key); continue; }
        // The send's answer, a board built after the board recorded the tap, patched in its thread with the board's own
        // line in it unless the thread couldn't line up; until then the tap shows as landed.
        if (patched.get(key) === was) landed.set(m.sendId, { m, at: seq });
        B.repaintThread(key);
        if (CARD_TAPS[m.kind]) B.syncSends(key);
        loadThread(key, { force: true });
      }
    } finally { flushing.delete(key); }
  }
  // A tap goes into the outbox and shows at once, and its button is free for the next. attached names a composer whose
  // files the tap takes into its own box, to send once they are all up.
  // A tap keeps the version of the card it was drawn on (domain.mjs version), which the board checks the card against.
  // said: a keyless tap's words in the New strip. pin: the card the page holds on screen, when the owner tapped on
  // another than key.
  function enqueue(key, { kind, text = '', files = [], intent, fields, attached, said, pin = key } = {}) {
    const version = key && state.board?.items.find((i) => i.key === key)?.version;
    const m = { sendId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, key, ...(kind ? { kind } : {}), text, files, ...(intent ? { intent } : {}), ...(fields ? { fields } : {}), ...(said ? { said } : {}), ...(version ? { version } : {}), ts: new Date().toISOString() };
    if (attached) {
      BoardAttach.move(attached, sendBox(m), B.site.root);
      m.uploads = BoardAttach.saved(sendBox(m), B.site.root);
    }
    setOutbox([...outbox(), m]);
    ownerTapped.add(m.sendId);
    if (pin && kind !== 'card-done') B.pinCard(pin);
    repaint(key);
    flush(key);
  }
  // Whatever a reload left in the outbox goes out again, a failed send included, once the board first lands (app.js land).
  // A New task's files a reload left are put back in its box (attach.js restore): the uploaded ones go with it, and one
  // still uploading was lost, so the task reads not sent until it is removed.
  function resendOutbox() {
    const left = outbox();
    if (left.some((m) => m.failed)) setOutbox(left.map(({ failed, ...m }) => m));
    for (const m of left) if (m.uploads && !BoardAttach.list(sendBox(m), B.site.root).length) BoardAttach.restore(sendBox(m), m.uploads, B.site.root);
    flushAll();
  }
  const flushAll = () => { for (const key of new Set(outbox().map((m) => m.key))) { repaint(key); flush(key); } };
  // The board going out of reach or coming back (app-header.js setLink) redraws every unsent tap, sending… or waiting
  // for the host, and once it is back sends them, the questions sheet's answers too.
  function linkChanged() {
    flushAll();
    for (const key of new Set(store.get(BoardUI.ANSWER_OUTBOX, []).map((m) => m.key))) if (key) B.repaintThread(key);
    B.answersLinkChanged();
  }

  // The red not sent on an open card (ui-cards.js NOT_SENT) scrolls to the failed message's Retry instead of folding the card;
  // on a closed card the tap opens it, and its thread draws the message.
  B.on(B.root, 'click', (ev) => {
    const flag = ev.target.closest('[data-not-sent]');
    const card = flag?.closest('details.item[open]');
    if (!card) return;
    ev.preventDefault();
    const resend = card.querySelector('[data-resend]');
    if (resend) B.scrollInto(resend, { block: 'center' });
  });

  // Retry and X on a failed send, each after a confirm: Retry sends it again in place; X drops it and puts its text
  // back in the box, before whatever is typed there, a New task's in the New task box with its files, opened
  // (new-task.js reopenAsk); a keyless tap with said words has no box, and X only drops it. A bare tap's confirm names its line.
  B.on(B.root, 'click', async (ev) => {
    const b = ev.target.closest('[data-thread] button[data-resend], [data-thread] button[data-unsend], #newStrip button[data-resend], #newStrip button[data-unsend]');
    if (!b) return;
    const retry = b.hasAttribute('data-resend');
    const sendId = retry ? b.dataset.resend : b.dataset.unsend;
    // An answer set's Retry and X are the questions sheet's, with no confirm: X loses nothing, its questions open again
    // with their picks and notes.
    if (B.holdsAnswer(sendId)) { if (retry) B.retryAnswer(sendId); else B.dropAnswer(sendId); return; }
    const tapped = outbox().find((o) => o.sendId === sendId);
    const words = tapped && (tapped.said || tapOf(unsaid(tapped)).words);
    // A Delete's X gives its ask's row its Delete back.
    const start = (tapped && startsAsk(tapped)) || (tapped?.intent === 'build' && !tapped.text && Boolean(b.closest('#newStrip')));
    const ask = start ? (retry ? 'Start this task again?' : 'Dismiss the Start? The task stays.')
      : tapped?.kind === 'ask-withdrawn' ? (retry ? 'Delete this task again?' : 'Dismiss the Delete? The task stays.')
      : tapped?.kind === 'ask' && !tapped.said ? (retry ? 'Send this task again?' : 'Dismiss this task? Its text and files go back in the New task box.')
      : words ? (retry ? `Send “${words}” again?` : `Dismiss “${words}”?`) : retry ? 'Send this message again?' : 'Dismiss this message? Its text goes back in the box.';
    if (!(await B.confirm(refWords(ask, B.links()))) || !B.alive()) return;
    const m = outbox().find((o) => o.sendId === sendId);
    if (!m) return;
    // A New task's Retry first uploads again each of its files that failed, and sends once they are up.
    if (retry) {
      setOutbox(outbox().map((o) => (o.sendId === sendId ? { ...o, failed: false } : o)));
      if (m.uploads) BoardAttach.retryFailed(sendBox(m), B.site.root);
    } else {
      // A New task's X takes its Delete and Start with it, which would name an ask the board never gets.
      setOutbox(outbox().filter((o) => o.sendId !== sendId && !(m.kind === 'ask' && ((o.kind === 'ask-withdrawn' && o.fields.id === sendId) || (startsAsk(o) && o.fields.key === askSends(m))))));
      if (!m.key) { if (m.kind === 'ask') B.reopenAsk(m); } else boxBack(m);
    }
    if (retry) ownerTapped.add(sendId);
    repaint(m.key);
    flush(m.key);
  });

  // Sends the composer's draft through the outbox, as a request when flag names one, as a skill's run when its words
  // start with /name (ui.js boxSkill, whose check alone holds the button), else as a message with the button's intent.
  async function post(f, flag, button) {
    const ta = f.querySelector('textarea');
    const skill = flag ? null : await boxSkill(button, ta.value, B.skills, B.toast);
    if (skill === undefined || !B.alive()) return;
    ta.blur();
    const text = skill ? skill.text : ta.value.trim();
    const id = f.dataset.composer;
    const attached = hasFiles(id);
    // An empty box still sends Start, the card's build action: the board server stages the card for the
    // orchestrator's review (docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md).
    const intent = flag || skill ? null : button.dataset.intent || null;
    if (!flag && !skill && !text && !attached && intent !== 'build') return;
    const key = f.dataset.reply;
    await B.drafts.send(id, ta, () => $(`form[data-reply="${CSS.escape(key)}"] textarea`),
      async () => enqueue(key, { ...(flag ? { kind: requestBy('flag', flag).event } : skill ? { kind: 'skill-run', fields: { skill: skill.skill } } : {}), text, ...(attached ? { attached: id } : {}), ...(intent ? { intent } : {}) }));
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
  // first. Neither goes through the outbox, so a reload never sends one again; each shows its line in the thread while it
  // sends (postTap), its button disabled meanwhile.
  const SCRIPT_WORDS = { 'script-run': 'Ran the script', 'script-decline': 'Declined the script' };
  const scriptTap = async (button, kind, data) => {
    const key = button.closest('[data-thread]')?.dataset.thread;
    if (!key) return;
    try { await BoardUI.waitOn(button, postTap(key, SCRIPT_WORDS[kind], B.send(kind, { key, ...data })), { quiet: true }); } catch (e) { B.failed(e); loadThread(key, { force: true }); }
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
  // can't be edited; Retry sends the same words without asking again. Its footer reads sending… until the board
  // answers, whose new state then draws; a refusal toasts and draws the thread again.
  B.on(B.root, 'click', async (ev) => {
    const b = ev.target.closest('[data-thread] button[data-recommend-send]');
    if (!b) return;
    const key = b.closest('[data-thread]').dataset.thread;
    const { recommendSend: id, to, by, words } = b.dataset;
    const ask = `Send to ${to}\nIn reply to ${by ? `${by}’s message` : 'the message'}, as you:\n\n${words}`;
    if (!('retry' in b.dataset) && !(await B.confirm(ask, { ok: 'Send' }) && B.alive())) return;
    if (b.isConnected) b.parentElement.innerHTML = `Private · ${globalThis.BoardUI.grayPulse('sending…')}`;
    try { await B.send('recommend-send', { key, id }); } catch (e) { B.failed(e); loadThread(key, { force: true }); }
  });
  // skip turns the reply down, with no confirm. The button waits until the board answers.
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('[data-thread] button[data-recommend-dismiss]');
    if (!b) return;
    const key = b.closest('[data-thread]').dataset.thread;
    waitOn(b, B.send('recommend-dismiss', { key, id: b.dataset.recommendDismiss })).catch(B.failed);
  });
  // Stop on tests past their time limit. The line keeps its button until the tests end; a refusal, such as tests that
  // ended meanwhile, toasts and draws the thread again.
  B.on(B.root, 'click', async (ev) => {
    const b = ev.target.closest('[data-thread] button[data-tests-stop]');
    if (!b || !(await B.confirm('Stop these tests? Their land or hand-back fails, and the builder picks it up.', { ok: 'Stop' }) && B.alive())) return;
    const key = b.closest('[data-thread]').dataset.thread;
    waitOn(b, B.send('tests-stop', { key })).catch((e) => { B.failed(e); loadThread(key, { force: true }); });
  });
  // Stop on a running reader's or skill's row. A refusal, such as a run that ended meanwhile, toasts and draws again.
  B.on(B.root, 'click', async (ev) => {
    const b = ev.target.closest('[data-thread] button[data-reader-stop]');
    if (!b) return;
    const { readerStop: id, skill } = b.dataset;
    const key = b.closest('[data-thread]').dataset.thread;
    if (!(await B.confirm(`Stop ${skill ? `/${skill}` : 'this reader'}? It ends where it is, and posts nothing more.`, { ok: 'Stop', danger: true }) && B.alive())) return;
    waitOn(b, B.send('reader-stop', { key, id })).catch((e) => { B.failed(e); loadThread(key, { force: true }); });
  });

  Object.assign(B, {
    thread, renderThread, loadThread, takeThreads, threadsFill, resendOutbox, linkChanged, enqueue, tapFromBox, postTap, unsentAsks, heldAsks, deletingIn, startingOf, sendBox, answerChanged,
    repaintThread: (key) => { if (state.threadCache.has(key)) renderThread(key, state.threadCache.get(key)); },
    syncSends: (key) => { const el = $(`[data-thread="${CSS.escape(key)}"]`); if (el) syncSends(el, key); },
  });
});
