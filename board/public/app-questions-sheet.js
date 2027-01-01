// The questions sheet (docs/adr/2026-11-15-0030-a-threads-questions-open-in-a-sheet-from-their-line.md,
// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md): every way into a topic's
// questions opens this one sheet with that topic's open questions, a card's or a topic of no card's, drawn by questionCard
// (ui-questions.js) with each question's Visual, Grill, Prototype and attach, and answered with Send, or one at a time
// with ↵. A prototype question shows its options and its View prototypes link. The questions group by the batch that
// asked them, oldest first, as are the questions in each, where the thread is at hand; one batch shows no heading.
// docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md: above them the topic's sent and
// resolved questions fold into a Resolved section, collapsed and stuck to the top until opened. A question that arrives
// while the sheet is open is added after the last one, marked new until a pick on it or its note box; one that resolves
// while it is open stays as it was, with the resolved border and badge, until the sheet next opens.
// It is the reader sheet's shape (app-reader.js): modal below 900px, over the pane and not modal from it, closed by its
// ✕, Escape, the dim area and a swipe down. It makes no history entry of its own; opened over another sheet it stacks on
// it with one (ui-sheet.js openSheet).
// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md: Send puts the answered questions in the answer
// outbox as one set, sends it as one owner-answers and closes the sheet at once; the unanswered questions stay open
// with their picks and notes. ↵ in a question's note box or on a choice sends a set of that question alone, and the
// sheet stays while another is still to send (docs/adr/2026-12-21-0400-enter-sends-and-shift-enter-adds-a-line.md).
// A set reads as one message in the card's thread, "sending…" at once, then "retrying…" with an X, which takes the set
// back, its questions open again with their picks and notes. Opened again meanwhile, the sheet draws each question of
// the set read-only, "<time> · sending…" or retrying… in its footer, then Sent. The sheet keeps the questions it opened
// with, sent ones included, and closes once the board has every question of its topic answered, leaving the page where
// it was.
// BoardQuestionsSheet(dialog, deps) makes one: the board's (the part below), opened by a thread's "N questions added"
// line, a card's Questions and a question link (shell.js, app-pane.js).
// deps: board() the board shown; threads(key) a card's thread held, or none; send(kind, data, signal, made) the board's
// send, made when the owner sent it, which has landed the board it answers by the time it resolves; waits(entry) whether an
// answer goes only after another send, keepQueued(list) keeps the answer outbox and tryNow(sendId) tries a send from its red
// mark, the board's across both outboxes; unreachable() to call when a send got no answer at all
// (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md); clock, heldUrl(m), takeBack(m, tap, signal)
// and shown(m), the board's own for its outboxes (app-outbox.js); toast(text); siteRoot, where its attachments upload; store,
// the board's own keys, which hold the answer outbox; changed(entry, {sent, gone, why}) after an answer outbox entry changes, sent
// once the board has it, gone once its X took it out, with why when it stays; fetchResolved(topic) the topic's resolved questions, as GET api/questions answers; askFirst(key, flag) the confirm of a request that cancels its card's Start (app-start-asks.js); on, atUnmount and alive, the view's own.
globalThis.BoardQuestionsSheet = (sheet, { board, threads = () => [], send, unreachable, clock, heldUrl, takeBack, shown, toast, on, atUnmount, alive, store, changed = () => {}, siteRoot, fetchResolved, waits, keepQueued, tryNow, askFirst = async () => ({}) }) => {
  const { esc, time, ago, questionCard, getDraft, noteOf, choiceOf, choiceLabel, isSent, linkContext, linkText, refText, ANSWER_OUTBOX, idsOf, answerBox, sendNth, REQUEST_BUTTON } = BoardUI;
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
  // When the owner wrote the answer or request they last sent on a question, else when Claude resolved it.
  const { lastSent, whenWritten } = globalThis.BoardUI;
  const submittedAt = (q) => { const sent = lastSent(q); return sent ? whenWritten(sent) : q.resolved_at || ''; };

  // The answer outbox, in send order: each answer set {sendId, topic, key?, ts, answers, text, uploads?}, with
  // what its tries leave on it (app-sends.js), answers the owner-answers answers it sends, each carrying the set's sendId, and text its one line in the card's
  // thread, in the board's words (domain.mjs threadOf, foldSubmits). A question's prototype, grill or visual request
  // goes through it too, as {sendId, id, topic, key?, ts, text, request: {kind, said, data}}: it sends its kind
  // with data, its footer reads said, and text is its line in the card's thread, in the board's words.
  const queued = () => store.get(ANSWER_OUTBOX, []);
  const setQueued = (list) => { if (keepQueued) keepQueued(list); else store.set(ANSWER_OUTBOX, list); BoardUI.outboxChanged(); };
  const entryOf = (id) => queued().find((m) => idsOf(m).includes(id));

  // A question's attached files, up or not: a set takes each answer's into that answer's own box (answerBox), kept
  // for a reload in its uploads by question id, and sends once every one is up.
  const attachedOf = (q) => BoardAttach.list('q:' + q.id, siteRoot);
  const boxOf = (m, id) => answerBox(m.sendId, id);
  const boxesOf = (m) => Object.keys(m.uploads || {});
  // The questions whose draft changed elsewhere while their note box was being typed in, so their card isn't drawn yet.
  const behind = new Set();
  // A question's draft as its card shows it, which a send takes: one behind still shows the words and pick it had.
  const shownDraft = (q) => {
    const d = getDraft(q.id);
    if (!behind.has(q.id)) return d;
    const sec = body.querySelector(`section.q[data-q="${CSS.escape(q.id)}"]`);
    const choice = [...sec.querySelectorAll('input[type="radio"]')].find((r) => r.checked)?.value ?? null;
    return { ...d, note: sec.querySelector('textarea.note').value, ...(choice === choiceOf(q, d) ? {} : { choice }) };
  };
  // Says so where a send left another device's note or pick behind: the answered card shows only what went.
  const leftBehind = (q, { note, choice }) => {
    const d = getDraft(q.id);
    return behind.has(q.id) && (Boolean(d.note && d.note.trim() !== note) || (d.choice !== undefined && d.choice !== choice));
  };
  const LEFT_BEHIND = "Sent what you saw. Another device's newer note or pick is kept as this question's draft.";
  const pending = () => BoardUI.pendingAnswers(openOf().filter((q) => q.options && !entryOf(q.id)), attachedOf, shownDraft);
  const numberOf = (q) => (board().ownerTopics.find((t) => t.id === q.topic)?.questions.indexOf(q.id) ?? -1) + 1;
  const status = (text) => { sheet.querySelector('#qstatus').textContent = text; };
  // A question's entry in the outbox as its card draws it: a set's with that question's answer and files.
  const sendingOf = (q) => {
    const m = q.state === 'open' ? entryOf(q.id) : null;
    if (!m) return null;
    const { uploads, answers, ...rest } = m;
    return { ...rest, ...BoardUI.stateOf(m), ...(answers ? { answer: answers.find((a) => a.id === q.id) } : {}),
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
  // Runs replace, which draws part of the sheet again. The focus, where it was on what that took out, stays in the sheet:
  // back in the same question's note box with its caret, such as as a send lands while the next answer is typed, else on
  // the body, so ⌘↵ still sends.
  function holdingFocus(replace) {
    const at = /** @type {any} */ (document.activeElement);
    const held = sheet.contains(at);
    const typing = held && at.matches('textarea.note') ? { id: at.closest('section.q').dataset.q, caret: [at.selectionStart, at.selectionEnd] } : null;
    replace();
    if (!held || sheet.contains(document.activeElement)) return;
    const box = typing && /** @type {any} */ (body.querySelector(`section.q[data-q="${CSS.escape(typing.id)}"] textarea.note`));
    (box || body).focus({ preventScroll: true });
    box?.setSelectionRange(...typing.caret);
  }
  // The Resolved section drawn again in place; with hold, the cards under it stay where they were on the screen.
  function drawResolved({ hold = false } = {}) {
    const el = body.querySelector('.qs-resolved');
    if (!el) return;
    const before = el.offsetHeight;
    holdingFocus(() => { el.outerHTML = resolvedSection(linksOf()); });
    noteRings();
    if (hold && body.scrollTop > 0) body.scrollTop += body.querySelector('.qs-resolved').offsetHeight - before;
  }
  const unread = (e) => toast(globalThis.BoardUI.unreadWords(e, 'The answers', 'Could not load the answers.'));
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
    }, unread).finally(() => { fetching = null; });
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
    const html = `<div class="view-questions qs-body" data-request-words="${BoardUI.requestShown(it) ? 'shown' : 'hidden'}">${resolvedSection(links)}
      ${groups.map((g) => `${groups.length > 1 && g.line ? `<h3 class="qs-round">${linkText(g.line.text, links)} <span class="muted">· ${esc(time(g.line.ts))}</span></h3>` : ''}${g.qs.map((q) => listedCard(q, links)).join('')}`).join('')}
    </div>`;
    behind.clear();
    holdingFocus(() => { body.innerHTML = html; });
    noteRings();
    BoardAttach.paintAll();
    updateBar();
  }
  // One question's card drawn again in place, so a box being typed in elsewhere in the sheet keeps its focus.
  function drawOne(id) {
    const sec = body.querySelector(`section.q[data-q="${CSS.escape(id)}"]`);
    const q = kept.has(id) ? drawnOf(id) : questionsOf(topic).find((x) => x.id === id);
    if (!sec || !q) return;
    behind.delete(id);
    holdingFocus(() => { sec.outerHTML = kept.has(id) ? listedCard(q, linksOf()) : card(q, linksOf()); });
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
  const listed = () => [...body.querySelectorAll('.qs-body > section.q')];
  // The ids of the open questions not yet sent, and of those the unanswered ones.
  const unsent = () => openOf().filter((q) => q.options && !entryOf(q.id)).map((q) => q.id);
  const unanswered = () => { const answered = new Set(pending().map((q) => q.id)); return unsent().filter((id) => !answered.has(id)); };
  // To the first unanswered question starting below the one at the top of the view, else the first of all, as it is once
  // the list is at its end and can bring no other to the top.
  function nextUnanswered() {
    const left = unanswered();
    const secs = listed().filter((sec) => left.includes(sec.dataset.q));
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
    // A short view hides the pill (questions.css), and the list's foot is the floor.
    const floor = foot.offsetHeight ? foot.getBoundingClientRect().top - 10 : body.getBoundingClientRect().bottom;
    const over = at.bottom - floor;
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
    if (!sheet.open) modal = !BoardUI.paneShows();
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
    } catch (e) { unread(e); return; }
    open(id);
  }
  const isShowing = () => sheet.open && !sheet.classList.contains('closing');
  // Whether the sheet is open for that topic and not on its way out.
  const shows = (t) => isShowing() && topic === t;
  function close() {
    BoardUI.closeSheet(sheet, later, () => { topic = null; fetched = null; });
  }

  // What m took of its questions' picks and notes is emptied.
  const emptyTaken = (m) => { for (const id of idsOf(m)) globalThis.BoardUI.questionDrafts.taken(id, m.request ? m.request.data : m.answers.find((a) => a.id === id)); };
  // [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
  // The answer outbox sends in order (app-sends.js outboxSends). An entry leaves it once the board has it, its
  // questions' drafts cleared. A sent request takes its question out of the open ones
  // (docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md). One taken back leaves its questions
  // open again with their picks, notes and files, and one refused says why in place.
  const sends = BoardUI.outboxSends({
    clock, alive, unreachable, heldUrl, entries: queued, save: setQueued, laneOf: () => 'answers', next: (lane, fresh) => queued().filter(fresh).slice(0, 1),
    waits, ready: (m) => (m.uploads ? filesUp(m) : null),
    post: (m, signal) => (m.request ? send(m.request.kind, m.request.data, signal, m.ts) : send('owner-answers', { answers: m.answers }, signal, m.ts)),
    takeBack: (m, signal) => takeBack(m, m.request && { kind: m.request.kind, ...m.request.data }, signal),
    sent(m) {
      if (m.request) kept.delete(m.id);
      emptyTaken(m);
      changed(m, { sent: true });
    },
    gone(m, why) {
      if (why) emptyTaken(m);
      else {
        for (const a of m.answers || []) {
          if (m.uploads?.[a.id]) BoardAttach.move(boxOf(m, a.id), 'q:' + a.id, siteRoot);
          else if (a.files?.length) BoardAttach.restore('q:' + a.id, a.files, siteRoot);
        }
      }
      changed(m, { gone: true, why });
    },
    refused(m, why) { if (!shown(m)) toast(`Not sent: ${why}`); },
    changed(m) { changed(m, {}); settle(m); },
  });
  // m with each answer's files, once every one is up and its boxes are empty.
  async function filesUp(m) {
    const boxed = boxesOf(m);
    await BoardUI.filesUp(boxed.map((id) => boxOf(m, id)), siteRoot, m.tries);
    const answers = m.answers.map((a) => (boxed.includes(a.id) ? { ...a, files: BoardAttach.files(boxOf(m, a.id), siteRoot) } : a));
    setQueued(queued().map((o) => { if (o.sendId !== m.sendId) return o; const { uploads, ...rest } = o; return { ...rest, answers }; }));
    for (const id of boxed) BoardAttach.clear(boxOf(m, id), siteRoot);
    const { uploads, ...rest } = m;
    return { ...rest, answers };
  }
  const flush = () => sends.flush('answers');
  // The files of each answer in the outbox whose box is empty here go back in it (attach.js restore), as a reload or
  // another tab left them: as the sheet is made, so they draw with the board out of reach too, and before a resend.
  function boxesBack() {
    for (const m of queued()) for (const id of boxesOf(m)) if (!BoardAttach.list(boxOf(m, id), siteRoot).length) BoardAttach.restore(boxOf(m, id), m.uploads[id], siteRoot);
  }
  boxesBack();
  // Whatever a reload left in the answer outbox goes out again, once the board first lands.
  function resend() {
    boxesBack();
    for (const m of queued()) changed(m, {});
    sends.resume();
  }

  const newSendId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const NOTHING = 'Pick an option or write a note first.';
  // Puts the answers to list's questions in the outbox as one set, with their files.
  function file(list) {
    status('');
    const sendId = newSendId();
    const key = keyOf(topic);
    const answers = list.map((q) => ({ ...BoardUI.answerOf(q, [], shownDraft(q)), sendId }));
    if (list.some((q, n) => leftBehind(q, answers[n]))) toast(LEFT_BEHIND);
    const entry = { sendId, topic, ...(key ? { key } : {}), ts: globalThis.BoardUI.madeNow(), answers,
      text: list.map((q, n) => `Question ${numberOf(q)} · ${q.question}\n→ ${[answers[n].label || answers[n].choice, answers[n].note].filter(Boolean).join(' · ')}`).join('\n\n') };
    const filed = list.filter((q) => attachedOf(q).length);
    for (const q of filed) BoardAttach.move('q:' + q.id, boxOf(entry, q.id), siteRoot);
    if (filed.length) entry.uploads = Object.fromEntries(filed.map((q) => [q.id, BoardAttach.saved(boxOf(entry, q.id), siteRoot)]));
    setQueued([...queued(), entry]);
    changed(entry, {});
  }
  // Send, and ⌘↵ with it: all that is answered.
  on(sheet, 'submit', (ev) => {
    ev.preventDefault();
    const list = pending();
    if (!list.length) { status(NOTHING); return; }
    file(list);
    close();
    flush();
  });
  // ↵ on question id alone. The sheet stays while another is still to send, the focus on the next unanswered one's note
  // box in the list's order, round to the first, else on the next answered one's.
  function sendOne(id) {
    const q = pending().find((x) => x.id === id);
    if (!q) { status(NOTHING); return; }
    file([q]);
    if (openOf().every((x) => entryOf(x.id))) close();
    else {
      drawOne(id);
      const secs = listed();
      const at = secs.findIndex((sec) => sec.dataset.q === id);
      const after = [...secs.slice(at + 1), ...secs.slice(0, at)];
      const [left, rest] = [unanswered(), unsent()];
      const next = after.find((sec) => left.includes(sec.dataset.q)) ?? after.find((sec) => rest.includes(sec.dataset.q));
      next?.querySelector('textarea.note').focus({ preventScroll: true });
      show(next);
    }
    flush();
  }
  // ↵ sends the question it is pressed in, from its note box or a choice; ⌘↵ and Ctrl+↵ send all, from anywhere the focus
  // is in the sheet. A choice's Enter never submits the form as the browser would.
  on(sheet, 'keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.isComposing || ev.keyCode === 229) return;
    const all = (ev.metaKey || ev.ctrlKey) && !ev.altKey;
    const choice = ev.target.type === 'radio';
    const note = !choice && ev.target.matches('textarea.note');
    // A held key's repeats send nothing, and add no line to the box the focus moved to.
    if (ev.repeat) { if (all || choice || (note && !ev.shiftKey)) ev.preventDefault(); return; }
    if (all) { ev.preventDefault(); sheet.querySelector('form').requestSubmit(); return; }
    if (choice) ev.preventDefault();
    // In a box a plain ↵ sends only where there is a keyboard (ui.js sendNth), else it adds a line.
    if (choice ? ev.shiftKey || ev.altKey : !note || sendNth(ev) !== 0) return;
    ev.preventDefault();
    sendOne(ev.target.closest('section.q').dataset.q);
  });

  // docs/adr/2026-11-02-1822-each-question-has-its-own-prototype-eye.md, docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
  // A question's request (BoardUI.requestBy's event) goes into the outbox as `{key?, question, note, choice, sendId}`
  // for that question, its note box the note and its pick so far the choice. The question reads its request and
  // sending… at once; once the board has it the question leaves the open ones.
  // docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md: its text is its thread line's words, the
  // board's for the event it sends (BoardUI.requestWords), from the tap.
  async function ask(q, flag) {
    const { event, words } = BoardUI.requestBy('flag', flag);
    const key = keyOf(q.topic);
    const asked = await askFirst(key, flag);
    if (!asked) return;
    const d = shownDraft(q);
    const sendId = newSendId();
    const note = noteOf(q, d).trim();
    const choice = choiceOf(q, d);
    if (leftBehind(q, { note, choice })) toast(LEFT_BEHIND);
    const entry = { sendId, id: q.id, topic: q.topic, ...(key ? { key } : {}), ts: globalThis.BoardUI.madeNow(),
      text: BoardUI.requestWords({ number: numberOf(q), question: q.question, options: q.options, choice, note }),
      request: { kind: event, said: `${words}.`, data: { ...(key ? { key } : {}), question: q.id, note, choice, ...asked, sendId } } };
    status('');
    setQueued([...queued(), entry]);
    changed(entry, {});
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
  // A pick or note saved on another device, or made in a prototype's pill, draws its card here. The one whose note box is
  // being typed in draws as that box is left: left undrawn, a later keystroke would write its old words over the newer
  // note.
  atUnmount(BoardUI.questionDrafts.onTake((ids) => {
    if (!sheet.open) return;
    for (const id of ids) if (sheet.querySelector(`section.q[data-q="${CSS.escape(id)}"] textarea:focus`)) behind.add(id); else drawOne(id);
  }));
  on(sheet, 'focusout', (ev) => {
    if (!ev.target.matches?.('textarea.note') || !globalThis.BoardDraftBox.left(ev.target)) return;
    const id = ev.target.closest('section.q').dataset.q;
    if (behind.has(id)) globalThis.BoardDraftBox.afterPress(() => { if (sheet.open) drawOne(id); });
  });
  on(sheet, 'attach-change', () => { updateBar(); keepTyping(); });
  // An answer's box changing, an upload's progress, its end or an X on a failed file, draws its card again and keeps the
  // box for a reload. A set refused for a file that can never go up sends again once that file is off it.
  atUnmount(BoardAttach.onChange((box) => {
    const m = queued().find((o) => boxesOf(o).some((id) => boxOf(o, id) === box));
    if (!m) return;
    const id = boxesOf(m).find((x) => boxOf(m, x) === box);
    const saved = BoardAttach.saved(box, siteRoot);
    if (JSON.stringify(saved) !== JSON.stringify(m.uploads[id])) setQueued(queued().map((o) => (o.sendId === m.sendId ? { ...o, uploads: { ...o.uploads, [id]: saved } } : o)));
    if (m.refused && !boxesOf(m).some((x) => BoardAttach.list(boxOf(m, x), siteRoot).some((f) => f.final))) sends.mend(m.sendId);
    changed(m, {});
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
    const mark = ev.target.closest?.('section.q [data-try], section.q [data-unsend]');
    if (mark) { if (mark.dataset.try) (tryNow ?? sends.tryNow)(mark.dataset.try); else sends.dismiss(mark.dataset.unsend); return; }
    const request = ev.target.closest?.(`section.q ${REQUEST_BUTTON}`);
    if (!request || request.disabled) return;
    const q = questionsOf(topic).find((x) => x.id === request.closest('section.q').dataset.q);
    if (q) ask(q, BoardUI.requestOf(request));
  });
  // Back on top from a sheet opened over it (ui-sheet.js openSheet), such as a prototype whose pill drafted a pick, it
  // draws its questions again from their drafts.
  on(sheet, 'sheet-return', redraw);
  atUnmount(BoardUI.swipeToDismiss(sheet));
  // The view going takes its sheet out of the sheet stack (ui-sheet.js openSheet).
  atUnmount(() => sheet.close());
  on(sheet, 'cancel', (ev) => { ev.preventDefault(); close(); });

  // The topic the open sheet shows, else null.
  const save = () => (topic && sheet.open && !sheet.classList.contains('closing') ? { topic } : null);
  // A topic whose questions were all answered while the board was away stays closed.
  const reopen = (s) => { if (board() && questionsOf(s.topic).some((q) => q.state === 'open')) open(s.topic); };

  return { save, reopen, open, shows, redraw, refresh, filled, resend, sends, isOpen: () => sheet.open };
};
// docs/adr/2026-12-25-0335-the-questions-sheet-is-one-list-with-a-floating-send.md
// The sheet's dialog: the reader sheet's head, the questions scrolling in its body, and a pill with the status and Send
// floating over their end. One form holds the body and the pill, so Send and ⌘↵ submit the questions.
BoardQuestionsSheet.markup = (attrs = '') => `<dialog class="sheet reader-sheet questions-sheet"${attrs}>
  <div class="reader-head"><h2>questions</h2><span class="reader-ref"></span><button type="button" class="ghost" data-qs="close" aria-label="Close">✕</button></div>
  <form class="qs-form"><div class="reader-body" tabindex="0"></div>
    <div class="qs-foot"><span id="qstatus" role="status"></span>${globalThis.BoardUI.sendButton('Send', 0, ' id="send"', 'primary', globalThis.BoardUI.SEND_ALL_HINT)}</div></form>
</dialog>`;

// The board's sheet, over the lanes and the pane. Needs app-core.js and app-threads.js, whose card threads draw the
// answer outbox's lines (B.answerChanged).
BoardView.part((B) => {
  const { $, state } = B;
  const { clock, heldUrl, takeBack, shown, waits, keep } = B.outbox;
  // A topic's resolved questions: an active task's from the page's copy, any other's from the host.
  const resolvedOf = async (topic) => state.kept.resolved.get(state.board.ownerTopics.find((t) => t.id === topic)?.card) ?? globalThis.BoardUI.resolvedQuestions(B.site, topic);
  const qs = BoardQuestionsSheet($('#questionsSheet'), {
    board: () => state.board, threads: (key) => state.threadCache.get(key), send: (kind, data, signal, made) => B.send(kind, data, null, { signal, made }),
    clock, heldUrl, takeBack, shown, waits, keepQueued: (list) => keep(globalThis.BoardUI.ANSWER_OUTBOX, list), tryNow: (sendId) => B.trySend(sendId), unreachable: () => B.linkDown(), toast: (text) => B.toast(text),
    fetchResolved: resolvedOf, askFirst: (key, flag) => B.askFirst(B.cardOf(key), { flag }),
    on: B.on, atUnmount: B.atUnmount, alive: B.alive, store: B.store, changed: (m, how) => B.answerChanged(m, how), siteRoot: B.site.root,
  });
  // A card's Questions button or a thread's questions line opens it from its first question; a question the board
  // download left out as resolved still names its topic (topicOf). They are buttons, not links, so the router never sees
  // them and the page and its history stay as they were.
  B.on(B.root, 'click', (ev) => {
    const button = ev.target.closest?.('button[data-questions]');
    if (button) qs.open(button.dataset.questions);
  });
  B.keepSheet('questions', $('#questionsSheet'), qs.save, qs.reopen);
  Object.assign(B, { resolvedOf, openQuestionsSheet: qs.open, questionsSheetShows: qs.shows, resendAnswers: qs.resend, answerSends: qs.sends, refreshQuestions: qs.refresh, questionsFilled: qs.filled });
});
