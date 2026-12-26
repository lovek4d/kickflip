// [A card adds extra reviewers from the hub's list](../../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
// The open card's Reviewers row and its search's hits (app-cards.js ADD_ROWS). Load it after ui-card-links.js.
(function () {
  const { esc, marked, searchWords, chipHtml, searchAddChip, markedChips, chipName, reviewerMark } = globalThis.BoardUI;
  // The board's own reviewers as plain chips, then each extra (it.extraReviewers) as a chip with a ×, then + Add reviewer.
  function reviewerRow(it, search) {
    const extras = it.extrasDrawn ?? it.extraReviewers;
    const picked = it.reviewers.filter((name) => !extras.some((r) => r.name === name)).map((name) => chipHtml({ cls: 'picked', html: `<span>${esc(name)}</span>` }));
    return [...picked, searchAddChip({ row: 'reviewers', key: it.key, add: 'Add reviewer', label: `Add a reviewer to ${it.ref}`, search, held: it.held,
      chips: markedChips(extras, (r) => reviewerMark(it, r.name), (r, mark) => ({ value: r.id, html: chipName(r.name, mark), name: `the reviewer ${r.name}` })) })].join(' ');
  }
  // The search's hits for the words typed: the people of the hub's list (board.reviewers) whose name or GitHub login
  // holds them, the login under the name, leaving out those already on the card.
  function reviewerHits(it, list, typed) {
    const words = searchWords(typed);
    const offered = list.filter((r) => !r.picked && !it.extraReviewers.some((on) => on.id === r.id));
    const hits = offered.filter((r) => words.every((w) => `${r.name} ${r.github}`.toLowerCase().includes(w)))
      .map((r) => ({ value: r.id, html: `<span class="add-name">${marked(r.name, words)}${r.github ? `<span class="add-sub">${marked(r.github, words)}</span>` : ''}</span>` }));
    if (hits.length) return { hits };
    return { hits, note: !list.length ? 'No reviewers on this hub yet: add them in Hub settings › Reviewers.' : !offered.length ? 'Everyone on the hub’s list reviews this already.' : 'No reviewer matches.' };
  }
  Object.assign(globalThis.BoardUI, { reviewerRow, reviewerHits });
})();
