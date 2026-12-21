// The board view's lanes and the Auto Review lane leading them: each lane's header and cards, Done's Show more, and
// the board filter in the header, all narrowed by the board search (app-search.js). A lane lists its cards plainly: deps order them and
// Related to and Parent group them, on the cards
// (docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md).
// Needs app-core.js and app-cards.js.
BoardView.part((B) => {
  const { $, store, state } = B;
  const { waitOn } = BoardUI;
  const LANES = [
    { id: 'review', name: 'In Review', open: true },
    { id: 'progress', name: 'In Progress', open: true },
    { id: 'todo', name: 'Todo', open: true },
    { id: 'done', name: 'Done', open: false, capped: true },
  ];
  const cardsHtml = (cards) => cards.map((it) => B.card(it)).join('');
  // docs/adr/2026-11-09-1430-answered-asks-fold-into-the-one-done-list.md
  // A capped lane shows STEP cards, and each Show more tap adds STEP more, kept in memory per lane and over a switch to
  // another board and back. A card the owner opened in this page stays shown past the cap; one open from before a reload does not (state.restored), and when Show more reaches one past the first STEP it comes in collapsed. Show more says how many are left (docs/adr/2026-10-29-1639-lists-never-cut-silently.md).
  // older is how many cards wait past `cards` in the archive; the tap that would show past `cards` fetches them first.
  const STEP = 10;
  const moreTaps = new Map(B.place?.lanes.moreTaps);
  function shownCount(laneId, cards) {
    const lastOpen = cards.findLastIndex((it) => state.openItems.has(it.key) && !state.restored.has(it.key));
    return Math.max(STEP * (1 + (moreTaps.get(laneId) || 0)), lastOpen + 1);
  }
  function cappedRows(laneId, cards, older = 0) {
    const shown = shownCount(laneId, cards);
    const left = Math.max(0, cards.length - shown);
    // A card open from before a reload that Show more reaches past the first STEP comes in collapsed.
    const closed = cards.slice(STEP, shown).filter((it) => state.restored.has(it.key) && state.openItems.has(it.key));
    if (closed.length) {
      for (const it of closed) { state.openItems.delete(it.key); store.setOpen(it.key, false); }
    }
    const n = left + (older || 0);
    const words = `${n} older task${n === 1 ? '' : 's'}`;
    const fetches = older !== 0 && shown + STEP > cards.length;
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
    const older = B.linkedTo() || B.taggedName() !== null ? 0 : searching ? found.left : olderThanBoard(d);
    if (older > 0 && !searching && store.get('lanes', {}).done && shownCount('done', cards) + STEP >= cards.length) preloadOlder();
    return cappedRows('done', cards, older);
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
  // holds none.
  async function fetchArchived(key) {
    const r = await fetch(B.site.url(`api/done?key=${encodeURIComponent(key)}`), { cache: 'no-store' });
    if (!r.ok) throw new Error(`done ${r.status}`);
    const [card = null] = (await r.json()).cards;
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
  // tap that reaches the edge fetches again, with its toast.
  function preloadOlder() {
    if (fetching) return;
    fetchOlder().then((added) => { if (added && B.alive()) B.render(); }, () => {});
  }

  // A fold's open state lives in storage, not in setHTML's summary-text match, because its row's count changes.
  const FOLDS = new Proxy({}, { get: (_, id) => ({ store: `foldOpen:${String(id)}` }) });

  // docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md: the Auto Review lane leads the lanes. The PRs
  // the owner has open are kept in memory, over a switch to another board and back too.
  const openReviews = new Set(B.place?.lanes.openReviews);
  B.keep(() => ({ lanes: { moreTaps: [...moreTaps], openReviews: [...openReviews] } }));
  const reviewsHtml = (d, words) => BoardUI.reviewLane(d.reviews, { words, links: B.links(),
    open: { lane: store.get('lanes', {}).reviews, earlier: store.get(FOLDS['reviews-earlier'].store, false), cards: openReviews } });
  // Opens PR number's review and its lane or fold, for a push's #review=<number>.
  function openReview(number) {
    openReviews.add(number);
    const s = store.get('lanes', {}); s.reviews = true; store.set('lanes', s);
    if (state.board?.reviews?.earlier.some((c) => c.number === number)) store.set(FOLDS['reviews-earlier'].store, true);
    B.render();
    const review = $(`[data-review="${number}"]`);
    if (review) B.scrollInto(review, { block: 'start' });
  }
  // Opens lane id if shut and scrolls the board to it, for the pane glance's lane lines.
  function openLane(id) {
    const s = store.get('lanes', {}); s[id] = true; store.set('lanes', s);
    B.render();
    const lane = $(`details.lane[data-lane="${id}"]`);
    if (lane) B.scrollInto(lane, { block: 'start' });
  }

  // docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
  // The board filter: the unchecked boxes (ui-cards.js FILTER_BOXES), none until the owner picks what to show from the
  // board menu's Show row (app-header.js). With any box unchecked only the cards matching a checked box show, in every
  // lane (a card no box matches hides), and an orange line under the board's name and a banner (app-banner.js
  // renderFilterBanner) say so. The unchecked boxes are kept until reload (state.boardFilter, which the board's place
  // carries to another board and back).
  state.boardFilter = B.place?.boardFilter || [];
  B.keep(() => ({ boardFilter: state.boardFilter }));
  const unchecked = () => state.boardFilter;
  function setFilter(off) {
    state.boardFilter = off;
    if (state.board) B.render();
  }
  // Shows only what the boxes ids name: the Show row's choices, a needs-you push (#show=), a questions link of no card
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
  // keeps only the cards holding every word, its count reads x of y even at 0, and a folded lane holding a match opens.
  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md: while a card's chain narrows the board
  // (app-search.js linkedKeys), each lane keeps only the chain's cards, the search's words narrowing them further, and a
  // lane holding none of them hides, as Auto Review does, its PRs being no card's links. Done shows the chain's Done
  // cards the page holds, with no Show more past them.
  // A lane's cards as the board shows them, narrowed by the filter, the search and a chain, and the count its header
  // reads: x of y while narrowed. empty: it holds no card and nothing narrows it. The pane's glance reads both
  // (app-pane.js).
  function laneCards(d, laneId, shown) {
    const words = B.searchWords();
    const chain = B.linkedKeys();
    // Items arrive in each lane's fixed order (domain.mjs laneOrder).
    const all = shown.filter((i) => !i.isNew && i.lane === laneId);
    const done = laneId === 'done';
    const cards = (done ? doneCards(d, all) : all).filter((it) => !hiddenByFilter(it) && (!chain || chain.has(it.key)) && !B.taggedHides(it) && (!words.length || BoardUI.cardMatches(it, words, B.links(it.key))));
    const total = done ? doneCount(d, all) : all.length;
    const narrowed = words.length > 0 || chain !== null || B.taggedName() !== null || unchecked().length > 0 || (!done && cards.length < all.length);
    return { cards, count: narrowed ? `${cards.length} of ${total}` : `${total}`, empty: !narrowed && total === 0 };
  }
  function lanesHtml(d, shown) {
    const laneState = store.get('lanes', {});
    const words = B.searchWords();
    const chain = B.linkedKeys();
    const tagged = B.taggedName() !== null;
    const narrowed = words.length > 0 || chain !== null || tagged;
    return (chain || tagged ? '' : reviewsHtml(d, words)) + LANES.map((lane) => {
      const done = lane.id === 'done';
      const { cards, count } = laneCards(d, lane.id, shown);
      if ((chain || tagged) && !cards.length) return '';
      const rows = done ? doneRows(d, cards) : lane.capped ? cappedRows(lane.id, cards) : cardsHtml(cards);
      const expanded = narrowed && cards.length ? true : laneState[lane.id] ?? lane.open;
      return `<details class="lane" data-lane="${lane.id}" ${expanded ? 'open' : ''}>
        <summary><span class="lane-name">${lane.name}</span><span class="count">${count}</span>${lane.id === 'review' ? B.githubHeader(d) : ''}</summary>
        <div class="list">${rows || (words.length ? '' : '<div class="empty">Nothing here.</div>')}</div>
      </details>`;
    }).join('');
  }

  // A lane or fold the search or a chain opened or shut keeps its own state: their toggles store nothing.
  B.on(B.root, 'toggle', (ev) => {
    const el = ev.target;
    if ((B.searchWords().length || B.linkedTo() || B.taggedName() !== null) && el.matches?.('details.lane, details.fold')) return;
    if (el.matches?.('details.lane')) {
      const s = store.get('lanes', {}); s[el.dataset.lane] = el.open; store.set('lanes', s);
    } else if (el.matches?.('details.fold')) store.set(FOLDS[el.dataset.fold].store, el.open);
    else if (el.matches?.('details.rv-card, details.rv-line')) {
      if (el.open) openReviews.add(Number(el.dataset.review)); else openReviews.delete(Number(el.dataset.review));
    }
  }, true);

  B.on(B.root, 'click', async (ev) => {
    const answer = ev.target.closest('button[data-review-answer]');
    if (answer) {
      // A held review's Post it or Skip goes through the outbox, its row in the New strip until the board has it
      // (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md).
      const pr = Number(answer.dataset.review);
      const skip = answer.dataset.reviewAnswer === 'skip';
      B.enqueue(undefined, { kind: 'review-answer', fields: { pr, answer: answer.dataset.reviewAnswer }, said: `Review of PR #${pr}: ${skip ? 'Skip' : 'Post it'}` });
      return;
    }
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

  // Another tab's toggle: this tab's open cards follow the stored set. A card Done shows past its first STEP joins
  // state.restored, collapsed, so it never stretches Done past its cap.
  B.on(window, 'storage', (ev) => {
    if (ev.key !== `site:${B.route}:openItems`) return;
    const next = new Set(JSON.parse(ev.newValue ?? '[]'));
    const changed = [...next].filter((k) => !state.openItems.has(k)).concat([...state.openItems].filter((k) => !next.has(k)));
    state.openItems = next;
    for (const key of changed) {
      const el = B.root.querySelector(`details.item[data-key="${CSS.escape(key)}"]`);
      if (!el) continue;
      const lane = el.closest('details.lane');
      if (next.has(key) && lane?.dataset.lane === 'done' && [...lane.querySelectorAll('details.item')].indexOf(el) >= STEP) { state.restored.add(key); continue; }
      el.open = next.has(key);
    }
  });

  Object.assign(B, { LANES, FOLDS, fetchArchived, lanesHtml, laneCards, openLane, openReview, hiddenOnBoard, resetFilterToShow, showOnly, clearFilter, showsOnly });
});
