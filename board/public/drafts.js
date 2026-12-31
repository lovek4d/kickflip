// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
// A view's composer drafts, kept on its site's server (shared/drafts.mjs), so they follow the owner across devices and
// reloads: BoardDrafts.create(B) → B.drafts, for each [data-composer] box whose id is ask (New task) or item:<card key>
// (a thread reply). A draft is the box's text and its uploaded files. Each change to it, the text as it is typed or the
// files with none still uploading, goes to draft-sends.js, which keeps it on this device and sends it until the server
// has it; what the box already holds in step sends nothing.
// A change says when it was made by this device's clock, and the server keeps the newest change to each field and answers
// with the draft as it keeps it (docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md).
// The site's answers carry every draft, {id: {text, files, at, times}}, at the server's time of its last save, which the
// view hands to take. A box and its files show the server's draft with the changes it hasn't answered for over it, except
// a box with focus (unless it is empty and has yet to be typed in or take a draft), which takes it once it loses focus.
//   B.drafts.take(drafts, cards)   a site answer's drafts, and the keys of the cards it shows
//   B.drafts.text(id)              the text a box drawn anew starts with
//   B.drafts.put(id, text)         puts text in the box, drawn or not, and saves it (an unsent message back in it)
//   B.drafts.keepShown(id)         a tap is taking the box's words: it shows them, whatever its draft gets, until the
//                                  function this returns is called
//   B.drafts.send(id, ta, current, run)  Send: blurs ta, runs run(), then empties the box (current(), as drawn now)
//                                  and its draft; a failed run keeps both. Words the draft got that the box never showed
//                                  stay in it, and show in the emptied box. Input is dropped meanwhile and for a moment
//                                  after, since iOS commits a pending predictive-text word after Send empties the box.
// Load this after draft-sends.js and attach.js, and before app.js.
globalThis.BoardDrafts = (function () {
  const { BoardDraftBox, BoardUI: { draftSends } } = /** @type {any} */ (globalThis);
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
    // id → the {text, files} the box last held in step with its draft: as drawn, taken or changed here.
    const synced = new Map();
    // The boxes whose synced draft is the board's saved copy's, which the first load may correct in a focused box.
    const fromCopy = new Set();
    const sync = (id, draft) => {
      synced.set(id, draft);
      if (B.state.landed) fromCopy.delete(id); else fromCopy.add(id);
    };
    const quiet = new Map();
    // The boxes keepShown holds as they are, one entry a call.
    const taking = new Set();
    // The box fill is putting a draft's files in, whose attach changes save nothing.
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
    // The draft as this device has it: the server's, with the changes it hasn't answered for over it.
    const draftOf = (id) => draftSends.over(known.get(id) ?? EMPTY, draftSends.of(site, id));

    function save(id, { text = undefined, now = false } = {}) {
      const draft = { ...held(id), ...(text === undefined ? {} : { text }) };
      const was = synced.get(id) ?? EMPTY;
      if (same(draft, was)) return;
      synced.set(id, draft);
      fromCopy.delete(id);
      const over = draftOf(id);
      draftSends.put(site, { id, ...draft, times: {
        ...(draft.text === was.text ? {} : { text: BoardDraftBox.stamp(over, 'text') }),
        ...(sameFiles(draft, was) ? {} : { files: BoardDraftBox.stamp(over, 'files') }),
      } }, { now });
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
        draftSends.put(site, { id, text, files: [], times: { text: new Date(0).toISOString() } }, { now: true });
        fill(id);
      }
    }

    // The draft into its box and files, unless the box is being typed in or sent from, or holds what no draft has.
    function fill(id) {
      if ([...taking].some((t) => t.id === id)) return;
      if (!known.has(id) && !draftSends.of(site, id)) return;
      const d = draftOf(id);
      const mine = held(id);
      const ta = box(id);
      // A box focused before its first draft came from the server, and not yet typed in, has nothing to keep, so it
      // takes it.
      const typing = ta && document.activeElement === ta && synced.has(id) && !fromCopy.has(id);
      if (typing || !same(mine, synced.get(id) ?? EMPTY)) return;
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

    function hear(id, d) {
      if (d.at <= (known.get(id)?.at || '')) return false;
      known.set(id, d);
      return true;
    }
    function take(drafts, cards = []) {
      if (!drafts) return;
      moveLocal(drafts, cards);
      for (const [id, d] of Object.entries(drafts)) if (KEPT.test(id) && hear(id, d)) fill(id);
    }

    function text(id) {
      if (!known.has(id) && !draftSends.of(site, id)) return '';
      const d = draftOf(id);
      sync(id, { text: d.text, files: d.files });
      return d.text;
    }

    function put(id, value) {
      const ta = box(id);
      if (ta) ta.value = value;
      save(id, { text: value, now: true });
    }

    function keepShown(id) {
      const tap = { id };
      taking.add(tap);
      return () => { taking.delete(tap); fill(id); };
    }

    async function send(id, ta, current, run) {
      const release = keepShown(id);
      quiet.set(id, Infinity);
      ta.blur();
      try {
        await run();
        const now = current();
        if (now) now.value = '';
        // Words the box never showed aren't the ones sent, so they don't empty with it.
        const was = synced.get(id);
        if (was && draftOf(id).text !== BoardDraftBox.fit(was.text)) synced.set(id, { ...was, text: '' });
        save(id, { text: '', now: true });
        quiet.set(id, Date.now() + QUIET_MS);
      } catch (e) { quiet.delete(id); save(id, { now: true }); throw e; } finally { release(); }
    }

    B.on(B.root, 'input', (ev) => {
      const id = idOf(ev.target);
      if (!id) return;
      if (quieted(id)) {
        if (quiet.get(id) !== Infinity) ev.target.value = synced.get(id)?.text ?? '';
        return;
      }
      // Typed in, so no longer a box that has yet to take its first draft.
      if (!synced.has(id)) synced.set(id, EMPTY);
      save(id);
    });
    B.on(B.root, 'focusout', (ev) => {
      const id = idOf(ev.target);
      if (!id || quieted(id)) return;
      save(id, { now: true });
      fill(id);
    });
    B.own(BoardAttach.onChange((id) => { if (KEPT.test(id) && id !== restoring && !BoardAttach.busy(id, site) && !quieted(id)) save(id, { now: true }); }));
    B.own(draftSends.onKept(({ root, id }, kept) => {
      if (root !== site || !KEPT.test(id)) return;
      hear(id, kept);
      fill(id);
    }));
    // What an earlier page left unsent, before any answer of the server's.
    for (const { draft } of draftSends.all(site)) if (KEPT.test(draft.id)) fill(draft.id);

    return { take, text, put, keepShown, send };
  }

  return { create };
})();
