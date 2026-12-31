// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
// A view's composer drafts, kept on its site's server (shared/drafts.mjs), so they follow the owner across devices and
// reloads: BoardDrafts.create(B) → B.drafts, for each [data-composer] box whose id is ask (New task) or item:<card key>
// (a thread reply). A draft is the box's text and its uploaded files. It goes to POST <site>/api/drafts after a pause
// in typing, as the box loses focus, as its files change with none still uploading, and as the page hides or the view
// unmounts (draft-box.js, which also caps each box). One box's saves go one at a time, except as the page hides or the
// view unmounts, when what the server hasn't answered for is sent at once; a save of what the server already has sends
// nothing.
// A save names what changed, the text or the files, and when by this device's clock, and the server keeps the newest
// change to each and answers with the draft as it keeps it
// (docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md).
// The site's answers carry every draft, {id: {text, files, at, times}}, at the server's time of its last save, which the
// view hands to take: a draft newer than the page has fills its box and files, except a box with focus (unless it is
// empty and has yet to be typed in or take a draft) and one with a change the server hasn't answered for, which take the
// server's once the box loses focus and the change is answered.
//   B.drafts.take(drafts, cards)   a site answer's drafts, and the keys of the cards it shows
//   B.drafts.text(id)              the text a box drawn anew starts with
//   B.drafts.put(id, text)         puts text in the box, drawn or not, and saves it (an unsent message back in it)
//   B.drafts.send(id, ta, current, run)  Send: blurs ta, runs run(), then empties the box (current(), as drawn now)
//                                  and its draft; a failed run keeps both. Input is dropped meanwhile and for a moment
//                                  after, since iOS commits a pending predictive-text word after Send empties the box.
// Load this after draft-box.js and attach.js, and before app.js.
globalThis.BoardDrafts = (function () {
  const { BoardDraftBox } = globalThis;
  const QUIET_MS = 1000;
  const KEPT = /^(ask|item:.+)$/;
  const EMPTY = Object.freeze({ text: '', files: [] });
  const sameFiles = (a, b) => JSON.stringify(a.files.map((f) => f.url)) === JSON.stringify(b.files.map((f) => f.url));
  const same = (a, b) => a.text === b.text && sameFiles(a, b);
  // This browser's drafts from before they lived on the server: the store key each box kept its text under.
  const localKey = (id) => (id === 'ask' ? 'draft:ask' : 'draft:' + id.slice('item:'.length));

  function create(B) {
    const site = B.site.root;
    // id → the newest {text, files, at, times} the server has, as far as this page has heard.
    const known = new Map();
    // id → the {text, files} the box last held in step with the server: as drawn, taken or sent.
    const synced = new Map();
    // id → when the box was last typed in, since its last save.
    const typedAt = new Map();
    // id → the {text?, files?} times of a save that failed, which the box's next save carries.
    const unsaved = new Map();
    // The boxes whose synced draft is the board's saved copy's, which the first load may correct in a focused box.
    const fromCopy = new Set();
    const sync = (id, draft) => {
      synced.set(id, draft);
      if (B.state.landed) fromCopy.delete(id); else fromCopy.add(id);
    };
    // id → the cancel of the box's pause timer.
    const waiting = new Map();
    // id → the box's saves, one after another.
    const chains = new Map();
    // id → {draft, times, keepalive}: the box's newest save the server hasn't answered yet, times holding those of the
    // saves it took the place of.
    const unanswered = new Map();
    const quiet = new Map();
    // The box take is putting a draft's files in, whose attach changes save nothing.
    let restoring = null;
    let moved = false;

    const box = (id) => B.$(`[data-composer="${CSS.escape(id)}"] textarea`);
    const idOf = (el) => {
      if (el?.tagName !== 'TEXTAREA') return null;
      const id = el.closest?.('[data-composer]')?.dataset.composer;
      return id && KEPT.test(id) ? id : null;
    };
    const held = (id) => ({ text: box(id)?.value ?? synced.get(id)?.text ?? '', files: BoardAttach.files(id, site) });
    const quieted = (id) => (quiet.get(id) || 0) > Date.now();

    // A keepalive save, for a page that may be going away, is sent at once; any other waits its turn, and is dropped if
    // a newer one has taken its place by then.
    function post(id, draft, changed, keepalive = false) {
      synced.set(id, draft);
      fromCopy.delete(id);
      const times = { ...unsaved.get(id), ...unanswered.get(id)?.times, ...changed };
      unsaved.delete(id);
      const entry = { draft, times, keepalive };
      unanswered.set(id, entry);
      const request = async () => {
        if (unanswered.get(id) !== entry) return;
        try {
          // One a restart turned away goes again, unless a newer save has taken its place.
          const kept = await globalThis.BoardUI.throughRestart(async () => {
            if (unanswered.get(id) !== entry) throw new Error('a newer save took its place');
            return BoardDraftBox.post(B.site, { id, ...draft, times }, keepalive);
          });
          if (kept.at > (known.get(id)?.at || '')) known.set(id, kept);
        } catch {
          if (unanswered.get(id) === entry) unsaved.set(id, times);
        }
        if (unanswered.get(id) !== entry) return;
        unanswered.delete(id);
        fill(id);
      };
      const before = chains.get(id) || Promise.resolve();
      const run = keepalive ? Promise.all([before, request()]) : before.then(request);
      chains.set(id, run);
      return run;
    }
    function save(id, { text, keepalive = false } = {}) {
      waiting.get(id)?.();
      waiting.delete(id);
      const draft = { ...held(id), ...(text === undefined ? {} : { text }) };
      const was = synced.get(id) ?? EMPTY;
      const typed = text === undefined ? typedAt.get(id) : undefined;
      typedAt.delete(id);
      if (same(draft, was) && !unsaved.has(id)) return chains.get(id);
      return post(id, draft, {
        ...(draft.text === was.text ? {} : { text: typed ?? BoardDraftBox.stamp(known.get(id), 'text') }),
        ...(sameFiles(draft, was) ? {} : { files: BoardDraftBox.stamp(known.get(id), 'files') }),
      }, keepalive);
    }
    // As the page may go away: saves what is still in a pause, and sends again, keepalive, a save the server hasn't
    // answered, which a reload would drop from its queue or cut off in flight.
    function saveAll() {
      for (const id of [...waiting.keys()]) save(id, { keepalive: true });
      for (const [id, { draft, keepalive }] of [...unanswered]) if (!keepalive) post(id, draft, {}, true);
    }

    // The drafts this browser kept itself move to the server once, each where the server has none for its box. When one
    // was typed isn't known, so any other change is newer.
    function moveLocal(drafts, cards) {
      if (moved) return;
      moved = true;
      for (const id of ['ask', ...cards.map((k) => 'item:' + k)]) {
        const text = B.store.get(localKey(id), null);
        if (text === null) continue;
        B.store.remove(localKey(id));
        if (typeof text !== 'string' || !text || drafts[id]) continue;
        const ta = box(id);
        if (ta && !ta.value) ta.value = text;
        known.set(id, { text, files: [], at: '' });
        post(id, { text, files: [] }, { text: new Date(0).toISOString() });
      }
    }

    // The server's draft as last heard into its box and files, unless the box is being typed in or has a change the
    // server hasn't answered for.
    function fill(id) {
      const d = known.get(id);
      if (!d) return;
      const mine = held(id);
      const ta = box(id);
      // A box focused before its first draft came from the server, and not yet typed in, has nothing to keep, so it
      // takes it.
      const typing = ta && document.activeElement === ta && synced.has(id) && !fromCopy.has(id);
      if (waiting.has(id) || unanswered.has(id) || unsaved.has(id) || typing || !same(mine, synced.get(id) ?? EMPTY)) return;
      // The draft of words past the cap is what fits of them, and the box keeps them whole.
      const text = BoardDraftBox.fit(mine.text) === d.text ? mine.text : d.text;
      sync(id, { text, files: d.files });
      if (ta && ta.value !== text) ta.value = text;
      if (sameFiles(mine, d)) return;
      // The box's uploaded files change to the draft's, which saves nothing back. One not up yet stays (attach.js clear).
      restoring = id;
      try {
        BoardAttach.clear(id, site);
        BoardAttach.restore(id, d.files, site);
      } finally { restoring = null; }
    }

    function take(drafts, cards = []) {
      if (!drafts) return;
      moveLocal(drafts, cards);
      for (const [id, d] of Object.entries(drafts)) {
        if (d.at <= (known.get(id)?.at || '')) continue;
        known.set(id, d);
        fill(id);
      }
    }

    function text(id) {
      if (unanswered.has(id) || unsaved.has(id)) return synced.get(id).text;
      const d = known.get(id);
      if (!d) return '';
      sync(id, { text: d.text, files: d.files });
      return d.text;
    }

    function put(id, value) {
      const ta = box(id);
      if (ta) ta.value = value;
      return save(id, { text: value });
    }

    async function send(id, ta, current, run) {
      quiet.set(id, Infinity);
      ta.blur();
      waiting.get(id)?.();
      waiting.delete(id);
      try { await run(); } catch (e) { quiet.delete(id); save(id); throw e; }
      const now = current();
      if (now) now.value = '';
      save(id, { text: '' });
      quiet.set(id, Date.now() + QUIET_MS);
    }

    B.on(B.root, 'input', (ev) => {
      const id = idOf(ev.target);
      if (!id) return;
      if (quieted(id)) {
        if (quiet.get(id) !== Infinity) ev.target.value = '';
        return;
      }
      // Typed in, so no longer a box that has yet to take its first draft.
      if (!synced.has(id)) synced.set(id, EMPTY);
      typedAt.set(id, BoardDraftBox.stamp(known.get(id), 'text'));
      waiting.get(id)?.();
      waiting.set(id, B.later(BoardDraftBox.PAUSE_MS, () => { waiting.delete(id); save(id); }));
    });
    B.on(B.root, 'focusout', (ev) => {
      const id = idOf(ev.target);
      if (!id || quieted(id)) return;
      save(id);
      fill(id);
    });
    BoardDraftBox.onHide(B, saveAll);
    B.atUnmount(BoardAttach.onChange((id) => { if (KEPT.test(id) && id !== restoring && !BoardAttach.busy(id, site) && !quieted(id)) save(id); }));

    return { take, text, put, send };
  }

  return { create };
})();
