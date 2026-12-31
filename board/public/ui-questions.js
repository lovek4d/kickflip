// Owner questions, for the questions sheet (app-questions-sheet.js). Needs ui.js, draft-box.js, ui-links.js and ui-enums.js.
(function () {
  // docs/adr/2026-11-05-2331-a-sent-answer-is-resolved-in-place-until-the-page-reloads.md: a sent question (isSent) draws
  // as resolvedCard, locked.
  const { esc, escText, time, ago, replyBody, sentFiles, dropZone, requestRow, linkText, refText, refWords, badge, opensHere, LINK_ARROW, isSent } = globalThis.BoardUI;
  // ui-markdown.js loads after this file, so markdown is looked up when a question draws.
  const markdown = (src, links) => globalThis.BoardUI.markdown(src, links);
  // A short id such as A or C2 leads the label; a word id such as "inline" would repeat it.
  const lead = (o) => (/^[A-Z][0-9]?$/i.test(o.id) ? `${o.id}. ` : '');
  // The pick's label, or its id while the question's options are still to come (questionCard).
  const choiceLabel = (q, id) => { const o = q.options?.find((x) => x.id === id); return o ? `${q.multi ? '' : lead(o)}${o.label}` : id || ''; };
  // suggested: the orchestrator's blue line under a suggested option's label, as HTML.
  const option = (o, { type = 'radio', name, checked = false, numbered = true, locked = false, suggested = '', links = {} }) => `<label class="opt"><input type="${type}" name="${esc(name)}" value="${esc(o.id)}" ${checked ? 'checked' : ''}${locked ? ' disabled' : ''}>
        <span><span class="lbl">${numbered ? escText(lead(o)) : ''}${refText(o.label, links)}</span>${o.recommended ? '<span class="rec">recommended</span>' : ''}${o.existing ? '<span class="exist">existing</span>' : ''}${suggested ? `<div class="suggested-why">Orchestrator choice: ${suggested}</div>` : ''}<div class="det">${o.detail ? markdown(o.detail, links) : ''}</div></span></label>`;
  // docs/adr/2026-11-04-2200-overnight-triage-suggests-your-earlier-answers.md
  // A question's pick on this device: its unsent draft, else its last answer, else the option the overnight triage
  // suggested, pre-checked so the topic's Send sends it.
  const choiceOf = (q, draft) => 'choice' in draft ? draft.choice : (q.answers.length ? q.answers[q.answers.length - 1].choice : q.suggested?.option ?? null);
  // A question's unsent note: its draft.
  const noteOf = (q, draft) => draft.note ?? '';
  // What the owner last sent on a question: the request a prototype or the grill holds it under, else its last answer.
  const lastSent = (q) => (q.state === 'requested' ? q.request : q.answers.at(-1));
  // A question's unsent {choice, note, files}, kept on its board's server as the draft q:<id> (shared/drafts.mjs: text is
  // the note, choice the pick, absent until one is made, and files its uploads, which attach.js holds and withFiles keeps
  // in step; docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md). The
  // questions sheet and the prototype viewer's pill (prototype-switcher.js) read and write it here: getDraft and
  // setDraft work on this page's copy, and setDraft saves it after a pause in typing, or at once on flush().
  // The design each prototype page last showed is a draft beside them, shown:<page>, a choice alone: looking at a design
  // isn't picking it. A save names the fields that changed and when by this device's clock, and the server keeps the
  // newest change to each (docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md).
  //   questionDrafts.use(site, kept)   starts a copy for that board's ClaudeSite.site, which a page does as it mounts,
  //                                    from what kept() gave as the board was last left, if anything
  //   questionDrafts.take(drafts)      a board answer's drafts: each newer than the page's replaces its copy, one the page
  //                                    has a change to only once the server has answered for it → the questions changed
  //   questionDrafts.flush(keepalive)  saves every unsaved one now; keepalive lets the request outlive the page, and sends
  //                                    again one still under way that might not
  //   questionDrafts.onTake(fn)        fn(ids) after the server's draft replaced those ids' copies, or told(id) → off
  //   questionDrafts.told(id)          id's copy was set outside the questions sheet, which draws it again
  //   questionDrafts.shown(page), show(page, option)  the design a prototype page last showed, undefined for none, and one
  //                                    the owner now looks at
  //   questionDrafts.kept()            as JSON, the designs last shown and every draft the server hasn't answered for
  //   questionDrafts.withFiles(root)   joins each question's uploads on the board at root to its draft, and puts a draft's
  //                                    in its box, which a page does once use has run → off, after which an upload still
  //                                    running joins its draft as it ends
  const questionDrafts = (function () {
    // Each by its draft's id: copies {choice?, note?, files?}, was the same as last set, whose fields a change is told by, heard
    // the server's draft, and changes {times, sending}: when each field the server hasn't answered for changed, and the
    // save carrying them, {keepalive}, null for none.
    const copies = new Map();
    const was = new Map();
    const heard = new Map();
    const changes = new Map();
    const listeners = new Set();
    let site = null;
    let timer = null;
    let moved = false;
    const isQuestion = (key) => key.startsWith('q:');
    const copyOf = (d) => ({ ...(d.choice === undefined ? {} : { choice: d.choice }), ...(d.text ? { note: d.text } : {}), ...(d.files?.length ? { files: d.files } : {}) });
    const sameFiles = (a = [], b = []) => a.length === b.length && a.every((f, i) => f.url === b[i].url);
    const put = (key, d) => { copies.set(key, d); was.set(key, { ...d }); };
    const hear = (key, d) => { const newer = d.at > (heard.get(key)?.at || ''); if (newer) heard.set(key, d); return newer; };
    // The server's draft in place of the copy, unless a change to it is still to be answered. → whether that changed it.
    function settle(key) {
      if (changes.has(key)) return false;
      const before = copies.get(key) ?? {};
      const now = copyOf(heard.get(key));
      put(key, now);
      return before.choice !== now.choice || (before.note || '') !== (now.note || '') || !sameFiles(before.files, now.files);
    }
    const tell = (keys) => { const ids = keys.filter(isQuestion).map((key) => key.slice(2)); if (ids.length) for (const fn of listeners) fn(ids); return ids; };
    function save(key, keepalive) {
      const to = site;
      const change = changes.get(key);
      const sending = change.sending = { keepalive };
      // Read as it is sent, so one sent again after a restart carries the newest, unless the page has gone to another board.
      let d = {};
      return globalThis.BoardUI.throughRestart(async () => {
        if (to === site) d = copies.get(key) ?? {};
        return globalThis.BoardDraftBox.post(to, { id: key, text: d.note ?? '', files: d.files ?? [], ...('choice' in d ? { choice: d.choice } : {}), times: change.times }, keepalive);
      }).then((kept) => {
        if (to !== site) return;
        hear(key, kept);
        // Changed again since, or sent again: that save's answer settles it.
        if (change.sending !== sending) return;
        changes.delete(key);
        if (settle(key)) tell([key]);
      }).catch(() => { if (change.sending === sending) change.sending = null; });
    }
    function flush(keepalive = false) {
      clearTimeout(timer);
      timer = null;
      return Promise.all([...changes].filter(([, { sending }]) => !sending || (keepalive && !sending.keepalive)).map(([key]) => save(key, keepalive)));
    }
    // A pick or note set leaves the files as they are, which only their box changes.
    /** @param {string} key @param {{ choice?: any, note?: string, files?: any[] }} said @param {any[]} [files] */
    function set(key, { files: _, ...said }, files = was.get(key)?.files) {
      const before = was.get(key) ?? {};
      const d = { ...said, ...(files?.length ? { files } : {}) };
      const { stamp } = globalThis.BoardDraftBox;
      const times = {
        ...(sameFiles(files, before.files) ? {} : { files: stamp(heard.get(key), 'files') }),
        ...(d.choice === before.choice ? {} : { choice: stamp(heard.get(key), 'choice') }),
        ...((d.note || '') === (before.note || '') ? {} : { text: stamp(heard.get(key), 'text') }),
      };
      put(key, d);
      if (!Object.keys(times).length) return;
      const change = changes.get(key) ?? { times: {}, sending: null };
      changes.set(key, Object.assign(change, { times: { ...change.times, ...times }, sending: null }));
      clearTimeout(timer);
      timer = setTimeout(flush, globalThis.BoardDraftBox.PAUSE_MS);
    }
    // This browser's own copies from before they lived on the server move once, each where the server has none. When one
    // was made isn't known, so any other change is newer.
    function moveLocal(drafts) {
      if (moved) return;
      moved = true;
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      for (const key of keys.filter((k) => k.startsWith('qdraft:'))) {
        const id = key.slice('qdraft:'.length);
        let d = {};
        try { d = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* a broken copy is dropped */ }
        localStorage.removeItem(key);
        if (!Object.keys(d).length || drafts['q:' + id]) continue;
        const time = new Date(0).toISOString();
        put('q:' + id, d);
        changes.set('q:' + id, { times: { ...('choice' in d ? { choice: time } : {}), ...(d.note ? { text: time } : {}) }, sending: null });
      }
      flush();
    }
    function withFiles(root) {
      const { BoardAttach } = /** @type {any} */ (globalThis);
      // The questions whose uploads were running at their last change, and the box being filled, which changes nothing.
      const running = new Set();
      let filling = false;
      function fill(ids) {
        for (const key of ids.map((id) => 'q:' + id)) {
          const files = copies.get(key)?.files ?? [];
          if (sameFiles(files, BoardAttach.files(key, root))) continue;
          filling = true;
          try { BoardAttach.clear(key, root); BoardAttach.restore(key, files, root); } finally { filling = false; }
        }
      }
      const unheard = BoardAttach.onChange((key) => {
        if (!isQuestion(key) || filling) return;
        if (BoardAttach.busy(key, root)) { running.add(key); return; }
        running.delete(key);
        set(key, copies.get(key) ?? {}, BoardAttach.files(key, root));
      });
      listeners.add(fill);
      fill([...copies.keys()].filter(isQuestion).map((key) => key.slice(2)));
      return () => {
        unheard();
        listeners.delete(fill);
        const to = site;
        // No page is left to send it again, so it goes as a change does (changes.js).
        for (const key of running) {
          BoardAttach.settled(key, root).then(() => globalThis.BoardUI.changes.send({ url: to.url('api/drafts'), name: `${to.url('api/drafts')} ${key} files`, quiet: true,
            body: { id: key, text: '', files: BoardAttach.files(key, root), times: { files: globalThis.BoardDraftBox.stamp(null, 'files') } } }));
        }
      };
    }
    return {
      withFiles,
      use(next, kept = []) {
        flush();
        site = next;
        for (const map of [copies, was, heard, changes]) map.clear();
        moved = false;
        for (const { key, copy, server, times } of kept) {
          put(key, copy);
          if (server) heard.set(key, server);
          if (times) changes.set(key, { times, sending: null });
        }
        flush();
      },
      get: (id) => copies.get('q:' + id) ?? {},
      set: (id, d) => set('q:' + id, d),
      take(drafts) {
        if (!drafts) return [];
        moveLocal(drafts);
        return tell(Object.entries(drafts).filter(([key, d]) => /^(q|shown):/.test(key) && hear(key, d) && settle(key)).map(([key]) => key));
      },
      shown: (page) => copies.get('shown:' + page)?.choice,
      show: (page, option) => set('shown:' + page, { choice: option }),
      kept: () => [...copies].filter(([key]) => !isQuestion(key) || changes.has(key)).map(([key, copy]) => ({ key, copy, server: heard.get(key), times: changes.get(key)?.times })),
      flush,
      onTake(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      told(id) { for (const fn of listeners) fn([id]); },
    };
  })();
  const getDraft = (id) => questionDrafts.get(id);
  const setDraft = (id, v) => questionDrafts.set(id, v);
  // A topic's resolved questions, which the board download leaves out
  // ([The board download leaves out resolved questions](../../docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md)).
  const resolvedQuestions = async (site, topic) => (await (await fetch(site.url('api/questions?topic=' + encodeURIComponent(topic)), { cache: 'no-store' })).json()).questions;
  // What a prototype's pill (prototype-switcher.js) reads and writes of a board: the reader sheet puts one on each
  // prototype's frame (app-reader.js framePage), and a viewer with no board around it makes its own.
  //   board()           the board as this page holds it, null before there is one
  //   landed()          whether that came from the server, so a question it lacks is gone; a saved copy may be behind
  //   draft(id), write(id, draft), save()  a question's unsent {choice, note}, the page's one copy; save() sends it now
  //   resolved(topic)   → the topic's resolved questions
  //   changed           the pill's own function, called after the board or a draft changed
  //   shown(page), show(page, option)  the design a prototype page last showed, on any device, undefined for none, and one
  //                     the owner now looks at
  const pillBoard = (site, { board, landed }) => ({
    board, landed, draft: getDraft, shown: questionDrafts.shown, show: questionDrafts.show,
    write(id, draft) { setDraft(id, draft); questionDrafts.told(id); },
    save: () => { questionDrafts.flush(true); },
    resolved: (topic) => resolvedQuestions(site, topic),
    changed: /** @type {null | (() => void)} */ (null),
  });
  // docs/adr/2026-11-15-0030-a-threads-questions-open-in-a-sheet-from-their-line.md
  // The open questions among qs the owner has changed since their last answer, with files attached,
  // or with a suggested option pre-checked and never answered: the ones a Send sends. A sent one is read-only.
  function pendingAnswers(qs, filesOf) {
    return qs.filter((q) => q.state === 'open').filter((q) => {
      const d = getDraft(q.id);
      if (filesOf(q).length) return true;
      const last = q.answers[q.answers.length - 1];
      // A cleared pick sends only with a note.
      if ('choice' in d && d.choice === null) return Boolean(d.note);
      if (!last && q.suggested) return true;
      if (!('choice' in d) && !d.note) return false;
      return !last || (d.choice ?? last.choice) !== last.choice || (d.note || '') !== (last.note || '');
    });
  }
  // A question's answer as an owner-answers event sends it.
  function answerOf(q, files) {
    const choice = choiceOf(q, getDraft(q.id));
    return { id: q.id, question: q.question, choice, label: choiceLabel(q, choice), note: noteOf(q, getDraft(q.id)).trim(), ...(files.length ? { files } : {}) };
  }
  // The handlers that write a question's draft as the owner picks and types in root's forms, the questions
  // sheet's (on is a view's B.on); changed runs after each write. Enter is the sheet's own (app-questions-sheet.js). A
  // clicked radio takes the focus, which Safari doesn't give it, so ↵ sends its question. A radio can't be unchecked
  // natively: a pointer press on a checked radio is noted and its click clears it, and Space clears it on the key, since
  // a browser sends no click for Space on a checked radio.
  // docs/adr/2026-12-25-0335-the-questions-sheet-is-one-list-with-a-floating-send.md: a tap anywhere in a drawn option's
  // box is a tap on that option, except on a link or as a drag that selected words.
  function wireAnswerForm(on, root, changed) {
    const draftOf = (el) => { const sec = el.closest('section.q'); return sec && { id: sec.dataset.q, d: getDraft(sec.dataset.q) }; };
    let pressed = null;
    const radioOf = (el) => (el.type === 'radio' ? el : el.closest?.('label.opt')?.querySelector('input[type=radio]'));
    const unpick = (radio) => {
      const at = draftOf(radio); if (!at) return;
      radio.checked = false;
      at.d.choice = null; setDraft(at.id, at.d); changed();
    };
    const tappedOption = (el) => {
      const box = el.closest?.('.drawn-option');
      if (!box || el.closest('label, a')) return null;
      const words = globalThis.getSelection();
      if (!words.isCollapsed && box.contains(words.anchorNode)) return null;
      return box.querySelector('input[type=radio]:not([disabled])');
    };
    on(root, 'change', (ev) => {
      const at = ev.target.type === 'radio' && draftOf(ev.target); if (!at) return;
      at.d.choice = ev.target.value; setDraft(at.id, at.d); changed();
    });
    on(root, 'pointerdown', (ev) => { const r = radioOf(ev.target); pressed = r?.checked ? r : null; });
    // A repeat of the key held down would pick it again.
    on(root, 'keydown', (ev) => {
      if (ev.key !== ' ' || ev.target.type !== 'radio' || !(ev.target.checked || ev.repeat)) return;
      ev.preventDefault();
      if (!ev.repeat) unpick(ev.target);
    });
    on(root, 'click', (ev) => {
      if (ev.target.type === 'radio') {
        ev.target.focus({ preventScroll: true });
        if (pressed === ev.target) unpick(ev.target);
        pressed = null;
        return;
      }
      const radio = tappedOption(ev.target);
      if (!radio) return;
      radio.focus({ preventScroll: true });
      if (radio.checked) { unpick(radio); return; }
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    });
    on(root, 'input', (ev) => {
      const at = ev.target.tagName === 'TEXTAREA' && draftOf(ev.target); if (!at) return;
      at.d.note = ev.target.value; setDraft(at.id, at.d); changed();
    });
    on(root, 'keydown', (ev) => {
      if (ev.target.tagName !== 'TEXTAREA') return;
      const request = globalThis.BoardUI.keyedRequest(ev, ev.target.closest('.composer'));
      if (request) { ev.preventDefault(); request.click(); }
    });
  }
  const suggestedLine = (q, o, links) => q.suggested?.option === o.id ? linkText(q.suggested.reason ?? `you answered this on ${q.suggested.task}: "${q.suggested.answer}"`, links) : '';

  // docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
  // Under the note box, the thread reply's row: the files, then the request words
  // and attach (ui.js requestRow). Each request is for that question alone, as `{key?, question, note, choice}`, and
  // takes it out of the open questions (docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md).
  const noteComposer = (q, note) => `<div class="composer" data-composer="${esc('q:' + q.id)}">${dropZone(`<textarea class="note" rows="1" maxlength="${globalThis.BoardDraftBox.CAP}" placeholder="Note (optional)">${esc(note || '')}</textarea>`)}
      <div class="note-tools"><div class="pending-files" data-files></div>${requestRow('q:' + q.id, { protoLabel: 'Ask for a prototype instead' })}</div></div>`;

  const RULE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';
  // Each of an answer's replies, oldest first.
  const repliesOf = (a, links) => (a.replies?.length ? a.replies : a.reply ? [a.reply] : []).map((r) => `<div class="rep${r.md ? ' md' : ''}"><div class="muted small">Claude</div>${replyBody(r, links)}</div>`).join('');
  function answerHistory(q, links = {}) {
    if (!q.answers.length) return '';
    const body = q.answers.map((a) => `<div class="ans"><div class="muted small">You · ${esc(time(a.ts))}</div>${linkText(choiceLabel(q, a.choice), links)}${a.note ? `<div>${linkText(a.note, links)}</div>` : ''}${sentFiles(a.files, a.uploads)}</div>
      ${repliesOf(a, links)}`).join('');
    const last = q.answers[q.answers.length - 1];
    return q.state === 'open' || !last.reply ? body : `<details><summary>Your answer and Claude's reply</summary>${body}</details>`;
  }
  // A prototype page in the site's public/ is the question's full-page viewer: it opens in place, shows one option at a
  // time, and its switcher drafts a pick (board/public/prototype-switcher.js,
  // docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md).
  const PROTOTYPE_PAGE = /^prototype-[\w-]+\.html(?:[?#]|$)/;
  const isPrototype = (url) => Boolean(url) && PROTOTYPE_PAGE.test(globalThis.location && url.startsWith(location.origin + '/') ? url.replace(/^[^?#]*\//, '') : url);
  const withParam = (url, key, value) => {
    const at = url.includes('#') ? url.indexOf('#') : url.length;
    return `${url.slice(0, at)}${url.slice(0, at).includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}${url.slice(at)}`;
  };
  const VISUAL_PAGE = /(?:^|\/)visuals\/[\w-]+\/[\w-]+\.html(?:[?#]|$)/;
  const questionLink = (url) => !url ? ''
    : VISUAL_PAGE.test(url) ? `<div class="small" style="margin-bottom:8px"><a href="${esc(url)}">See the visual ${LINK_ARROW}</a></div>`
    : isPrototype(url) ? `<a class="button proto-view" href="${esc(url)}">View prototypes</a>`
    : `<div class="small" style="margin-bottom:8px"><a href="${esc(url)}"${opensHere(url) ? '' : ' target="_blank" rel="noopener"'}>${esc(url.replace(/^https:\/\/(linear\.app\/[^/]+\/issue|github\.com)\//, ''))} ${LINK_ARROW}</a></div>`;

  // An option with `diagram` draws it with its `practice` in the question (docs/adr/2026-10-29-1639-a-questions-takes-show-inline.md).
  const drawn = (q) => q.options.some((o) => o.diagram);

  // rows: [[{text, tone?, to?}]], top to bottom. A box points at the boxes of the next row listed in `to`, else at all
  // of them; tone is a status colour's name.
  const TONES = ['quiet', 'info', 'notice', 'danger', 'success'];
  function diagram(rows, links) {
    const label = refWords(rows.map((row) => row.map((b) => b.text).join(', ')).join(' → '), links);
    return `<div class="flow" role="img" aria-label="${esc(label)}">${rows.map((row, i) => {
      const edges = i ? rows[i - 1].flatMap((b, from) => (b.to || row.map((_, n) => n)).map((to) => [from, to])) : [];
      const into = new Set(edges.map(([, to]) => to));
      const conn = edges.length ? `<svg class="flow-conn" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${edges.map(([from, to]) =>
        `<line x1="${((from + 0.5) / rows[i - 1].length) * 100}" y1="0" x2="${((to + 0.5) / row.length) * 100}" y2="100"/>`).join('')}</svg>` : '';
      return `${conn}<div class="flow-row${row.length > 3 ? ' dense' : ''}" style="grid-template-columns:repeat(${row.length},minmax(0,1fr))">${row.map((b, n) =>
        `<div class="flow-box${into.has(n) ? ' in' : ''}${TONES.includes(b.tone) ? ` tone-${b.tone}` : ''}">${refText(b.text, links)}</div>`).join('')}</div>`;
    }).join('')}</div>`;
  }
  const practice = (lines, links) => `<div class="practice"><b>In practice</b><ul>${lines.map((l) => `<li>${linkText(l, links)}</li>`).join('')}</ul></div>`;

  function drawnOptions(q, chosen, links, locked = false) {
    const name = 'c-' + q.id;
    return `<div class="drawn-options">${q.options.map((o) => `<article class="drawn-option" data-opt="${esc(o.id)}">${option(o, { name, checked: chosen === o.id, locked, suggested: suggestedLine(q, o, links), links })}${o.diagram ? diagram(o.diagram, links) + practice(o.practice || [], links) : ''}</article>`).join('')}</div>`;
  }
  // A confirm says why it is asked; its View prototypes opens the viewer on its one option (?variant=).
  const confirmLine = (q) => q.confirm_of && q.state === 'open' ? `<div class="pr-rule">${RULE_ICON}A pick with a note gets a one-option confirm once Claude has updated the option.</div>` : '';
  // docs/adr/2026-11-05-2331-a-sent-answer-is-resolved-in-place-until-the-page-reloads.md,
  // docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md
  // A sent or resolved question, read-only behind the resolved border: a plain Resolved badge, how Claude resolved it and
  // when (resolved_at), its last pick checked among locked options, each with its description and its diagram, if drawn,
  // and its last note and Claude's reply. reask is a re-ask under way
  // (docs/adr/2026-11-04-2001-a-resolved-question-is-read-only-and-can-be-asked-again.md).
  // sending: the answer outbox's entry for a question the board doesn't have the answer to yet (app-questions-sheet.js),
  // read-only with no badge, its sent line its time and where its send is (ui-progress-bar.js sendState)
  // (docs/adr/2026-11-16-0500-each-answered-question-shows-at-once-as-sending.md).
  // A question the owner sent to a prototype or the grill (requested) reads the request, with its pick and note, in
  // place of an answer's.
  // docs/adr/2026-12-08-0800-each-question-records-who-asked-it-and-who-resolved-it.md: who asked or resolved a question
  // (domain.mjs ownerQuestion's askedBy, resolvedBy), in small grey type; a question from before the fields shows nothing.
  const byWords = (verb, who, links) => (who ? ` <span class="muted small">${verb} by ${linkText(who, links)}</span>` : '');
  // A card's first line: "Question N", where it was asked and who asked it.
  const askedLine = (q, n, links) => `${[n ? `<b class="q-n">Question ${n}</b>` : '', linkText(q.source, links)].filter(Boolean).join(' · ')}${byWords('asked', q.askedBy, links)}`;
  function resolvedCard(q, links, n, sending = null) {
    const request = q.state === 'requested' ? q.request : null;
    const last = lastSent(q);
    const sentLine = sending ? `<div class="sent-line sending" data-send="${esc(sending.sendId)}">${sending.request ? `<span>${esc(sending.request.said)}</span><span>·</span>` : ''}<span>${esc(time(sending.ts))}</span><span>·</span>${globalThis.BoardUI.sendState(sending)}</div>`
      : last ? '<div class="sent-line">Sent.</div>' : '';
    const resolution = request ? globalThis.BoardUI.requestBy('event', request.kind).words : q.resolved;
    // What an agent handed back to end the owner's request opens from its words.
    const outcome = !resolution ? '' : !request && q.resolved_link ? `<a href="${esc(q.resolved_link)}">${esc(resolution)} ${LINK_ARROW}</a>.`
      : `${linkText(resolution, links)}${/[.!?]$/.test(resolution) ? '' : '.'}`;
    const acted = (q.resolved_at ? ` <span class="acted" title="${esc(time(q.resolved_at))}">acted on ${esc(ago(q.resolved_at))}</span>.` : '') + byWords('resolved', q.resolvedBy, links);
    const said = last && (last.note || last.reply || last.files?.length || last.uploads) ? `<div class="ans"><div class="muted small">You · ${esc(time(last.ts))}</div>${last.note ? `<div>${linkText(last.note, links)}</div>` : ''}${sentFiles(last.files, last.uploads)}</div>
      ${repliesOf(last, links)}` : '';
    return `<section class="q resolved" id="${esc(q.id)}" data-q="${esc(q.id)}">
      <div class="row" style="margin:0"><span class="muted small">${askedLine(q, n, links)}</span>${sending ? '' : badge('ready', '✓ Resolved')}</div>
      <h3>${linkText(q.question, links)}</h3>
      ${sentLine}
      ${q.context ? `<div class="ctx">${markdown(q.context, links)}</div>` : ''}
      ${questionLink(q.url)}
      ${outcome || acted ? `<div class="small muted resolved-line">${outcome}${acted}</div>` : ''}
      ${drawn(q) ? drawnOptions(q, last?.choice, links, true) : q.options.map((o) => option(o, { name: 'c-' + q.id, checked: last?.choice === o.id, locked: true, links })).join('')}
      ${said}
      ${q.reask ? '<div class="small muted reask-line">re-ask requested</div>' : ''}
    </section>`;
  }
  // An owner question from /api/board; draft is this device's unsent {choice, note}; links its ui-links.js linkContext.
  // sending: the question's entry in the answer outbox, which draws it as resolvedCard does with that answer.
  // settled: an open question's copy that has resolved since it drew (app-questions-sheet.js), drawn as it was with the
  // resolved border and badge, and inert. fresh: one that arrived while the sheet was open, marked new.
  function questionCard(q, { n = 0, draft = {}, links = {}, sending = null, settled = false, fresh = false } = {}) {
    // A first board's question, whose context and options the sync is still bringing (app-snapshot.js fillBoard).
    if (!q.options) return `<section class="q${q.urgent ? ' urgent' : ''}" id="${esc(q.id)}" data-q="${esc(q.id)}" data-q-loading><h3>${linkText(q.question, links)}</h3><p class="muted">Loading…</p></section>`;
    if (sending) {
      const said = sending.request ? sending.request.data : sending.answer;
      return resolvedCard({ ...q, answers: [...q.answers, { ts: sending.ts, choice: said.choice, note: said.note, files: said.files, uploads: sending.uploads }] }, links, n, sending);
    }
    if (isSent(q)) return resolvedCard(q, links, n);
    const chosen = choiceOf(q, draft);
    const stateBadge = settled ? badge('ready', '✓ Resolved') : badge('normal', 'open');
    return `<section class="q${q.urgent ? ' urgent' : ''}${settled ? ' resolved' : ''}${fresh ? ' q-new' : ''}" id="${esc(q.id)}" data-q="${esc(q.id)}"${settled ? ' inert' : ''}>
      <div class="row" style="margin:0"><span class="muted small">${fresh ? '<span class="qs-new-chip">new</span>' : ''}${askedLine(q, n, links)}</span>${stateBadge}</div>
      <h3>${linkText(q.question, links)}</h3>
      ${q.context ? `<div class="ctx">${markdown(q.context, links)}</div>` : ''}
      ${questionLink(q.confirm_of && isPrototype(q.url) ? withParam(q.url, 'variant', q.options[0].id) : q.url)}
      ${confirmLine(q)}
      ${drawn(q) ? drawnOptions(q, chosen, links) : q.options.map((o) => option(o, { name: 'c-' + q.id, checked: chosen === o.id, suggested: suggestedLine(q, o, links), links })).join('')}
      ${noteComposer(q, noteOf(q, draft))}
      ${answerHistory(q, links)}
    </section>`;
  }
  // A prototype viewer's Round pill and its sheet, on the full page (prototype-switcher.js) and in the board's right pane
  // (app-pane.js). pages: the card's prototype pages, oldest first, as /api/board's card prototypes.pages lists them: its
  // rounds ({n, q, url, confirm, state}) and the versions shown on its thread ({url, shown, title}). here is the page
  // open: a round's question id, or a shown version's page, prototype-<topic>.html. The pill names it, a round out of the
  // newest round's number; a card with a single page gets none. A visual's versions (ui-threads.js visualVersions,
  // {v, url, title, ts}) take the same pill and sheet, found by url.
  const isHere = (p, here) => (p.shown || p.v ? p.url === here : p.q === here);
  function pagePill(pages, here) {
    const at = (pages || []).find((p) => isHere(p, here));
    if (!at || pages.length < 2) return '';
    if (at.v) return `<button type="button" class="ps-chip" data-ps-top="pages">Version ${at.v} of ${pages.length}</button>`;
    const name = at.shown ? 'Shown version' : `Round ${at.n} of ${Math.max(...pages.filter((p) => !p.shown).map((p) => p.n))}`;
    return `<button type="button" class="ps-chip" data-ps-top="pages">${name} · earlier</button>`;
  }
  const ROUND_WORD = { open: 'open', requested: 'prototype requested' };
  function pageSheet({ ref, pages, here }) {
    // A visual's version says its title only where that differs from the newest's.
    const newest = pages.at(-1);
    const name = (p) => (p.v ? `Version ${p.v}${p.title === newest.title ? '' : ` · ${esc(p.title)}`}` : p.shown ? esc(p.title) : `Round ${p.n}${p.confirm ? ' confirm' : ''}`);
    const rows = [...pages].reverse().map((p) => `<button type="button" data-ps-page="${esc(p.url)}"><span>${name(p)}${isHere(p, here) ? ' · showing' : ''}</span><span>${p.v ? esc(globalThis.BoardUI.time(p.ts)) : p.shown ? 'shown' : ROUND_WORD[p.state] || 'answered'}</span></button>`);
    const versions = pages.filter((p) => p.v || p.shown).length;
    const what = !versions ? 'Rounds' : versions === pages.length ? 'Versions' : 'Rounds and versions';
    return `<div class="ps-sheet" role="dialog" aria-label="${what}"><h3>${what} on ${esc(ref)}</h3>${rows.join('')}</div>`;
  }

  // The outbox changing, for the views drawing rows from it: each listener runs after the outbox is written.
  const outboxListeners = new Set();
  const onOutbox = (fn) => { outboxListeners.add(fn); return () => outboxListeners.delete(fn); };
  const outboxChanged = () => outboxListeners.forEach((fn) => fn());
  // The answer outbox: the questions sheet's answer sets and requests the board hasn't recorded yet, kept in this browser
  // under the board's own keys (app-questions-sheet.js). idsOf: the questions an entry is for, a set's each answer's, a
  // request's its one. answerBox: where a set's answer to question id keeps its files until the set sends (attach.js).
  const ANSWER_OUTBOX = 'answer-sets';
  const idsOf = (m) => (m.answers ? m.answers.map((a) => a.id) : [m.id]);
  const answerBox = (sendId, id) => `send:${sendId}:${id}`;

  Object.assign(globalThis.BoardUI, { onOutbox, outboxChanged, ANSWER_OUTBOX, idsOf, answerBox, isPrototype, questionDrafts, resolvedQuestions, pillBoard, getDraft, setDraft, choiceLabel, choiceOf, noteOf, lastSent, pendingAnswers, answerOf, wireAnswerForm, option, answerHistory, questionCard, pagePill, pageSheet });
})();
