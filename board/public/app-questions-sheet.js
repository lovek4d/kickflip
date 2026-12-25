// The questions sheet (docs/adr/2026-11-15-0030-a-threads-questions-open-in-a-sheet-from-their-line.md,
// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md): every way into a topic's
// questions opens this one sheet with that topic's open questions, a card's or a topic of no card's, drawn by questionCard
// (ui-questions.js) with each question's Visual, Grill, Prototype and attach, and answered with Send. A prototype question shows
// its options and its View prototypes link. The questions group by the batch that asked them, oldest first, as are the
// questions in each, where the thread is at hand; one batch shows no heading.
// docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md: above them the topic's sent and
// resolved questions fold into a Resolved section, collapsed and stuck to the top until opened. A question that arrives
// while the sheet is open is added after the last one, marked new until a pick on it or its note box; one that resolves
// while it is open stays as it was, with the resolved border and badge, until the sheet next opens.
// It is the reader sheet's shape (app-reader.js): modal below 900px, over the pane and not modal from it, closed by its
// ✕, Escape, the dim area and a swipe down. It makes no history entry of its own; opened over another sheet it stacks on
// it with one (ui-sheet.js openSheet).
// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md: Send puts the answered questions in the answer
// outbox as one set, sends it as one owner-answers and closes the sheet at once; the unanswered questions stay open
// with their picks and notes. The set reads as one message in the card's thread, "sending…" at once, or "not sent" with
// Retry and X, X dropping the set, its questions open again with their picks and notes. Opened again meanwhile, the
// sheet draws each question of the set read-only, "<time> · sending…" or not sent in its footer, then Sent. The sheet
// keeps the questions it opened with, sent ones included, and closes once the board has every question of its topic
// answered, leaving the page where it was.
// BoardQuestionsSheet(dialog, deps) makes one: the board's (the part below), opened by a thread's "N questions added"
// line, a card's Questions and a question link (shell.js, app-pane.js).
// deps: board() the board shown; threads(key) a card's thread held, or none; send(kind, data, signal) the board's send, which
// has landed the board it answers by the time it resolves; online() whether the board is in reach, and unreachable()
// to call when a send got no answer at all
// (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md); toast(text); siteRoot, where its attachments upload; store,
// the board's own keys, which hold the answer outbox; changed(entry, sent) after an answer outbox entry changes, sent
// once the board has it; fetchResolved(topic) the topic's resolved questions, as GET api/questions answers; on, atUnmount and alive, the view's own.
// The answer outbox entries in flight, by sendId, so none is sent twice at once.
const answersInFlight = new Set();
globalThis.BoardQuestionsSheet = (sheet, { board, threads = () => [], send, online, unreachable, toast, on, atUnmount, alive, store, changed = () => {}, siteRoot, fetchResolved }) => {
  const { esc, time, ago, questionCard, getDraft, setDraft, noteOf, choiceOf, choiceLabel, isSent, linkContext, linkText, refText, ANSWER_OUTBOX, idsOf, answerBox, REQUEST_BUTTON } = BoardUI;
  const body = sheet.querySelector('.reader-body');
  let topic = null;
  // The view's timer: a close still playing when the view goes is dropped with it.
  const later = (ms, fn) => { const t = setTimeout(fn, ms); atUnmount(() => clearTimeout(t)); };
  // The questions the sheet opened with and those that arrived since, which it keeps drawing once sent.
  let kept = new Set();
  // Of those, the ones that resolved while the sheet was open (settled), each drawn from its copy as it was while open
  // (copies), and the ones that arrived while it was open, still marked new (fresh).
  let settled = new Set();
  let copies = new Map();
  let fresh = new Set();
  // Whether the Resolved section is opened, and which of its rows are.
  let resolvedOpen = false;
  let rowsOpen = new Set();
  let modal = true;

  const keyOf = (id) => (id?.startsWith('item:') ? id.slice(5) : null);
  // The topic a question or topic id names on the board shown, else null.
  const topicOf = (id) => board()?.owner.find((q) => q.id === id)?.topic ?? board()?.ownerTopics.find((t) => t.id === id || t.questions.includes(id))?.id ?? null;
  // The board download leaves resolved questions out (docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md),
  // so a topic's resolved questions are fetched when the sheet opens on it and again once the topic's resolved count
  // changes, and held until the sheet closes: {topic, count, questions}.
  let fetched = null;
  const ownerTopic = (t) => board().ownerTopics.find((x) => x.id === t);
  const questionsOf = (t) => [...board().owner.filter((q) => q.topic === t), ...(fetched?.topic === t ? fetched.questions : [])];
  const openOf = () => questionsOf(topic).filter((q) => q.state === 'open');
  // A question's place among its topic's questions, in the order they were asked.
  const byAsked = (a, b) => numberOf(a) - numberOf(b);
  // A drawn question as the sheet draws it: a settled one from its copy.
  const drawnOf = (id) => (settled.has(id) ? copies.get(id) : questionsOf(topic).find((q) => q.id === id));
  const shownOf = () => [...new Set([...openOf().map((q) => q.id), ...kept])].map(drawnOf).filter(Boolean).sort(byAsked);
  // The topic's batches, oldest first: each its questions-added line's questions, and the questions no line names, as
  // those of a line a thread kept from before the lines named their questions.
  function batches() {
    const shown = shownOf();
    const lines = (threads(keyOf(topic)) || []).filter((m) => m.line === 'questions-added' && m.questions);
    const groups = lines.map((m) => ({ line: m, qs: shown.filter((q) => m.questions.includes(q.id)) })).filter((g) => g.qs.length);
    const rest = shown.filter((q) => !groups.some((g) => g.qs.includes(q)));
    return [...groups, ...(rest.length ? [{ line: null, qs: rest }] : [])].sort((a, b) => byAsked(a.qs[0], b.qs[0]));
  }
  // The Resolved section's questions: the topic's sent and resolved ones the sheet doesn't draw below, oldest first.
  const resolvedOf = () => questionsOf(topic).filter((q) => isSent(q) && !kept.has(q.id)).sort(byAsked);
  // When the owner last sent an answer or request on a question, else when Claude resolved it.
  const submittedAt = (q) => BoardUI.lastSent(q)?.ts || q.resolved_at || '';

  // The answer outbox, in send order: each answer set {sendId, topic, key?, ts, answers, text, uploads?, failed?},
  // answers the owner-answers answers it sends, each carrying the set's sendId, and text its one line in the card's
  // thread, in the board's words (domain.mjs threadOf, foldSubmits). A question's prototype, grill or visual request
  // goes through it too, as {sendId, id, topic, key?, ts, text, request: {kind, said, data}, failed?}: it sends its kind
  // with data, its footer reads said, and text is its line in the card's thread, in the board's words.
  const queued = () => store.get(ANSWER_OUTBOX, []);
  const setQueued = (list) => { store.set(ANSWER_OUTBOX, list); BoardUI.outboxChanged(); };
  const entryOf = (id) => queued().find((m) => idsOf(m).includes(id));

  // A question's attached files, up or not: a set takes each answer's into that answer's own box (answerBox), kept
  // for a reload in its uploads by question id, and sends once every one is up.
  const attachedOf = (q) => BoardAttach.list('q:' + q.id, siteRoot);
  const boxOf = (m, id) => answerBox(m.sendId, id);
  const boxesOf = (m) => Object.keys(m.uploads || {});
  const pending = () => BoardUI.pendingAnswers(openOf().filter((q) => q.options && !entryOf(q.id)), attachedOf);
  const numberOf = (q) => (board().ownerTopics.find((t) => t.id === q.topic)?.questions.indexOf(q.id) ?? -1) + 1;
  const status = (text) => { sheet.querySelector('#qstatus').textContent = text; };
  // While open, the sheet follows the phone's keyboard (dialogs.js fitSheet): its --kb lifts the pill above it.
  let unfit = null;
  const unfitted = () => { unfit?.(); unfit = null; };
  const refusal = (e) => (e.reason ? `Nothing was sent: ${e.reason}` : 'Could not send. Is the host awake?');
  // A question's entry in the outbox as its card draws it: a set's with that question's answer and files.
  const sendingOf = (q) => {
    const m = q.state === 'open' ? entryOf(q.id) : null;
    if (!m) return null;
    const { uploads, answers, ...rest } = m;
    return { ...rest, held: !online(), ...(answers ? { answer: answers.find((a) => a.id === q.id) } : {}),
      ...(uploads?.[q.id] ? { uploads: { box: boxOf(m, q.id), list: BoardAttach.list(boxOf(m, q.id), siteRoot) } } : {}) };
  };
  const card = (q, links) => questionCard(q, { n: numberOf(q), draft: getDraft(q.id), links, sending: sendingOf(q) });
  // A question drawn below the Resolved section: an open one's copy is kept, so it can draw as it was once it resolves
  // elsewhere; one this sheet's answer outbox draws has none, and draws Sent. once the board has it.
  const listedCard = (q, links) => {
    const sending = settled.has(q.id) ? null : sendingOf(q);
    if (sending) copies.delete(q.id);
    else if (q.state === 'open' && q.options && !settled.has(q.id)) copies.set(q.id, q);
    return questionCard(q, { n: numberOf(q), draft: getDraft(q.id), links, sending, settled: settled.has(q.id), fresh: fresh.has(q.id) });
  };
  const linksOf = () => linkContext(board().items, keyOf(topic), { base: './', offBoard: board().offBoard });

  // The Resolved section: its head the count and when the last answer of its questions was submitted, off with none;
  // opened, a row for each, its question, that time and its pick and note, each opening its card below it.
  function resolvedSection(links) {
    const list = resolvedOf();
    // Before the topic's resolved questions are here, the board's count stands in for them, less those drawn below.
    const away = fetched?.topic === topic ? 0 : (ownerTopic(topic)?.resolved || 0) - [...settled].filter((id) => !board().owner.some((q) => q.id === id)).length;
    const count = list.length + Math.max(0, away);
    const last = list.map(submittedAt).sort().at(-1);
    const open = resolvedOpen && count > 0;
    const row = (q) => {
      const a = BoardUI.lastSent(q);
      const shown = rowsOpen.has(q.id);
      return `<button type="button" class="qs-row" data-qs-row="${esc(q.id)}" aria-expanded="${shown}"><span class="t">${numberOf(q)}. ${refText(q.question, links)}</span><span class="when">${submittedAt(q) ? esc(ago(submittedAt(q))) : ''}</span>${a ? `<span class="pick">→ ${refText([choiceLabel(q, a.choice), a.note].filter(Boolean).join(' · '), links)}</span>` : ''}</button>${shown ? `<div class="qs-full">${card(q, links)}</div>` : ''}`;
    };
    return `<div class="qs-resolved${open ? ' open' : ''}"><button type="button" class="qs-res-head" data-qs="resolved" aria-expanded="${open}"${count ? '' : ' disabled'}><span class="tri" aria-hidden="true">${open ? '▾' : '▸'}</span><b>Resolved (${count})</b><span class="when">${last ? `last ${esc(ago(last))}` : ''}</span></button>${open ? list.map(row).join('') : ''}</div>`;
  }
  // The Resolved section drawn again in place; with hold, the cards under it stay where they were on the screen.
  function drawResolved({ hold = false } = {}) {
    const el = body.querySelector('.qs-resolved');
    if (!el) return;
    const before = el.offsetHeight;
    el.outerHTML = resolvedSection(linksOf());
    noteRings();
    if (hold && body.scrollTop > 0) body.scrollTop += body.querySelector('.qs-resolved').offsetHeight - before;
  }
  // The topic's resolved questions, fetched while the sheet holds none or fewer than the board counts.
  let fetching = null;
  function fetchResolvedOf() {
    const t = topic;
    const count = ownerTopic(t)?.resolved || 0;
    if (!count || (fetched?.topic === t && fetched.count === count) || fetching === `${t}\n${count}`) return;
    fetching = `${t}\n${count}`;
    fetchResolved(t).then((questions) => {
      if (!alive() || topic !== t) return;
      fetched = { topic: t, count, questions };
      drawResolved({ hold: true });
    }, () => toast('Could not load the answers.')).finally(() => { fetching = null; });
  }

  // The cards the sheet's rings name and their lanes then, so refresh knows when one has moved.
  let drawn = { keys: [], lanes: '' };
  const head = sheet.querySelector('.reader-ref');
  function noteRings() {
    const keys = BoardUI.ringKeys(head.innerHTML + body.innerHTML);
    drawn = { keys, lanes: BoardUI.ringLanes(keys, linksOf()) };
  }
  function draw() {
    const d = board();
    const key = keyOf(topic);
    const it = key && d.items.find((i) => i.key === key);
    const links = linksOf();
    head.innerHTML = it ? `${esc(it.ref)} · ${refText(it.title, links)}` : refText(d.ownerTopics.find((t) => t.id === topic)?.title, links);
    const groups = batches();
    body.innerHTML = `<div class="view-questions qs-body" data-request-words="${BoardUI.requestShown(it) ? 'shown' : 'hidden'}">${resolvedSection(links)}
      ${groups.map((g) => `${groups.length > 1 && g.line ? `<h3 class="qs-round">${linkText(g.line.text, links)} <span class="muted">· ${esc(time(g.line.ts))}</span></h3>` : ''}${g.qs.map((q) => listedCard(q, links)).join('')}`).join('')}
    </div>`;
    noteRings();
    BoardAttach.paintAll();
    updateBar();
  }
  // One question's card drawn again in place, so a box being typed in elsewhere in the sheet keeps its focus.
  function drawOne(id) {
    const sec = body.querySelector(`section.q[data-q="${CSS.escape(id)}"]`);
    const q = kept.has(id) ? drawnOf(id) : questionsOf(topic).find((x) => x.id === id);
    if (!sec || !q) return;
    sec.outerHTML = kept.has(id) ? listedCard(q, linksOf()) : card(q, linksOf());
    BoardAttach.paintAll();
    updateBar();
  }
  // Send is on once a question is answered. The status counts those answered of the questions still to send, on a button
  // that goes to the next unanswered one, and those still marked new, on one that brings the first of them into view.
  function updateBar() {
    const answered = pending().length;
    const left = openOf().filter((q) => !entryOf(q.id)).length;
    sheet.querySelector('#send').disabled = !answered;
    const count = left ? `<button type="button" class="qs-next" data-qs="next" title="Go to the next unanswered question"${answered < left ? '' : ' disabled'}>${answered} of ${left} answered</button>` : '';
    const below = fresh.size ? `<button type="button" class="qs-below" data-qs="below">↓ ${fresh.size} new below</button>` : '';
    sheet.querySelector('#qstatus').innerHTML = [count, below].filter(Boolean).join(' · ');
  }
  // Where the list shows clear of the folded Resolved band (questions.css scroll-padding).
  const clearTop = () => body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).scrollPaddingTop);
  // A question's first line brought just under the band.
  const show = (sec) => sec?.querySelector('.row').scrollIntoView({ block: 'start', behavior: 'smooth' });
  // To the first unanswered question starting below the one at the top of the view, else the first of all, as it is once
  // the list is at its end and can bring no other to the top.
  function nextUnanswered() {
    const answered = new Set(pending().map((q) => q.id));
    const left = openOf().filter((q) => q.options && !entryOf(q.id) && !answered.has(q.id)).map((q) => q.id);
    const secs = [...body.querySelectorAll('.qs-body > section.q')].filter((sec) => left.includes(sec.dataset.q));
    const top = clearTop();
    const under = (sec) => { const row = sec.querySelector('.row'); return row.getBoundingClientRect().top > top + parseFloat(getComputedStyle(row).scrollMarginTop) + 1; };
    const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
    show((atEnd ? null : secs.find(under)) ?? secs[0]);
  }
  // The note box being typed in, with its files and requests, stays between the folded Resolved band and the pill, its
  // top in view first, as it grows too. Measured against the sheet's own parts, so it holds however the sheet meets the
  // keyboard. dialogs.js revealField keeps the box alone in the same room, so it leaves this where it is.
  const foot = sheet.querySelector('.qs-foot');
  function keepTyping() {
    const composer = body.querySelector('textarea.note:focus')?.closest('.composer');
    if (!composer) return;
    const at = composer.getBoundingClientRect();
    const top = clearTop() + 8;
    const over = at.bottom - (foot.getBoundingClientRect().top - 10);
    if (at.top < top) body.scrollTop -= top - at.top;
    else if (over > 0) body.scrollTop += Math.min(over, at.top - top);
  }
  // The body changes height with the keyboard, and the pill with what its status says: the list keeps room for the pill
  // under its last question (--pill).
  const sizes = new ResizeObserver(() => {
    sheet.style.setProperty('--pill', `${foot.offsetHeight}px`);
    keepTyping();
  });
  for (const part of [body, foot]) sizes.observe(part);
  atUnmount(() => sizes.disconnect());
  // A new question picked on or its note box entered loses its new mark.
  function seen(ev) {
    const sec = ev.target.closest?.('section.q');
    if (!sec || !fresh.delete(sec.dataset.q)) return;
    sec.classList.remove('q-new');
    sec.querySelector('.qs-new-chip')?.remove();
    updateBar();
  }
  // After a recorded tap: the sheet draws the board it landed, or closes once the topic has no open question.
  // After a board lands: a question of the sheet's that resolved draws as it was, resolved; one asked since is added
  // after the last, marked new; the Resolved section fetches what the board resolved since; and the whole sheet draws
  // again when a lane its rings draw has changed. A question the board no longer sends but its topic still lists is resolved.
  function refresh() {
    if (!isShowing()) return;
    fetchResolvedOf();
    const asked = ownerTopic(topic)?.questions || [];
    const resolvedNow = (id) => { const q = questionsOf(topic).find((x) => x.id === id); return q ? isSent(q) : asked.includes(id); };
    const settling = [...kept].filter((id) => copies.has(id) && !settled.has(id) && !entryOf(id) && resolvedNow(id));
    for (const id of settling) settled.add(id);
    const arriving = openOf().filter((q) => !kept.has(q.id)).sort(byAsked);
    for (const q of arriving) { kept.add(q.id); fresh.add(q.id); }
    if (openOf().length && BoardUI.ringLanes(drawn.keys, linksOf()) !== drawn.lanes) { draw(); return; }
    for (const id of settling) drawOne(id);
    if (!arriving.length) return;
    const links = linksOf();
    body.querySelector('.qs-body').insertAdjacentHTML('beforeend', arriving.map((q) => listedCard(q, links)).join(''));
    BoardAttach.paintAll();
    updateBar();
  }
  // Once the sync has brought the questions' context and options: those drawn as loading draw whole, in place.
  function filled() {
    if (!isShowing()) return;
    for (const sec of body.querySelectorAll('section.q[data-q-loading]')) drawOne(sec.dataset.q);
    drawResolved({ hold: true });
  }
  const redraw = () => { if (!sheet.open) return; if (openOf().length) draw(); else close(); };
  // After entry m changed in the outbox: each of its questions' cards draws again, or the sheet closes once the board has
  // every question of the topic answered.
  const settle = (m) => {
    for (const id of idsOf(m)) {
      if (!sheet.open) return;
      if (!openOf().length) { close(); return; }
      if (shownOf().some((q) => q.id === id)) drawOne(id); else draw();
    }
  };

  // id: a question's or a topic's. A sheet already open for that topic comes back on top. → false for one the board
  // doesn't have; for a topic with no open question, false when none was ever answered, else the sheet opens on its
  // Resolved section, opened. A topic whose every question is resolved is fetched first, and the sheet opens on it once
  // it is here.
  function open(id) {
    const t = topicOf(id);
    if (!t) return false;
    if (shows(t) && openOf().length) {
      // A sheet under another, such as from a question link in the reader, comes back on top.
      BoardUI.openSheet(sheet, { modal });
      return true;
    }
    const was = topic;
    const live = questionsOf(t).some((q) => q.state === 'open');
    const answered = questionsOf(t).filter((q) => q.state !== 'open').map((q) => q.id);
    if (!live && !answered.length && board().ownerTopics.find((x) => x.id === t)?.resolved) { loadResolved(t, id); return true; }
    if (!live && !answered.length) return false;
    topic = t;
    BoardUI.cutClose(sheet);
    if (t !== was || !sheet.open) {
      // With nothing open, the sheet opens on its Resolved section, a link to one of its questions opening that one.
      kept = new Set(openOf().map((q) => q.id));
      settled = new Set();
      copies = new Map();
      fresh = new Set();
      resolvedOpen = !live;
      rowsOpen = new Set(!live && answered.includes(id) ? [id] : []);
    }
    if (!sheet.open) { modal = !BoardUI.paneShows(); unfit ||= BoardDialogs.fitSheet(sheet); }
    BoardUI.openSheet(sheet, { modal });
    draw();
    fetchResolvedOf();
    return true;
  }
  async function loadResolved(t, id) {
    try {
      const count = ownerTopic(t)?.resolved || 0;
      const questions = await fetchResolved(t);
      if (!alive()) return;
      fetched = { topic: t, count, questions };
    } catch { toast('Could not load the answers.'); return; }
    open(id);
  }
  const isShowing = () => sheet.open && !sheet.classList.contains('closing');
  // Whether the sheet is open for that topic and not on its way out.
  const shows = (t) => isShowing() && topic === t;
  function close() {
    BoardUI.closeSheet(sheet, later, () => { topic = null; fetched = null; });
  }

  // Sends the answer outbox in order, one entry at a time, while the board is in reach. Each leaves it once the board has
  // it, its drafts and files cleared; one that got no answer at all marks the board out of reach and waits for it to come
  // back (linkChanged); one the board answers with an error, or that has no answer in 15 s and the board holds nothing
  // under its sendId (ui.js sendWithin), stays as not sent, holding none behind it, until its thread shows it (held);
  // one the board refuses leaves it, its question open again with its pick and note, and a toast says why.
  let flushing = false;
  const next = () => queued().find((m) => !m.failed && !answersInFlight.has(m.sendId));
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      for (let m = next(); m && online() && alive(); m = next()) {
        answersInFlight.add(m.sendId);
        let failure = null;
        try {
          // A set with files waits for every one to be up and sends each answer with its own; an upload that failed sends
          // nothing.
          if (m.uploads) {
            const boxed = boxesOf(m);
            for (const id of boxed) if (!(await BoardAttach.settled(boxOf(m, id), siteRoot))) throw new Error('Upload failed');
            const { uploads, ...rest } = m;
            m = { ...rest, answers: m.answers.map((a) => (boxed.includes(a.id) ? { ...a, files: BoardAttach.files(boxOf(m, a.id), siteRoot) } : a)) };
            setQueued(queued().map((o) => (o.sendId === m.sendId ? m : o)));
            for (const id of boxed) BoardAttach.clear(boxOf(m, id), siteRoot);
          }
          await BoardUI.sendWithin((signal) => (m.request ? send(m.request.kind, m.request.data, signal) : send('owner-answers', { answers: m.answers }, signal)),
            BoardUI.heldAt(`${siteRoot}/api/sent?id=${encodeURIComponent(m.sendId)}${m.key ? `&key=${encodeURIComponent(m.key)}` : ''}`));
        } catch (e) { failure = e; } finally { answersInFlight.delete(m.sendId); }
        if (!alive()) return;
        if (failure?.unreachable) {
          unreachable();
          changed(m, false);
          settle(m);
          break;
        }
        if (!failure) sentOff(m);
        else if (failure.status === 400) {
          setQueued(queued().filter((o) => o.sendId !== m.sendId));
          toast(refusal(failure));
        } else setQueued(queued().map((o) => (o.sendId === m.sendId ? { ...o, failed: true } : o)));
        changed(m, !failure);
        settle(m);
      }
    } finally { flushing = false; }
  }
  // A sent entry leaves the outbox, its questions' drafts cleared. A sent request takes its question out of the open
  // ones (docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md).
  function sentOff(m) {
    setQueued(queued().filter((o) => o.sendId !== m.sendId));
    if (m.request) kept.delete(m.id);
    for (const id of idsOf(m)) setDraft(id, {});
  }
  // docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a failed entry
  // whose sendId a card's thread turns out to hold (have, app-threads.js heldSends) is sent after all.
  function held(have) {
    for (const m of queued().filter((o) => o.failed && have.has(o.sendId))) {
      sentOff(m);
      changed(m, true);
      settle(m);
    }
  }
  // Whatever a reload left in the answer outbox goes out again, a failed one included, once the board first lands.
  function resend() {
    if (queued().some((m) => m.failed)) setQueued(queued().map(({ failed, ...m }) => m));
    // A file a reload left in an answer's box goes back in it (attach.js restore): one still uploading was lost.
    for (const m of queued()) for (const id of boxesOf(m)) if (!BoardAttach.list(boxOf(m, id), siteRoot).length) BoardAttach.restore(boxOf(m, id), m.uploads[id], siteRoot);
    for (const m of queued()) changed(m, false);
    flush();
  }
  // Retry sends a failed entry again in place; X drops it, its questions open again with their picks, notes and files.
  function retry(sendId) {
    const m = queued().find((o) => o.sendId === sendId);
    if (!m) return;
    setQueued(queued().map((o) => (o.sendId === sendId ? { ...o, failed: false } : o)));
    for (const id of boxesOf(m)) BoardAttach.retryFailed(boxOf(m, id), siteRoot);
    changed(m, false);
    settle(m);
    flush();
  }
  function drop(sendId) {
    const m = queued().find((o) => o.sendId === sendId);
    if (!m) return;
    setQueued(queued().filter((o) => o.sendId !== sendId));
    for (const id of boxesOf(m)) BoardAttach.move(boxOf(m, id), 'q:' + id, siteRoot);
    changed(m, false);
    settle(m);
  }
  const holds = (sendId) => queued().some((m) => m.sendId === sendId);
  // The board going out of reach or coming back redraws the open answers, sending… or waiting for the host, and once it
  // is back sends them.
  function linkChanged() {
    for (const m of queued()) settle(m);
    flush();
  }

  const newSendId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  on(sheet, 'submit', (ev) => {
    ev.preventDefault();
    const list = pending();
    if (!list.length) { status('Pick an option or write a note first.'); return; }
    status('');
    const sendId = newSendId();
    const key = keyOf(topic);
    const answers = list.map((q) => ({ ...BoardUI.answerOf(q, []), sendId }));
    const entry = { sendId, topic, ...(key ? { key } : {}), ts: new Date().toISOString(), answers,
      text: list.map((q, n) => `Question ${numberOf(q)} · ${q.question}\n→ ${[answers[n].label || answers[n].choice, answers[n].note].filter(Boolean).join(' · ')}`).join('\n\n') };
    const filed = list.filter((q) => attachedOf(q).length);
    for (const q of filed) BoardAttach.move('q:' + q.id, boxOf(entry, q.id), siteRoot);
    if (filed.length) entry.uploads = Object.fromEntries(filed.map((q) => [q.id, BoardAttach.saved(boxOf(entry, q.id), siteRoot)]));
    setQueued([...queued(), entry]);
    changed(entry, false);
    close();
    flush();
  });

  // docs/adr/2026-11-02-1822-each-question-has-its-own-prototype-eye.md, docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
  // A question's request (BoardUI.requestBy's event) goes into the outbox as `{key?, question, note, choice, sendId}`
  // for that question, its note box the note and its pick so far the choice. The question reads its request and
  // sending… at once; once the board has it the question leaves the open ones.
  // docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md: its text is its thread line's words, the
  // board's for the event it sends (BoardUI.requestWords), from the tap.
  function ask(q, flag) {
    const { event, words } = BoardUI.requestBy('flag', flag);
    const key = keyOf(q.topic);
    const d = getDraft(q.id);
    const sendId = newSendId();
    const note = noteOf(q, d).trim();
    const choice = choiceOf(q, d);
    const entry = { sendId, id: q.id, topic: q.topic, ...(key ? { key } : {}), ts: new Date().toISOString(),
      text: BoardUI.requestWords({ number: numberOf(q), question: q.question, options: q.options, choice, note }),
      request: { kind: event, said: `${words}.`, data: { ...(key ? { key } : {}), question: q.id, note, choice, sendId } } };
    status('');
    setQueued([...queued(), entry]);
    changed(entry, false);
    drawOne(q.id);
    flush();
  }

  BoardUI.wireAnswerForm(on, sheet, updateBar);
  on(sheet, 'change', seen);
  on(sheet, 'focusin', (ev) => { if (ev.target.tagName === 'TEXTAREA') { seen(ev); keepTyping(); } });
  on(sheet, 'input', keepTyping);
  // A press on the pill or on a note box's own buttons leaves the focus in the box, so a phone's keyboard stays up.
  on(sheet, 'mousedown', (ev) => { if (ev.target.closest('.qs-foot button, .composer :is(button, .attach)')) ev.preventDefault(); });
  // A press anywhere else takes the focus before it lands: the box keeps its height until then (questions.css), so
  // nothing moves from under the finger.
  let pressedFrom = null;
  on(sheet, 'pointerdown', () => {
    pressedFrom = body.querySelector('textarea.note:focus');
    pressedFrom?.classList.add('pressed-from');
  });
  const lifted = () => { const box = pressedFrom; setTimeout(() => box?.classList.remove('pressed-from'), 0); };
  on(sheet, 'pointerup', lifted);
  on(sheet, 'pointercancel', lifted);
  // A pick or note saved on another device, or made in a prototype's pill, draws its card here, except the one whose note box is being typed in.
  atUnmount(BoardUI.questionDrafts.onTake((ids) => {
    if (!sheet.open) return;
    for (const id of ids) if (!sheet.querySelector(`section.q[data-q="${CSS.escape(id)}"] textarea:focus`)) drawOne(id);
  }));
  on(sheet, 'attach-change', () => { updateBar(); keepTyping(); });
  // An answer's box changing, an upload's progress, its end or an X on a failed file, draws its card again and keeps the
  // box for a reload.
  atUnmount(BoardAttach.onChange((box) => {
    const m = queued().find((o) => boxesOf(o).some((id) => boxOf(o, id) === box));
    if (!m) return;
    const id = boxesOf(m).find((x) => boxOf(m, x) === box);
    const saved = BoardAttach.saved(box, siteRoot);
    if (JSON.stringify(saved) !== JSON.stringify(m.uploads[id])) setQueued(queued().map((o) => (o.sendId === m.sendId ? { ...o, uploads: { ...o.uploads, [id]: saved } } : o)));
    changed(m, false);
    settle(m);
  }));
  on(sheet, 'click', (ev) => {
    if (BoardUI.onBackdrop(ev, sheet) || ev.target.closest?.('[data-qs="close"]')) { close(); return; }
    const head = ev.target.closest?.('[data-qs="resolved"]');
    if (head && !head.disabled) {
      resolvedOpen = !resolvedOpen;
      if (resolvedOpen) body.scrollTop = 0;
      drawResolved();
      return;
    }
    const row = ev.target.closest?.('[data-qs-row]');
    if (row) {
      const id = row.dataset.qsRow;
      if (!rowsOpen.delete(id)) rowsOpen.add(id);
      drawResolved();
      BoardAttach.paintAll();
      return;
    }
    if (ev.target.closest?.('[data-qs="below"]')) { show(body.querySelector('section.q.q-new')); return; }
    if (ev.target.closest?.('[data-qs="next"]')) { nextUnanswered(); return; }
    const again = ev.target.closest?.('section.q [data-resend], section.q [data-unsend]');
    if (again) { if (again.hasAttribute('data-resend')) retry(again.dataset.resend); else drop(again.dataset.unsend); return; }
    const request = ev.target.closest?.(`section.q ${REQUEST_BUTTON}`);
    if (!request || request.disabled) return;
    const q = questionsOf(topic).find((x) => x.id === request.closest('section.q').dataset.q);
    if (q) ask(q, BoardUI.requestOf(request));
  });
  // Back on top from a sheet opened over it (ui-sheet.js openSheet), such as a prototype whose pill drafted a like, it
  // draws its questions again from their drafts.
  on(sheet, 'sheet-return', redraw);
  atUnmount(BoardUI.swipeToDismiss(sheet));
  // The view going takes its sheet out of the sheet stack (ui-sheet.js openSheet).
  atUnmount(() => sheet.close());
  on(sheet, 'cancel', (ev) => { ev.preventDefault(); close(); });
  // A sheet closed and not shown again (ui-sheet.js restack closes and shows it at once) stops following the keyboard.
  on(sheet, 'close', () => { if (!sheet.open) unfitted(); });
  atUnmount(unfitted);

  // The topic the open sheet shows, else null.
  const save = () => (topic && sheet.open && !sheet.classList.contains('closing') ? { topic } : null);
  // A topic whose questions were all answered while the board was away stays closed.
  const reopen = (s) => { if (board() && questionsOf(s.topic).some((q) => q.state === 'open')) open(s.topic); };

  return { save, reopen, open, shows, redraw, refresh, filled, resend, retry, drop, holds, held, linkChanged, isOpen: () => sheet.open };
};
// docs/adr/2026-12-25-0335-the-questions-sheet-is-one-list-with-a-floating-send.md
// The sheet's dialog: the reader sheet's head, the questions scrolling in its body, and a pill with the status and Send
// floating over their end. One form holds the body and the pill, so Send and ↵ in a note submit the questions.
BoardQuestionsSheet.markup = (attrs = '') => `<dialog class="sheet reader-sheet questions-sheet"${attrs}>
  <div class="reader-head"><h2>questions</h2><span class="reader-ref"></span><button type="button" class="ghost" data-qs="close" aria-label="Close">✕</button></div>
  <form class="qs-form"><div class="reader-body" tabindex="0"></div>
    <div class="qs-foot"><span id="qstatus" role="status"></span>${BoardUI.sendButton('Send', 0, ' id="send"')}</div></form>
</dialog>`;

// The board's sheet, over the lanes and the pane. Needs app-core.js and app-threads.js, whose card threads draw the
// answer outbox's lines (B.answerChanged).
BoardView.part((B) => {
  const { $, state } = B;
  const qs = BoardQuestionsSheet($('#questionsSheet'), {
    board: () => state.board, threads: (key) => state.threadCache.get(key), send: (kind, data, signal) => B.send(kind, data, null, { signal }),
    online: () => state.link === 'online', unreachable: () => B.linkDown(), toast: (text) => B.toast(text),
    fetchResolved: (topic) => globalThis.BoardUI.resolvedQuestions(B.site, topic),
    on: B.on, atUnmount: B.atUnmount, alive: B.alive, store: B.store, changed: (m, sent) => B.answerChanged(m, sent), siteRoot: B.site.root,
  });
  // A card's Open questions button or a thread's questions line opens it from its first question; a question the board
  // download left out as resolved still names its topic (topicOf). They are buttons, not links, so the router never sees
  // them and the page and its history stay as they were.
  B.on(B.root, 'click', (ev) => {
    const button = ev.target.closest?.('button[data-questions]');
    if (button) qs.open(button.dataset.questions);
  });
  B.keepSheet('questions', $('#questionsSheet'), qs.save, qs.reopen);
  Object.assign(B, { openQuestionsSheet: qs.open, questionsSheetShows: qs.shows, resendAnswers: qs.resend, answersLinkChanged: qs.linkChanged, refreshQuestions: qs.refresh, questionsFilled: qs.filled, retryAnswer: qs.retry, dropAnswer: qs.drop, holdsAnswer: qs.holds, answersHeld: qs.held });
});
