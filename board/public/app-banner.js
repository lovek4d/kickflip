// The banners at the top of the board view: what narrows the board (the chain, tag and filter banners), and the sends
// still trying. Needs app-core.js.
BoardView.part((B) => {
  const { $, state, plural, svg } = B;
  const { esc } = BoardUI;

  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
  // The chain banner while a card's Linked narrows the board (app-search.js linkedTo): the hub's hold banner
  // (hub.css .hold-banner), in blue as information, reading Linked to the card, its × ending it.
  const X = svg('<path d="M18 6 6 18M6 6l12 12"/>', 16);
  const FILTER = svg('<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>', 16);
  function renderLinked() {
    const el = $('#linkedBanner');
    const linked = B.linkedTo();
    el.hidden = !linked;
    if (!linked) { BoardUI.setHTML(el, ''); return; }
    const root = [...state.board.items, ...state.archived.cards, ...state.archived.linked, ...state.found.cards].find((c) => c.key === linked.key);
    BoardUI.setHTML(el, `<div class="hold-banner linked" role="status">${BoardUI.LINK}<span>Linked to <b>${esc(root?.ref || linked.key)}</b></span>`
      + `<button type="button" class="btn quiet" data-linked-end aria-label="Show every card" title="Show every card (Esc)">${X}</button></div>`);
  }

  // docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
  // While any filter box is unchecked, the filter banner is the one place the state shows, never the header: the chain
  // banner's style, under it when a chain is on too, reading the checked boxes' names and how many of the board's cards
  // the filter hides, its × resetting the filter.
  function renderFilterBanner() {
    const el = $('#filterBanner');
    const off = state.boardFilter;
    const words = BoardUI.filterWords(off);
    el.hidden = !off.length;
    if (!off.length) { BoardUI.setHTML(el, ''); return; }
    const hidden = state.board.items.filter((it) => !it.isNew && BoardUI.filterHides(it, off)).length;
    BoardUI.setHTML(el, `<div class="hold-banner linked" role="status">${FILTER}<span>Showing <b>${esc(words)}</b> · ${hidden} hidden</span>`
      + `<button type="button" class="btn quiet" data-filter-end aria-label="Reset the filter" title="Reset the filter">${X}</button></div>`);
  }
  B.on(B.root, 'click', (ev) => { if (ev.target.closest?.('[data-filter-end]')) B.clearFilter(); });

  // docs/adr/2026-11-22-0300-a-tag-chip-narrows-the-board-under-its-own-banner.md
  // The tag banner while a tag chip narrows the board (app-search.js showTag): the chain banner's style, under it,
  // reading the tag and how many cards the page holds that carry it, with Archive, or Restore for an archived tag, its ×
  // ending the tag. The tap is a tag-archive {key, tag, on} through the outbox of the card the tag was opened from; the
  // board's answer redraws the banner (docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md).
  const TAG = svg('<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>', 16);
  function renderTagBanner() {
    const el = $('#tagBanner');
    const name = B.taggedName();
    el.hidden = name === null;
    if (name === null) { BoardUI.setHTML(el, ''); return; }
    const archived = B.tagArchived(name);
    BoardUI.setHTML(el, `<div class="hold-banner linked" role="status">${TAG}<span>Tag: <b>${esc(name)}</b> · ${plural(B.taggedCards().length, 'card')}</span>`
      + `<button type="button" class="btn quiet" data-tag-archive="${!archived}">${archived ? 'Restore' : 'Archive'}</button>`
      + `<button type="button" class="btn quiet" data-tag-end aria-label="Show every card" title="Show every card (Esc)">${X}</button></div>`);
  }

  B.on(B.root, 'click', (ev) => {
    const archive = ev.target.closest?.('[data-tag-archive]');
    if (archive) B.enqueue(B.taggedKey(), { kind: 'tag-archive', fields: { tag: B.taggedName(), on: archive.dataset.tagArchive === 'true' } });
  });

  Object.assign(B, { renderLinked, renderTagBanner,renderFilterBanner });
});

// [A send still trying after 15 seconds is named in a banner over the board](../../docs/adr/2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md)
// A red banner lies over the top of the board while a send of the owner's has failed a try, or waits behind one that
// has, and is 15 s past the owner's tap, from any of the board's outboxes (taps and messages, answers, and the taps the page alone holds, such as a script's Run or a Build): a row for each, oldest first, or one line
// while the board is out of reach. A tap anywhere on it opens the oldest, and it goes by itself. The board's down landing
// speaks alone. The room above the board is as tall as it (app-core.js roomAbove). Needs app-threads.js and
// app-questions-sheet.js.
globalThis.BoardView.part((B) => {
  const { $, state, store } = B;
  const BoardUI = globalThis.BoardUI;
  const { esc, time, setHTML, iconText, sendWords, typedText } = BoardUI;
  const LATE_MS = 15_000;
  // What a landing leaves between the banner and the task under it (app-core.js alignTop).
  const CLEAR = 8;
  const banner = () => $('#lateBanner');
  const box = () => $('#lateBanner .late-card');
  // Each send with a failed try, or waiting behind one, and when the owner tapped for it: its X, for one being taken back.
  const trying = () => [...B.outbox.outbox(), ...store.get(BoardUI.ANSWER_OUTBOX, []), ...B.soloSends()]
    .filter((m) => (m.tries || m.behind) && !m.refused).map((m) => ({ m, since: m.backAt ?? m.ts }));

  // The New task a keyless send is about, by the id its row has, else null.
  const askId = (m) => (m.kind === 'ask' ? m.sendId : m.kind === 'ask-withdrawn' ? m.fields.id : m.fields?.key?.startsWith('ask:') ? m.fields.key.slice(4) : null);
  const card = (key) => [...state.board.items, ...state.archived.cards, ...state.archived.linked, ...state.found.cards].find((c) => c.key === key);
  function titleOf(m) {
    if (m.key) return card(m.key)?.title ?? m.key;
    if (m.topic) return state.board.ownerTopics.find((t) => t.id === m.topic)?.title ?? '';
    if (m.kind === 'ask') return typedText(m);
    const id = askId(m);
    return [...BoardUI.newEntries(state.board, B.seen), ...B.unsentAsks(state.board)].find((e) => e.id === id)?.text ?? '';
  }
  const row = ({ m, since }) => `<span class="late-row">${esc([sendWords(m), titleOf(m)].filter(Boolean).join(' · '))} <span class="muted late-since">since ${esc(time(since))}</span></span>`;

  // The next send to turn late draws the banner again as it does.
  let waiting = null;
  function renderLate() {
    waiting?.();
    waiting = null;
    const now = Date.now();
    const all = state.board && !state.down ? trying() : [];
    const left = (x) => Date.parse(x.since) + LATE_MS - now;
    const next = all.map(left).filter((ms) => ms > 0);
    if (next.length) waiting = B.later(Math.min(...next), renderLate);
    const late = all.filter((x) => left(x) <= 0).sort((a, b) => a.since.localeCompare(b.since));
    banner().hidden = !late.length;
    if (!late.length) {
      setHTML(box(), '');
      B.root.style.removeProperty('--late-h');
      B.roomAbove(0);
      return;
    }
    const body = state.link === 'online' ? `<span><b>Still trying</b>${late.map(row).join('')}</span>`
      : `<span><b>Can’t reach the board</b> · since ${esc(time(late[0].since))}</span>`;
    setHTML(box(), `<button type="button" class="hold-banner fault" data-late-open="${esc(late[0].m.sendId)}">${iconText('pulse', 'red', '')}${body}</button>`);
    const height = Math.ceil(box().getBoundingClientRect().height);
    B.root.style.setProperty('--late-h', `${height + CLEAR}px`);
    B.roomAbove(height);
  }

  // Shows what m is on, its line in view: its task, the questions it answers, or its New task's row.
  function open(m) {
    const line = `:is([data-try="${CSS.escape(m.sendId)}"], [data-unsend="${CSS.escape(m.sendId)}"])`;
    if (m.key) {
      B.focusCard(m.key);
      const said = $(`details.item[data-key="${CSS.escape(m.key)}"] [data-thread] ${line}`);
      if (said && (m.answers || m.text)) B.scrollInto(said, { block: 'center' });
    } else if (m.topic) {
      B.openQuestionsSheet(m.topic);
    } else {
      const find = () => $(`#newStrip [data-new="${CSS.escape(askId(m))}"]`);
      const entry = find();
      // A search can keep the row out of the strip.
      if (!entry) return;
      const shut = entry.closest('details:not([open])');
      if (shut) BoardUI.setFold(shut, true);
      B.land(entry, find);
    }
  }
  B.on(B.root, 'click', (ev) => {
    const button = ev.target.closest?.('[data-late-open]');
    if (button) open(trying().find((x) => x.m.sendId === button.dataset.lateOpen).m);
  });

  B.atUnmount(BoardUI.onOutbox(renderLate));
  // Rows wrap anew as the board's width changes.
  const sized = new ResizeObserver(renderLate);
  sized.observe(box());
  B.atUnmount(() => sized.disconnect());
  // Room the banner left behind is given back as the owner scrolls past it.
  let settling = null;
  B.on(window, 'scroll', () => {
    if (!banner().hidden) return;
    settling?.();
    settling = B.later(150, () => B.roomAbove(0));
  }, { capture: true, passive: true });

  Object.assign(B, { renderLate });
});
