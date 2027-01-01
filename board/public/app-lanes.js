// The board view's lanes: each lane's header and cards, Done's Show more, and
// the board filter in the header, all narrowed by the board search (app-search.js). A lane lists its cards plainly: deps order them and
// Related to and Parent group them, on the cards
// (docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md).
// Needs app-core.js and app-cards.js.
BoardView.part((B) => {
  const { $, store, state } = B;
  const { waitOn, onceOnline } = BoardUI;
  // tone is the lane's colour, the one its ring takes (base.css .status), on its mark in the pane (app-pane.js).
  const LANES = [
    { id: 'review', name: 'In Review', tone: 'info', open: true },
    { id: 'progress', name: 'In Progress', tone: 'notice', open: true },
    { id: 'todo', name: 'Todo', tone: 'quiet', open: true },
    { id: 'done', name: 'Done', tone: 'quiet', open: false, capped: true },
  ];
  const cardsHtml = (cards) => cards.map((it) => B.card(it)).join('');
  // docs/adr/2026-11-09-1430-answered-asks-fold-into-the-one-done-list.md
  // A capped lane shows STEP cards, and each Show more tap adds STEP more, kept in memory per lane and over a switch to
  // another board and back, but not over a reload. An open card stays shown past the cap. Show more says how many are left
  // (docs/adr/2026-10-29-1639-lists-never-cut-silently.md).
  // older is how many cards wait past `cards` in the archive; the tap that would show past `cards` fetches them first.
  const STEP = 10;
  const moreTaps = new Map(B.place?.done?.moreTaps);
  // docs/adr/2026-12-25-1742-done-starts-shut-on-each-load.md
  // Done starts shut on each load: its open state is the page's, kept over a switch of boards. The other lanes' is this
  // device's.
  let doneOpen = Boolean(B.place?.done?.open);
  const isLaneOpen = (lane) => (lane.id === 'done' ? doneOpen : store.get('lanes', {})[lane.id] ?? lane.open);
  // docs/adr/2026-12-30-2350-a-lane-tapped-while-the-board-is-narrowed-stays-that-way.md
  // New, above the lanes (ui-cards.js newStrip), folds as a lane does.
  const NEW = { id: 'new', open: true };
  // What opens lane id for a while, null when nothing does: the search's words and, but for New, which only they open,
  // the chain and the tag.
  function openedFor(id) {
    const words = B.searchWords();
    const chain = id === NEW.id ? null : B.linkedTo()?.key ?? null;
    const tag = id === NEW.id ? null : B.taggedName()?.toLowerCase() ?? null;
    return words.length || chain !== null || tag !== null ? JSON.stringify([words, chain, tag]) : null;
  }
  // The lanes tapped while the board is narrowed: id → {under: openedFor as it was tapped, open}. Held in the page alone,
  // and kept over a switch of boards, as what narrows the board is.
  const taps = new Map(B.place?.narrowedTaps);
  // The tapped state of lane id, undefined with none. A tap made under another narrowing is dropped here, so each draw
  // asks for every lane.
  function tappedOpen(id) {
    if (taps.has(id) && taps.get(id).under !== openedFor(id)) taps.delete(id);
    return taps.get(id)?.open;
  }
  // Opens or shuts lane id as its own state, over any tap held for now.
  function setLaneOpen(id, open) {
    taps.delete(id);
    if (id === 'done') doneOpen = open;
    else store.set('lanes', { ...store.get('lanes', {}), [id]: open });
  }
  function shownCount(laneId, cards) {
    const lastOpen = cards.findLastIndex((it) => state.openItems.has(it.key));
    return Math.max(STEP * (1 + (moreTaps.get(laneId) || 0)), lastOpen + 1);
  }
  // What stands in the place of older Done tasks, which only the host has, while it is out of reach.
  const awayLine = (what) => `<p class="muted lane-away">${onceOnline(what)}</p>`;
  function cappedRows(laneId, cards, older = 0) {
    const shown = shownCount(laneId, cards);
    const left = Math.max(0, cards.length - shown);
    const n = left + (older || 0);
    const words = `${n} older task${n === 1 ? '' : 's'}`;
    const fetches = older !== 0 && shown + STEP > cards.length;
    if (older > 0 && fetches && state.link !== 'online') return cardsHtml(cards) + awayLine(`${older} older task${older === 1 ? '' : 's'}`);
    return cardsHtml(cards.slice(0, shown))
      + (n > 0 ? `<button type="button" class="thread-more" data-lane-more="${laneId}"${fetches ? ' data-fetch' : ''}>Show more <span class="n">· ${words}</span></button>` : '');
  }

  // docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
  // Done shows the board's Done cards, then those paged in from the archive (GET /api/done), 100 a page, newest first.
  // The board says how many the archive holds (doneArchived), so Done's count is the true total before any page is fetched.
  // A card a link fetched from the archive by its key (fetchArchived) is drawn among them, once, but never pages: Show
  // more pages on from archived.cards' last.
  const { archived } = state;
  const fromArchive = (onBoard) => [...archived.cards, ...archived.linked.filter((c) => !archived.cards.some((a) => a.key === c.key))].filter((c) => !onBoard.has(c.key));
  const olderThanBoard = (d) => Math.max(0, d.doneArchived - fromArchive(new Set(d.items.map((i) => i.key))).length);
  // docs/adr/2026-11-17-1230-search-also-finds-old-done-tasks-in-the-archive.md
  // While the search has words, the archive's matches (state.found) follow the loaded Done cards, and "n older tasks" counts the
  // matches not yet fetched, not the archive's other cards.
  const { found } = state;
  function doneCards(d, open) {
    const onBoard = new Set(d.items.map((i) => i.key));
    const loaded = [...open, ...fromArchive(onBoard)].sort((a, b) => String(b.sortAt || '').localeCompare(String(a.sortAt || '')));
    if (!B.searchWords().length) return loaded;
    const held = new Set(loaded.map((c) => c.key));
    return [...loaded, ...found.cards.filter((c) => !onBoard.has(c.key) && !held.has(c.key))];
  }
  // Open Done's paging stops while the search narrows it: the matches page in by Show more's tap alone.
  function doneRows(d, cards) {
    const searching = B.searchWords().length > 0;
    const older = B.linkedTo() || B.taggedName() !== null ? 0 : matchesAway() ? 0 : searching ? found.left : olderThanBoard(d);
    if (older > 0 && !searching && doneOpen && shownCount('done', cards) + STEP >= cards.length) preloadOlder();
    return cappedRows('done', cards, older) + (matchesAway() ? awayLine('Matches among older tasks') : '');
  }
  const matchesAway = () => found.pending && state.link !== 'online';
  // The board went out of reach or came back: Done says so of its older tasks, and a search still waiting on them asks again.
  function archiveLink() {
    if (state.link === 'online' && found.pending) findArchived(B.searchWords());
    if (state.board && (found.pending || state.board.doneArchived)) B.render();
  }
  function doneCount(d, items) {
    const onBoard = new Set(d.items.map((i) => i.key));
    const older = olderThanBoard(d);
    return `${items.length + fromArchive(onBoard).length + older}`;
  }
  // One page fetch runs at a time: a tap that lands while a preload is out waits on that fetch instead of starting another.
  let fetching = null;
  // A page of /api/done: the archive's next, or while searching the next of the matches (q), past `last`.
  async function donePage(words, last) {
    const params = new URLSearchParams();
    if (last) params.set('before', `${last.sortAt}|${last.key}`);
    if (words.length) params.set('q', words.join(' '));
    const r = await fetch(B.site.url(`api/done${params.size ? `?${params}` : ''}`), { cache: 'no-store' });
    if (!r.ok) throw new Error(`done ${r.status}`);
    return r.json();
  }
  // The archived Done card key, by GET /api/done?key=, kept in archived.linked → the card, or null when the archive
  // holds none. Out of reach, it is the one last opened here, whose thread is kept with it.
  async function fetchArchived(key) {
    const read = async () => {
      const r = await fetch(B.site.url(`api/done?key=${encodeURIComponent(key)}`), { cache: 'no-store' });
      if (!r.ok) throw new Error(`done ${r.status}`);
      return (await r.json()).cards[0] ?? null;
    };
    const card = await read().catch(async (e) => {
      const copy = await B.openedCopy(key);
      if (copy) return copy.card;
      throw e;
    });
    if (card && !archived.linked.some((c) => c.key === key)) archived.linked.push(card);
    return card;
  }
  // Paging on from archived.cards' last never reaches a card that joined the archive after the pages loaded, as it is newer
  // than that last. Once the paging reaches the archive's end, the archive's newest pages are walked down from the top,
  // adding each card not held, until a page holds one already held; the number added. They go in front of the held cards, so
  // archived.cards' last stays the oldest card held, the cursor the paging continues from.
  async function fetchJoined() {
    const joined = [];
    for (let last; ;) {
      const page = await donePage([], last);
      const fresh = page.cards.filter((c) => !archived.cards.some((a) => a.key === c.key));
      joined.push(...fresh);
      if (fresh.length < page.cards.length || page.left === 0) break;
      last = page.cards.at(-1);
    }
    archived.cards.unshift(...joined);
    return joined.length;
  }
  function fetchOlder() {
    fetching ||= (async () => {
      const words = B.searchWords();
      if (words.length) {
        const key = words.join(' ');
        const page = await donePage(words, found.cards.at(-1));
        // The words changed while the page was out: findArchived's own fetch answers them.
        if (found.key === key) { found.cards.push(...page.cards); found.left = page.left; }
        return page.cards.length;
      }
      const page = await donePage([], archived.cards.at(-1));
      const fresh = page.cards.filter((c) => !archived.cards.some((a) => a.key === c.key));
      archived.cards.push(...fresh);
      return fresh.length + (page.left === 0 && olderThanBoard(state.board) > 0 ? await fetchJoined() : 0);
    })().finally(() => { fetching = null; });
    return fetching;
  }
  // Typing fetches the archive's first page of matches, 250 ms after the last keystroke; no words drops them. The old
  // matches stay drawn until the new page comes, the words' own filter keeping out those that no longer match.
  let finding = null;
  function findArchived(words) {
    clearTimeout(finding);
    const key = words.join(' ');
    found.key = key;
    found.pending = Boolean(key);
    if (!key) { found.cards = []; found.left = 0; return; }
    finding = setTimeout(async () => {
      try {
        const page = await donePage(words);
        if (found.key !== key || !B.alive()) return;
        found.cards = page.cards;
        found.left = page.left;
        found.pending = false;
        B.render();
      } catch { /* the next keystroke or a Show more tap fetches again */ }
    }, 250);
  }
  B.findArchived = findArchived;
  // Open Done fetches its next page as its shown cards come within one STEP of the cards held. A failure shows nothing: the
  // tap that reaches the edge fetches again, and its button says so if that fails too.
  function preloadOlder() {
    if (fetching) return;
    fetchOlder().then((added) => { if (added && B.alive()) B.render(); }, () => {});
  }

  B.keep(() => ({ done: { open: doneOpen, moreTaps: [...moreTaps] }, narrowedTaps: [...taps] }));
  // Opens lane id if shut and scrolls the board to it, for the pane glance's lane lines.
  function openLane(id) {
    setLaneOpen(id, true);
    B.render();
    const lane = $(`details.lane[data-lane="${id}"]`);
    if (lane) B.scrollInto(lane, { block: 'start' });
  }

  // docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
  // The board filter: the unchecked boxes (ui-cards.js FILTER_BOXES), none until the owner picks what to show from the
  // board menu's Filters row (app-header.js). With any box unchecked only the cards matching a checked box show, in every
  // lane (a card no box matches hides), and a banner (app-banner.js renderFilterBanner) says so. The unchecked boxes
  // are kept until reload (state.boardFilter, which the board's place carries to another board and back).
  state.boardFilter = B.place?.boardFilter || [];
  B.keep(() => ({ boardFilter: state.boardFilter }));
  const unchecked = () => state.boardFilter;
  function setFilter(off) {
    state.boardFilter = off;
    if (state.board) B.render();
  }
  // Shows only what the boxes ids name: the Filters row's choices, a needs-you push (#show=), a questions link of no card
  // and the pane's chips set it.
  const showOnly = (ids) => setFilter(BoardUI.filterOnly(ids));
  const clearFilter = () => setFilter([]);
  // Whether the filter shows only the box id: the pane's chip for it reads as on, and the Show level ticks it.
  const showsOnly = (id) => BoardUI.filterShowsOnly(unchecked(), id);
  const hiddenByFilter = (it) => BoardUI.filterHides(it, unchecked());
  // A card the filter, the search or a chain keeps off the board: not in the New strip, and matched by an unchecked
  // box, not holding every word searched for, or out of the chain.
  const hiddenOnBoard = (it) => !it.isNew && (hiddenByFilter(it) || !BoardUI.cardMatches(it, B.searchWords(), B.links(it.key))
    || B.linkedKeys()?.has(it.key) === false || B.taggedHides(it));
  // Asks before opening a card the filters hide → true once the owner has reset the filter and ended the search and the
  // chain, so the card shows.
  async function resetFilterToShow() {
    if (!(await B.confirm('This task is not currently visible, reset filters?')) || !B.alive()) return false;
    state.boardFilter = [];
    B.endSearch();
    B.endLinked();
    B.endTag();
    return true;
  }
  // shown is the board's items less pending deletes. A card still New sits in the New strip, not a lane (ui-cards.js
  // newEntries; docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md).
  // docs/adr/2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md: while the board search has words, each lane
  // keeps only the cards holding every word, its count reads x of y even at 0, and a folded lane holding a match opens,
  // unless it is tapped shut since (tappedOpen).
  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md: while a card's chain narrows the board
  // (app-search.js linkedKeys), each lane keeps only the chain's cards, the search's words narrowing them further, and a
  // lane holding none of them hides. Done shows the chain's Done
  // cards the page holds, with no Show more past them.
  // A lane's cards as the board shows them, narrowed by the filter, the search and a chain, and the count its header
  // reads: x of y while narrowed. The pane's glance reads both (app-pane.js).
  function laneCards(d, laneId, shown) {
    const words = B.searchWords();
    const chain = B.linkedKeys();
    // Items arrive in each lane's fixed order (domain.mjs laneOrder).
    const all = shown.filter((i) => !i.isNew && i.lane === laneId);
    const done = laneId === 'done';
    const cards = (done ? doneCards(d, all) : all).filter((it) => !hiddenByFilter(it) && (!chain || chain.has(it.key)) && !B.taggedHides(it) && (!words.length || BoardUI.cardMatches(it, words, B.links(it.key))));
    const total = done ? doneCount(d, all) : all.length;
    const narrowed = words.length > 0 || chain !== null || B.taggedName() !== null || unchecked().length > 0 || (!done && cards.length < all.length);
    return { cards, count: narrowed ? `${cards.length} of ${total}` : `${total}` };
  }
  // The mark beside a lane's name while a task inside has a tap on its way: the lane's ring, pulsing, red once a try
  // failed. cards.css hides it while the lane is open, where each task shows its own. data-lane-sends names the sends it
  // carries, which count as on screen while it does (app-outbox.js shown).
  function laneMark(lane, cards) {
    const marks = cards.flatMap((it) => Object.values(it.trying || {}));
    if (!marks.length) return '';
    const state = marks.some((mark) => mark.state === 'retrying') ? 'retrying' : 'sending';
    const words = state === 'retrying' ? 'Not sent, retrying' : 'Sending';
    const sends = globalThis.BoardUI.attrsHtml({ 'data-lane-sends': marks.map((mark) => mark.sendId).join(' ') });
    return `<span class="status lane-mark ${lane} ${globalThis.BoardUI.markClass({ state })}" role="img" aria-label="${words}" title="${words}"${sends}></span>`;
  }
  function lanesHtml(d, shown) {
    const words = B.searchWords();
    const chain = B.linkedKeys();
    const tagged = B.taggedName() !== null;
    const narrowed = words.length > 0 || chain !== null || tagged;
    return LANES.map((lane) => {
      const done = lane.id === 'done';
      const { cards, count } = laneCards(d, lane.id, shown);
      const tapped = tappedOpen(lane.id);
      if ((chain || tagged) && !cards.length) return '';
      const expanded = tapped ?? (narrowed && (cards.length || (done && matchesAway())) ? true : isLaneOpen(lane));
      // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
      // A task with a tap on its way is inside its lane, shut or open (laneMark). While Done is shut, a task the board
      // refused a tap on shows under it, so its reason is seen.
      const unsaved = done && !expanded ? cards.filter((it) => it.refusals) : [];
      const listed = unsaved.length ? cards.filter((it) => !unsaved.includes(it)) : cards;
      const rows = done ? doneRows(d, listed) : lane.capped ? cappedRows(lane.id, listed) : cardsHtml(listed);
      return `<details class="lane" data-lane="${lane.id}" ${expanded ? 'open' : ''}>
        <summary><span class="lane-name">${lane.name}</span>${laneMark(lane.id, listed)}<span class="count">${count}</span>${lane.id === 'review' ? B.githubHeader(d) : ''}</summary>
        <div class="list">${rows || (words.length ? '' : '<div class="empty">Nothing here.</div>')}</div>
      </details>${unsaved.length ? `<div class="lane unsaved" data-lane="${lane.id}"><div class="list">${cardsHtml(unsaved)}</div></div>` : ''}`;
    }).join('');
  }

  // docs/adr/2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md
  // The lanes, and New above them. While the search, a chain or a tag opens lanes, one opened or shut stores nothing:
  // the tap is held until what narrows the board ends or changes (tappedOpen), then each goes back to its own state.
  B.atUnmount(globalThis.BoardUI.foldKind({
    has: (d) => d.matches('details.lane') && B.root.contains(d),
    isOpen: (d) => (openedFor(d.dataset.lane) !== null ? tappedOpen(d.dataset.lane) ?? d.open : isLaneOpen([...LANES, NEW].find((lane) => lane.id === d.dataset.lane))),
    save(d, open) {
      const under = openedFor(d.dataset.lane);
      if (under === null) setLaneOpen(d.dataset.lane, open);
      else taps.set(d.dataset.lane, { under, open });
      // Done's tasks with a refused tap move in or out of it with its fold, drawn once the repaint this may be in ends.
      if (d.dataset.lane === 'done' && store.get('outbox', []).length) queueMicrotask(() => { if (B.alive()) B.render(); });
    },
  }));

  B.on(B.root, 'click', async (ev) => {
    const more = ev.target.closest('[data-lane-more]');
    if (more) {
      if (more.hasAttribute('data-fetch')) {
        try { await waitOn(more, fetchOlder()); } catch { more.textContent = 'Couldn’t load. Tap to retry'; return; }
        if (!B.alive()) return;
      }
      moreTaps.set(more.dataset.laneMore, (moreTaps.get(more.dataset.laneMore) || 0) + 1);
      B.render();
    }
  });

  Object.assign(B, { LANES, fetchArchived, archiveLink, lanesHtml, laneCards, openLane, setLaneOpen, tappedOpen, hiddenOnBoard, resetFilterToShow, showOnly, clearFilter, showsOnly });
});
