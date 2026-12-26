// docs/adr/2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md
// The board search: the bar under the header that the header's magnifier, f pressed twice or / opens. As the owner types,
// the New strip and every lane keep only the tasks holding every word (ui-cards.js searchWords and
// cardMatches; app-lanes.js, app-asks.js), and Done also fetches the archive's matches (app-lanes.js findArchived). Enter opens the top match on a desktop; on a phone the keyboard's Search key,
// or a drag on the page, hides the keyboard and keeps the filter. Esc or the × clears the search and closes the bar. The
// words live in memory only, so a reload ends the search and a switch to another board and back keeps it. The card chain filter, a card menu's Linked, lives here too
// (below). Needs app-core.js, and app.js's render and focusCard.
BoardView.part((B) => {
  const { $, state } = B;
  const bar = $('#searchBar');
  const field = $('#searchField');
  const opener = $('#searchOpen');
  // What narrows the board, kept over a switch to another board and back: the search as typed and its open bar, and the
  // chain and the tag below.
  const kept = B.place?.search;
  field.value = kept?.typed || '';
  const typedWords = () => BoardUI.searchWords(field.value);
  let words = typedWords();
  if (kept?.open) showBar();
  if (state.found.pending) B.findArchived(words);
  B.keep(() => ({ search: { open: !bar.hidden, typed: field.value, linked, tagged } }));
  const searchWords = () => words;
  const draw = () => { if (state.board) B.render(); };
  const desktop = () => matchMedia('(min-width: 900px)').matches;

  function showBar() {
    bar.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
  }
  function openSearch() {
    showBar();
    field.focus({ preventScroll: true });
  }
  function endSearch() {
    field.value = '';
    field.blur();
    const close = () => {
      bar.hidden = true;
      opener.setAttribute('aria-expanded', 'false');
    };
    if (words.length) bringBack(close); else B.steadyPastKeyboard(close);
  }
  // Each change of the words shows the results from the first.
  function narrow(next) {
    words = next;
    B.findArchived(words);
    draw();
    B.toTop();
  }
  // docs/adr/2026-12-26-0612-one-order-says-what-the-board-holds.md
  // With no words left, the hidden tasks come back around what the board holds. The bar closes in the same step, since its
  // height moves the lanes. With nothing to hold, the board goes to its top.
  function bringBack(close = () => {}) {
    const held = B.steadyPastKeyboard(() => {
      close();
      words = [];
      B.findArchived(words);
      draw();
    });
    if (!held) B.toTop();
  }
  B.on(B.root, 'input', (ev) => {
    if (ev.target !== field) return;
    const next = typedWords();
    if (next.join(' ') === words.join(' ')) return;
    if (next.length) narrow(next); else bringBack();
  });
  // The × ends the search on pointerdown, held from blurring the field: on a phone the touch would otherwise drop the
  // keyboard first, and the viewport resizing under the finger would swallow the click. A click still ends it from the
  // keyboard. The bar is gone by touchend, so the touch's own click would land on what is then under the finger (a card,
  // the +); touchend's preventDefault cancels it.
  B.on(B.root, 'pointerdown', (ev) => {
    if (!ev.target.closest?.('[data-search-clear]')) return;
    ev.preventDefault();
    endSearch();
  });
  B.on(B.root, 'touchend', (ev) => {
    if (ev.target.closest?.('[data-search-clear]')) ev.preventDefault();
  });
  B.on(B.root, 'click', (ev) => {
    if (ev.target.closest?.('#searchOpen')) { ev.preventDefault(); openSearch(); }
    else if (ev.target.closest?.('[data-search-clear]')) endSearch();
  });

  // The top match: the New strip's first entry, else the first card down the lanes. A card or
  // a New entry with a card opens as a pick does.
  function openTop() {
    const top = $('#newStrip .new-entry[data-new]') || $('#lanes details.item');
    if (!top) return;
    if (top.dataset.key) B.focusCard(top.dataset.key);
    else { B.scrollInto(top, { block: 'center' }); B.highlight(top); }
  }

  // f twice within TWICE_MS, or /, opens the bar, as n twice opens New task (new-task.js): never from a text box, with a
  // modifier, nor a board that is down or hidden, nor from a key switch mode used (sidebar.js), which comes
  // defaultPrevented. Any other key between the two f's starts the pair again.
  const TWICE_MS = 500;
  let lastF = -Infinity;
  const inField = (el) => el?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  const down = () => B.root.classList.contains('down');
  // Escape belongs to an open sheet first; the shortcut keys fire over one.
  const overSheet = (ev) => ev.target?.closest?.('dialog') || $('dialog[open]');
  B.on(document, 'keydown', (ev) => {
    if (ev.target === field) {
      if (ev.key === 'Escape') { ev.preventDefault(); endSearch(); }
      else if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        field.blur();
        if (desktop()) openTop();
      }
      return;
    }
    if (ev.key === 'Escape') {
      if (ev.defaultPrevented || inField(ev.target) || down() || overSheet(ev)) return;
      if (!bar.hidden) endSearch();
      else if (linked) endLinked();
      else endTag();
      return;
    }
    if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat || ev.isComposing
      || (ev.key !== 'f' && ev.key !== '/') || inField(ev.target) || down()) { lastF = -Infinity; return; }
    if (ev.key === 'f' && ev.timeStamp - lastF > TWICE_MS) { lastF = ev.timeStamp; return; }
    lastF = -Infinity;
    ev.preventDefault();
    // New task and the shortcuts help are centred modals that keep the page inert, so they close as Esc closes them
    // (a New task draft is kept) and the search opens once they have.
    const modal = [$('#sheet'), document.querySelector('#shortcutsSheet')].find((el) => el?.open);
    const search = () => { BoardUI.focusLeftPane(B.root); openSearch(); };
    if (!modal) { search(); return; }
    modal.addEventListener('close', search, { once: true });
    modal.dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  // iOS keeps the fixed bar on the layout viewport, so while the field has focus --kb, measured as ui-sheet.js measures a
  // sheet's, lifts the bar above the keyboard (base.css .search-bar).
  const vv = window.visualViewport;
  const fitKeyboard = () => bar.style.setProperty('--kb', (vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0) + 'px');
  B.on(field, 'focus', () => {
    fitKeyboard();
    vv?.addEventListener('resize', fitKeyboard);
    vv?.addEventListener('scroll', fitKeyboard);
  });
  B.on(field, 'blur', () => {
    vv?.removeEventListener('resize', fitKeyboard);
    vv?.removeEventListener('scroll', fitKeyboard);
    bar.style.removeProperty('--kb');
  });
  // A drag on the page while the search has the keyboard hides it, keeping the filter.
  B.on(document, 'touchmove', (ev) => {
    if (document.activeElement === field && !bar.contains(ev.target)) field.blur();
  }, { passive: true });

  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
  // A card's Linked (its "…" menu, app-cards.js) narrows the lanes to the card's chain
  // (ui-cards.js linkedKeys) over every card the page holds: the board's, Done's archive pages and the search's archive
  // matches. Choosing again on any card re-roots it there. The banner's × or Esc (once the search bar is closed) ends
  // it. Like the words, it lives in memory only.
  let linked = kept?.linked || null;
  const linkedTo = () => linked;
  function linkedKeys() {
    if (!linked) return null;
    const byKey = new Map([...state.found.cards, ...state.archived.linked, ...state.archived.cards, ...state.board.items].map((c) => [c.key, c]));
    return BoardUI.linkedKeys(byKey, linked.key);
  }
  function showLinked(key) {
    linked = { key };
    draw();
  }
  function endLinked() {
    if (!linked) return;
    linked = null;
    draw();
  }
  B.on(B.root, 'click', (ev) => { if (ev.target.closest?.('[data-linked-end]')) endLinked(); });

  // docs/adr/2026-11-22-0300-a-tag-chip-narrows-the-board-under-its-own-banner.md
  // A tap on a card's tag chip, or on a name in its open Tags row, narrows the lanes to the cards carrying that tag (names differing only in case are one
  // tag), over every card the page holds, as the chain does. It is one tag at a time, a tap on another chip moving it,
  // and it stacks with the chain, the filter and the search, all intersecting. The banner's × or Esc (once the search
  // bar is closed and no chain is on) ends it. Like the words, it lives in memory only.
  // Its key is the card the tag was opened from, whose thread takes the banner's Archive or Restore line.
  let tagged = kept?.tagged || null;
  const taggedName = () => tagged?.name ?? null;
  const taggedKey = () => tagged.key;
  const tagArchived = (name) => (state.board.archivedTags || []).some((t) => t.toLowerCase() === name.toLowerCase());
  const carries = (it) => (it.tags || []).some((t) => t.toLowerCase() === tagged.name.toLowerCase());
  const taggedHides = (it) => tagged !== null && !carries(it);
  const taggedCards = () => {
    const byKey = new Map([...state.found.cards, ...state.archived.linked, ...state.archived.cards, ...state.board.items].map((c) => [c.key, c]));
    return [...byKey.values()].filter((c) => !c.isNew && carries(c));
  };
  function showTag(name, key) {
    tagged = { name, key };
    draw();
  }
  function endTag() {
    if (tagged === null) return;
    tagged = null;
    draw();
  }
  // A chip in its card's summary: the tap must not toggle the card.
  const chipTap = (ev) => ev.target.closest?.('[data-tag-filter]');
  const showChip = (chip) => showTag(chip.dataset.tagFilter, chip.closest('details.item').dataset.key);
  B.on(B.root, 'click', (ev) => {
    const chip = chipTap(ev);
    if (chip) { ev.preventDefault(); showChip(chip); }
    else if (ev.target.closest?.('[data-tag-end]')) endTag();
  });
  B.on(B.root, 'keydown', (ev) => {
    if ((ev.key !== 'Enter' && ev.key !== ' ') || !chipTap(ev)) return;
    ev.preventDefault();
    showChip(chipTap(ev));
  });

  Object.assign(B, { searchWords, endSearch, linkedTo, linkedKeys, showLinked, endLinked, taggedName, taggedKey, tagArchived, taggedHides, taggedCards, showTag, endTag });
});
