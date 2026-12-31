// [A board's default reviewers join a task once, and can come off](../../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
// The open card's Reviewers row and its search's hits (app-cards.js ADD_ROWS). Load it after ui-card-links.js.
(function () {
  const { marked, searchWords, searchAddChip, markedChips, chipName, reviewerMark } = globalThis.BoardUI;
  // Each of the card's reviewers (it.extraReviewers) as a chip with a ×, then + Add reviewer.
  const reviewerRow = (it, search) => searchAddChip({ row: 'reviewers', key: it.key, add: 'Add reviewer', label: `Add a reviewer to ${it.ref}`, search, held: it.held,
    chips: markedChips(it.extrasDrawn ?? it.extraReviewers, (r) => reviewerMark(it, r.name), (r, mark) => ({ value: r.id, html: chipName(r.name, mark), name: `the reviewer ${r.name}` })) });
  // The search's hits for the words typed: the people of the hub's list (board.reviewers) whose name or GitHub login
  // holds them, the login under the name, leaving out those already on the card.
  function reviewerHits(it, list, typed) {
    const words = searchWords(typed);
    const offered = list.filter((r) => !it.extraReviewers.some((on) => on.id === r.id));
    const hits = offered.filter((r) => words.every((w) => `${r.name} ${r.github}`.toLowerCase().includes(w)))
      .map((r) => ({ value: r.id, html: `<span class="add-name">${marked(r.name, words)}${r.github ? `<span class="add-sub">${marked(r.github, words)}</span>` : ''}</span>` }));
    if (hits.length) return { hits };
    return { hits, note: !list.length ? 'No reviewers on this hub yet: add them in Hub settings › Reviewers.' : !offered.length ? 'Everyone on the hub’s list reviews this already.' : 'No reviewer matches.' };
  }
  Object.assign(globalThis.BoardUI, { reviewerRow, reviewerHits });
})();
